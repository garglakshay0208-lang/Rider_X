# 🚖 Rider X
### AI-Powered Smart Ride Booking & Route Intelligence Platform

Rider X is a full-stack intelligent ride-booking platform that combines **C++20, React, Python, Machine Learning, and PostgreSQL** to create a smarter transportation experience.

Unlike conventional ride-booking systems that primarily prioritize the shortest route, Rider X introduces AI-powered route intelligence to compare multiple travel corridors based on estimated travel time, congestion, delay risk, and fare.

The platform supports passengers, drivers, and administrators through a unified system featuring intelligent driver matching, flexible ride booking, route analysis, payment management, and vehicle tracking.

> **Project:** Full-Stack Development + Artificial Intelligence + Machine Learning  
> **Backend:** C++20 + Crow  
> **Frontend:** React 18 + TypeScript + Vite  
> **AI Engine:** Python + FastAPI + scikit-learn  
> **Database:** PostgreSQL 18  
> **Development Platform:** Windows 10/11

---

## ✨ Key Features

### 🚕 Smart Ride Booking
- Passenger, Driver, and Admin authentication.
- Immediate and scheduled ride booking.
- Nine vehicle categories, from bikes to 8-seater cars.
- Flexible pickup and destination selection.
- Fare and travel-time estimation.

### 🗺️ AI-Powered Route Intelligence
- Interactive maps using Leaflet.
- Comparison of four route corridors:
  - Inner Arterial
  - Elevated Express Corridor
  - Midtown Boulevard Link
  - Outer Ring Green Bypass
- ML-based ETA prediction.
- Congestion and delay-risk evaluation.
- Multi-factor route suitability analysis.
- Estimated fare comparison.

### 🤖 Intelligent Driver Matching
- Haversine-based geographical distance calculation.
- Available and verified driver selection.
- Pickup ETA estimation.
- Driver rating and trip-history consideration.

### 📍 Complete Ride Management
- Driver acceptance and rejection.
- Four-digit OTP verification before ride commencement.
- Vehicle tracking along the selected route.
- Ride cancellation and eligible wallet refunds.
- Completed and upcoming ride management.

### 💳 Payments and Analytics
- UPI and Cash payment options.
- Wallet management.
- Pre-ride and post-ride payment options.
- Driver ratings and reviews.
- Monthly expense analytics.
- Route-wise spending breakdown.
- CSV export and savings reports.

### 🧑‍💼 Driver and Admin Dashboards

**Driver Console**
- Online/offline availability.
- Incoming ride requests.
- Accept or reject bookings.
- OTP-based ride verification.

**Admin Command Center**
- Driver KYC approval and rejection.
- User management and suspension.
- Booking monitoring.
- Revenue and transaction records.

---

## 🛠️ Technology Stack

| Component | Technology |
|---|---|
| Frontend | React 18 |
| Build Tool | Vite |
| Language | TypeScript |
| Styling | Tailwind CSS |
| Routing | React Router |
| API Communication | Axios |
| Map Integration | Leaflet |
| Backend | C++20 |
| Web Framework | Crow |
| Cryptography | OpenSSL |
| JWT Signing | HMAC-SHA256 |
| Database Connector | libpqxx |
| HTTP Client | libcurl |
| AI Backend | Python |
| AI Framework | FastAPI |
| Machine Learning | scikit-learn |
| ML Algorithm | GradientBoostingRegressor |
| Database | PostgreSQL 18 |

---

## 🏗️ System Architecture

Rider X follows a modular, multi-service architecture.

```text
                 RIDER X PLATFORM
                        |
                React Frontend
             (React + TypeScript)
                        |
                   REST APIs
                        |
                 C++20 Backend
                (Crow Framework)
                        |
             +----------+----------+
             |                     |
       PostgreSQL             Python AI Engine
        Database                 (FastAPI)
                                   |
                            Machine Learning
                                   |
                        +----------+----------+
                        |                     |
                    ETA Model           Route Model
                        |                     |
                        +----------+----------+
                                   |
                             AI Predictions
                                   |
                            C++ Backend
                                   |
                            React Frontend
```

### Service Configuration

| Service | Default Port |
|---|---:|
| React Frontend | 5175 |
| C++ Crow Backend | 8085 |
| Python AI Engine | 8011 |
| PostgreSQL | 5432 |

---

## 🤖 AI and Machine Learning

Rider X includes a dedicated Python-based intelligence engine.

**1. ETA Prediction**

Uses `GradientBoostingRegressor` to estimate journey duration using available travel-related features.

**2. Route Suitability Analysis**

Evaluates alternative routes based on:

- Estimated travel duration.
- Congestion.
- Delay risk.
- Estimated fare.

**3. Driver Matching**

Uses geographical distance, pickup ETA, availability, ratings, and trip history to rank suitable drivers.

**4. AI-Based Recommendations**

Provides route comparisons and estimated travel or fare savings.

*Note: Prediction quality depends on training data and available inputs. Live traffic intelligence requires an external traffic-data integration.*

---

## 👥 User Roles

| Passenger | Driver | Administrator |
|---|---|---|
| Book rides | Manage availability | Manage users |
| Select routes | Accept/reject requests | Verify KYC |
| Track vehicles | Manage assigned rides | Monitor bookings |
| Make payments | Verify OTP | Monitor revenue |
| Rate drivers | Complete trips | Manage operations |

---

## 🔄 Ride Booking Workflow

```text
Passenger Login
      |
      v
Select Pickup & Destination
      |
      v
AI Route Analysis
      |
      v
Vehicle Selection
      |
      v
Fare & ETA Estimation
      |
      v
AI Driver Matching
      |
      v
Driver Accepts Booking
      |
      v
OTP Verification
      |
      v
Ride Starts
      |
      v
Vehicle Tracking
      |
      v
Ride Completion
      |
      v
Payment & Rating
```

---

## 📁 Project Structure

```text
Rider_X/
│
├── frontend/
│   └── src/
│       ├── components/
│       ├── pages/
│       ├── layouts/
│       ├── services/
│       ├── hooks/
│       ├── context/
│       ├── types/
│       └── App.tsx
│
├── backend-cpp/
│   ├── src/
│   │   └── main.cpp
│   ├── include/
│   ├── third_party/
│   └── CMakeLists.txt
│
├── ai-engine/
│   ├── models/
│   ├── services/
│   ├── main.py
│   └── requirements.txt
│
├── database/
│   ├── schema.sql
│   ├── seed.sql
│   └── migrations/
│
├── scripts/
│   ├── setup_db.ps1
│   ├── start_all.ps1
│   └── stop_all.ps1
│
├── .gitignore
└── README.md
```

*This is a reference structure. Actual repository directories and filenames may differ.*

---

## 💻 Installation and Setup (Windows)

### Prerequisites

Install the following:

- Windows 10/11
- Visual Studio Code
- Git
- Node.js and npm
- Python 3
- C++20 compiler
- CMake
- PostgreSQL 18
- OpenSSL
- Crow, libpqxx, and libcurl dependencies

### 1. Clone the Repository

```powershell
git clone YOUR_REPOSITORY_URL
cd Rider_X
```

### 2. Initialize PostgreSQL

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup_db.ps1
```

### 3. Install Frontend Dependencies

```powershell
cd frontend
npm install
cd ..
```

### 4. Configure Python AI Engine

```powershell
cd ai-engine

python -m venv venv

.\venv\Scripts\Activate.ps1

pip install -r requirements.txt

cd ..
```

If PowerShell blocks activation:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
```

### 5. Build C++ Backend

```powershell
cd backend-cpp

cmake -S . -B build

cmake --build build --config Release

cd ..
```

Ensure CMake is configured to locate all required C++ dependencies.

---

## ▶️ Running the Application

Start all services from the project root:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start_all.ps1
```

Open the application:

**http://localhost:5175**

Service endpoints:

- Frontend: http://localhost:5175
- C++ Backend: http://localhost:8085
- AI Engine: http://localhost:8011

Stop all services:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\stop_all.ps1
```

*The startup scripts must be configured to launch the corresponding services and use the correct environment configuration.*

---

## 🔐 Demo Credentials

| Role | Email | Password |
|---|---|---|
| Passenger | aarav@riderx.ai | rider123 |
| Driver | vikram@riderx.ai | driver123 |
| Admin | admin@riderx.ai | admin123 |

*Demo credentials are intended for local development and testing only.*

---

## 🔒 Security

Current security mechanisms include:

- Salted SHA-256 password hashing.
- HMAC-SHA256 JWT signing.
- Role-based access control.
- Driver KYC verification.
- OTP-based ride-start verification.
- Protected administrative operations.

**Production considerations:** Use Argon2id or bcrypt for password hashing, HTTPS, secure token management, rate limiting, input validation, and proper secret management.

---

## 🔮 Future Enhancements

- Real-time traffic API integration.
- WebSocket-based live vehicle tracking.
- Advanced AI route optimization.
- Dynamic fare calculation.
- Integrated payment gateway.
- Emergency SOS functionality.
- Predictive ride-demand analysis.
- Mobile applications for passengers and drivers.

---

## 📸 Screenshots

Add actual project screenshots to showcase:

- Login and Registration
- Passenger Dashboard
- Interactive Map
- AI Route Comparison
- Vehicle Selection
- Driver Dashboard
- Admin Dashboard
- Expense Analytics

Example:

```markdown
![Passenger Dashboard](docs/screenshots/passenger-dashboard.png)
![AI Route Analysis](docs/screenshots/route-analysis.png)
![Admin Dashboard](docs/screenshots/admin-dashboard.png)
```

---

## 📄 Disclaimer

Rider X is an educational and portfolio development project. Its functionality and predictions depend on implemented services, available data, and configured integrations. Additional security, testing, and infrastructure are required before production deployment.

---

## 👨‍💻 Project

**Rider X — AI-Powered Smart Ride Booking & Route Intelligence Platform**

Built with C++20, React, Python, Machine Learning, and PostgreSQL.

⭐ If you find this project interesting, consider giving the repository a star!

**Smarter Routes. Better Rides. Intelligent Mobility.**
