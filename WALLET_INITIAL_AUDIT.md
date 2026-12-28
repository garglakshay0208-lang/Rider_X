# Rider X — Initial Wallet, UPI & Expense Architecture Audit (Phase 1)

**Audit Scope:** Full inspection of frontend (`frontend/src/`), C++20 Crow backend (`backend-cpp/src/`), PostgreSQL 18 migrations (`database/migrations/`), Netlify serverless API (`netlify/functions/api.mts`), and tests (`tests/`).

---

## 1. Existing Architecture Overview

| Layer | Technology | Current Financial Responsibilities |
| :--- | :--- | :--- |
| **Authoritative Backend** | C++20 + Crow + OpenSSL + libpqxx + libcurl (`backend-cpp/src/`) | Auth (`/api/auth/*`), Wallet & UPI orders (`controllers/wallet_ctrl.hpp`), Paise Ledger (`services/wallet_ledger.hpp`), Ride Payments & Cancels (`booking_ctrl.hpp`), Admin RBAC & TOTP MFA (`middleware/admin_auth.hpp`). |
| **Authoritative Database** | PostgreSQL 18 (`database/migrations/001`–`007`) | Normalized tables `users`, `passengers`, `wallets`, `wallet_transactions`, `wallet_recharges`, `payments`, `refunds`, `bookings`, `admin_audit_logs`, with integer-paise columns added in migration `006` and UPI fields in `007`. |
| **Frontend UI** | React 18 + TypeScript + Vite + Tailwind CSS | Auth & token session persistence (`AuthContext.tsx`), Wallet & UPI page (`WalletPage.tsx`), Ride Checkout (`BookRidePage.tsx`, `RidesPage.tsx`), Expense Analytics (`AnalyticsPage.tsx`), Admin Panel (`AdminDashboardPage.tsx`, `AdminWalletPanel.tsx`). |
| **Public Static Deployment API** | Netlify Functions + Netlify Blobs (`netlify/functions/api.mts`) | Serves the live public URL (`https://riderx-smart-mobility.netlify.app`) using a single JSON document (`DbState`) in Blobs when `VITE_API_URL=/api`. |

---

## 2. Critical & High Findings Discovered in Existing Implementation

### Critical Finding 1 — Non-Zero Registration Credit & Paise/Rupee Column Drift (`auth_ctrl.hpp`)
* **Location:** `backend-cpp/src/controllers/auth_ctrl.hpp` (lines 170–175)
* **Issue:** `POST /api/auth/register` executed:
  `INSERT INTO wallets (user_id, balance) VALUES ($1, 2000.00)`
  without initializing `balance_paise`!
* **Impact:**
  1. New passengers received a fabricated **₹2,000.00** rupee balance instead of **₹0**.
  2. `balance` equalled `2000.00` while `balance_paise` remained `0`, causing immediate wallet-to-ledger reconciliation drift (`wallet_balance_paise` vs `balance`).
  3. `fetch_user_profile_json()` read `w.balance` (`2000.00`) while `/api/passenger/wallet` read `w.balance_paise` (`0`)!

### Critical Finding 2 — Non-Zero Demo Initialization & Separate Store on Netlify (`netlify/functions/api.mts`)
* **Location:** `netlify/functions/api.mts` (line 1076)
* **Issue:** `POST /auth/register` initialized every new Netlify user with `wallet_balance: 2500` rather than `₹0`. In addition, Netlify Blobs maintains an isolated JSON document separate from PostgreSQL 18 when `VITE_API_URL=/api`.
* **Resolution Strategy:** Keep **C++20 + PostgreSQL 18** as the **sole authoritative wallet backend**. Update Netlify registration to initialize **`wallet_balance: 0`** safely, keep all Netlify Blobs wallet operations clearly aligned as static preview parity, and configure `VITE_API_URL` to target the hosted C++20 API for authoritative production deployments.

### High Finding 3 — Incomplete Refunds Lifecycle & Payment Method Distinction (Section 7)
* **Location:** `database/migrations/006_wallet_paise_gateway.sql` & `backend-cpp/src/controllers/booking_ctrl.hpp`
* **Issue:** `refunds.status` only permitted `'pending' | 'completed' | 'failed'` instead of `'PENDING' | 'PROCESSING' | 'SUCCESSFUL' | 'FAILED'` (mapped cleanly), and did not distinguish Wallet-paid refunds vs external Razorpay/UPI refunds (`refund_route`, `gateway_refund_id`) or emit notifications cleanly on refund completion.

### High Finding 4 — Missing Monthly / Yearly Travel Expense Tracker & Downloadable Reports (Section 8)
* **Location:** `backend-cpp/src/controllers/portal_ctrl.hpp` (`GET /api/analytics/expenses`) & `frontend/src/pages/AnalyticsPage.tsx`
* **Issue:** Existing expense analytics lacks:
  - Month & Year selectors (`?year=&month=`) and two-month comparison (`?compare_year=&compare_month=`)
  - Net spend (`gross ride payments - refunds`), weekly breakdown (`Weeks 1..5`), daily spend history, and payment method split
  - IST / timezone-consistent month boundaries over **settled `payments` and `refunds` rows only**
  - Downloadable CSV statements and printable/PDF monthly expense & individual transaction receipts (`GET /api/wallet/reports/monthly`, `GET /api/wallet/transactions/:id/receipt`).

### Medium Finding 5 — Missing Route Aliases, Pagination, Promo Campaigns & Withdrawal Assessment (Sections 9, 12, 13, 15)
* **Issues:**
  - `/api/wallet*` standard endpoints (`GET /api/wallet`, `GET /api/wallet/balance`, `POST /api/wallet/deposit/create-order`, `POST /api/wallet/deposit/verify`, `POST /api/webhooks/payment`, `POST /api/wallet/pay`, `GET /api/wallet/transactions`, `GET /api/wallet/transactions/:id`, `GET /api/wallet/analytics/monthly`, `GET /api/wallet/analytics/yearly`, `GET /api/wallet/reports/monthly`) are not all exposed yet alongside `/api/passenger/wallet*`.
  - Transaction history lacks true pagination (`page`, `limit`, `total`) and explicit `deposit` / `withdrawal` filter categories and `payment_method` / `passenger_id` metadata.
  - Promotional credits lack `promo_campaigns` + unique per-user `promo_redemptions` campaign management.
  - Customer wallet withdrawals lack an explicit regulatory/provider assessment table (`withdrawal_requests`) and disabled-by-default compliance guard (Razorpay Standard Checkout does not support bank/UPI payouts).

### Medium Finding 6 — Insufficient Shortfall Guidance in Ride Checkout & Rate Limiting on Financial Endpoints
* **Locations:** `frontend/src/pages/BookRidePage.tsx`, `frontend/src/pages/RidesPage.tsx`, `backend-cpp/src/controllers/wallet_ctrl.hpp`
* **Issue:** Ride checkout does not display the exact shortfall INR amount or a quick Add Money link when wallet balance is low; `wallet_ctrl.hpp` deposit/pay routes lack explicit per-user rate limiting.

---

## 3. Existing Authentication & Security Baseline Verified
* **Password Hashing:** Argon2id implemented cleanly in `backend-cpp/src/security/crypto.hpp` with constant-time verification and automatic rehash upgrade on login (`auth_ctrl.hpp`).
* **Sessions:** Short-lived HS256 JWT + rotating `refresh_tokens` (`SHA-256` hashed in PostgreSQL).
* **Persistence:** `AuthContext.tsx` persists tokens in `localStorage` and calls `GET /api/auth/me` on mount to refresh `user` state from the backend rather than trusting static `localStorage` balances.
