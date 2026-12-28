# Rider X — Financial Security Audit Report

**Audit Target:** Persistent Wallet, UPI Deposits, Ride Checkout, Refunds, Promo Credits, Monthly Tracker, and Admin Finance Controls  
**Architecture:** C++20 (`backend-cpp/src/`) + PostgreSQL 18 (`database/migrations/`) + React 18 (`frontend/src/`) + Netlify Parity (`netlify/functions/api.mts`)  

---

## 1. Security Controls Verified in Code & Live Tests

1. **Password Hashing & Token Lifecycle (`backend-cpp/src/security/crypto.hpp`, `controllers/auth_ctrl.hpp`):**
   - Verified Argon2id (`$argon2id$`) hashing via OpenSSL with constant-time comparison (`CRYPTO_memcmp`), automatic legacy upgrade on login, HS256 JWT signing (`RIDERX_JWT_SECRET`), and rotating SHA-256 `refresh_tokens` revoked cleanly on `/api/auth/logout`.
   - Fixed pre-audit registration defect where `POST /api/auth/register` created `balance = 2000.00` without `balance_paise`; fixed both C++ (`0.00, 0, 0`) and Netlify (`wallet_balance: 0`).

2. **Authoritative Server-Side Pricing & Ledger Atomicity (`wallet_ledger.hpp`, `payment_checkout.hpp`):**
   - Integer paise (`BIGINT`) stored across `wallets`, `wallet_transactions`, `payments`, `wallet_recharges`, `refunds`, and `promo_campaigns`.
   - Row-level locking (`SELECT ... FOR UPDATE OF w` and `SELECT ... FOR UPDATE` on `bookings` & `wallet_recharges`) prevents double-spending and recharge double-credits under concurrency.
   - `wallet_transactions` trigger `trg_wallet_tx_immutable` blocks editing or deleting settled ledger rows (`completed`, `failed`, `cancelled`).

3. **Gateway Cryptography & Webhook Hardening (`wallet_service.hpp`, `wallet_ctrl.hpp`):**
   - Constant-time HMAC-SHA256 verification checks `${order_id}|${payment_id}` for Razorpay verify callbacks and full raw request JSON for `/api/webhooks/payment` & `/api/payments/razorpay/webhook`.
   - Rejects amount mismatch (`amount_paise != stored`), currency mismatch, expired orders, wrong passenger ownership (`403`), and bad signatures (`400 INVALID_PAYMENT_SIGNATURE`).

4. **Parameterized SQL & Input Validation (`validators.hpp`, `wallet_ctrl.hpp`):**
   - All `pqxx::work::exec` calls use positional `$1, $2, ...` bound parameters (`pqxx::params{...}`), preventing SQL injection.
   - UPI VPAs validated with strict regex (`is_valid_upi`), min/max recharge bounds enforced (`₹1`–`₹50,000`), and negative/NaN client inputs rejected.

5. **RBAC, Recent MFA & Audit Logging (`admin_auth.hpp`):**
   - Sensitive wallet adjustments (`POST /api/admin/wallet/adjust`), promo campaign creation (`POST /api/admin/promos`), and manual refund overrides (`POST /api/admin/refunds/<id>`) require `finance:sensitive` permission + verified TOTP MFA within `300s` + >=5 char audit reason persisted to immutable `admin_audit_logs`.

6. **Secret & Environment Hygiene (`.env.example`, `env.hpp`):**
   - `production` mode throws startup fatal errors if `RIDERX_PG_DSN` is missing or `RIDERX_JWT_SECRET` < 32 chars.
   - Neither `RIDERX_RAZORPAY_KEY_SECRET` nor `RIDERX_RAZORPAY_WEBHOOK_SECRET` is returned to any frontend endpoint.

---

## 2. Vulnerabilities Identified During Audit & Resolved

| Severity | Finding | Resolution Applied | Status |
| :--- | :--- | :--- | :--- |
| **CRITICAL** | New registrations received ₹2,000 (`auth_ctrl.hpp`) & ₹2,500 (`api.mts`) with `balance`/`balance_paise` drift. | Initialized `0.00, 0, 0` cleanly on both stacks; updated `fetch_user_profile_json()` to read `balance_paise`. | **RESOLVED & TESTED** |
| **HIGH** | External UPI ride cancellations could lack explicit external route separation from cash wallet credits. | `booking_ctrl.hpp` + migration `008` split `refund_route = 'wallet' ('SUCCESSFUL')` vs `external_gateway ('PROCESSING')` so external UPI payments do not mint wallet cash. | **RESOLVED & TESTED** |
| **HIGH** | Unrate-limited deposit order creation & ride checkout endpoints on wallet controller. | Added sliding-window `RateLimiter` (`15/60s` deposit, `25/60s` wallet pay, `10/60s` promo claim). | **RESOLVED & TESTED** |
| **MEDIUM** | Insufficient shortfall feedback returned generic string error without structured paise gap. | `execute_booking_payment()` returns `code: INSUFFICIENT_WALLET_BALANCE`, `shortfall_paise`, `shortfall_inr`. | **RESOLVED & TESTED** |

---

## 3. Remaining Security Considerations & Operational Limitations

1. **In-Memory Rate Limiter Scope:** `RateLimiter` in `rate_limiter.hpp` is process-local. If deployed behind multiple horizontal C++ replicas behind a load balancer, pair with Redis rate-limiting or API-gateway WAF throttling.
2. **Netlify Serverless Concurrency Isolation:** `netlify/functions/api.mts` uses optimistic Blob updates suited for static demo previews (`https://riderx-smart-mobility.netlify.app`), whereas PostgreSQL 18 `FOR UPDATE` row locks provide true serializable concurrency for real financial deployments. Point `VITE_API_URL` at the C++20 API for production.
3. **Live Gateway Onboarding Required:** Without merchant-issued Razorpay India keys (`RIDERX_RAZORPAY_KEY_ID`, `RIDERX_RAZORPAY_KEY_SECRET`, `RIDERX_RAZORPAY_WEBHOOK_SECRET`), live real-money bank/UPI transfers remain **BLOCKED**.
4. **Scheduled Gateway Reconciliation Cron:** Admin on-demand reconciliation (`GET /api/admin/wallet/reconcile`) passes cleanly (`discrepancy_count == 0`); a scheduled periodic sync against Razorpay Settlements REST API is **NOT IMPLEMENTED**.
