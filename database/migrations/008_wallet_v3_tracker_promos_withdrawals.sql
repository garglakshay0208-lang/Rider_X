-- Migration 008: Persistent INR 0 Init Sync, Monthly Expense Indexes, Refund Lifecycle, Promo Campaigns & Withdrawals
-- Non-destructive & reversible: preserves all existing wallets, transactions, bookings, payments, and refunds.

-- 1. Support full refund lifecycle statuses (PENDING, PROCESSING, SUCCESSFUL, FAILED) & route metadata
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'refunds'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%status%'
    LOOP
        EXECUTE format('ALTER TABLE refunds DROP CONSTRAINT %I', r.conname);
    END LOOP;
END $$;

ALTER TABLE refunds
    ADD COLUMN IF NOT EXISTS refund_route VARCHAR(32) NOT NULL DEFAULT 'wallet',
    ADD COLUMN IF NOT EXISTS gateway_refund_id VARCHAR(120) NOT NULL DEFAULT '';

ALTER TABLE refunds
    ADD CONSTRAINT refunds_status_check CHECK (
        status IN ('pending', 'completed', 'failed', 'PENDING', 'PROCESSING', 'SUCCESSFUL', 'FAILED')
    );

-- 2. Extend wallet_transactions categories (deposit, withdrawal) + passenger & payment_method audit fields
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'wallet_transactions'::regclass AND contype = 'c'
          AND (pg_get_constraintdef(oid) ILIKE '%category%' OR pg_get_constraintdef(oid) ILIKE '%tx_type%')
    LOOP
        EXECUTE format('ALTER TABLE wallet_transactions DROP CONSTRAINT %I', r.conname);
    END LOOP;
END $$;

ALTER TABLE wallet_transactions
    ADD COLUMN IF NOT EXISTS payment_method VARCHAR(32) NOT NULL DEFAULT 'wallet',
    ADD COLUMN IF NOT EXISTS passenger_id INT REFERENCES passengers(id) ON DELETE SET NULL;

ALTER TABLE wallet_transactions
    ADD CONSTRAINT wallet_transactions_tx_type_check CHECK (
        tx_type IN ('credit', 'debit', 'refund', 'topup')
    ),
    ADD CONSTRAINT wallet_transactions_category_check CHECK (
        category IN (
            'credit', 'debit', 'deposit', 'recharge', 'ride_payment',
            'refund', 'promo_credit', 'promo_expiry', 'withdrawal', 'admin_adjustment'
        )
    );

-- Backfill passenger_id cleanly where missing (safe; only fills NULLs without touching balance/status)
UPDATE wallet_transactions wt
SET passenger_id = p.id
FROM wallets w
JOIN passengers p ON p.user_id = w.user_id
WHERE wt.wallet_id = w.id AND wt.passenger_id IS NULL;

-- 3. Promotional Campaigns & Per-User Duplicate-Safe Redemptions (Section 12)
CREATE TABLE IF NOT EXISTS promo_campaigns (
    id SERIAL PRIMARY KEY,
    code VARCHAR(40) UNIQUE NOT NULL,
    title VARCHAR(140) NOT NULL,
    reward_type VARCHAR(32) NOT NULL CHECK (
        reward_type IN ('NEW_PASSENGER', 'FIRST_RIDE', 'REFERRAL', 'FESTIVAL', 'CAMPAIGN')
    ),
    amount_paise BIGINT NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 500000),
    valid_days INT NOT NULL DEFAULT 30 CHECK (valid_days BETWEEN 1 AND 365),
    max_uses INT NOT NULL DEFAULT 1000 CHECK (max_uses >= 1),
    used_count INT NOT NULL DEFAULT 0 CHECK (used_count >= 0),
    eligibility_note TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    expires_at TIMESTAMP WITH TIME ZONE,
    created_by_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS promo_redemptions (
    id SERIAL PRIMARY KEY,
    campaign_id INT NOT NULL REFERENCES promo_campaigns(id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    wallet_tx_id INT REFERENCES wallet_transactions(id) ON DELETE SET NULL,
    amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
    redeemed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (campaign_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_promo_redemptions_user ON promo_redemptions(user_id, redeemed_at DESC);

-- 4. Withdrawal Regulatory Assessment & Controlled Request Ledger (Section 13)
CREATE TABLE IF NOT EXISTS withdrawal_requests (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    wallet_id INT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
    amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
    bank_last4 VARCHAR(8) NOT NULL DEFAULT '',
    ifsc_code VARCHAR(16) NOT NULL DEFAULT '',
    status VARCHAR(32) NOT NULL DEFAULT 'DISABLED_REGULATORY' CHECK (
        status IN ('ASSESSMENT_ONLY', 'DISABLED_REGULATORY', 'PENDING_KYC', 'REJECTED', 'COMPLETED')
    ),
    regulatory_note TEXT NOT NULL DEFAULT '',
    reviewed_by_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- 5. Indexes for Monthly/Yearly Travel Expense Tracker & Paginated Ledger Queries
CREATE INDEX IF NOT EXISTS idx_payments_monthly ON payments(passenger_id, status, paid_at DESC)
    WHERE status IN ('completed', 'refunded');
CREATE INDEX IF NOT EXISTS idx_refunds_monthly ON refunds(wallet_id, status, created_at DESC);

INSERT INTO schema_migrations (version) VALUES ('008_wallet_v3_tracker_promos_withdrawals') ON CONFLICT (version) DO NOTHING;
