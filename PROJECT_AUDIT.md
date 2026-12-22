# Rider X 2.0 — Complete Project Audit

**Audit Date:** 2026-12-22  
**Repository Root:** `c:\Users\gargl\OneDrive\Desktop\Hunt_ride`  
**Scope:** Full-stack inspection prior to Rider X 2.0 refactoring (`frontend/`, `backend-cpp/`, `ai-service/`, `database/`, `netlify/`, `scripts/`).  
**Rule Adherence:** Read-only code audit completed; no application source files or database schemas were modified during this audit.

---

## 1. Current Repository Structure

```text
Hunt_ride/
├── ai-service/
│   ├── main.py                     # FastAPI microservice (:8011)
│   ├── model_trainer.py            # Synthetic data generator + scikit-learn GBR training
│   ├── route_engine.py             # Sine-wave route polylines, segment ETA blend, driver ranking
│   ├── requirements.txt
│   └── models/                     # Pickled duration_gbr.pkl, suitability_gbr.pkl, model_metadata.json
├── backend-cpp/
│   ├── CMakeLists.txt              # C++20 Crow + OpenSSL + libpqxx + libcurl + nlohmann_json
│   └── src/
│       ├── auth.hpp                # Salted SHA-256 hashing & HS256 JWT helpers
│       ├── db.hpp                  # Per-request pqxx::connection helper
│       ├── http_client.hpp         # libcurl JSON GET/POST wrapper
│       └── main.cpp                # 1,614-line monolithic HTTP server (:8085)
├── database/
│   ├── schema.sql                  # 11 PostgreSQL tables
│   └── seed.sql                    # 1 admin, 10 synthetic drivers, 9 vehicles, 14 NCR locations
├── frontend/
│   ├── public/vehicles/*.jpg       # 9 non-black studio vehicle images
│   └── src/
│       ├── api.ts, types.ts        # Axios client + bearer interceptor, TS interfaces
│       ├── App.tsx                 # Routes & ProtectedRoute
│       ├── components/             # Layout, LocationInput, RideMap, VehicleVisual, PublicNavbar, PublicFooter
│       ├── context/                # AuthContext, ThemeContext
│       ├── lib/                    # rideStatus.ts, vehicleMedia.ts
│       └── pages/                  # 13 pages (Home, About, Fleet, Safety, Contact, Auth, Dashboard, BookRide, Rides, History, Analytics, DriverDashboard, AdminDashboard)
├── netlify/functions/api.mts       # Serverless TS fallback/copy deployed on Netlify + @netlify/blobs
├── netlify.toml, package.json, tsconfig.functions.json
└── scripts/                        # PowerShell setup_db.ps1, start_all.ps1, stop_all.ps1
```

---

## 2. Architecture & Inter-Service Communication (Observed)

### 2.1 Local / Target Architecture
- **Frontend (`:5175`)**: React 18 + Vite + TypeScript calls `/api/*` via Axios ([api.ts](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/frontend/src/api.ts)).
- **Backend API (`:8085`)**: C++20 Crow ([main.cpp](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp)) connects synchronously per request to PostgreSQL 18 (`:5432`) via `libpqxx` and calls FastAPI (`:8011`) via `libcurl` ([http_client.hpp](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/http_client.hpp)) on `/api/routes/analyze` and `/api/analytics/insights`.
- **AI/ML Engine (`:8011`)**: Python FastAPI ([main.py](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/ai-service/main.py)) loads pickled `GradientBoostingRegressor` models ([route_engine.py](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/ai-service/route_engine.py)).

### 2.2 Live Netlify Deployment Drift
- Because Netlify cannot run compiled C++ Crow (`riderx_server.exe`), Python FastAPI, or PostgreSQL 18, a separate TypeScript Netlify Function ([api.mts](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/netlify/functions/api.mts)) backed by `@netlify/blobs` was added.
- **Resulting Drift:** Bugfixes/features added to `api.mts` (such as OTP expiry/attempt counters, segment physics updates, and `'waived'` payment state) are **not** mirrored cleanly in `backend-cpp/src/main.cpp` or `database/schema.sql`, and Netlify Blobs has zero relational ACID guarantees.

---

## 3. Issue Classification & Findings

### CRITICAL Issues

1. **C1 — Weak Password Hashing (Single-Pass Salted SHA-256)**
   - **Where:** [auth.hpp#L39-L65](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/auth.hpp#L39-L65), [api.mts](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/netlify/functions/api.mts), [seed.sql#L9-L19](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/database/seed.sql#L9-L19).
   - **Problem:** Passwords use a single round of `SHA256(salt + ":" + password)` rather than **Argon2id** or **bcrypt**. Modern GPUs crack single-pass SHA-256 at billions of hashes/sec.

2. **C2 — Broken Object-Level Authorization (IDOR) Across Ride Endpoints in C++ Backend**
   - **Where:** [main.cpp#L910-L1152](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp#L910-L1152).
   - **Problem:** `GET /api/rides/<int>`, `POST /api/rides/<int>/verify-otp`, `/progress`, `/complete`, `/cancel`, `/pay`, and `/rate` only check `if (!claims)` — they **never** check `claims->user_id == passenger_id` or assigned `driver_id` or `admin`. Any authenticated user can inspect, cancel, complete, verify OTP for, or pay any other user's booking ID.

3. **C3 — Client-Side Trust of Fare, Distance, Duration & Route Values**
   - **Where:** `POST /api/rides` in [main.cpp#L781-L786](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp#L781-L786) and [api.mts](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/netlify/functions/api.mts).
   - **Problem:** The server inserts `estimated_fare`, `distance_km`, and `estimated_duration_min` directly from the client's JSON body without server-side recalculation or signature verification. A caller can book a 200 km ride for `₹1`.

4. **C4 — Driver Double-Booking / Concurrency Race Condition**
   - **Where:** [main.cpp#L807-L816](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp#L807-L816), [main.cpp#L1354-L1373](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp#L1354-L1373).
   - **Problem:** Driver selection queries `WHERE is_available = TRUE LIMIT 1` without `FOR UPDATE SKIP LOCKED`, never sets `is_available = FALSE` upon assignment, and `/driver/rides/<id>/accept` does not verify `claims->role == "driver"` or guard against concurrent acceptance by two drivers/passengers.

5. **C5 — Plaintext OTP Storage, Response Exposure & Missing Expiry/Lockout in C++ + PostgreSQL**
   - **Where:** [schema.sql#L111](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/database/schema.sql#L111), [main.cpp#L142](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp#L142), [main.cpp#L926-L954](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp#L926-L954), [main.cpp#L449](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp#L449).
   - **Problem:**
     - `rides.otp_code` is stored in plaintext and included in `RIDE_SELECT_SQL` (`row_to_ride_json`), leaking the OTP to drivers and unauthorized viewers.
     - C++ `/verify-otp` has **zero** expiry timestamp, **zero** attempt limit, and **zero** role check.
     - `POST /api/auth/forgot-password` returns `"verification_code_preview"` directly in the HTTP JSON payload (bypassing email delivery security).

6. **C6 — PostgreSQL `CHECK` Constraint Violation on Cancelled Rides (`main.cpp` vs `schema.sql`)**
   - **Where:** [main.cpp#L1057](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp#L1057) vs [schema.sql#L118](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/database/schema.sql#L118).
   - **Problem:** `main.cpp` was patched to set `payment_status = 'waived'` on cancel, while `schema.sql` still enforces `CHECK (payment_status IN ('pending', 'paid', 'refunded'))`. Executing a passenger cancellation on PostgreSQL fails with a constraint violation (`500`/`400`), whereas `POST /api/rides/<int>/pay` lacks duplicate-payment guards (`if (payment_status == 'paid')`) and allows paying cancelled rides.

7. **C7 — Synthetic Road Polylines & Hardcoded Training Corpus in ML Engine**
   - **Where:** [route_engine.py#L33-L61](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/ai-service/route_engine.py#L33-L61), [model_trainer.py#L38-L122](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/ai-service/model_trainer.py#L38-L122).
   - **Problem:** Candidate routes are **not** fetched from a real road routing engine (e.g., OSRM / OpenRouteService / GraphHopper); `_generate_curved_polyline` synthesizes mathematical `sin()` curves using fixed distance multipliers (`1.12x`, `1.19x`, `1.24x`, `1.36x`). Furthermore, `model_trainer.py` generates synthetic training labels from a closed-form formula and fits GBR without hyperparameter tuning, dataset validation, or cross-validation.

8. **C8 — Hardcoded Fallback Secrets & Wildcard CORS**
   - **Where:** [auth.hpp#L126-L129](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/auth.hpp#L126-L129), [db.hpp#L9-L13](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/db.hpp#L9-L13), [main.cpp#L25-L39](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp#L25-L39).
   - **Problem:** Fallback JWT signing secret (`"riderx_hunt_super_secret_2026_key"`) and fallback DB DSN are compiled directly into the binary; `verify_jwt` uses non-constant-time string equality; CORS uses `*`; there is zero API rate limiting and no token refresh/logout revocation.

---

### HIGH Issues

9. **H1 — Monolithic C++ Server & No Connection Pooling**
   - **Where:** [main.cpp](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp) (1,614 lines), [db.hpp](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/db.hpp).
   - **Problem:** Zero separation of concerns (HTTP handlers, SQL, JWT extraction, validation, fare logic, and JSON mappers live inline in `main.cpp`). Every API request creates a fresh `pqxx::connection` TCP handshake.

10. **H2 — Incomplete Relational Database Schema**
    - **Where:** [database/schema.sql](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/database/schema.sql).
    - **Problem:** Missing normalized tables required for production integrity: `passengers`, `booking_status_history`, `route_options`, `driver_locations`, `wallets`, `wallet_transactions`, `complaints`, `notifications`, and structured migration scripts (`database/migrations/`). Currently `users.wallet_balance` mutates/displays without an immutable double-entry ledger, and ride state transitions are not audited.

11. **H3 — Frontend Role-Gating & Missing Portal Capabilities**
    - **Where:** [App.tsx#L20-L31](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/frontend/src/App.tsx#L20-L31), [pages/](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/frontend/src/pages).
    - **Problem:**
      - `ProtectedRoute` only checks `if (!user)`, allowing a passenger to navigate to `/driver` or `/admin` (only failing after API calls return 403/404).
      - Passenger portal lacks dedicated **Wallet** (balance + top-up/refund ledger), **Profile & Settings**, **Notifications**, and **Complaint** filing tied to rides.
      - Driver console lacks live **Location Update** telemetry, **KYC Document upload/resubmission UI**, and itemized **Earnings/Ratings breakdown**.
      - Admin console lacks **Vehicle category CRUD**, **Complaint triage**, and visual **Platform Analytics**.

12. **H4 — No Real-Time WebSocket Location / Dispatch Updates**
    - **Where:** [RidesPage.tsx](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/frontend/src/pages/RidesPage.tsx), [main.cpp#L957-L1002](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp#L957-L1002).
    - **Problem:** "Live tracking" advances by fixed `18%` / `28%` increments via client-side timers (`autoSim`) clicking along static polyline indices, rather than authenticated driver coordinates broadcast over WebSockets (`Crow` supports WebSockets natively via `CROW_WEBSOCKET_ROUTE`).

13. **H5 — Missing Automated Test Suites & Container Deployment**
    - **Where:** Root repository.
    - **Problem:** Zero unit/integration tests for frontend (Vitest/RTL), C++ backend (Catch2/CTest), or Python ML (pytest). No `Dockerfile`, `docker-compose.yml`, OpenAPI documentation, or CI check pipeline.

14. **H6 — Mocked/Fake Payment Gateway Reference**
    - **Where:** [main.cpp#L1093](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp#L1093), [api.mts](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/netlify/functions/api.mts).
    - **Problem:** Synthesizes `UPI-RX-...` / `TXN-RX-...` strings and marks payments `'completed'` immediately without a provider interface, idempotency key, or webhook signature verification.

---

### MEDIUM Issues

15. **M1 — Raw Exception Strings Returned to Clients**
    - **Where:** Multiple `catch (const std::exception& e) { return json_res(400, {{"error", e.what()}}); }` in [main.cpp](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/backend-cpp/src/main.cpp).
    - **Problem:** Leaks PostgreSQL / `libpqxx` / JSON parse diagnostics to end users; lacks structured server logging (`spdlog` or leveled JSON logger).

16. **M2 — Hardcoded Local Ports/URLs & Duplicated Route Logic**
    - **Where:** `main.cpp:668-702` fallback vs `ai-service/route_engine.py` vs `netlify/functions/api.mts` — three separate route-scoring formulas that can drift.

17. **M3 — Frontend Build Chunk Size & Client Geocoding Dependency**
    - **Where:** `vite build` output (`index-*.js` ~555 KB > 500 KB warning); `LocationInput.tsx` & `BookRidePage.tsx` call `nominatim.openstreetmap.org` directly from browser without debounce/rate-limit protection or backend proxy fallback.

---

### LOW Issues

18. **L1 — Git LFS / Line-Ending & Log Hygiene**
    - **Where:** Repo contains `logs/*.log` runtime files locally (gitignored) and mixed LF/CRLF warnings on commits.
19. **L2 — Legacy Seed vs Netlify Seed Inconsistency**
    - **Where:** [seed.sql](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/database/seed.sql) vs [api.mts](file:///c:/Users/gargl/OneDrive/Desktop/Hunt_ride/netlify/functions/api.mts) use different driver names/plate numbers (`Vikram Rathore` vs `Vikram Singh`) and vehicle tier names (`Moto Flash Bike` vs `Moto Bike`).

---

## 4. Summary Risk Matrix

| Severity | Count | Key Areas |
|---|---:|---|
| **Critical** | 8 | SHA-256 auth, IDOR on ride actions, client fare trust, driver double-booking race, plaintext/leaked OTP & reset preview, DB constraint mismatch on cancel, synthetic sine-wave polylines, hardcoded fallback secrets |
| **High** | 6 | Monolithic `main.cpp` & no DB pool, missing normalized schema tables, missing role guards & wallet/complaint/KYC pages, simulated GPS vs WebSockets, zero automated tests & Dockerfiles, unverified fake payment refs |
| **Medium** | 3 | Raw `e.what()` error exposure, 3x duplicated route/fare math, 555 KB single JS chunk |
| **Low** | 2 | Mixed LF/CRLF warnings, seed naming mismatch between SQL and Blobs |
