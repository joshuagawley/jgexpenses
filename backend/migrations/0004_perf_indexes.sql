-- Add covering and partial indexes for hot sync, group-listing, bank inbox, and email lookup queries.

CREATE INDEX IF NOT EXISTS idx_group_members_user_id
    ON group_members (user_id, group_id);

CREATE INDEX IF NOT EXISTS idx_fx_rates_to_from_date
    ON fx_rates (to_currency, from_currency, rate_date DESC);

CREATE INDEX IF NOT EXISTS idx_bank_transactions_inbox
    ON bank_transactions (user_id, booked_at DESC)
    WHERE status = 'booked' AND promoted_expense_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_users_lower_email
    ON users (LOWER(email));
