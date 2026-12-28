# Rider X — Persistent Digital Wallet, UPI & Monthly Tracker Implementation Report

**Authoritative Backend:** C++20 (Crow) + OpenSSL + libpqxx + PostgreSQL 18  
**Public Static Preview Stack:** React 18 (Vite + TypeScript + Tailwind CSS) + Netlify Functions (`netlify/functions/api.mts`) + Netlify Blobs  

---

## 1. Feature & Delivery Status Matrix

Statuses below strictly follow verified codebase inspection and post-edit test runs.

| Requirement / Feature | Status | Implementation & Verification Notes |
| :--- | :--- | :--- |
| Permanent `user_id`-Linked Wallet Initialization at **₹0** | **TESTED** | `backend-cpp/src/controllers/auth_ctrl.hpp` (`POST /api/auth/register`) & `netlify/functions/api.mts` now insert `balance=0.00, balance_paise=0, promo_balance_paise=0` once (`ON CONFLICT (user_id) DO NOTHING`). Verified by `[PASS 01]` & `[PASS 02]`. |
| Wallet Persistence Across Logout, Login, Refresh & Devices | **TESTED** | `GET /api/auth/me` & `GET /api/wallet/balance` load from PostgreSQL 18 rather than browser storage; logout blacklists/revokes refresh token without clearing wallet row. Verified by `[PASS 03-05]`. |
| Integer Paise Accounting & Append-Only Ledger (`wallet_transactions`) | **TESTED** | `BIGINT balance_paise` + `promo_balance_paise` + `trg_wallet_tx_immutable` trigger + `balance = ledger SUM` verified at 0 drift in `[PASS 25]`. |
| Wallet Dashboard Light UI + Monthly Spend KPI + Receipts | **IMPLEMENTED & BUILD TESTED** | `frontend/src/pages/WalletPage.tsx` (Available Cash, Promo Balance, Total Deposited, Total Spent & Refunds, This Month Net Spend, TX Modal with `/receipt` download). Tested via `vitest run` and `tsc && vite build`. |
| UPI Deposit & Recharge Flow (UPI ID, QR, GPay, PhonePe, BHIM, Card, NetBanking) | **TESTED (SANDBOX)** | `/api/wallet/deposit/create-order`, `/api/wallet/deposit/verify`, `/api/passenger/wallet/recharges/<id>/status`, `/api/webhooks/payment` tested cleanly in sandbox mode (`[PASS 06]`–`[PASS 12]`). |
| Live Merchant Real-Money Razorpay Settlement | **BLOCKED (CREDENTIALS)** | Production live charges require merchant onboarding and configuring `RIDERX_PAYMENT_MODE=live`, `RIDERX_RAZORPAY_KEY_ID`, `RIDERX_RAZORPAY_KEY_SECRET`, and `RIDERX_RAZORPAY_WEBHOOK_SECRET`. |
| Wallet Ride Checkout with Shortfall Guidance (`POST /api/wallet/pay`) | **TESTED** | Shared `execute_booking_payment()` in `payment_checkout.hpp` checks `FOR UPDATE` row locks, 20% promo cap, idempotency, and returns exact `shortfall_paise`/`shortfall_inr` (`[PASS 13]`–`[PASS 15]`). Shown in `BookRidePage.tsx` & `RidesPage.tsx`. |
| Refund Lifecycle (`PENDING` / `PROCESSING` / `SUCCESSFUL` / `FAILED`) & Routing | **TESTED** | `booking_ctrl.hpp` & migration `008`: Wallet-paid cancellations credit cash wallet with `SUCCESSFUL` refund status; external UPI cancellations record `PROCESSING` without minting wallet cash. Duplicate refunds blocked `409 DUPLICATE_REFUND_PREVENTED` (`[PASS 16]`, `[PASS 17]`). |
| Monthly & Yearly Travel Expense Tracker + CSV & Print/PDF Reports | **TESTED** | `backend-cpp/src/services/expense_tracker.hpp`, `/api/wallet/analytics/monthly`, `/api/wallet/analytics/yearly`, `/api/wallet/reports/monthly`, `MonthlyExpenseTracker.tsx`, `AnalyticsPage.tsx`. Verified IST month boundaries and arithmetic (`[PASS 18-20]`). |
| Promotional Campaigns (`promo_campaigns` + `promo_redemptions`) | **TESTED** | Claimable codes (`WELCOME50` etc.), 1 redemption per user (`UNIQUE(campaign_id, user_id)`), separate `promo_balance_paise` bucket, max 20% discount per ride, expiry ledger (`[PASS 26]`). |
| Customer Bank Withdrawals (`GET/POST /api/wallet/withdrawals`) | **BLOCKED (REGULATORY / PPI)** | Assessed in Section 13: disabled by default (`403 WITHDRAWALS_DISABLED_REGULATORY`) due to RBI PPI restrictions & Razorpay Standard Checkout inbound-only constraints (`[PASS 26]`). |
| Admin Financial Controls (`AdminWalletPanel.tsx` + `/api/admin/wallet/*`) | **TESTED** | Passenger/TX search, category/status filters, reconciliation (`discrepancy_count == 0`), promo campaign builder, audited adjustments (`finance:sensitive` + 300s MFA), controlled refunds (`[PASS 25]`). |
| Financial DB Failure Rollback & `pg_dump` Backup/Restore Recovery | **TESTED** | Explicit constraint error inside PG transaction automatically rolled back wallet & ledger (`[PASS 27]`); `pg_dump` + `psql` restore to fresh database preserved exact `balance_paise`, `promo_balance_paise`, and TX count (`[PASS 28]`). |
| Automated Razorpay Settlements Cron Sync | **NOT IMPLEMENTED** | On-demand admin reconciliation is implemented and tested; background gateway settlement webhook reconciliation worker is left for operations deployment. |

---

## 2. Modified & Added Files

### Database Migrations (`database/migrations/`)
- **Added `008_wallet_v3_tracker_promos_withdrawals.sql`**:
  - Widens `refunds.status` (`PENDING`, `PROCESSING`, `SUCCESSFUL`, `FAILED` alongside existing lowercase tokens), adds `refund_route` and `gateway_refund_id`.
  - Widens `wallet_transactions.category` (`deposit`, `withdrawal` added), adds `payment_method` and backfills `passenger_id`.
  - Creates `promo_campaigns`, `promo_redemptions` (`UNIQUE (campaign_id, user_id)`), and `withdrawal_requests`.
  - Adds partial monthly indexes `idx_payments_monthly` and `idx_refunds_monthly`.

### C++20 Backend (`backend-cpp/src/`)
- **`config/env.hpp`**: Added `withdrawals_enabled` (`RIDERX_WITHDRAWALS_ENABLED`, default `false`) and `merchant_upi_vpa` (`RIDERX_MERCHANT_UPI_VPA`).
- **`controllers/auth_ctrl.hpp`**: Fixed registration wallet initialization from `2000.00` to `0.00, 0, 0`; aligned `fetch_user_profile_json()` to read `balance_paise` and `promo_balance_paise`.
- **`services/wallet_ledger.hpp`**: Loaded `passenger_id` in `LockedWallet`; calculated `shortfall_paise`; recorded `payment_method` and `passenger_id` across ledger entries.
- **`services/payment_provider.hpp` & `services/payment_checkout.hpp`**: Extracted shared atomic `execute_booking_payment()` returning structured `shortfall_paise`/`shortfall_inr` and emitting `PAYMENT_SETTLED` notification.
- **`services/expense_tracker.hpp`**: Added IST (`Asia/Kolkata`) `compute_monthly_tracker()`, `compute_yearly_tracker()`, `format_monthly_report_csv()`, and pure helper functions (`month_short_label`, `prev_year_month`, `csv_escape`).
- **`controllers/booking_ctrl.hpp`**: Updated `POST /api/rides/<id>/cancel` refund routing/status & notifications; wired `POST /api/rides/<id>/pay` through `execute_booking_payment()` and per-user rate limit (`25/60s`).
- **`controllers/wallet_ctrl.hpp`**: Added `/api/wallet`, `/api/wallet/balance`, `/api/wallet/deposit/create-order`, `/api/wallet/deposit/verify`, `/api/webhooks/payment`, `/api/wallet/pay`, `/api/wallet/transactions`, `/api/wallet/transactions/<id>`, `/api/wallet/transactions/<id>/receipt`, `/api/wallet/analytics/monthly`, `/api/wallet/analytics/yearly`, `/api/wallet/reports/monthly`, `/api/wallet/promos`, `/api/wallet/promos/claim`, `/api/wallet/withdrawals`, admin promo CRUD (`GET/POST /api/admin/promos`), and search/category/status query parameters on `/api/admin/wallet/transactions`.
- **`tests/test_main.cpp`**: Added assertions for `expense_tracker.hpp` month/year helpers and CSV formatter.

### Frontend & Netlify Parity (`frontend/src/` & `netlify/functions/`)
- **`frontend/src/types.ts`**: Added `MonthlyExpenseReport`, `YearlyExpenseReport`, `PromoCampaign`, pagination/monthly summary fields on `WalletDashboardData`, and `passenger_id`/`payment_method` on `WalletTransaction`.
- **`frontend/src/components/MonthlyExpenseTracker.tsx`**: Light UI monthly/yearly dashboard, month/year comparison selector, weekly/daily breakdowns, payment method shares, 6-month trend bars, settled trip table, CSV download, and Print/PDF view.
- **`frontend/src/pages/WalletPage.tsx`**: Light UI Wallet & UPI dashboard with quick action header buttons, **Monthly Expenses** tab, 4 summary cards, UPI ID / QR / GPay / PhonePe / BHIM / Card / NetBanking channels, paginated transaction table, receipt download inside modal, promo claim box, and withdrawal policy panel.
- **`frontend/src/pages/AnalyticsPage.tsx`**: Upgraded to clean light UI cards and embedded `<MonthlyExpenseTracker />`.
- **`frontend/src/pages/BookRidePage.tsx` & `frontend/src/pages/RidesPage.tsx`**: Restored clean imports, added live wallet balance lookup, exact shortfall calculation, and direct `/wallet` navigation on low balance.
- **`frontend/src/components/AdminWalletPanel.tsx`**: Added ledger search & filter controls plus Promotional Campaign management panel.
- **`frontend/src/__tests__/wallet.test.ts`**: Expanded unit tests to 5 scenarios (shortfall math & monthly report types).
- **`netlify/functions/api.mts`**: Aligned registration initialization to **`wallet_balance: 0`**, added `/wallet`, `/wallet/balance`, `/wallet/transactions/:id(/receipt)`, `/wallet/deposit/*`, `/wallet/pay`, `/wallet/analytics/monthly`, `/wallet/analytics/yearly`, `/wallet/reports/monthly`, `/wallet/promos`, `/wallet/withdrawals` (`403`), and structured `shortfall_paise`/`shortfall_inr` on insufficient balance.

---

## 3. Verification Runs Executed After Final Code Edits

| Suite / Command | Environment | Observed Result |
| :--- | :--- | :--- |
| `cmake --build backend-cpp\build -j 2` & `ctest --test-dir backend-cpp\build` | MSYS2 UCRT64 C++20 | **1/1 passed** (`RiderXCxxUnitTests`, all 8 C++ unit test suites passing in 0.35s) |
| `npm --prefix frontend test` | Vitest 2.1.9 | **3 files, 11 tests passed** (`validation`, `rideStatus`, `wallet`) |
| `npm --prefix frontend run build` | TypeScript + Vite 5.4 | **Built cleanly** (1,749 modules, 0 TS errors) |
| `npm run typecheck:functions` | TypeScript (`tsconfig.functions.json`) | **0 errors** |
| `python -m pytest ai-service/tests -v` | FastAPI + scikit-learn ML | **5 passed** |
| `python tests/wallet_v3_comprehensive_tests.py` | Live PG 18 + C++20 + FastAPI | **ALL 28 scenarios passed** (`[PASS 01]`–`[PASS 28]`) |
| `python tests/wallet_financial_tests.py` | Live PG 18 + C++20 + FastAPI | **ALL passed** (gateway HMAC, concurrency, reconciliation, 20% promo cap) |
| `python tests/security_admin_tests.py` | Live PG 18 + C++20 | **ALL 10 passed** (RBAC, TOTP MFA, immutable audit trigger) |
| `python tests/integration_e2e.py` | Live PG 18 + C++20 + FastAPI | **ALL 7 passed** (auth, OSRM/ML route ranking, skip-locked concurrency) |

---

## 4. Deployment Requirements & Remaining Actions
1. Apply database migrations `001` through `008` in order (`scripts/setup_db.ps1`) on target PostgreSQL 18 instance.
2. Host the C++20 `riderx_server` container alongside Python FastAPI (`ai-service`) and PostgreSQL 18, configure `VITE_API_URL` on the Netlify frontend build to point at the hosted C++20 HTTPS domain, and set strict `RIDERX_ALLOWED_ORIGINS`.
3. Provision real merchant credentials from Razorpay India (`RIDERX_RAZORPAY_KEY_ID`, `RIDERX_RAZORPAY_KEY_SECRET`, `RIDERX_RAZORPAY_WEBHOOK_SECRET`, `RIDERX_MERCHANT_UPI_VPA`) before switching `RIDERX_PAYMENT_MODE=live`.
