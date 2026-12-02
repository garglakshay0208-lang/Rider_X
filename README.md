<<<<<<< HEAD
# Rider X — AI-Powered Smart Ride Booking & Route Intelligence Platform

A full-stack intelligent ride booking and route optimization system built for Windows with:
- **Frontend**: React 18, Vite, TypeScript, Tailwind CSS, React Router, Axios, Leaflet
- **Backend**: C++20 + Crow (`backend-cpp/src/main.cpp`) + OpenSSL (HMAC-SHA256 JWT & salted SHA256 auth) + `libpqxx` + `libcurl`
- **AI / ML Engine**: Python + FastAPI + scikit-learn (`GradientBoostingRegressor` models for ETA & multi-objective route suitability)
- **Database**: PostgreSQL 18 (`riderx_hunt`)

## Key Capabilities
1. **Login & Registration** (Passenger, Driver with KYC fields, Admin) + one-click demo access.
2. **Passenger Dashboard** with wallet, active ride banner, AI commute tips, and recent activity.
3. **9 Vehicle Categories** including Bike, Cycle Rickshaw, E-Rickshaw, Auto, and Cars (`4`, `5`, `6`, `7`, `8` seater) with specifications and per-km/min tariffs.
4. **Interactive Leaflet Map** for pickup/destination selection (dropdown or click-to-pin) and multi-route visualization.
5. **AI Route Analysis (Beyond Shortest Distance)**: Compares 4 corridors (`Inner Arterial`, `Elevated Express Corridor`, `Midtown Boulevard Link`, `Outer Ring Green Bypass`) using ML-predicted duration, congestion, delay risk, and fare — explaining why shortest distance is not automatically best.
6. **AI Driver Matching**: Ranks verified available drivers by Haversine distance, pickup ETA, rating, and trip history.
7. **Full Ride Lifecycle**: Immediate or scheduled bookings, 4-digit **OTP verification** gate before ride start, **live vehicle tracking** along route polyline, cancellation with auto-refund.
8. **Payments & Ratings**: UPI or Cash, **Pre-Ride** or **Post-Ride**, plus 1–5 star ratings & tags.
9. **Booking Schedule, Travel History & Expense Analytics**: Filterable schedule, CSV export, monthly spend chart, route-wise spend breakdown, and AI fare/time savings report.
10. **Driver Console & Admin Command Center**: Online availability, accept/decline dispatch, KYC driver approval/rejection, user suspension, and revenue/booking ledger.

## Demo Credentials
- **Passenger**: `aarav@riderx.ai` / `rider123`
- **Driver**: `vikram@riderx.ai` / `driver123`
- **Admin**: `admin@riderx.ai` / `admin123`

## Running on Windows
1. Initialize PostgreSQL database (`riderx_hunt`):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\setup_db.ps1
   ```
2. Start all services (Python AI `:8011`, C++20 Crow `:8085`, React Vite `:5175`):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\start_all.ps1
   ```
3. Stop services:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\stop_all.ps1
   ```
=======
# Rider_X
>>>>>>> 61b855500a274edead750f10597856eaa9853013
