-- Migration 007: UPI Channel & Masked VPA Tracking on Wallet Recharges

ALTER TABLE wallet_recharges
    ADD COLUMN IF NOT EXISTS payment_channel VARCHAR(24) NOT NULL DEFAULT 'gateway',
    ADD COLUMN IF NOT EXISTS upi_id VARCHAR(120) NOT NULL DEFAULT '';

INSERT INTO schema_migrations (version) VALUES ('007_wallet_upi_channel') ON CONFLICT (version) DO NOTHING;
