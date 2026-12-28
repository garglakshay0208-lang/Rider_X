# Rider X — Financial Security Threat Model

**Scope:** Authentication, Persistent Digital Wallet, UPI/Razorpay Recharge Pipeline, Atomic Ride Checkout, Cancellation Refunds, Promotional Credits, Withdrawal Assessment, and Admin Finance Controls (`backend-cpp/src/`, `database/migrations/`, `frontend/src/`).

---

## 1. Trust Boundaries & Security Assets

| Asset | Authoritative Owner | Storage / Integrity Control |
| :--- | :--- | :--- |
| Passenger Cash & Promo Balances | C++20 Backend + PostgreSQL 18 | `wallets(balance_paise BIGINT, promo_balance_paise BIGINT)` + row lock `FOR UPDATE` |
| Immutable Financial Ledger | PostgreSQL 18 | `wallet_transactions` protected by `trg_wallet_tx_immutable` trigger |
| Recharge Orders & Webhook State | C++20 Backend + PostgreSQL 18 | `wallet_recharges(gateway_order_id UNIQUE, idempotency_key UNIQUE)` |
| Ride Fare & Settlement | C++20 Backend (`fare_calculator.hpp`, `payment_checkout.hpp`) | Server-recomputed authoritative fare, never client-supplied |
| Authentication & Admin Privilege | `auth_ctrl.hpp`, `crypto.hpp`, `admin_auth.hpp` | Argon2id password hashes, HS256 JWT + SHA-256 refresh tokens, AES-GCM encrypted TOTP MFA secrets |

---

## 2. STRIDE / OWASP Financial Threat Matrix & Mitigations

| ID | Threat Scenario | Attack Vector | Implemented Mitigation | Verification Proof |
| :--- | :--- | :--- | :--- | :--- |
| **T-01** | Fabricated Balance Credit / Unverified UPI Claim | Calling legacy top-up or trusting client callback (`outcome=paid`) without gateway proof | Legacy `POST /api/passenger/wallet/topup` returns `403 GATEWAY_VERIFICATION_REQUIRED`. Real/sandbox settlement requires HMAC-SHA256 verification via `verify_razorpay_payment_signature()` / `verify_razorpay_webhook_signature()` with `CRYPTO_memcmp`. | `[PASS 10]`, `wallet_financial_tests.py` |
| **T-02** | Webhook Forgery, Replay, or Amount Tampering | Replaying `payment.captured`, modifying `amount` from 50000 to 500000, or changing `currency` | Signature verified on raw body (`X-Razorpay-Signature`); `wallet_recharges` locked `FOR UPDATE`; `amount_paise` and `currency` compared against stored order; already-`paid` orders short-circuit (`already_processed: true`). | `[PASS 11]`, `[PASS 12]` |
| **T-03** | Double-Spending & Concurrent Checkout Race | Sending simultaneous `POST /api/wallet/pay` or recharge requests to drain/inflate balance | Every wallet balance mutation runs inside a PostgreSQL transaction locking `wallets` (`FOR UPDATE OF w`) and `bookings` (`FOR UPDATE`); optional `Idempotency-Key` UNIQUE constraints reject duplicate settlements (`409`). | `[PASS 15]`, `[PASS 24]` |
| **T-04** | Insecure Direct Object Reference (IDOR) | Passenger B querying Passenger A's wallet TX, receipt, recharge status, or paying A's ride | Every query checks `owner_user_id == claims->user_id` (or admin override where authorized) before returning `403 Forbidden`. JWT `sub` alone determines wallet `user_id`. | `[PASS 22]` |
| **T-05** | Client-Side Price, Fare, or Promo Tampering | Submitting `amount: 1`, `wallet_balance: 99999`, or stacking 100% promo credit on registration/checkout | `/api/auth/register` always creates wallet with `0` paise; `/api/wallet/pay` reads `bookings.final_fare` from DB; promo offset strictly capped in C++ (`compute_wallet_split()` max 20%). | `[PASS 01]`, `[PASS 23]`, `[PASS 26]` |
| **T-06** | Duplicate Refunds / Refund Status Spoofing | Issuing multiple refunds for one booking or converting an external UPI refund into wallet cash | `refunds` enforces `UNIQUE (booking_id)` & `UNIQUE (payment_id)` (`409 DUPLICATE_REFUND_PREVENTED`). External `upi`/`card_gateway` cancellations stay `PROCESSING` on external route without crediting Rider X Wallet cash. | `[PASS 16]`, `[PASS 17]` |
| **T-07** | Admin Privilege Escalation or Unaudited Balance Edits | Passenger creating admin account, calling `/api/admin/wallet/*`, or modifying balance without reason | Public `/register` blocks `admin` (`403`); `authorize_admin()` enforces RBAC permissions (`payments:monitor`, `finance:sensitive`) + MFA within `300s` + mandatory >=5 char reason written to immutable `admin_audit_logs`. | `security_admin_tests.py`, `[PASS 25]` |
| **T-08** | Database Crash / Mid-Transaction Partial Write | Constraint failure or connection drop after wallet update before ledger insert | `pqxx::work` atomic transactions automatically `ROLLBACK` on exception/uncommitted exit; SQL constraint failure test leaves `balance_paise` and `wallet_transactions` unchanged. | `[PASS 27]` |
| **T-09** | API Abuse / Brute-Force Payment Probing | High-frequency recharge order spam, payment brute-force, or promo code guessing | In-memory sliding-window `RateLimiter` enforces `deposit_ord` (`15/60s`), `pay` (`25/60s`), and `promo_claim` (`10/60s`), returning `429`. | `test_rate_limiter` in C++ unit suite |
| **T-10** | Unauthorized Cash-Out / RBI PPI Compliance Breach | Exposing arbitrary wallet withdrawal endpoint without RazorpayX / KYC approval | `/api/wallet/withdrawals` disabled by default (`RIDERX_WITHDRAWALS_ENABLED=false`) returning `403 WITHDRAWALS_DISABLED_REGULATORY`. | `[PASS 26]` |
