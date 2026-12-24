use chrono::{DateTime, Utc};
use sqlx::{FromRow, Postgres, Row, Transaction, postgres::PgRow};
use uuid::Uuid;

use crate::{
    app_store::{AppStoreEnvironment, SubscriptionStatus, VerifiedNotification, ms_to_datetime},
    error::ApiError,
};

use super::PgLedgerStore;

/// Outcome of persisting a verified App Store Server Notification V2 event.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RecordNotificationOutcome {
    pub duplicate: bool,
    pub status: Option<SubscriptionStatus>,
}

/// Persisted snapshot of an App Store auto-renewable subscription.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppStoreSubscriptionRow {
    pub environment: String,
    pub original_transaction_id: String,
    pub user_id: Option<Uuid>,
    pub app_account_token: Option<Uuid>,
    pub bundle_id: String,
    pub product_id: String,
    pub subscription_group_id: Option<String>,
    pub latest_transaction_id: String,
    pub status: String,
    pub auto_renew_status: Option<bool>,
    pub auto_renew_product_id: Option<String>,
    pub in_app_ownership_type: Option<String>,
    pub original_purchase_at: Option<DateTime<Utc>>,
    pub purchase_at: Option<DateTime<Utc>>,
    pub expires_at: Option<DateTime<Utc>>,
    pub grace_period_expires_at: Option<DateTime<Utc>>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub revocation_reason: Option<i16>,
    pub expiration_intent: Option<i16>,
    pub last_notification_uuid: Uuid,
    pub last_notification_type: String,
    pub last_notification_subtype: Option<String>,
    pub last_signed_at: Option<DateTime<Utc>>,
}

impl<'r> FromRow<'r, PgRow> for AppStoreSubscriptionRow {
    fn from_row(row: &'r PgRow) -> Result<Self, sqlx::Error> {
        Ok(Self {
            environment: row.try_get("environment")?,
            original_transaction_id: row.try_get("original_transaction_id")?,
            user_id: row.try_get("user_id")?,
            app_account_token: row.try_get("app_account_token")?,
            bundle_id: row.try_get("bundle_id")?,
            product_id: row.try_get("product_id")?,
            subscription_group_id: row.try_get("subscription_group_id")?,
            latest_transaction_id: row.try_get("latest_transaction_id")?,
            status: row.try_get("status")?,
            auto_renew_status: row.try_get("auto_renew_status")?,
            auto_renew_product_id: row.try_get("auto_renew_product_id")?,
            in_app_ownership_type: row.try_get("in_app_ownership_type")?,
            original_purchase_at: row.try_get("original_purchase_at")?,
            purchase_at: row.try_get("purchase_at")?,
            expires_at: row.try_get("expires_at")?,
            grace_period_expires_at: row.try_get("grace_period_expires_at")?,
            revoked_at: row.try_get("revoked_at")?,
            revocation_reason: row.try_get("revocation_reason")?,
            expiration_intent: row.try_get("expiration_intent")?,
            last_notification_uuid: row.try_get("last_notification_uuid")?,
            last_notification_type: row.try_get("last_notification_type")?,
            last_notification_subtype: row.try_get("last_notification_subtype")?,
            last_signed_at: row.try_get("last_signed_at")?,
        })
    }
}

fn to_i16(value: Option<i32>) -> Option<i16> {
    value.and_then(|v| i16::try_from(v).ok())
}

async fn resolve_user_id(
    tx: &mut Transaction<'_, Postgres>,
    app_account_token: Option<Uuid>,
) -> Result<Option<Uuid>, ApiError> {
    let Some(token) = app_account_token else {
        return Ok(None);
    };
    let user_id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE id = $1")
        .bind(token)
        .fetch_optional(&mut **tx)
        .await?;
    Ok(user_id)
}

const UPSERT_SUBSCRIPTION_SQL: &str = "INSERT INTO app_store_subscriptions (
    environment, original_transaction_id, user_id, app_account_token,
    bundle_id, product_id, subscription_group_id, latest_transaction_id,
    status, auto_renew_status, auto_renew_product_id, in_app_ownership_type,
    original_purchase_at, purchase_at, expires_at, grace_period_expires_at,
    revoked_at, revocation_reason, expiration_intent,
    last_notification_uuid, last_notification_type, last_notification_subtype,
    last_signed_at
) VALUES (
    $1, $2, $3, $4,
    $5, $6, $7, $8,
    $9, $10, $11, $12,
    $13, $14, $15, $16,
    $17, $18, $19,
    $20, $21, $22,
    $23
)
ON CONFLICT (environment, original_transaction_id) DO UPDATE SET
    user_id = COALESCE(EXCLUDED.user_id, app_store_subscriptions.user_id),
    app_account_token = COALESCE(EXCLUDED.app_account_token, app_store_subscriptions.app_account_token),
    bundle_id = EXCLUDED.bundle_id,
    product_id = EXCLUDED.product_id,
    subscription_group_id = EXCLUDED.subscription_group_id,
    latest_transaction_id = EXCLUDED.latest_transaction_id,
    status = EXCLUDED.status,
    auto_renew_status = EXCLUDED.auto_renew_status,
    auto_renew_product_id = EXCLUDED.auto_renew_product_id,
    in_app_ownership_type = EXCLUDED.in_app_ownership_type,
    original_purchase_at = EXCLUDED.original_purchase_at,
    purchase_at = EXCLUDED.purchase_at,
    expires_at = EXCLUDED.expires_at,
    grace_period_expires_at = EXCLUDED.grace_period_expires_at,
    revoked_at = EXCLUDED.revoked_at,
    revocation_reason = EXCLUDED.revocation_reason,
    expiration_intent = EXCLUDED.expiration_intent,
    last_notification_uuid = EXCLUDED.last_notification_uuid,
    last_notification_type = EXCLUDED.last_notification_type,
    last_notification_subtype = EXCLUDED.last_notification_subtype,
    last_signed_at = EXCLUDED.last_signed_at,
    updated_at = NOW()
WHERE app_store_subscriptions.last_signed_at IS NULL
   OR EXCLUDED.last_signed_at IS NULL
   OR EXCLUDED.last_signed_at >= app_store_subscriptions.last_signed_at";

async fn upsert_subscription(
    tx: &mut Transaction<'_, Postgres>,
    verified: &VerifiedNotification,
) -> Result<Option<SubscriptionStatus>, ApiError> {
    let Some(tx_info) = &verified.transaction else {
        return Ok(None);
    };
    let renewal = verified.renewal_info.as_ref();
    let app_account_token = tx_info
        .app_account_token
        .or_else(|| renewal.and_then(|r| r.app_account_token));
    let user_id = resolve_user_id(tx, app_account_token).await?;

    let apple_status = verified.payload.data.as_ref().and_then(|d| d.status);
    let status = SubscriptionStatus::from_apple_status_and_event(
        apple_status,
        &verified.payload.notification_type,
        verified.payload.subtype.as_deref(),
        tx_info.revocation_date.is_some(),
    );
    let signed_at = ms_to_datetime(verified.payload.signed_date.or(tx_info.signed_date));

    sqlx::query(UPSERT_SUBSCRIPTION_SQL)
        .bind(verified.environment.as_str())
        .bind(&tx_info.original_transaction_id)
        .bind(user_id)
        .bind(app_account_token)
        .bind(&verified.bundle_id)
        .bind(&tx_info.product_id)
        .bind(tx_info.subscription_group_identifier.as_deref())
        .bind(&tx_info.transaction_id)
        .bind(status.as_str())
        .bind(renewal.and_then(|r| r.auto_renew_status.map(|v| v == 1)))
        .bind(renewal.and_then(|r| r.auto_renew_product_id.as_deref()))
        .bind(tx_info.in_app_ownership_type.as_deref())
        .bind(ms_to_datetime(tx_info.original_purchase_date))
        .bind(ms_to_datetime(tx_info.purchase_date))
        .bind(ms_to_datetime(tx_info.expires_date))
        .bind(ms_to_datetime(
            renewal.and_then(|r| r.grace_period_expires_date),
        ))
        .bind(ms_to_datetime(tx_info.revocation_date))
        .bind(to_i16(tx_info.revocation_reason))
        .bind(to_i16(renewal.and_then(|r| r.expiration_intent)))
        .bind(verified.payload.notification_uuid)
        .bind(&verified.payload.notification_type)
        .bind(verified.payload.subtype.as_deref())
        .bind(signed_at)
        .execute(&mut **tx)
        .await?;

    Ok(Some(status))
}

impl PgLedgerStore {
    /// Persists a verified App Store Server Notification V2 event and updates subscription state
    /// inside a single transaction. Duplicate `notification_uuid` deliveries are ignored safely.
    pub async fn record_app_store_notification(
        &self,
        verified: &VerifiedNotification,
    ) -> Result<RecordNotificationOutcome, ApiError> {
        let mut tx = self.pool.begin().await?;
        let tx_info = verified.transaction.as_ref();
        let renewal = verified.renewal_info.as_ref();
        let original_transaction_id = tx_info
            .map(|t| t.original_transaction_id.as_str())
            .or_else(|| renewal.map(|r| r.original_transaction_id.as_str()));
        let app_account_token = tx_info
            .and_then(|t| t.app_account_token)
            .or_else(|| renewal.and_then(|r| r.app_account_token));
        let apple_status = to_i16(verified.payload.data.as_ref().and_then(|d| d.status));

        let res = sqlx::query(
            "INSERT INTO app_store_notifications (
                notification_uuid, environment, notification_type, subtype, version,
                bundle_id, app_apple_id, original_transaction_id, transaction_id,
                product_id, app_account_token, status, signed_at,
                decoded_payload, decoded_transaction, decoded_renewal_info
             ) VALUES (
                $1, $2, $3, $4, $5,
                $6, $7, $8, $9,
                $10, $11, $12, $13,
                $14, $15, $16
             )
             ON CONFLICT (notification_uuid) DO NOTHING",
        )
        .bind(verified.payload.notification_uuid)
        .bind(verified.environment.as_str())
        .bind(&verified.payload.notification_type)
        .bind(verified.payload.subtype.as_deref())
        .bind(&verified.payload.version)
        .bind(&verified.bundle_id)
        .bind(verified.app_apple_id)
        .bind(original_transaction_id)
        .bind(tx_info.map(|t| t.transaction_id.as_str()))
        .bind(tx_info.map(|t| t.product_id.as_str()))
        .bind(app_account_token)
        .bind(apple_status)
        .bind(ms_to_datetime(verified.payload.signed_date))
        .bind(&verified.payload_json)
        .bind(&verified.transaction_json)
        .bind(&verified.renewal_info_json)
        .execute(&mut *tx)
        .await?;

        if res.rows_affected() == 0 {
            tx.commit().await?;
            return Ok(RecordNotificationOutcome {
                duplicate: true,
                status: None,
            });
        }

        let status = upsert_subscription(&mut tx, verified).await?;
        tx.commit().await?;
        Ok(RecordNotificationOutcome {
            duplicate: false,
            status,
        })
    }

    pub async fn get_app_store_subscription(
        &self,
        environment: AppStoreEnvironment,
        original_transaction_id: &str,
    ) -> Result<Option<AppStoreSubscriptionRow>, ApiError> {
        let row = sqlx::query_as(
            "SELECT
                environment, original_transaction_id, user_id, app_account_token,
                bundle_id, product_id, subscription_group_id, latest_transaction_id,
                status, auto_renew_status, auto_renew_product_id, in_app_ownership_type,
                original_purchase_at, purchase_at, expires_at, grace_period_expires_at,
                revoked_at, revocation_reason, expiration_intent,
                last_notification_uuid, last_notification_type, last_notification_subtype,
                last_signed_at
             FROM app_store_subscriptions
             WHERE environment = $1 AND original_transaction_id = $2",
        )
        .bind(environment.as_str())
        .bind(original_transaction_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row)
    }
}
