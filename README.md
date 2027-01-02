# Rider X 2.0 — AI-Powered Smart Mobility Platform

Rider X 2.0 is a full-stack smart mobility and route intelligence platform combining a high-concurrency **C++20 / Crow** backend, a **PostgreSQL 18** normalized ACID database (`34` tables across migrations `001`–`009`), a **Python / FastAPI / scikit-learn** route engine backed by **OSRM road geometries**, and a responsive **React 18 + TypeScript + Tailwind + Leaflet** client.

- **Netlify Frontend Showcase:** [https://riderx-smart-mobility.netlify.app](https://riderx-smart-mobility.netlify.app) *(runs an independent TypeScript serverless API + Netlify Blobs in [`netlify/functions/api.mts`](./netlify/functions/api.mts) rather than connecting directly to C++20/PostgreSQL 18).*

---

## 1. System Architecture Diagram

```mermaid
flowchart LR
    U["Web / Mobile Client\n(React 18 + TypeScript + Leaflet + EN/HI)"]
    U -->|REST /api/*| GW["C++20 Crow API Server (:8085)\nEVP_KDF Auth + HS256 JWT + TOTP 2FA + Rate Limiter"]
    U <-->|WebSocket /ws/tracking| GW
    GW -->|libpqxx Pool\nFOR UPDATE SKIP LOCKED| PG[("PostgreSQL 18\n34 Normalized Tables (001..009)")]
    GW -->|libcurl HTTP| ML["Python FastAPI ML Engine (:8011)\nGridSearchCV GradientBoosting Pipelines"]
    ML -->|Road Network Directions| OSRM["OSRM Routing API\n(+ Labeled Offline Corridor Fallback)"]
    U -.->|Static Serverless Showcase| NF["Netlify Function (api.mts)\nNetlify Blobs (riderx-state)"]
```

---

## 2. Core Engineering Capabilities

- **Modular C++20 Backend (`backend-cpp/src/`)**:
  - Layered separation across `config/`, `security/`, `db/`, `middleware/`, `validators/`, `services/`, `repositories/`, and `controllers/`.
  - **Authentication, Email & Two-Step Verification (`auth_ctrl.hpp`, `crypto.hpp`, `totp.hpp`, `email_service.hpp`)**:
    - Password hashing via OpenSSL `EVP_KDF` **Argon2id** (with automatic PBKDF2-HMAC-SHA256 fallback on older OpenSSL builds) and transparent legacy hash upgrade on login.
    - Short-lived HS256 JWT access tokens with rotating `refresh_tokens`, token-version revocation across sessions, single-use 24h email verification links, and non-enumerating 20m single-use password reset links (`503 EMAIL_PROVIDER_UNCONFIGURED` fail-closed guard when `RIDERX_EMAIL_PROVIDER` is unset).
    - **TOTP 2FA** (`Google Authenticator` / `Microsoft Authenticator` compatible) with AES-256-GCM encrypted secrets at rest, time-step replay prevention, 8 single-use hashed recovery codes, phone + email lost-device recovery, mandatory 2FA for Admins, configurable `RIDERX_DRIVER_2FA_POLICY` (`recommended` / `required`) for Drivers, and optional 2FA for Passengers.
  - **Secure Admin Provisioning & RBAC (`admin_security_ctrl.hpp`)**:
    - Public registration strictly rejects admin roles; initial Super Admin is provisioned once via `RIDERX_ADMIN_BOOTSTRAP_SECRET`, and additional admins require cryptographically random, single-use email-bound invitations (`SUPER_ADMIN`, `OPERATIONS_ADMIN`, `SUPPORT_ADMIN`, `FINANCE_ADMIN`) backed by immutable audit logs (`admin_audit_logs`).
  - **Concurrent Dispatch Safety**: `SELECT ... FOR UPDATE SKIP LOCKED` prevents two passengers from claiming the same driver concurrently.
  - **Strict Booking Lifecycle**: `REQUESTED -> DRIVER_ASSIGNED -> ACCEPTED -> OTP_VERIFIED -> RIDE_STARTED -> RIDE_COMPLETED -> PAYMENT_COMPLETED` (plus terminal states `CANCELLED`, `REJECTED`, `EXPIRED`).
  - **OTP & Integer-Paise Wallet Hardening (`wallet_ctrl.hpp`, `wallet_ledger.hpp`, `wallet_service.hpp`)**:
    - CSPRNG 4-digit OTP generation, hashed storage (`otp_hash`), 15-minute expiry, and 5-attempt lockout.
    - New user wallets start strictly at **₹0** (`0` paise) with zero artificial welcome credits and preserve exact balances permanently across logout, login, and device switches.
    - Separate `cash` (`BIGINT` paise) and `promo` (`max 20%` per ride) buckets, Razorpay HMAC-SHA256 checkout/webhook verification (or explicitly labeled `sandbox` mode when gateway keys are unset), policy-based cancellation refunds, and immutable append-only ledger triggers.
- **Honest AI Route Intelligence (`ai-service/`)**:
  - Fetches real road-network polylines and distances via OSRM (`routing_provider.py`), falling back cleanly to labeled offline geometric approximations only when external routing is disabled or unreachable.
  - Evaluates 4 route alternatives using tuned `StandardScaler -> GradientBoostingRegressor` Pipelines (`GridSearchCV`, 80/20 holdout split) trained on calibrated NCR/NH-44 speed-flow benchmark data (explicitly labeled experimental).
  - Avoids blindly choosing shortest distance—surfaces ETA, congestion density, delay risk, and itemized fare breakdown (`base + distance + time + congestion`).
- **Accessible Bilingual Frontend Suite (`frontend/src/`)**:
  - Role-based `ProtectedRoute` guards (`passenger`, `driver`, `admin`), lazy-loaded routes, JWT auto-refresh interceptor, interactive multi-route Leaflet maps, WebSocket live tracking (clearly separating real GPS from demo simulation), Wallet & UPI Recharge Hub with monthly/yearly expense analytics, 2FA/security management pages, beginner-friendly plain-language About Us guide, and global **English | हिंदी** language toggle (`LanguageContext`) placed side-by-side with the Light/Dark theme switch.

---

## 3. Repository Layout

```text
Hunt_ride/
├── backend-cpp/                  # C++20 Crow API server, Dockerfile, and 9 CTest suites
├── ai-service/                   # Python FastAPI + OSRM routing + scikit-learn + pytest (5 tests)
├── database/
│   ├── schema.sql                # Legacy schema reference
│   ├── seed.sql                  # Legacy seed reference
│   └── migrations/               # Sequential PostgreSQL 18 migrations (001..009, 34 tables)
├── frontend/                     # React 18 + TypeScript + Vite + Tailwind + Leaflet + Vitest
├── netlify/functions/            # TypeScript serverless API + Blobs state for Netlify showcase
├── scripts/                      # DB migration runner (setup_db.ps1) & service scripts (start_all.ps1 / stop_all.ps1)
├── tests/                        # Live E2E, Wallet financial, Admin RBAC & 2FA integration suites
├── docs/API.md                   # REST & WebSocket API reference
├── ADMIN_SECURITY.md             # Super Admin bootstrap, invitations, RBAC & MFA design
├── AUTH_SECURITY_AUDIT_REPORT.md # Email verification, password reset & 2FA audit report
├── WALLET_AUDIT_REPORT.md        # Wallet paise ledger, UPI/Razorpay & reconciliation audit
├── PROJECT_AUDIT.md              # Initial full-stack security & architecture audit
├── IMPLEMENTATION_PLAN.md        # Phased Rider X 2.0 roadmap
├── docker-compose.yml            # Multi-container Postgres + FastAPI + C++20 + Nginx stack
├── netlify.toml                  # Netlify build & /api/* function rewrite configuration
└── package.json                  # Netlify workspace helpers & typecheck:functions script
```

---

## 4. Quick Start

### Option A: Docker Compose (Full Stack)

1. Copy `.env.example` to `.env` and configure secrets (`RIDERX_JWT_SECRET` >= 32 chars, `POSTGRES_PASSWORD`, and optional `RIDERX_ADMIN_BOOTSTRAP_SECRET`, `RIDERX_RAZORPAY_*`, and `RIDERX_EMAIL_*`).
2. Build and launch all 4 containers:
   ```bash
   docker compose up --build
   ```
   *(Initializes PostgreSQL 18 using migrations `001`–`009` automatically on a fresh `pgdata` volume.)*
3. Open `http://localhost:8080` (Frontend), `http://127.0.0.1:8085/api/health` (C++ API), and `http://127.0.0.1:8011/health` (FastAPI ML).

### Option B: Local Windows / MSYS2 Build

1. **PostgreSQL 18 Setup** (applies all `database/migrations/001..009*.sql`):
   ```powershell
   .\scripts\setup_db.ps1 -DbHost 127.0.0.1 -DbPort 5432 -DbName riderx_hunt -DbUser postgres
   ```
2. **Python AI Service**:
   ```powershell
   pip install -r ai-service/requirements.txt
   python ai-service/main.py
   ```
3. **C++20 Crow Server & Unit Tests** (with MSYS2 UCRT64 toolchain on `PATH`):
   ```powershell
   cmake -S backend-cpp -B backend-cpp/build -G Ninja
   cmake --build backend-cpp/build -j 4
   ctest --test-dir backend-cpp/build --output-on-failure
   .\backend-cpp\build\riderx_server.exe
   ```
4. **React Frontend**:
   ```powershell
   npm install
   npm --prefix frontend install
   npm --prefix frontend run dev
   ```
   You can also launch or stop all local services together using `.\scripts\start_all.ps1` and `.\scripts\stop_all.ps1`.

---

## 5. Automated Test Verification

- **C++20 Unit Tests (`CTest` — 9 suites in `backend-cpp/tests/test_main.cpp`)**:
  ```powershell
  ctest --test-dir backend-cpp/build --output-on-failure
  ```
- **Python ML & OSRM Tests (`pytest` — 5 tests in `ai-service/tests/test_ai_service.py`)**:
  ```powershell
  python -m pytest ai-service/tests -v
  ```
- **Frontend Tests, Production Build & Serverless Typecheck (`Vitest` — 5 files / 17 tests)**:
  ```powershell
  npm --prefix frontend test
  npm --prefix frontend run build
  npm run typecheck:functions
  ```
- **Live End-to-End Suites (`C++ <-> PostgreSQL 18 <-> FastAPI`)**:
  ```powershell
  python tests/integration_e2e.py
  python tests/wallet_financial_tests.py
  python tests/auth_2fa_comprehensive_tests.py
  python tests/security_admin_tests.py   # expects a fresh DB without an existing Super Admin
  ```

---

## 6. Documentation & Security Reports

- [API Specification (`docs/API.md`)](./docs/API.md)
- [Admin Provisioning, RBAC & MFA (`ADMIN_SECURITY.md`)](./ADMIN_SECURITY.md)
- [Auth, Email & 2FA Audit (`AUTH_SECURITY_AUDIT_REPORT.md`)](./AUTH_SECURITY_AUDIT_REPORT.md)
- [Wallet, UPI & Financial Reconciliation Audit (`WALLET_AUDIT_REPORT.md`)](./WALLET_AUDIT_REPORT.md)
- [Initial Project Audit (`PROJECT_AUDIT.md`)](./PROJECT_AUDIT.md)
- [Implementation Plan (`IMPLEMENTATION_PLAN.md`)](./IMPLEMENTATION_PLAN.md)
