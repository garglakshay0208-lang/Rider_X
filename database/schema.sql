-- Rider X PostgreSQL 18 Schema
-- AI-Powered Smart Ride Booking and Route Intelligence Platform

DROP TABLE IF EXISTS password_resets CASCADE;
DROP TABLE IF EXISTS support_tickets CASCADE;
DROP TABLE IF EXISTS ratings CASCADE;
DROP TABLE IF EXISTS payments CASCADE;
DROP TABLE IF EXISTS rides CASCADE;
DROP TABLE IF EXISTS driver_documents CASCADE;
DROP TABLE IF EXISTS drivers CASCADE;
DROP TABLE IF EXISTS vehicle_categories CASCADE;
DROP TABLE IF EXISTS saved_locations CASCADE;
DROP TABLE IF EXISTS traffic_telemetry CASCADE;
DROP TABLE IF EXISTS users CASCADE;

CREATE TABLE users (
    id SERIAL UNIQUE NOT NULL,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(160) UNIQUE NOT NULL,
    phone VARCHAR(30) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL CHECK (role IN ('passenger', 'driver', 'admin')),
    avatar_color VARCHAR(20) DEFAULT '#06B6D4',
    wallet_balance NUMERIC(10, 2) DEFAULT 1500.00,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    PRIMARY KEY (phone, email)
);

CREATE UNIQUE INDEX idx_users_phone_email_norm ON users (RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10), LOWER(email));

CREATE TABLE vehicle_categories (
    id SERIAL PRIMARY KEY,
    slug VARCHAR(40) UNIQUE NOT NULL,
    name VARCHAR(80) NOT NULL,
    category_group VARCHAR(30) NOT NULL CHECK (category_group IN ('two_wheeler', 'three_wheeler', 'car')),
    seating_capacity INT NOT NULL,
    base_fare NUMERIC(8, 2) NOT NULL,
    per_km_rate NUMERIC(8, 2) NOT NULL,
    per_min_rate NUMERIC(8, 2) NOT NULL,
    ac_available BOOLEAN DEFAULT FALSE,
    luggage_capacity VARCHAR(40) NOT NULL,
    fuel_type VARCHAR(40) NOT NULL,
    description TEXT NOT NULL,
    specs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE drivers (
    id SERIAL PRIMARY KEY,
    user_id INT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    vehicle_category_id INT NOT NULL REFERENCES vehicle_categories(id),
    vehicle_model VARCHAR(100) NOT NULL,
    vehicle_number VARCHAR(30) NOT NULL,
    vehicle_color VARCHAR(40) NOT NULL DEFAULT 'Midnight Silver',
    license_number VARCHAR(50) NOT NULL,
    verification_status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'rejected')),
    is_available BOOLEAN DEFAULT TRUE,
    current_lat DOUBLE PRECISION NOT NULL DEFAULT 28.6139,
    current_lng DOUBLE PRECISION NOT NULL DEFAULT 77.2090,
    rating_avg NUMERIC(3, 2) DEFAULT 4.80,
    total_trips INT DEFAULT 0,
    total_earnings NUMERIC(12, 2) DEFAULT 0.00,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE driver_documents (
    id SERIAL PRIMARY KEY,
    driver_id INT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
    doc_type VARCHAR(50) NOT NULL,
    doc_number VARCHAR(80) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    submitted_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE saved_locations (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    area VARCHAR(120) NOT NULL,
    city VARCHAR(80) NOT NULL DEFAULT 'New Delhi',
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    category VARCHAR(40) NOT NULL DEFAULT 'landmark'
);

CREATE TABLE rides (
    id SERIAL PRIMARY KEY,
    booking_code VARCHAR(24) UNIQUE NOT NULL,
    passenger_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    driver_id INT REFERENCES drivers(id) ON DELETE SET NULL,
    vehicle_category_id INT NOT NULL REFERENCES vehicle_categories(id),
    pickup_name VARCHAR(160) NOT NULL,
    pickup_lat DOUBLE PRECISION NOT NULL,
    pickup_lng DOUBLE PRECISION NOT NULL,
    drop_name VARCHAR(160) NOT NULL,
    drop_lat DOUBLE PRECISION NOT NULL,
    drop_lng DOUBLE PRECISION NOT NULL,
    selected_route_name VARCHAR(120) NOT NULL,
    route_type VARCHAR(40) NOT NULL DEFAULT 'ai_recommended',
    route_polyline_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    distance_km NUMERIC(8, 2) NOT NULL,
    estimated_duration_min INT NOT NULL,
    actual_duration_min INT DEFAULT 0,
    traffic_level VARCHAR(20) NOT NULL DEFAULT 'Moderate',
    ai_confidence NUMERIC(5, 2) DEFAULT 92.5,
    ai_reason TEXT DEFAULT '',
    estimated_fare NUMERIC(10, 2) NOT NULL,
    final_fare NUMERIC(10, 2) NOT NULL,
    status VARCHAR(24) NOT NULL CHECK (status IN ('upcoming', 'requested', 'accepted', 'arriving', 'in_progress', 'completed', 'cancelled')),
    scheduled_at TIMESTAMP WITH TIME ZONE,
    otp_code VARCHAR(6) NOT NULL,
    otp_verified BOOLEAN DEFAULT FALSE,
    live_progress_pct INT DEFAULT 0,
    current_lat DOUBLE PRECISION,
    current_lng DOUBLE PRECISION,
    cancel_reason TEXT DEFAULT '',
    payment_timing VARCHAR(20) NOT NULL DEFAULT 'post_ride' CHECK (payment_timing IN ('pre_ride', 'post_ride')),
    payment_status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'refunded')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    started_at TIMESTAMP WITH TIME ZONE,
    completed_at TIMESTAMP WITH TIME ZONE
);

CREATE TABLE payments (
    id SERIAL PRIMARY KEY,
    ride_id INT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
    passenger_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount NUMERIC(10, 2) NOT NULL,
    method VARCHAR(20) NOT NULL CHECK (method IN ('upi', 'cash')),
    payment_timing VARCHAR(20) NOT NULL CHECK (payment_timing IN ('pre_ride', 'post_ride')),
    upi_id VARCHAR(120) DEFAULT '',
    transaction_ref VARCHAR(64) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'pending', 'refunded')),
    paid_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE ratings (
    id SERIAL PRIMARY KEY,
    ride_id INT UNIQUE NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
    passenger_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    driver_id INT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
    stars INT NOT NULL CHECK (stars BETWEEN 1 AND 5),
    tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    comment TEXT DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE traffic_telemetry (
    id SERIAL PRIMARY KEY,
    corridor_name VARCHAR(120) NOT NULL,
    hour_of_day INT NOT NULL CHECK (hour_of_day BETWEEN 0 AND 23),
    day_of_week INT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    avg_speed_kmph NUMERIC(5, 2) NOT NULL,
    congestion_index NUMERIC(4, 3) NOT NULL,
    incident_prob NUMERIC(4, 3) NOT NULL,
    historical_trips INT NOT NULL DEFAULT 100
);

CREATE INDEX idx_rides_passenger ON rides(passenger_id);
CREATE INDEX idx_rides_driver ON rides(driver_id);
CREATE INDEX idx_rides_status ON rides(status);
CREATE INDEX idx_payments_ride ON payments(ride_id);
CREATE INDEX idx_drivers_avail ON drivers(is_available, verification_status);

CREATE TABLE support_tickets (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(160) NOT NULL,
    category VARCHAR(40) NOT NULL DEFAULT 'general',
    subject VARCHAR(160) NOT NULL,
    message TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'open',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE password_resets (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email VARCHAR(160) NOT NULL,
    code VARCHAR(10) NOT NULL,
    used BOOLEAN DEFAULT FALSE,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
