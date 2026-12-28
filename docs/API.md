# Rider X 2.0 — REST & WebSocket API Documentation

Base URL (C++20 Crow Backend): `http://127.0.0.1:8085` (or Netlify Serverless `/api`)  
AI Service URL (FastAPI): `http://127.0.0.1:8011`

All protected routes require `Authorization: Bearer <jwt_access_token>` (HS256 signed).

---

## 1. Authentication & Security (`/api/auth`)

| Method | Path | Auth | Rate Limit | Description |
|---|---|---|---|---|
| `POST` | `/api/auth/register` | Public | 15 req/min/IP | Register `passenger` or `driver`. Password hashed with Argon2id (OpenSSL EVP_KDF). Returns `token`, `refresh_token`, `user`. |
| `POST` | `/api/auth/login` | Public | 12 req/min/IP | Authenticate via `email` or `phone` (`identifier`). Auto-upgrades legacy hashes to Argon2id. |
| `POST` | `/api/auth/refresh` | Public | 20 req/min/IP | Rotates `refresh_token` (`refresh_tokens` table) -> new `token` + `refresh_token`. |
| `POST` | `/api/auth/logout` | Public | — | Revokes supplied `refresh_token` in PostgreSQL. |
| `POST` | `/api/auth/forgot-password` | Public | 5 req/min/IP | Issues 6-digit salted SHA-256 hashed reset code (10 min TTL). Preview omitted in production. |
| `POST` | `/api/auth/reset-password` | Public | 10 req/min/IP | Verifies 6-digit code (max 5 attempts) & re-hashes password with Argon2id. |
| `GET` | `/api/auth/me` | Bearer | — | Returns hydrated profile (`wallet_balance`, optional `driver` profile). |

---

## 2. Public Catalogs, Routing & Health

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Verifies PostgreSQL pool (`SELECT 1`) and FastAPI AI service availability. |
| `GET` | `/api/vehicles` | Lists 9 active studio vehicle categories with `base_fare`, `per_km_rate`, `per_min_rate`. |
| `GET` | `/api/locations` | Lists seeded Delhi-NCR saved corridor hubs (`lat`, `lng`, `area`). |
| `POST` | `/api/routes/analyze` | Queries FastAPI `/predict-routes` + `/rank-drivers`. Returns 4 road-network alternatives, itemized fare breakdowns, and model metrics. |

---

## 3. Booking Lifecycle, OTP & Payments (`/api/rides`)

Canonical Lifecycle States (`bookings.status`):
`REQUESTED` → `DRIVER_ASSIGNED` → `ACCEPTED` → `OTP_VERIFIED` → `RIDE_STARTED` → `RIDE_COMPLETED` → `PAYMENT_COMPLETED`  
Terminal Alternatives: `CANCELLED`, `REJECTED`, `EXPIRED`

| Method | Path | Auth | Notes |
|---|---|---|---|
| `POST` | `/api/rides` | Passenger / Admin | Uses PostgreSQL `SELECT ... FOR UPDATE SKIP LOCKED` to claim one available verified driver without race conditions. Computes authoritative fare server-side and generates a 4-digit CSPRNG OTP (`otp_hash` stored, plain PIN visible only to booking owner). |
| `GET` | `/api/rides` | Bearer | Lists rides scoped to caller role (`passenger`, `driver`, or all for `admin`). |
| `GET` | `/api/rides/:id` | Owner / Assigned Driver / Admin | Returns booking details; `otp_code` masked unless caller is the passenger. |
| `POST` | `/api/rides/:id/verify-otp` | Driver / Admin | Enforces 15-min OTP TTL (`410` -> `EXPIRED`) and max 5 attempts (`429`). Transitions to `RIDE_STARTED`. |
| `POST` | `/api/rides/:id/progress` | Owner / Driver / Admin | Updates `live_progress_pct`, writes `driver_locations` (`source_type`: `gps` or `demo_simulation`), broadcasts WebSocket update. |
| `POST` | `/api/rides/:id/complete` | Owner / Driver / Admin | Requires `otp_verified = TRUE`. Frees driver (`is_available = TRUE`), increments earnings. |
| `POST` | `/api/rides/:id/cancel` | Owner / Driver / Admin | Frees driver, sets `final_fare = 0.00`, waives unpaid charges, or credits passenger `wallets` ledger if pre-paid. |
| `POST` | `/api/rides/:id/pay` | Passenger / Admin | Supports `Idempotency-Key` header, `cash`, `upi`, `wallet`, `card_gateway`. Deducts wallet transaction atomically. |
| `POST` | `/api/payments/webhook` | HMAC-SHA256 | Verifies `X-RiderX-Signature` header (`RIDERX_PAYMENT_WEBHOOK_SECRET`) to settle gateway payments. |
| `POST` | `/api/rides/:id/rate` | Passenger / Admin | Records 1–5 star rating and recalculates `drivers.rating_avg`. |

---

## 4. Passenger, Driver & Admin Portals

- **Passenger**: `GET/PUT /api/passenger/profile`, `GET /api/passenger/wallet`, `POST /api/passenger/wallet/topup`, `GET /api/passenger/notifications`, `POST /api/passenger/notifications/read`, `GET/POST /api/passenger/complaints`, `GET /api/analytics/expenses`
- **Driver**: `GET /api/driver/overview`, `POST /api/driver/availability`, `POST /api/driver/location`, `POST /api/driver/kyc`, `POST /api/driver/rides/:id/accept`, `POST /api/driver/rides/:id/decline`
- **Admin**: `GET /api/admin/overview`, `POST /api/admin/drivers/:id/verify`, `POST /api/admin/users/:id/toggle`, `PUT /api/admin/vehicles/:id`, `GET /api/admin/complaints`, `POST /api/admin/complaints/:id/resolve`
- **Admin Security, Invitations & TOTP MFA** (`SUPER_ADMIN` / granular RBAC + recent MFA required on mutations; see [ADMIN_SECURITY.md](../ADMIN_SECURITY.md)):
  - `POST /api/admin/bootstrap` (one-time Super Admin provisioning via `RIDERX_ADMIN_BOOTSTRAP_SECRET`)
  - `POST /api/admin/mfa/enroll`, `POST /api/admin/mfa/verify-enrollment`, `POST /api/admin/mfa/verify`, `POST /api/admin/mfa/reauth`
  - `POST /api/admin/invitations`, `GET /api/admin/invitations`, `POST /api/admin/invitations/:id/revoke`, `GET /api/admin/invitations/validate`, `POST /api/admin/invitations/accept`
  - `GET /api/admin/security/overview`, `PUT /api/admin/admins/:id/role`, `POST /api/admin/admins/:id/suspend`, `POST /api/admin/admins/:id/revoke-sessions`

---

## 5. WebSocket Live Tracking (`/ws/tracking`)

- Connect to `ws://<host>:8085/ws/tracking?token=<jwt>`
- Send auth/subscription frame: `{"type": "auth", "token": "<jwt>", "booking_id": 12}`
- Server broadcasts JSON frames: `{"type": "tracking_progress", "booking_id": 12, "progress_pct": 45, "lat": 28.61, "lng": 77.20, "source_type": "gps" | "demo_simulation"}`

---

## 6. FastAPI AI/ML Service (`:8011`)

- `GET /health` — Service & model evaluation metadata (`MAE`, `RMSE`, `R²`, `best_params`)
- `GET /model-info` — Explicit disclosure of experimental synthetic benchmark & CV parameters
- `POST /predict-routes` — Queries OSRM road geometries + runs tuned `StandardScaler -> GradientBoostingRegressor` ETA & suitability Pipelines
- `POST /rank-drivers` — Ranks candidate drivers by Haversine ETA, rating, and completed trip experience
- `POST /retrain` — Re-validates benchmark dataset and runs 3-fold `GridSearchCV`
