CREATE TABLE IF NOT EXISTS scheduled_settlements (
    id UUID PRIMARY KEY,
    group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    from_user UUID NOT NULL REFERENCES users(id),
    to_user UUID NOT NULL REFERENCES users(id),
    base_amount_minor BIGINT NOT NULL CHECK (base_amount_minor > 0),
    note TEXT,
    frequency TEXT NOT NULL CHECK (frequency IN ('weekly', 'fortnightly', 'monthly')),
    start_date DATE NOT NULL,
    end_date DATE,
    next_run_date DATE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed')),
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (from_user <> to_user),
    CHECK (end_date IS NULL OR end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_scheduled_settlements_group_id
    ON scheduled_settlements (group_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_scheduled_settlements_due
    ON scheduled_settlements (next_run_date)
    WHERE status = 'active' AND next_run_date IS NOT NULL;
