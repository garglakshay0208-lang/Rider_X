-- Migration 006: Authoritative Integer-Paise Wallet Ledger, Gateway Orders, Refunds & Reconciliation
-- Non-destructive & reversible: preserves existing wallets, wallet_transactions, payments, and bookings records.

ALTER TABLE wallets
    ADD COLUMN IF NOT EXISTS balance_paise BIGINT NOT NULL DEFAULT 0 CHECK (balance_paise >= 0),
    ADD COLUMN IF NOT EXISTS promo_balance_paise BIGINT NOT NULL DEFAULT 0 CHECK (promo_balance_paise >= 0),
    ADD COLUMN IF NOT EXISTS promo_expires_at TIMESTAMP WITH TIME ZONE;

-- Safely backfill integer paise balances for any existing rupee rows not yet migrated
UPDATE wallets
SET balance_paise = ROUND(balance * 100)::BIGINT
WHERE balance_paise = 0 AND balance > 0;

ALTER TABLE payments
    ADD COLUMN IF NOT EXISTS amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (amount_paise >= 0),
    ADD COLUMN IF NOT EXISTS cash_applied_paise BIGINT NOT NULL DEFAULT 0 CHECK (cash_applied_paise >= 0),
    ADD COLUMN IF NOT EXISTS promo_applied_paise BIGINT NOT NULL DEFAULT 0 CHECK (promo_applied_paise >= 0),
    ADD COLUMN IF NOT EXISTS gateway_order_id VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS gateway_payment_id VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS gateway_signature VARCHAR(256) NOT NULL DEFAULT '';

UPDATE payments
SET amount_paise = ROUND(amount * 100)::BIGINT
WHERE amount_paise = 0 AND amount > 0;

CREATE TABLE IF NOT EXISTS wallet_recharges (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    wallet_id INT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
    amount_paise BIGINT NOT NULL CHECK (amount_paise BETWEEN 100 AND 5000000),
    currency VARCHAR(8) NOT NULL DEFAULT 'INR',
    provider VARCHAR(32) NOT NULL DEFAULT 'razorpay',
    gateway_order_id VARCHAR(120) UNIQUE NOT NULL,
    gateway_payment_id VARCHAR(120) NOT NULL DEFAULT '',
    gateway_signature VARCHAR(256) NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL DEFAULT 'created' CHECK (
        status IN ('created', 'pending', 'paid', 'failed', 'expired', 'cancelled')
    ),
    idempotency_key VARCHAR(100) UNIQUE,
    failure_reason TEXT NOT NULL DEFAULT '',
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    verified_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallet_recharges_user ON wallet_recharges(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_recharges_status ON wallet_recharges(status, expires_at);

CREATE TABLE IF NOT EXISTS refunds (
    id SERIAL PRIMARY KEY,
    booking_id INT UNIQUE NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    payment_id INT UNIQUE REFERENCES payments(id) ON DELETE CASCADE,
    wallet_id INT REFERENCES wallets(id) ON DELETE SET NULL,
    amount_paise BIGINT NOT NULL CHECK (amount_paise >= 0),
    policy_applied VARCHAR(64) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed')),
    reason TEXT NOT NULL DEFAULT '',
    initiated_by_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_refunds_wallet ON refunds(wallet_id, created_at DESC);

ALTER TABLE wallet_transactions
    ADD COLUMN IF NOT EXISTS amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (amount_paise >= 0),
    ADD COLUMN IF NOT EXISTS balance_after_paise BIGINT NOT NULL DEFAULT 0 CHECK (balance_after_paise >= 0),
    ADD COLUMN IF NOT EXISTS category VARCHAR(32) NOT NULL DEFAULT 'credit' CHECK (
        category IN ('credit', 'debit', 'recharge', 'ride_payment', 'refund', 'promo_credit', 'promo_expiry', 'admin_adjustment')
    ),
    ADD COLUMN IF NOT EXISTS balance_bucket VARCHAR(16) NOT NULL DEFAULT 'cash' CHECK (
        balance_bucket IN ('cash', 'promo')
    ),
    ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'completed' CHECK (
        status IN ('pending', 'completed', 'failed', 'cancelled')
    ),
    ADD COLUMN IF NOT EXISTS payment_id INT REFERENCES payments(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS recharge_id INT REFERENCES wallet_recharges(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS refund_id INT REFERENCES refunds(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS gateway_ref VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(100) UNIQUE,
    ADD COLUMN IF NOT EXISTS metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Preserve & backfill existing ledger rows cleanly
UPDATE wallet_transactions
SET
    amount_paise = CASE WHEN amount_paise = 0 THEN ROUND(amount * 100)::BIGINT ELSE amount_paise END,
    balance_after_paise = CASE WHEN balance_after_paise = 0 THEN ROUND(balance_after * 100)::BIGINT ELSE balance_after_paise END,
    category = CASE
        WHEN tx_type = 'topup' THEN 'recharge'
        WHEN tx_type = 'refund' THEN 'refund'
        WHEN tx_type = 'debit' AND booking_id IS NOT NULL THEN 'ride_payment'
        ELSE tx_type
    END
WHERE amount_paise = 0;

CREATE INDEX IF NOT EXISTS idx_wallet_tx_filter ON wallet_transactions(wallet_id, category, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_booking ON wallet_transactions(booking_id) WHERE booking_id IS NOT NULL;

-- Protect completed ledger entries against silent tampering or deletion
CREATE OR REPLACE FUNCTION prevent_settled_wallet_tx_mutation()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'wallet_transactions ledger rows cannot be deleted';
    END IF;
    IF OLD.status = 'completed' THEN
        RAISE EXCEPTION 'settled wallet_transactions ledger row (id=%) is immutable', OLD.id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_wallet_tx_immutable ON wallet_transactions;
CREATE TRIGGER trg_wallet_tx_immutable
    BEFORE UPDATE OR DELETE ON wallet_transactions
    FOR EACH ROW EXECUTE FUNCTION prevent_settled_wallet_tx_mutation();

INSERT INTO schema_migrations (version) VALUES ('006_wallet_paise_gateway') ON CONFLICT (version) DO NOTHING;
