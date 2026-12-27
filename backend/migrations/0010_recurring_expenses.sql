CREATE TABLE IF NOT EXISTS recurring_expenses (
    id UUID PRIMARY KEY,
    group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    paid_by UUID NOT NULL REFERENCES users(id),
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    currency TEXT NOT NULL,
    split JSONB NOT NULL,
    -- Everyone named in `split`, so that a schedule can be found by its people.
    participants UUID[] NOT NULL CHECK (cardinality(participants) > 0),
    frequency TEXT NOT NULL CHECK (frequency IN ('weekly', 'fortnightly', 'monthly')),
    start_date DATE NOT NULL,
    end_date DATE,
    next_run_date DATE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed')),
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (end_date IS NULL OR end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_recurring_expenses_group_id
    ON recurring_expenses (group_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_recurring_expenses_due
    ON recurring_expenses (next_run_date)
    WHERE status = 'active' AND next_run_date IS NOT NULL;
