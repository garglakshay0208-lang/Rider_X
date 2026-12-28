# Rider X — Persistent Digital Wallet, UPI & Monthly Tracker Implementation Plan

**Execution Order:** Follows Phases 1–12 incrementally without rewriting working subsystems.

---

## Phase Breakdown & Deliverables

1. **Phase 1 — Audit & Plan (Current):**
   * Completed inspection and authored `WALLET_INITIAL_AUDIT.md` + `WALLET_IMPLEMENTATION_PLAN.md`.

2. **Phase 2 — Database Migration `008_wallet_v3_tracker_promos_withdrawals.sql` & Permanent ₹0 Wallet Init:**
   * Fix `backend-cpp/src/controllers/auth_ctrl.hpp` (`POST /api/auth/register`) to initialize `wallets` with **`balance = 0.00, balance_paise = 0, promo_balance_paise = 0`** inside the registration DB transaction (zero synthetic credit), and read authoritative `balance_paise` + `promo_balance_paise` in `fetch_user_profile_json()`.
   * Fix `netlify/functions/api.mts` registration (`wallet_balance: 0`) so demo accounts also start cleanly at `₹0`.
   * Add non-destructive migration `008_wallet_v3_tracker_promos_withdrawals.sql`:
     - Normalize `refunds.status` (`PENDING`, `PROCESSING`, `SUCCESSFUL`, `FAILED` alongside backwards-compatible values) + `refund_route` (`wallet` | `external_gateway` | `cash_adjustment`) + `gateway_refund_id`.
     - Extend `wallet_transactions` categories (`deposit`, `withdrawal`) & `payment_method` (`upi`, `wallet`, `cash`, `razorpay`, `promo`, `system`) + `passenger_id`.
     - Add `promo_campaigns` + `promo_redemptions` (`UNIQUE (campaign_id, user_id)`).
     - Add `withdrawal_requests` table (with RBI/PPI compliance status tracking; actual customer payouts disabled unless explicitly authorized).

3. **Phase 3 & Phase 9 — Wallet Dashboard, Paginated Transactions & Receipt Downloads:**
   * Update `GET /api/passenger/wallet` + add aliases `GET /api/wallet`, `GET /api/wallet/balance`, `GET /api/wallet/transactions`, `GET /api/wallet/transactions/<id>`, `GET /api/wallet/transactions/<id>/receipt`.
   * Include current-month net spend summary inside Wallet Dashboard + pagination (`page`, `limit`, `total`, `total_pages`), category filters (`all`, `deposit`, `recharge`, `ride_payment`, `refund`, `promo_credit`, `withdrawal`), and receipt export.

4. **Phase 4 — UPI Deposit & Razorpay Test Mode Endpoints:**
   * Add `/api/wallet/deposit/create-order`, `/api/wallet/deposit/verify`, `/api/webhooks/payment` wrapping the HMAC-SHA256 verification and rate-limited `wallet_recharges` pipeline cleanly.
   * Support explicit method selection (`UPI ID`, `UPI QR`, `GPay`, `PhonePe`, `BHIM`, `Card / NetBanking` via Razorpay checkout when enabled) and strict signature + amount + currency + ownership checks.

5. **Phase 5 — Ride Payments with Shortfall Guidance:**
   * Add `POST /api/wallet/pay` (and keep `POST /api/rides/<id>/pay`) using atomic paise locks (`FOR UPDATE`), `Idempotency-Key`, and exact shortfall computation (`shortfall_paise`, `shortfall_inr`) returned on `400 INSUFFICIENT_WALLET_BALANCE`.
   * Update `BookRidePage.tsx` & `RidesPage.tsx` to display exact shortfall and 1-click shortcut to Wallet top-up.

6. **Phase 6 — Refund Management:**
   * Record `PROCESSING -> SUCCESSFUL` (or `FAILED` / `PENDING`) refund states cleanly in `refunds`, create passenger notifications on refund settlement, credit Rider X Wallet only for wallet-settled payments (or log `PENDING` / `external_gateway` refund state transparently for gateway/UPI rides), and enforce unique constraints preventing duplicates.

7. **Phase 7 — Monthly & Yearly Travel Expense Tracker:**
   * Create `backend-cpp/src/services/expense_tracker.hpp` computing **Authoritative Database Metrics** (IST `Asia/Kolkata` boundaries, settled `payments` & `refunds` only):
     - `GET /api/wallet/analytics/monthly?year=YYYY&month=MM[&compare_year=&compare_month=]`
     - `GET /api/wallet/analytics/yearly?year=YYYY`
     - `GET /api/wallet/reports/monthly?year=YYYY&month=MM&format=csv|json`
   * Build the clean light **Monthly Travel Expense Tracker UI** (inside `WalletPage` + `AnalyticsPage`) with month/year/compare pickers, weekly bars, daily ledger, payment method shares, and CSV + Print/PDF export.

8. **Phase 8 — Promotional Credits & Campaigns:**
   * Add `/api/wallet/promos` (available & redeemed promo campaigns + claim endpoint `/api/wallet/promos/claim` enforcing max 1 per user & expiry) and Admin campaign creation (`POST /api/admin/promos`).

9. **Phase 9 & Phase 10 — Admin Controls & Withdrawal Assessment:**
   * Add search by passenger/TX ID, failure/deposit/refund monitoring, promo campaign creation, reconciliation view, and explicit `WITHDRAWALS_DISABLED_REGULATORY` guarded `/api/wallet/withdrawals` + `/api/admin/withdrawals`.

10. **Phase 11 — Financial Security Hardening:**
    * Apply rate limits on `/wallet/deposit/*`, `/wallet/pay`, `/wallet/promos/claim`, strict IDOR ownership filters (`WHERE user_id = $1`), and parameterized SQL everywhere.

11. **Phase 12 — Full 28-Scenario Verification & 7 Reports:**
    * Run `ctest`, `vitest`, `vite build`, `typecheck:functions`, `tests/wallet_v3_comprehensive_tests.py` (all 28 scenarios including transaction failure rollback & `pg_dump`/`psql` backup restoration), `tests/integration_e2e.py`, `tests/security_admin_tests.py`, and generate all 7 final markdown reports honestly.
