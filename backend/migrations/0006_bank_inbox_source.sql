ALTER TABLE bank_transactions
    ADD COLUMN IF NOT EXISTS bank_name TEXT NOT NULL DEFAULT 'Monzo';
