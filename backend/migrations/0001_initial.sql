-- Core schema for JGExpenses (strictly group-scoped ledger + private bank inbox + job queue)

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY,
    oidc_subject TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS groups (
    id UUID PRIMARY KEY,
    name TEXT NOT NULL,
    base_currency CHAR(3) NOT NULL,
    current_seq BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS group_members (
    group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member',
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, user_id)
);

-- Append-only mutation log per group (event_id provides idempotency across offline retries)
CREATE TABLE IF NOT EXISTS group_events (
    group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    seq BIGINT NOT NULL,
    event_id UUID NOT NULL UNIQUE,
    actor_id UUID NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL,
    payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, seq)
);

CREATE TABLE IF NOT EXISTS receipts (
    id UUID PRIMARY KEY,
    group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    expense_id UUID,
    uploaded_by UUID NOT NULL REFERENCES users(id),
    object_key TEXT NOT NULL,
    parse_status TEXT NOT NULL DEFAULT 'pending',
    parsed_payload JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Strictly owner-private UK Open Banking connections & transaction inbox
CREATE TABLE IF NOT EXISTS bank_connections (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    institution_id TEXT NOT NULL,
    encrypted_tokens BYTEA NOT NULL,
    consent_expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bank_transactions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    connection_id UUID REFERENCES bank_connections(id) ON DELETE SET NULL,
    external_tx_id TEXT NOT NULL,
    amount_minor BIGINT NOT NULL,
    currency CHAR(3) NOT NULL,
    merchant TEXT NOT NULL,
    booked_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'booked',
    promoted_expense_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, external_tx_id)
);

CREATE TABLE IF NOT EXISTS fx_rates (
    rate_date DATE NOT NULL,
    from_currency CHAR(3) NOT NULL,
    to_currency CHAR(3) NOT NULL,
    rate_micros BIGINT NOT NULL CHECK (rate_micros > 0),
    PRIMARY KEY (rate_date, from_currency, to_currency)
);

-- Postgres-backed job queue (SELECT ... FOR UPDATE SKIP LOCKED; avoids Redis/broker ops)
CREATE TABLE IF NOT EXISTS jobs (
    id UUID PRIMARY KEY,
    kind TEXT NOT NULL,
    payload JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INT NOT NULL DEFAULT 0,
    run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_at TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_jobs_runnable
    ON jobs (run_at)
    WHERE status = 'pending';
