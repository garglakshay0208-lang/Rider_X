-- Migration 008: Unified Forgot Password Tokens, Email Verification, Universal TOTP 2FA & Security Audit Logs
-- Preserves all existing tables, users, admin_accounts, admin_mfa, and refresh_tokens without destructive changes.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1 CHECK (token_version >= 1);

-- Extend password_resets cleanly so single-use hashed URL reset tokens (20-min expiry) work alongside legacy rows
ALTER TABLE password_resets
    ADD COLUMN IF NOT EXISTS token_hash VARCHAR(128),
    ADD COLUMN IF NOT EXISTS used_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS ip_address VARCHAR(64) NOT NULL DEFAULT '';

ALTER TABLE password_resets
    ALTER COLUMN code_hash SET DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_password_resets_token_hash
    ON password_resets(token_hash)
    WHERE token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS email_verifications (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email VARCHAR(160) NOT NULL,
    token_hash VARCHAR(128) UNIQUE NOT NULL,
    attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    used_at TIMESTAMP WITH TIME ZONE,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    ip_address VARCHAR(64) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_verifications_user
    ON email_verifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_mfa (
    id SERIAL PRIMARY KEY,
    user_id INT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    secret_enc TEXT NOT NULL,
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    last_used_step BIGINT NOT NULL DEFAULT 0,
    failed_attempts INT NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    locked_until TIMESTAMP WITH TIME ZONE,
    recovery_hashes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    recovery_generated_at TIMESTAMP WITH TIME ZONE,
    enrolled_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mfa_recovery_requests (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_role VARCHAR(20) NOT NULL,
    phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
    token_hash VARCHAR(128) UNIQUE NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'pending' CHECK (
        status IN ('pending', 'pending_admin_review', 'completed', 'rejected', 'expired')
    ),
    reviewed_by_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    review_notes TEXT NOT NULL DEFAULT '',
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    completed_at TIMESTAMP WITH TIME ZONE,
    ip_address VARCHAR(64) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mfa_recovery_user
    ON mfa_recovery_requests(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS platform_security_settings (
    setting_key VARCHAR(64) PRIMARY KEY,
    setting_value VARCHAR(120) NOT NULL,
    updated_by_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

INSERT INTO platform_security_settings (setting_key, setting_value)
VALUES ('driver_2fa_policy', 'recommended')
ON CONFLICT (setting_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS auth_audit_logs (
    id BIGSERIAL PRIMARY KEY,
    user_id INT REFERENCES users(id) ON DELETE SET NULL,
    email VARCHAR(160) NOT NULL DEFAULT '',
    user_role VARCHAR(32) NOT NULL DEFAULT '',
    event_type VARCHAR(80) NOT NULL,
    success BOOLEAN NOT NULL DEFAULT TRUE,
    details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address VARCHAR(64) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_audit_created ON auth_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_auth_audit_user ON auth_audit_logs(user_id, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_auth_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'auth_audit_logs records are append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_auth_audit_immutable ON auth_audit_logs;
CREATE TRIGGER trg_auth_audit_immutable
    BEFORE UPDATE OR DELETE ON auth_audit_logs
    FOR EACH ROW EXECUTE FUNCTION prevent_auth_audit_mutation();

CREATE TABLE IF NOT EXISTS email_delivery_logs (
    id BIGSERIAL PRIMARY KEY,
    user_id INT REFERENCES users(id) ON DELETE SET NULL,
    recipient_email VARCHAR(160) NOT NULL,
    category VARCHAR(40) NOT NULL,
    provider VARCHAR(32) NOT NULL,
    status VARCHAR(32) NOT NULL CHECK (status IN ('delivered', 'failed', 'unconfigured')),
    error_message TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_delivery_created ON email_delivery_logs(created_at DESC);

INSERT INTO schema_migrations (version) VALUES ('008_auth_email_2fa_security') ON CONFLICT (version) DO NOTHING;
