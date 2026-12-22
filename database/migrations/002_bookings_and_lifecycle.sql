-- Migration 002: Bookings, Lifecycle History, Route Options, Payments, Wallets, Ratings, Complaints, Notifications

CREATE TABLE IF NOT EXISTS bookings (
    id SERIAL PRIMARY KEY,
    booking_code VARCHAR(24) UNIQUE NOT NULL,
    passenger_id INT NOT NULL REFERENCES passengers(id) ON DELETE CASCADE,
    driver_id INT REFERENCES drivers(id) ON DELETE SET NULL,
    vehicle_id INT NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    pickup_name VARCHAR(160) NOT NULL,
    pickup_lat DOUBLE PRECISION NOT NULL CHECK (pickup_lat BETWEEN -90 AND 90),
    pickup_lng DOUBLE PRECISION NOT NULL CHECK (pickup_lng BETWEEN -180 AND 180),
    drop_name VARCHAR(160) NOT NULL,
    drop_lat DOUBLE PRECISION NOT NULL CHECK (drop_lat BETWEEN -90 AND 90),
    drop_lng DOUBLE PRECISION NOT NULL CHECK (drop_lng BETWEEN -180 AND 180),
    selected_route_name VARCHAR(120) NOT NULL,
    route_type VARCHAR(40) NOT NULL DEFAULT 'ai_recommended',
    route_polyline_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    distance_km NUMERIC(8, 2) NOT NULL CHECK (distance_km > 0),
    estimated_duration_min INT NOT NULL CHECK (estimated_duration_min > 0),
    actual_duration_min INT NOT NULL DEFAULT 0,
    traffic_level VARCHAR(20) NOT NULL DEFAULT 'Moderate',
    ai_confidence NUMERIC(5, 2) NOT NULL DEFAULT 85.0,
    ai_reason TEXT NOT NULL DEFAULT '',
    estimated_fare NUMERIC(10, 2) NOT NULL CHECK (estimated_fare >= 0),
    final_fare NUMERIC(10, 2) NOT NULL CHECK (final_fare >= 0),
    fare_breakdown_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    status VARCHAR(24) NOT NULL CHECK (
        status IN (
            'REQUESTED',
            'DRIVER_ASSIGNED',
            'ACCEPTED',
            'OTP_VERIFIED',
            'RIDE_STARTED',
            'RIDE_COMPLETED',
            'PAYMENT_COMPLETED',
            'CANCELLED',
            'REJECTED',
            'EXPIRED'
        )
    ),
    scheduled_at TIMESTAMP WITH TIME ZONE,
    otp_hash VARCHAR(128) NOT NULL DEFAULT '',
    otp_verified BOOLEAN NOT NULL DEFAULT FALSE,
    otp_expires_at TIMESTAMP WITH TIME ZONE,
    otp_attempts INT NOT NULL DEFAULT 0 CHECK (otp_attempts >= 0),
    live_progress_pct INT NOT NULL DEFAULT 0 CHECK (live_progress_pct BETWEEN 0 AND 100),
    cancel_reason TEXT NOT NULL DEFAULT '',
    payment_timing VARCHAR(20) NOT NULL DEFAULT 'post_ride' CHECK (payment_timing IN ('pre_ride', 'post_ride')),
    payment_status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'refunded', 'waived', 'failed')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    started_at TIMESTAMP WITH TIME ZONE,
    completed_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_bookings_passenger ON bookings(passenger_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_driver ON bookings(driver_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);

CREATE TABLE IF NOT EXISTS booking_status_history (
    id SERIAL PRIMARY KEY,
    booking_id INT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    from_status VARCHAR(24),
    to_status VARCHAR(24) NOT NULL,
    changed_by_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_booking_history_booking ON booking_status_history(booking_id, created_at ASC);

CREATE TABLE IF NOT EXISTS route_options (
    id SERIAL PRIMARY KEY,
    booking_id INT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    provider VARCHAR(40) NOT NULL DEFAULT 'osrm',
    route_name VARCHAR(120) NOT NULL,
    route_type VARCHAR(40) NOT NULL,
    polyline_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    distance_km NUMERIC(8, 2) NOT NULL,
    estimated_duration_min INT NOT NULL,
    historical_duration_min INT NOT NULL DEFAULT 0,
    traffic_level VARCHAR(20) NOT NULL,
    congestion_index NUMERIC(4, 2) NOT NULL DEFAULT 0.30,
    delay_risk_pct INT NOT NULL DEFAULT 10,
    estimated_fare NUMERIC(10, 2) NOT NULL,
    fare_breakdown_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    composite_score NUMERIC(6, 2) NOT NULL DEFAULT 0.0,
    is_recommended BOOLEAN NOT NULL DEFAULT FALSE,
    is_selected BOOLEAN NOT NULL DEFAULT FALSE,
    explanation TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_route_options_booking ON route_options(booking_id);

CREATE TABLE IF NOT EXISTS payments (
    id SERIAL PRIMARY KEY,
    booking_id INT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    passenger_id INT NOT NULL REFERENCES passengers(id) ON DELETE CASCADE,
    amount NUMERIC(10, 2) NOT NULL CHECK (amount >= 0),
    method VARCHAR(24) NOT NULL CHECK (method IN ('upi', 'cash', 'wallet', 'card_gateway')),
    provider VARCHAR(40) NOT NULL DEFAULT 'cash_ledger',
    payment_timing VARCHAR(20) NOT NULL CHECK (payment_timing IN ('pre_ride', 'post_ride')),
    upi_id VARCHAR(120) NOT NULL DEFAULT '',
    idempotency_key VARCHAR(80) UNIQUE,
    transaction_ref VARCHAR(80) NOT NULL,
    webhook_verified BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(20) NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated', 'completed', 'failed', 'refunded')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    paid_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments(booking_id);

CREATE TABLE IF NOT EXISTS wallets (
    id SERIAL PRIMARY KEY,
    user_id INT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (balance >= 0),
    currency VARCHAR(8) NOT NULL DEFAULT 'INR',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
    id SERIAL PRIMARY KEY,
    wallet_id INT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
    booking_id INT REFERENCES bookings(id) ON DELETE SET NULL,
    tx_type VARCHAR(20) NOT NULL CHECK (tx_type IN ('credit', 'debit', 'refund', 'topup')),
    amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
    balance_after NUMERIC(12, 2) NOT NULL CHECK (balance_after >= 0),
    description VARCHAR(200) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallet_tx_wallet ON wallet_transactions(wallet_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ratings (
    id SERIAL PRIMARY KEY,
    booking_id INT UNIQUE NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    passenger_id INT NOT NULL REFERENCES passengers(id) ON DELETE CASCADE,
    driver_id INT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
    stars INT NOT NULL CHECK (stars BETWEEN 1 AND 5),
    tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    comment TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS complaints (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    booking_id INT REFERENCES bookings(id) ON DELETE SET NULL,
    category VARCHAR(40) NOT NULL DEFAULT 'general',
    subject VARCHAR(160) NOT NULL,
    description TEXT NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'resolved', 'closed')),
    admin_notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_complaints_user ON complaints(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    booking_id INT REFERENCES bookings(id) ON DELETE SET NULL,
    event_type VARCHAR(40) NOT NULL,
    title VARCHAR(140) NOT NULL,
    message TEXT NOT NULL,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);

INSERT INTO schema_migrations (version) VALUES ('002_bookings_and_lifecycle') ON CONFLICT (version) DO NOTHING;
