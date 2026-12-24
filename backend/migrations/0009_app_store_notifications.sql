CREATE TABLE IF NOT EXISTS app_store_notifications (
    notification_uuid UUID PRIMARY KEY,
    environment TEXT NOT NULL CHECK (environment IN ('Production', 'Sandbox')),
    notification_type TEXT NOT NULL,
    subtype TEXT,
    version TEXT NOT NULL,
    bundle_id TEXT NOT NULL,
    app_apple_id BIGINT,
    original_transaction_id TEXT,
    transaction_id TEXT,
    product_id TEXT,
    app_account_token UUID,
    status SMALLINT,
    signed_at TIMESTAMPTZ,
    decoded_payload JSONB NOT NULL,
    decoded_transaction JSONB,
    decoded_renewal_info JSONB,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_store_notifications_original_tx
    ON app_store_notifications (environment, original_transaction_id, received_at DESC)
    WHERE original_transaction_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_store_notifications_account_token
    ON app_store_notifications (app_account_token, received_at DESC)
    WHERE app_account_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS app_store_subscriptions (
    environment TEXT NOT NULL CHECK (environment IN ('Production', 'Sandbox')),
    original_transaction_id TEXT NOT NULL,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    app_account_token UUID,
    bundle_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    subscription_group_id TEXT,
    latest_transaction_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'expired', 'billing_retry', 'billing_grace_period', 'revoked', 'unknown')),
    auto_renew_status BOOLEAN,
    auto_renew_product_id TEXT,
    in_app_ownership_type TEXT,
    original_purchase_at TIMESTAMPTZ,
    purchase_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,
    grace_period_expires_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    revocation_reason SMALLINT,
    expiration_intent SMALLINT,
    last_notification_uuid UUID NOT NULL REFERENCES app_store_notifications(notification_uuid),
    last_notification_type TEXT NOT NULL,
    last_notification_subtype TEXT,
    last_signed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (environment, original_transaction_id)
);

CREATE INDEX IF NOT EXISTS idx_app_store_subscriptions_user
    ON app_store_subscriptions (user_id, environment)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_store_subscriptions_account_token
    ON app_store_subscriptions (app_account_token, environment)
    WHERE app_account_token IS NOT NULL;
