# Rider X 2.0 — AI-Powered Smart Mobility Platform

Rider X 2.0 is a full-stack smart mobility and route intelligence platform combining a high-concurrency **C++20 / Crow** backend, **PostgreSQL 18** normalized ACID ledger, **Python / FastAPI / scikit-learn** ML route engine backed by **OSRM road geometries**, and a responsive **React 18 + TypeScript + Tailwind + Leaflet** client.

Live Frontend Showcase (Netlify): [https://riderx-smart-mobility.netlify.app](https://riderx-smart-mobility.netlify.app)

---

## 1. System Architecture Diagram

```mermaid
flowchart LR
    U["Web / Mobile Client\n(React 18 + TypeScript + Leaflet)"]
    U -->|HTTPS REST /api/*| GW["C++20 Crow API Server (:8085)\nArgon2id + HS256 JWT + Rate Limiter"]
    U <-->|WebSocket /ws/tracking| GW
    GW -->|libpqxx Pool\nFOR UPDATE SKIP LOCKED| PG[("PostgreSQL 18\n20 Normalized Tables")]
    GW -->|libcurl HTTP| ML["Python FastAPI ML Engine (:8011)\nGridSearchCV GradientBoosting Pipelines"]
    ML -->|Road Network Directions| OSRM["OSRM Routing API\n(+ Offline Corridor Fallback)"]
```

---

## 2. Core Engineering Capabilities

- **Modular C++20 Backend (`backend-cpp/src/`)**:
  - Clean separation across `config/`, `security/`, `db/`, `middleware/`, `validators/`, `services/`, `repositories/`, and `controllers/`.
  - **Argon2id** password hashing via OpenSSL 4.x `EVP_KDF` with constant-time verification and legacy auto-upgrade on login.
  - **Concurrent Dispatch Safety**: `SELECT ... FOR UPDATE SKIP LOCKED` prevents two passengers from booking the same driver simultaneously.
  - **Strict Booking Lifecycle**: `REQUESTED -> DRIVER_ASSIGNED -> ACCEPTED -> OTP_VERIFIED -> RIDE_STARTED -> RIDE_COMPLETED -> PAYMENT_COMPLETED` (plus `CANCELLED`, `REJECTED`, `EXPIRED`).
  - **OTP & Payment Hardening**: Backend CSPRNG OTP generation, hashed storage (`otp_hash`), 15-minute expiry, 5-attempt cap, rate limiting, `Idempotency-Key` payment deduplication, and HMAC-SHA256 webhook verification.
- **Honest AI Route Intelligence (`ai-service/`)**:
  - Fetches real road-network polylines and distances via OSRM (`routing_provider.py`), falling back cleanly to labeled offline geometric approximations only when external network routing is disabled or unreachable.
  - Evaluates 4 route alternatives using tuned `StandardScaler -> GradientBoostingRegressor` Pipelines (`GridSearchCV`, 80/20 holdout split) calibrated against synthetic NCR/NH-44 speed-flow telemetry (explicitly labeled experimental).
  - Never defaults blindly to shortest distance—explains ETA, congestion density, delay risk, and itemized fare breakdown.
- **Frontend Portal Suite (`frontend/src/`)**:
  - Role-based `ProtectedRoute` guards (`passenger`, `driver`, `admin`) with lazy-loaded code-splitting, JWT auto-refresh interceptor, interactive multi-route Leaflet maps, WebSocket live tracking consumer (distinguishing real GPS from Demo simulation), Wallet & Complaints Hub, Driver GPS & KYC portal, and Admin Vehicle Pricing & Dispute resolution panels.

---

## 3. Repository Layout

```text
Hunt_ride/
├── backend-cpp/          # C++20 modular Crow backend + CTest unit tests + Dockerfile
├── ai-service/           # Python FastAPI + OSRM routing + scikit-learn Pipelines + pytest
├── database/migrations/  # Normalized PostgreSQL 18 schema & seed SQL (001..004)
├── frontend/             # React 18 + Vite + Tailwind + Leaflet + Vitest
├── netlify/functions/    # Serverless API mirror for static Netlify showcase deployment
├── scripts/              # PostgreSQL migration runner (setup_db.ps1) & service launchers
├── tests/                # Live E2E integration tests across C++ <-> PostgreSQL <-> FastAPI
├── docs/API.md           # Full REST & WebSocket API specification
├── docker-compose.yml    # Full multi-container orchestration stack
├── PROJECT_AUDIT.md      # Initial full-stack security & architecture audit
└── IMPLEMENTATION_PLAN.md
```

---

## 4. Quick Start

### Option A: Docker Compose (Recommended Full Stack)

1. Copy `.env.example` to `.env` and set `RIDERX_JWT_SECRET` (>= 32 chars) and `POSTGRES_PASSWORD`.
2. Start all services cleanly:
   ```bash
   docker compose up --build
   ```
3. Open `http://localhost:8080` (Frontend), `http://127.0.0.1:8085/api/health` (C++ API), and `http://127.0.0.1:8011/health` (FastAPI ML).

### Option B: Local Windows / MSYS2 Build

1. **PostgreSQL 18 Setup**:
   ```powershell
   .\scripts\setup_db.ps1 -DbHost 127.0.0.1 -DbPort 5432 -DbName riderx_hunt -DbUser postgres
   ```
2. **Python AI Service**:
   ```powershell
   pip install -r ai-service/requirements.txt
   python ai-service/main.py
   ```
3. **C++20 Crow Server & Unit Tests**:
   ```powershell
   cmake -S backend-cpp -B backend-cpp/build
   cmake --build backend-cpp/build -j 4
   ctest --test-dir backend-cpp/build --output-on-failure
   .\backend-cpp\build\riderx_server.exe
   ```
4. **React Frontend**:
   ```powershell
   npm --prefix frontend install
   npm --prefix frontend run dev
   ```

---

## 5. Automated Test Verification

- **C++20 Unit Tests (`CTest`)**: `ctest --test-dir backend-cpp/build --output-on-failure` (Argon2id, HS256 JWT, OTP CSPRNG hashing, rate limiter, validators, authoritative fare math)
- **Python ML & OSRM Tests (`pytest`)**: `python -m pytest ai-service/tests -v`
- **Frontend Tests & Build (`Vitest` + `Vite`)**: `npm --prefix frontend test && npm --prefix frontend run build`
- **Live E2E Integration (`C++ <-> PostgreSQL <-> FastAPI`)**: `python tests/integration_e2e.py`

See [docs/API.md](./docs/API.md) for full endpoint documentation, [ADMIN_SECURITY.md](./ADMIN_SECURITY.md) for admin RBAC, invitation, TOTP MFA & bootstrap security, and [PROJECT_AUDIT.md](./PROJECT_AUDIT.md) for architecture & security findings.
