 # Rider X 2.0 — Implementation Plan

This plan addresses every finding in [PROJECT_AUDIT.md](./PROJECT_AUDIT.md) in clean, verifiable phases without breaking working functionality.

> **Approval Checkpoint:** Per Section 2 & Section 13 of the specification, **Phase 1 (Destructive/Normalized Database Migration)** and **Deployment Architecture Alignment** should be reviewed and approved before executing code rewrites.

---

## 1. Architecture Overview (Target State)

```text
                       +-------------------------------------+
                       |  React 18 + TS + Tailwind (Vite)    |
                       |  Netlify Static Host / Nginx        |
                       |  HTTP (Axios) + WS (Live Tracking)  |
                       +------------------+------------------+
                                          | HTTPS / WSS
                       +------------------v------------------+
                       |      C++20 Crow API Gateway (:8085) |
                       |  - Controllers / Routes / WS        |
                       |  - Auth Middleware (Argon2id/JWT)   |
                       |  - Rate Limiter & Strict CORS       |
                       |  - Validation & Error Middleware    |
                       |  - Services & Repositories          |
                       +--------+-------------------+--------+
                                |                   |
              libpqxx Pool      |                   | libcurl + Circuit Breaker
     +--------------------------v---+     +---------v----------------------+
     |      PostgreSQL 18 (:5432)   |     |  Python FastAPI ML (:8011)     |
     |  15 Normalized Tables        |     |  - Real Road Graph (OSRM API   |
     |  Transactions + Row Locks    |     |    with road-graph fallback)   |
     |  Versioned SQL Migrations    |     |  - Tuned GBR ETA & Suitability |
     +------------------------------+     |  - MAE / RMSE / R2 Metrics     |
                                          +--------------------------------+
```

### Netlify + C++/Python Hosting Strategy (Section 12)
- Keep the **Netlify frontend** working at `https://riderx-smart-mobility.netlify.app` cleanly via `VITE_API_URL` and `VITE_WS_URL` pointing to the hosted C++20 Crow API container (Railway / Render / Fly.io / VPS via Docker Compose), while optionally keeping demo fallback clearly isolated and flagged (`DEMO_MODE=true`) when no C++ backend URL is configured.
- Provide `docker-compose.yml` + individual Dockerfiles (`backend-cpp/Dockerfile`, `ai-service/Dockerfile`, `frontend/Dockerfile`) for single-command production orchestration with PostgreSQL 18 health checks.

---

## 2. Phased Implementation Roadmap

### Phase 1: Normalized Database Schema & Migrations (Requires Approval)
**Goal:** Normalize PostgreSQL 18 cleanly to 15 tables with foreign keys, constraints, indexes, and idempotent migration tracking.
- Create `database/migrations/`:
  - `001_normalized_core.sql`: `users`, `passengers`, `drivers`, `vehicles` (replacing `vehicle_categories` cleanly or keeping compatibility view), `driver_documents`, `driver_locations`.
  - `002_bookings_and_lifecycle.sql`: `bookings`, `booking_status_history`, `route_options`, `payments` (with `idempotency_key`, `provider`, `provider_ref`, `webhook_verified`), `wallets`, `wallet_transactions`, `ratings`, `complaints`, `notifications`.
  - `003_security_otp_refresh.sql`: `refresh_tokens`, hashed `otp_hash`, `otp_expires_at`, `otp_attempts`, hashed `password_resets.code_hash`, and `waived` payment state alignment.
- Migrate all booking status constraints to canonical states:
  `REQUESTED -> DRIVER_ASSIGNED -> ACCEPTED -> OTP_VERIFIED -> RIDE_STARTED -> RIDE_COMPLETED -> PAYMENT_COMPLETED` + terminal states `CANCELLED`, `REJECTED`, `EXPIRED`.
- **Gate:** Apply migrations cleanly to local PostgreSQL (`riderx_hunt_v2` or clean re-init with approval) and verify all FK constraints, triggers, and seed integrity.

### Phase 2: Modular C++20 Backend & Security Hardening (`backend-cpp/`)
**Goal:** Split the 1,614-line `main.cpp` into modular layers and fix all Critical security gaps.
- Directory layout under `backend-cpp/src/`:
  - `config/` (`env.hpp` — fail-fast on missing `RIDERX_JWT_SECRET` / `RIDERX_PG_DSN` in production mode; no hardcoded production secrets).
  - `security/` (`password.hpp` using **Argon2id** via `libargon2` or OpenSSL PBKDF2-HMAC-SHA256 fallback if `libargon2` missing on MSYS2—let's check MSYS2 package availability for `argon2` / `bcrypt`; `jwt.hpp` with constant-time HMAC comparison, short-lived Access JWT + opaque DB-backed Refresh Tokens + `/logout`; `rate_limiter.hpp` token-bucket limiter per IP/route; `otp.hpp` CSPRNG OTP generation + SHA-256 salted hash storage).
  - `middleware/` (`cors.hpp` allowlist via `RIDERX_ALLOWED_ORIGINS`; `auth_middleware.hpp` role RBAC & resource ownership checks; `error_handler.hpp` structured logging without leaking SQL details).
  - `db/` (`pool.hpp` thread-safe `libpqxx` connection pool with RAII checkout).
  - `models/` & `validators/` (`validators.hpp` coordinate bounds, email/phone/UPI/role checks, strict JSON schema validation).
  - `repositories/` (`user_repo`, `booking_repo`, `driver_repo`, `wallet_repo`, `payment_repo`, `complaint_repo`, `notification_repo`).
  - `services/` (`auth_service`, `booking_service` with `SELECT ... FOR UPDATE SKIP LOCKED` concurrency lock & server-side fare recomputation, `payment_service` with `PaymentProvider` abstraction (`CashProvider`, `WebhookGatewayProvider` stub gated by env config + idempotency key), `notification_service`).
  - `controllers/` (`auth_ctrl`, `passenger_ctrl`, `driver_ctrl`, `booking_ctrl`, `payment_ctrl`, `admin_ctrl`, `ws_tracking_ctrl` using Crow `CROW_WEBSOCKET_ROUTE` for authenticated live driver GPS streaming).
- **Gate:** Compile with CMake + GCC/MinGW C++20 (`-Wall -Wextra -Werror`) and run C++ unit & concurrency API tests.

### Phase 3: Real Road Routing & Tuned ML Pipeline (`ai-service/`)
**Goal:** Eliminate synthetic sine-wave polylines and unvalidated synthetic metrics; integrate genuine road routing and ML evaluation.
- **Road Routing Provider (`routing_provider.py`):**
  - Integrate **OSRM public/self-hosted road API** (`router.project-osrm.org/route/v1/driving/...?alternatives=true&overview=full&geometries=geojson&steps=true`) or **OpenRouteService** (when `ORS_API_KEY` is provided) to fetch **real multi-turn road geometries, real step distances, and road types**.
  - Explicitly handle road-network fallback cleanly and label road vs experimental traffic estimates transparently.
- **ML Pipeline (`model_trainer.py` & `route_engine.py`):**
  - Split into dedicated `eta_model` (`GradientBoostingRegressor` with `GridSearchCV` tuning) and `suitability_model`, wrapped in `scikit-learn` `Pipeline` (`ColumnTransformer` + `StandardScaler`), trained on documented synthetic/benchmark corridor telemetry explicitly labeled as *Experimental Simulated Traffic Benchmark* (zero claims of proprietary live sensors).
  - Add dataset validation (`pandera`/schema assertions), leakage checks, cross-validation, MAE, RMSE, and R² logging saved cleanly to `model_metadata.json`.
  - Composite scoring (`composite_rank`) weights predicted ETA, traffic delay, fare, and reliability—never defaulting purely to shortest distance or raw tree output.
- **Gate:** Run `pytest` on training, schema validation, prediction, invalid coordinates/vehicle groups, and OSRM parser tests.

### Phase 4: Frontend Portal Upgrades & Live WebSocket Tracking (`frontend/`)
**Goal:** Strengthen Passenger, Driver, and Admin portals, enforce role-based routes, add lazy code splitting, and connect WebSockets.
- **Shared Auth & Security (`App.tsx`, `AuthContext.tsx`):**
  - Add `role` guard in `ProtectedRoute` (`allowedRoles`), automatic refresh-token flow, logout token invalidation, and clean dark/navy + yellow accent consistency.
- **Passenger Features:**
  - Dedicated **Wallet & Transactions** view (`WalletPage.tsx` or tab) synced with `wallets` + `wallet_transactions`.
  - **Profile, Password & Notification Center** (`Notifications` drawer + `ProfilePage`).
  - **Complaint Filing** integrated with bookings (`Support / Report Issue`).
  - Real-time **WebSocket subscriber** in `RidesPage.tsx` & `RideMap.tsx` clearly distinguishing **Live Driver WS Telemetry** vs **Demo Mode Simulation** (no simulated GPS in production mode).
- **Driver Console (`DriverDashboardPage.tsx`):**
  - Authenticated **Driver GPS Emitter** (browser Geolocation API or labeled Demo Driver GPS test toggle).
  - **Document/KYC submission & re-upload** form, live **Earnings & Wallet payouts**, and **Passenger Ratings feed**.
- **Admin Command Center (`AdminDashboardPage.tsx`):**
  - Full **Vehicle Category Management** (create/edit base & per-km rates), **Complaint Resolution**, **Passenger/Driver suspension**, and **Platform Revenue/Trip Analytics**.
- **Gate:** Run Vitest component & validation tests + `tsc && vite build` (also splitting large routes with `React.lazy` to eliminate the >500 KB bundle warning).

### Phase 5: Integration Testing, API Docs & Deployment Packaging
**Goal:** End-to-end verification and production-ready deliverables.
- **Tests:**
  - `tests/ml/` (`pytest`): trainer, predictor, error bounds, OSRM parser.
  - `backend-cpp/tests/`: CTest/Catch2 unit tests (Argon2id/JWT, fare computation, validators) + Python/C++ API integration & concurrency booking tests (simulating 2 passengers booking 1 driver concurrently).
  - `frontend/src/__tests__/` (`vitest` + `@testing-library/react`): form validation, auth flow, error states, `rideStatus` logic.
- **Documentation & Containers:**
  - `docs/API.md` (complete OpenAPI-style endpoint reference for Auth, Passenger, Driver, Booking, Payment, Admin, WebSocket).
  - `backend-cpp/Dockerfile`, `ai-service/Dockerfile`, `frontend/Dockerfile`, `docker-compose.yml`, `.env.example` templates.
  - Updated [README.md](./README.md) with accurate system architecture diagram, local setup, Docker deployment, and Netlify frontend integration.
- **Gate:** All unit, ML, concurrency, and full booking lifecycle integration tests pass cleanly.

---

## 3. Verification Checkpoints Before Proceeding

Before writing code for Phase 1 & Phase 2, please confirm:
1. **Database Schema Migration Approval:** Approve introducing the normalized 15-table PostgreSQL schema (`database/migrations/001..003.sql`) replacing/migrating `database/schema.sql`?
2. **Password Hashing Package on Windows MSYS2 / Docker:** Confirm preference for **Argon2id** (`libargon2` via MSYS2 `pacman` / Docker) vs **OpenSSL `EVP_PBE_scrypt` / PBKDF2-SHA256** (zero extra C++ library dependency) — I recommend checking `pacman -Ss argon2` first and using `libargon2` cleanly!
3. **Real Routing Provider:** Approve using **OSRM (`router.project-osrm.org`)** as the free road-network geometry/distance engine (with optional **OpenRouteService** API key via env var)?
