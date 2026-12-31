-- Migration 009: Ensure New Accounts Start at ₹0 and Align Legacy Default Balances
-- Non-destructive: preserves every user wallet that has real settled transactions (amount_paise > 0).

UPDATE wallets w
SET balance = 0.00, updated_at = NOW()
WHERE w.balance_paise = 0
  AND w.balance = 2000.00
  AND NOT EXISTS (
      SELECT 1 FROM wallet_transactions wt
      WHERE wt.wallet_id = w.id
        AND wt.amount_paise > 0
        AND wt.status = 'completed'
  );

INSERT INTO schema_migrations (version) VALUES ('009_wallet_default_zero') ON CONFLICT (version) DO NOTHING;
