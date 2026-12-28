# Rider X 2.0 — Wallet Upgrade & Payment Architecture Audit Report

**Status Date:** 2026-12-28  
**Authoritative Financial Stack:** C++20 (Crow) + PostgreSQL 18  
**Public Demo Deployment Stack:** React 18 (Vite) + Netlify Functions (`netlify/functions/api.mts`) + Netlify Blobs  

---

## 1. Existing Wallet Architecture & Authoritative System Selection (Section 8)

### Findings Before Upgrade
1. **Split Implementation Gap:**
   - **Public Netlify Deployment (`https://riderx-smart-mobility.netlify.app`):** Uses `netlify/functions/api.mts` backed by Netlify Blobs (`DbState` JSON store). Previously, `/passenger/wallet` always returned `transactions: []`, `/passenger/wallet/topup` directly incremented `currentUser.wallet_balance` in floating-point JSON without gateway verification, `/rides/:id/pay` ignored `wallet_balance` on `'wallet'` payments, and `/rides/:id/cancel` marked `payment_status = 'refunded'` without crediting funds back to `wallet_balance`.
   - **Authoritative Local/Production Architecture (`backend-cpp/` + PostgreSQL 18):** Already contained normalized tables (`wallets`, `wallet_transactions`, `payments`), `WalletPaymentProvider` with `FOR UPDATE` row locking, `Idempotency-Key` payment lookup, and RBAC (`finance:sensitive`, `payments:monitor`). However, it stored monetary values as `NUMERIC(10,2)` / `double`, allowed instant unverified `POST /api/passenger/wallet/topup` (`Demo Wallet Top-up`), lacked a gateway recharge order table, lacked promotional credit tracking, and lacked reconciliation or controlled admin refund/adjustment endpoints.
2. **Payment Gateway Status Before Upgrade:**
   - **No external payment gateway credentials or SDKs** (Razorpay, Cashfree, Stripe) were configured anywhere in `.env.example` or `env.hpp`. Only a placeholder `GatewayWebhookProvider` returning `status = "initiated"` and `/api/payments/webhook` (`RIDERX_PAYMENT_WEBHOOK_SECRET`) existed.

### Authoritative Decision & Synchronization Strategy
- **Single Authoritative Ledger:** **C++20 + PostgreSQL 18** (`backend-cpp/src/services/wallet_ledger.hpp` + `backend-cpp/src/controllers/wallet_ctrl.hpp`) is the sole authoritative wallet and financial ledger.
- **Netlify Serverless Synchronization:** `netlify/functions/api.mts` was updated for static sandbox demo parity: it tracks `wallet_txs` and `recharges` in Netlify Blobs, deducts `wallet_balance` cleanly on `'wallet'` payments, refunds cancelled paid rides once (preventing duplicates), rejects `/passenger/wallet/topup` (`403 GATEWAY_VERIFICATION_REQUIRED`), and operates `/passenger/wallet/recharges` + HMAC verification in clearly labeled **`sandbox` demo mode** unless live Razorpay credentials are set.

---

## 2. Files & Database Tables Inspected

### Inspected Source & Schema Files
- `database/migrations/002_bookings_and_lifecycle.sql` (`bookings`, `payments`, `wallets`, `wallet_transactions`, `refunds` gap)
- `database/migrations/004_seed_v2.sql` and `005_admin_security_rbac.sql` (`admin_permissions`, `admin_role_permissions`, `admin_audit_logs`)
- `backend-cpp/src/config/env.hpp`, `http_client.hpp`, `main.cpp`, `CMakeLists.txt`
- `backend-cpp/src/services/payment_provider.hpp`
- `backend-cpp/src/controllers/portal_ctrl.hpp`, `booking_ctrl.hpp`, `auth_ctrl.hpp`
- `backend-cpp/src/middleware/admin_auth.hpp`, `backend-cpp/src/security/crypto.hpp`
- `backend-cpp/tests/test_main.cpp`, `tests/integration_e2e.py`, `tests/security_admin_tests.py`
- `frontend/src/types.ts`, `frontend/src/pages/WalletPage.tsx`, `BookRidePage.tsx`, `RidesPage.tsx`, `AdminDashboardPage.tsx`
- `netlify/functions/api.mts`, `.env.example`

---

## 3. Feature Classification Matrix

| Area / Feature | Status | Notes / Evidence |
| :--- | :--- | :--- |
| Integer Paise Schema & Non-Destructive Migration | **IMPLEMENTED & TESTED** | `database/migrations/006_wallet_paise_gateway.sql` applied on PG 18; backfills paise without destroying existing rupee columns/rows. |
| Append-Only Ledger Trigger (`wallet_transactions`) | **IMPLEMENTED & TESTED** | `prevent_settled_wallet_tx_mutation()` allows `pending -> completed/failed/cancelled` settlement and blocks mutation/deletion of settled rows. |
| Razorpay India Adapter (Order Creation + HMAC-SHA256 Verification) | **IMPLEMENTED & TESTED (SANDBOX)** | `POST /api/passenger/wallet/recharges`, `POST /api/passenger/wallet/recharges/verify`, `POST /api/payments/razorpay/webhook`, HTTP Basic Auth order call via `libcurl` (`http_client.hpp`), `CRYPTO_memcmp` verification. |
| Live Merchant Razorpay Charges | **BLOCKED (REQUIRES CREDENTIALS)** | Live `https://api.razorpay.com/v1/orders` execution & live merchant charges require real `RIDERX_RAZORPAY_KEY_ID`, `RIDERX_RAZORPAY_KEY_SECRET`, and `RIDERX_RAZORPAY_WEBHOOK_SECRET` onboarding. |
| Legacy Unverified Top-up Closure (`POST /api/passenger/wallet/topup`) | **IMPLEMENTED & TESTED** | Rejected with `403 GATEWAY_VERIFICATION_REQUIRED` on both C++ backend and Netlify serverless API. |
| Promotional Credits (Separate Bucket, Expiry, 20% Per-Ride Cap) | **IMPLEMENTED & TESTED** | `wallets.promo_balance_paise` + `promo_expires_at` + `compute_wallet_split()` tested in C++ unit tests & live E2E. |
| Ride Checkout via Rider X Wallet (`BookRidePage`, `RidesPage`, `booking_ctrl.hpp`) | **IMPLEMENTED & TESTED** | Supports pre-ride and post-ride wallet settlement under `FOR UPDATE` locks, `Idempotency-Key`, insufficient balance rejection (`400`), and promo/cash split. |
| Cancellation Refund Policy & Duplicate Refund Prevention | **IMPLEMENTED & TESTED** | `evaluate_cancellation_refund()` (100% pre-dispatch / 180s grace, 10% fee `₹25–₹50` post-accept, 0% after start) + `refunds(booking_id UNIQUE, payment_id UNIQUE)` + `409 DUPLICATE_REFUND_PREVENTED`. |
| Wallet Dashboard UI (Metrics, Add Money, Filters, TX Detail Modal) | **IMPLEMENTED & TESTED (BUILD + VITEST)** | `frontend/src/pages/WalletPage.tsx` updated with Cash/Promo cards, Added/Spent/Refunded totals, presets (`₹100`, `₹500`, `₹1,000`, `₹2,000`), category/status filters, detail modal. Built cleanly (`tsc && vite build`). |
| Admin Controls (Reconciliation, Audited Adjustments, Controlled Refunds) | **IMPLEMENTED & TESTED** | `GET /api/admin/wallet/reconcile`, `GET /api/admin/wallet/transactions`, `POST /api/admin/wallet/adjust`, `POST /api/admin/refunds/<id>` with RBAC (`payments:monitor`, `finance:sensitive`, <=300s MFA) + `admin_audit_logs` + UI in `AdminWalletPanel.tsx`. |
| Multi-node Payment Reconciliation Cron / Gateway Payout Sync | **PARTIALLY IMPLEMENTED / NOT IMPLEMENTED** | On-demand SQL ledger reconciliation (`GET /api/admin/wallet/reconcile`) is implemented and tested (`discrepancy_count: 0`); scheduled background Razorpay Settlements API sync cron is **NOT IMPLEMENTED**. |

---

## 4. Database Migrations Performed (`006_wallet_paise_gateway.sql` & `007_wallet_upi_channel.sql`)

Non-destructive reversible migrations adding:
1. `wallets`: `balance_paise BIGINT`, `promo_balance_paise BIGINT`, `promo_expires_at TIMESTAMPTZ` + safe backfill from `balance`.
2. `payments`: `amount_paise`, `cash_applied_paise`, `promo_applied_paise`, `gateway_order_id`, `gateway_payment_id`, `gateway_signature` + backfill from `amount`.
3. `wallet_recharges`: gateway recharge orders (`created | pending | paid | failed | expired | cancelled`, `gateway_order_id UNIQUE`, `idempotency_key UNIQUE`, `expires_at`, plus `007` columns `payment_channel` & `upi_id`).
4. `refunds`: refund audit table (`booking_id UNIQUE`, `payment_id UNIQUE`, `policy_applied`, `status`, `initiated_by_user_id`).
5. `wallet_transactions`: integer paise ledger fields (`amount_paise`, `balance_after_paise`, `category`, `balance_bucket`, `status`, `payment_id`, `recharge_id`, `refund_id`, `gateway_ref`, `idempotency_key UNIQUE`, `metadata_json`) + trigger `trg_wallet_tx_immutable`.

---

## 5. Tests Executed & Observed Results

1. **C++20 Unit Tests (`ctest` -> `RiderXCxxUnitTests`):**
   - **Result:** Passed (`1/1` test binary, **8/8 C++ test suites** including `test_wallet_paise_gateway_and_refunds` covering paise math, Razorpay HMAC-SHA256 payment/webhook signature verification, 20% promo credit split, expiry, and cancellation refund policy tiers).
2. **Frontend Vitest & TypeScript / Build (`frontend/` + Netlify Functions):**
   - `npx vitest run`: **3 test files passed (9 tests)** (`validation.test.ts`, `rideStatus.test.ts`, `wallet.test.ts`).
   - `npm run build` (`tsc && vite build`): **Succeeded cleanly**.
   - `npm run typecheck:functions` (`tsc --noEmit -p tsconfig.functions.json`): **Succeeded cleanly**.
3. **Live Stack Financial, Gateway, Refund & Concurrency Tests (`tests/wallet_financial_tests.py`):**
   - Tested against live PostgreSQL 18 + C++20 `riderx_server.exe` + FastAPI `ai-service`:
     - Legacy `/api/passenger/wallet/topup` blocked (`403 GATEWAY_VERIFICATION_REQUIRED`).
     - UPI ID validation (`INVALID_UPI_ID`), NPCI `upi://pay?...` intent URI generation, `/recharges/<id>/status` polling endpoint, and `sandbox-complete` server-signed verification.
     - Insufficient wallet balance booking blocked (`400`).
     - Idempotent recharge order creation & invalid signature rejection (`400`, zero credit).
     - HMAC-SHA256 payment signature verification (`200`, `150000` paise credited).
     - Duplicate Razorpay `payment.captured` webhook replay (`already_processed: true`, balance unchanged).
     - Direct webhook settlement (`50000` paise credited cleanly).
     - Ride checkout via wallet + `Idempotency-Key` duplicate protection + cancellation (`FULL_REFUND_PRE_DISPATCH`) & refund crediting.
     - **Concurrent race test:** 4 parallel recharges (`ThreadPoolExecutor`) yielding exact `240000` paise with zero lost updates.
     - Transaction filters (`failed`, `refund`, `ride_payment`).
     - Admin SQL reconciliation (`discrepancy_count == 0`), duplicate admin refund block (`409 DUPLICATE_REFUND_PREVENTED`), and audited 20% promo credit split.
4. **Live Disabled-Gateway Verification (`RIDERX_PAYMENT_MODE` unset):**
   - Verified `/api/passenger/wallet/recharges` returns **HTTP `503 GATEWAY_NOT_CONFIGURED`** when no merchant keys/webhook secrets are configured.
5. **Existing Regression Suites:**
   - `tests/integration_e2e.py`: **ALL 7 LIVE E2E INTEGRATION CHECKS PASSED** (updated Step 6 to exercise signed recharge verification instead of removed unverified top-up).
   - `tests/security_admin_tests.py`: **ALL 10 ADMIN SECURITY, RBAC, TOTP MFA & IMMUTABLE AUDIT TESTS PASSED**.
   - `ai-service` (`pytest -q`): **5 passed** (ML training, evaluation, and route prediction checks).

---

## 6. Security Issues Discovered & Resolved

1. **Unverified Client Top-up Vulnerability:** `POST /api/passenger/wallet/topup` previously credited balances on any client POST. **Resolved:** Disabled (`403 GATEWAY_VERIFICATION_REQUIRED`); all credits require HMAC-SHA256 verified Razorpay signatures/webhooks or RBAC-authenticated audited admin adjustments.
2. **Double-Spending / Duplicate Credits & Refunds:** Previously checked only in app state without DB-level uniqueness or recharge order locks. **Resolved:** Added `wallet_recharges(gateway_order_id UNIQUE, idempotency_key UNIQUE)`, `refunds(booking_id UNIQUE, payment_id UNIQUE)`, and `FOR UPDATE` row locking in PostgreSQL.
3. **Floating-Point Rounding Drift:** Monetary values were stored/computed as IEEE-754 `double`. **Resolved:** Authoritative calculations and storage migrated to `BIGINT` integer paise (`100 paise = ₹1`) with SQL ledger reconciliation.
4. **Public Demo Financial Inconsistency:** Netlify Blobs previously permitted unverified balance mutations and omitted ledger rows. **Resolved:** Disabled top-ups (`503 GATEWAY_NOT_CONFIGURED`) and aligned debit/refund ledger consistency.

---

## 7. Deployment Requirements, Environment Variables & Merchant Onboarding

Set these environment variables on the C++20 backend host (never commit secrets to Git):
- `RIDERX_PAYMENT_MODE`: `"disabled"` (default when keys absent) | `"sandbox"` (test keys/webhook) | `"live"` (production Razorpay keys)
- `RIDERX_RAZORPAY_KEY_ID`: Razorpay Merchant Key ID (`rzp_test_...` or `rzp_live_...`)
- `RIDERX_RAZORPAY_KEY_SECRET`: Razorpay Key Secret (used for Basic Auth Orders API + checkout HMAC-SHA256 verification)
- `RIDERX_RAZORPAY_WEBHOOK_SECRET`: Razorpay Webhook signing secret (`X-Razorpay-Signature` verification)
- `RIDERX_PG_DSN`: PostgreSQL 18 connection string (apply `database/migrations/006_wallet_paise_gateway.sql`)

**Manual Onboarding Still Required for Live Real-Money Payments:**
1. Register a merchant account on Razorpay India, complete KYC, and generate live/test API Key ID + Secret.
2. Configure the public webhook URL `https://<cpp-backend-host>/api/payments/razorpay/webhook` for `payment.captured`, `order.paid`, and `payment.failed` events.
3. Optionally include Razorpay Checkout (`https://checkout.razorpay.com/v1/checkout.js`) in `frontend/index.html` and set `VITE_API_URL` to the hosted C++20 backend URL when deploying for real transactions.
