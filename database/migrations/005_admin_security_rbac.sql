-- Migration 005: Secure Admin Provisioning, Granular RBAC, TOTP MFA & Immutable Audit Logging
-- Preserves all existing tables and records cleanly.

CREATE TABLE IF NOT EXISTS admin_accounts (
    id SERIAL PRIMARY KEY,
    user_id INT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    admin_role VARCHAR(32) NOT NULL CHECK (
        admin_role IN ('SUPER_ADMIN', 'OPERATIONS_ADMIN', 'SUPPORT_ADMIN', 'FINANCE_ADMIN')
    ),
    is_suspended BOOLEAN NOT NULL DEFAULT FALSE,
    mfa_enforced BOOLEAN NOT NULL DEFAULT TRUE,
    token_version INT NOT NULL DEFAULT 1 CHECK (token_version >= 1),
    last_mfa_at TIMESTAMP WITH TIME ZONE,
    invited_by_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_by_bootstrap BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_accounts_role ON admin_accounts(admin_role, is_suspended);

CREATE TABLE IF NOT EXISTS admin_permissions (
    key VARCHAR(64) PRIMARY KEY,
    description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_role_permissions (
    admin_role VARCHAR(32) NOT NULL CHECK (
        admin_role IN ('SUPER_ADMIN', 'OPERATIONS_ADMIN', 'SUPPORT_ADMIN', 'FINANCE_ADMIN')
    ),
    permission_key VARCHAR(64) NOT NULL REFERENCES admin_permissions(key) ON DELETE CASCADE,
    PRIMARY KEY (admin_role, permission_key)
);

CREATE TABLE IF NOT EXISTS admin_invitations (
    id SERIAL PRIMARY KEY,
    email VARCHAR(160) NOT NULL,
    admin_role VARCHAR(32) NOT NULL CHECK (
        admin_role IN ('OPERATIONS_ADMIN', 'SUPPORT_ADMIN', 'FINANCE_ADMIN')
    ),
    token_hash VARCHAR(128) UNIQUE NOT NULL,
    invited_by_user_id INT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    accepted_at TIMESTAMP WITH TIME ZONE,
    accepted_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    revoked_at TIMESTAMP WITH TIME ZONE,
    revoked_by_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_invitations_email ON admin_invitations(LOWER(TRIM(email)));
CREATE INDEX IF NOT EXISTS idx_admin_invitations_active ON admin_invitations(expires_at)
    WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS admin_mfa (
    id SERIAL PRIMARY KEY,
    user_id INT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    secret_enc TEXT NOT NULL,
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    last_used_step BIGINT NOT NULL DEFAULT 0,
    failed_attempts INT NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    locked_until TIMESTAMP WITH TIME ZONE,
    recovery_hashes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    enrolled_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id BIGSERIAL PRIMARY KEY,
    actor_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    actor_email VARCHAR(160) NOT NULL DEFAULT '',
    actor_admin_role VARCHAR(32) NOT NULL DEFAULT '',
    action VARCHAR(80) NOT NULL,
    target_type VARCHAR(40) NOT NULL DEFAULT '',
    target_id VARCHAR(80) NOT NULL DEFAULT '',
    details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address VARCHAR(64) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_actor ON admin_audit_logs(actor_user_id, action);

-- Enforce append-only immutability on admin_audit_logs against ordinary modification or deletion
CREATE OR REPLACE FUNCTION prevent_admin_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'admin_audit_logs records are append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_admin_audit_immutable ON admin_audit_logs;
CREATE TRIGGER trg_admin_audit_immutable
    BEFORE UPDATE OR DELETE ON admin_audit_logs
    FOR EACH ROW EXECUTE FUNCTION prevent_admin_audit_mutation();

-- Seed Granular Administrative Permissions
INSERT INTO admin_permissions (key, description) VALUES
    ('overview:read',       'Read Admin KPIs and operational dashboards'),
    ('passengers:manage',   'View, search, suspend, and reactivate passenger accounts'),
    ('drivers:verify',      'Review driver KYC docs, approve/reject, or suspend drivers'),
    ('bookings:monitor',    'View all bookings, assignments, and failed/cancelled states'),
    ('vehicles:manage',     'Manage fleet categories, pricing tiers, and availability'),
    ('payments:monitor',    'Monitor transactions, settlement states, and revenue'),
    ('finance:sensitive',   'Authorize sensitive financial operations, refunds, and rate updates'),
    ('complaints:manage',   'Inspect, assign, and resolve passenger/driver complaints'),
    ('analytics:view',      'Access platform analytics and service health'),
    ('system:config',       'Modify platform configuration and fare controls'),
    ('audit:view',          'Inspect immutable administrative audit logs'),
    ('invitations:manage',  'Create, list, and revoke scoped administrator invitations'),
    ('admins:manage',       'Manage admin role assignments, suspensions, and session revocation')
ON CONFLICT (key) DO NOTHING;

-- Seed Role-to-Permission Matrix
INSERT INTO admin_role_permissions (admin_role, permission_key) VALUES
    -- SUPER_ADMIN: full permissions
    ('SUPER_ADMIN', 'overview:read'),
    ('SUPER_ADMIN', 'passengers:manage'),
    ('SUPER_ADMIN', 'drivers:verify'),
    ('SUPER_ADMIN', 'bookings:monitor'),
    ('SUPER_ADMIN', 'vehicles:manage'),
    ('SUPER_ADMIN', 'payments:monitor'),
    ('SUPER_ADMIN', 'finance:sensitive'),
    ('SUPER_ADMIN', 'complaints:manage'),
    ('SUPER_ADMIN', 'analytics:view'),
    ('SUPER_ADMIN', 'system:config'),
    ('SUPER_ADMIN', 'audit:view'),
    ('SUPER_ADMIN', 'invitations:manage'),
    ('SUPER_ADMIN', 'admins:manage'),

    -- OPERATIONS_ADMIN: fleet, drivers, bookings, passengers
    ('OPERATIONS_ADMIN', 'overview:read'),
    ('OPERATIONS_ADMIN', 'passengers:manage'),
    ('OPERATIONS_ADMIN', 'drivers:verify'),
    ('OPERATIONS_ADMIN', 'bookings:monitor'),
    ('OPERATIONS_ADMIN', 'vehicles:manage'),
    ('OPERATIONS_ADMIN', 'complaints:manage'),
    ('OPERATIONS_ADMIN', 'analytics:view'),

    -- SUPPORT_ADMIN: passenger support, tickets, booking lookups
    ('SUPPORT_ADMIN', 'overview:read'),
    ('SUPPORT_ADMIN', 'passengers:manage'),
    ('SUPPORT_ADMIN', 'bookings:monitor'),
    ('SUPPORT_ADMIN', 'complaints:manage'),
    ('SUPPORT_ADMIN', 'analytics:view'),

    -- FINANCE_ADMIN: payments, refunds, fare configuration, revenue analytics
    ('FINANCE_ADMIN', 'overview:read'),
    ('FINANCE_ADMIN', 'bookings:monitor'),
    ('FINANCE_ADMIN', 'vehicles:manage'),
    ('FINANCE_ADMIN', 'payments:monitor'),
    ('FINANCE_ADMIN', 'finance:sensitive'),
    ('FINANCE_ADMIN', 'analytics:view')
ON CONFLICT DO NOTHING;

INSERT INTO schema_migrations (version) VALUES ('005_admin_security_rbac') ON CONFLICT (version) DO NOTHING;
