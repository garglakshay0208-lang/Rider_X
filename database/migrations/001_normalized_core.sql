-- Migration 001: Normalized Core Entities (users, passengers, vehicles, drivers, driver_documents, driver_locations, saved_locations, traffic_telemetry)

CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(64) PRIMARY KEY,
    applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(160) UNIQUE NOT NULL,
    phone VARCHAR(30) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL CHECK (role IN ('passenger', 'driver', 'admin')),
    avatar_color VARCHAR(20) NOT NULL DEFAULT '#06B6D4',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_email_norm
    ON users (RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10), LOWER(TRIM(email)));

CREATE TABLE IF NOT EXISTS passengers (
    id SERIAL PRIMARY KEY,
    user_id INT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    default_payment_method VARCHAR(20) NOT NULL DEFAULT 'upi' CHECK (default_payment_method IN ('upi', 'cash', 'wallet')),
    home_address VARCHAR(200) NOT NULL DEFAULT '',
    emergency_contact VARCHAR(30) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vehicles (
    id SERIAL PRIMARY KEY,
    slug VARCHAR(40) UNIQUE NOT NULL,
    name VARCHAR(80) NOT NULL,
    category_group VARCHAR(30) NOT NULL CHECK (category_group IN ('two_wheeler', 'three_wheeler', 'car')),
    seating_capacity INT NOT NULL CHECK (seating_capacity BETWEEN 1 AND 12),
    base_fare NUMERIC(8, 2) NOT NULL CHECK (base_fare >= 0),
    per_km_rate NUMERIC(8, 2) NOT NULL CHECK (per_km_rate >= 0),
    per_min_rate NUMERIC(8, 2) NOT NULL CHECK (per_min_rate >= 0),
    ac_available BOOLEAN NOT NULL DEFAULT FALSE,
    luggage_capacity VARCHAR(40) NOT NULL,
    fuel_type VARCHAR(40) NOT NULL,
    description TEXT NOT NULL,
    specs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS drivers (
    id SERIAL PRIMARY KEY,
    user_id INT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    vehicle_id INT NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    vehicle_model VARCHAR(100) NOT NULL,
    vehicle_number VARCHAR(30) UNIQUE NOT NULL,
    vehicle_color VARCHAR(40) NOT NULL DEFAULT 'Pearl White',
    license_number VARCHAR(50) NOT NULL,
    verification_status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'rejected')),
    is_available BOOLEAN NOT NULL DEFAULT TRUE,
    rating_avg NUMERIC(3, 2) NOT NULL DEFAULT 4.80 CHECK (rating_avg BETWEEN 0.00 AND 5.00),
    total_trips INT NOT NULL DEFAULT 0 CHECK (total_trips >= 0),
    total_earnings NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (total_earnings >= 0),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_drivers_dispatch ON drivers(verification_status, is_available, vehicle_id);

CREATE TABLE IF NOT EXISTS driver_documents (
    id SERIAL PRIMARY KEY,
    driver_id INT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
    doc_type VARCHAR(50) NOT NULL,
    doc_number VARCHAR(80) NOT NULL,
    file_url VARCHAR(255) NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewer_notes TEXT NOT NULL DEFAULT '',
    submitted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    reviewed_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_driver_docs_driver ON driver_documents(driver_id);

CREATE TABLE IF NOT EXISTS driver_locations (
    id SERIAL PRIMARY KEY,
    driver_id INT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
    lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
    heading_deg DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    speed_kmph DOUBLE PRECISION NOT NULL DEFAULT 0.0 CHECK (speed_kmph >= 0),
    source VARCHAR(24) NOT NULL DEFAULT 'gps' CHECK (source IN ('gps', 'websocket', 'seed_demo')),
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_driver_locations_latest ON driver_locations(driver_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS saved_locations (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) UNIQUE NOT NULL,
    area VARCHAR(120) NOT NULL,
    city VARCHAR(80) NOT NULL DEFAULT 'New Delhi',
    lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
    category VARCHAR(40) NOT NULL DEFAULT 'landmark'
);

CREATE TABLE IF NOT EXISTS traffic_telemetry (
    id SERIAL PRIMARY KEY,
    corridor_name VARCHAR(120) NOT NULL,
    hour_of_day INT NOT NULL CHECK (hour_of_day BETWEEN 0 AND 23),
    day_of_week INT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    avg_speed_kmph NUMERIC(5, 2) NOT NULL,
    congestion_index NUMERIC(4, 3) NOT NULL,
    incident_prob NUMERIC(4, 3) NOT NULL,
    historical_trips INT NOT NULL DEFAULT 100
);

INSERT INTO schema_migrations (version) VALUES ('001_normalized_core') ON CONFLICT (version) DO NOTHING;
