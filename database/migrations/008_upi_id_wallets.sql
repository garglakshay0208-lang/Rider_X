-- Migration 008: Standalone UPI-ID-Only Persistent Wallets & Transactions
-- Allows creating, funding via UPI/QR, spending from, and inspecting wallets keyed strictly by UPI ID.

CREATE TABLE IF NOT EXISTS upi_wallets (
    id SERIAL PRIMARY KEY,
    upi_id VARCHAR(120) UNIQUE NOT NULL,
    holder_name VARCHAR(120) NOT NULL DEFAULT '',
    balance_paise BIGINT NOT NULL DEFAULT 0 CHECK (balance_paise >= 0),
    total_added_paise BIGINT NOT NULL DEFAULT 0 CHECK (total_added_paise >= 0),
    total_spent_paise BIGINT NOT NULL DEFAULT 0 CHECK (total_spent_paise >= 0),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS upi_wallet_transactions (
    id SERIAL PRIMARY KEY,
    upi_wallet_id INT NOT NULL REFERENCES upi_wallets(id) ON DELETE CASCADE,
    upi_id VARCHAR(120) NOT NULL,
    tx_type VARCHAR(24) NOT NULL CHECK (tx_type IN ('topup', 'credit', 'debit')),
    status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed', 'cancelled')),
    amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
    balance_after_paise BIGINT NOT NULL DEFAULT 0,
    order_id VARCHAR(120) NOT NULL DEFAULT '',
    payment_id VARCHAR(120) NOT NULL DEFAULT '',
    upi_intent_uri TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_upi_wallet_tx_upi ON upi_wallet_transactions(upi_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_upi_wallet_tx_order ON upi_wallet_transactions(order_id);

INSERT INTO schema_migrations (version) VALUES ('008_upi_id_wallets') ON CONFLICT (version) DO NOTHING;
