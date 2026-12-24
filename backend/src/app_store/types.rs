use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// App Store notification or transaction environment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum AppStoreEnvironment {
    Production,
    Sandbox,
}

impl AppStoreEnvironment {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Production => "Production",
            Self::Sandbox => "Sandbox",
        }
    }
}

/// Normalized auto-renewable subscription status stored in `app_store_subscriptions`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SubscriptionStatus {
    Active,
    Expired,
    BillingRetry,
    BillingGracePeriod,
    Revoked,
    Unknown,
}

impl SubscriptionStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Expired => "expired",
            Self::BillingRetry => "billing_retry",
            Self::BillingGracePeriod => "billing_grace_period",
            Self::Revoked => "revoked",
            Self::Unknown => "unknown",
        }
    }

    /// Maps Apple's numeric `data.status` when present, falling back to event semantics.
    pub fn from_apple_status_and_event(
        status: Option<i32>,
        notification_type: &str,
        subtype: Option<&str>,
        revoked: bool,
    ) -> Self {
        match status {
            Some(1) => Self::Active,
            Some(2) => Self::Expired,
            Some(3) => Self::BillingRetry,
            Some(4) => Self::BillingGracePeriod,
            Some(5) => Self::Revoked,
            _ if revoked => Self::Revoked,
            _ => Self::from_event(notification_type, subtype),
        }
    }

    fn from_event(notification_type: &str, subtype: Option<&str>) -> Self {
        match notification_type {
            "REFUND" | "REVOKE" => Self::Revoked,
            "EXPIRED" | "GRACE_PERIOD_EXPIRED" => Self::Expired,
            "DID_FAIL_TO_RENEW" if subtype == Some("GRACE_PERIOD") => Self::BillingGracePeriod,
            "DID_FAIL_TO_RENEW" => Self::BillingRetry,
            "SUBSCRIBED" | "DID_RENEW" | "OFFER_REDEEMED" | "REFUND_REVERSED"
            | "RENEWAL_EXTENDED" => Self::Active,
            _ => Self::Unknown,
        }
    }
}

/// Top-level JSON body posted by Apple App Store Server Notifications V2.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationRequest {
    pub signed_payload: String,
}

/// Routing metadata extracted from whichever mutually exclusive V2 payload field is present.
#[derive(Debug, Clone, Copy)]
pub struct NotificationMetadata<'a> {
    pub environment: AppStoreEnvironment,
    pub bundle_id: &'a str,
    pub app_apple_id: Option<i64>,
}

/// Decoded `responseBodyV2DecodedPayload` from Apple App Store Server Notifications V2.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResponseBodyV2DecodedPayload {
    pub notification_type: String,
    pub subtype: Option<String>,
    #[serde(rename = "notificationUUID")]
    pub notification_uuid: Uuid,
    pub version: String,
    pub signed_date: Option<i64>,
    pub data: Option<NotificationData>,
    pub summary: Option<NotificationSummary>,
    pub app_data: Option<NotificationAppData>,
    pub external_purchase_token: Option<ExternalPurchaseToken>,
}

impl ResponseBodyV2DecodedPayload {
    pub fn metadata(&self) -> Option<NotificationMetadata<'_>> {
        if let Some(data) = &self.data {
            return Some(NotificationMetadata {
                environment: data.environment,
                bundle_id: &data.bundle_id,
                app_apple_id: data.app_apple_id,
            });
        }
        if let Some(summary) = &self.summary {
            return Some(NotificationMetadata {
                environment: summary.environment,
                bundle_id: &summary.bundle_id,
                app_apple_id: summary.app_apple_id,
            });
        }
        if let Some(app_data) = &self.app_data {
            return Some(NotificationMetadata {
                environment: app_data.environment,
                bundle_id: &app_data.bundle_id,
                app_apple_id: app_data.app_apple_id,
            });
        }
        self.external_purchase_token.as_ref().map(|token| {
            let environment = if token.external_purchase_id.starts_with("SANDBOX_") {
                AppStoreEnvironment::Sandbox
            } else {
                AppStoreEnvironment::Production
            };
            NotificationMetadata {
                environment,
                bundle_id: &token.bundle_id,
                app_apple_id: token.app_apple_id,
            }
        })
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationData {
    pub app_apple_id: Option<i64>,
    pub bundle_id: String,
    pub bundle_version: Option<String>,
    pub environment: AppStoreEnvironment,
    pub signed_transaction_info: Option<String>,
    pub signed_renewal_info: Option<String>,
    pub status: Option<i32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationSummary {
    pub environment: AppStoreEnvironment,
    pub app_apple_id: Option<i64>,
    pub bundle_id: String,
    pub product_id: Option<String>,
    pub request_identifier: Option<String>,
    pub succeeded_count: Option<i64>,
    pub failed_count: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationAppData {
    pub app_apple_id: Option<i64>,
    pub bundle_id: String,
    pub environment: AppStoreEnvironment,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalPurchaseToken {
    pub external_purchase_id: String,
    pub app_apple_id: Option<i64>,
    pub bundle_id: String,
}

/// Decoded `JWSTransactionDecodedPayload`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JwsTransactionDecodedPayload {
    pub transaction_id: String,
    pub original_transaction_id: String,
    pub web_order_line_item_id: Option<String>,
    pub bundle_id: String,
    pub product_id: String,
    pub subscription_group_identifier: Option<String>,
    pub purchase_date: Option<i64>,
    pub original_purchase_date: Option<i64>,
    pub expires_date: Option<i64>,
    pub quantity: Option<i32>,
    #[serde(rename = "type")]
    pub product_type: Option<String>,
    pub app_account_token: Option<Uuid>,
    pub in_app_ownership_type: Option<String>,
    pub signed_date: Option<i64>,
    pub revocation_date: Option<i64>,
    pub revocation_reason: Option<i32>,
    pub is_upgraded: Option<bool>,
    pub offer_type: Option<i32>,
    pub offer_identifier: Option<String>,
    pub environment: AppStoreEnvironment,
    pub storefront: Option<String>,
    pub storefront_id: Option<String>,
    pub transaction_reason: Option<String>,
    pub currency: Option<String>,
    pub price: Option<i64>,
}

/// Decoded `JWSRenewalInfoDecodedPayload`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JwsRenewalInfoDecodedPayload {
    pub original_transaction_id: String,
    pub auto_renew_product_id: Option<String>,
    pub product_id: Option<String>,
    pub auto_renew_status: Option<i32>,
    pub expiration_intent: Option<i32>,
    pub grace_period_expires_date: Option<i64>,
    pub is_in_billing_retry_period: Option<bool>,
    pub offer_type: Option<i32>,
    pub offer_identifier: Option<String>,
    pub price_increase_status: Option<i32>,
    pub signed_date: Option<i64>,
    pub environment: Option<AppStoreEnvironment>,
    pub recent_subscription_start_date: Option<i64>,
    pub renewal_date: Option<i64>,
    pub renewal_price: Option<i64>,
    pub currency: Option<String>,
    pub app_account_token: Option<Uuid>,
}

/// Cryptographically verified App Store Server Notification V2 with optional decoded inner JWSs.
#[derive(Debug, Clone)]
pub struct VerifiedNotification {
    pub environment: AppStoreEnvironment,
    pub bundle_id: String,
    pub app_apple_id: Option<i64>,
    pub payload: ResponseBodyV2DecodedPayload,
    pub payload_json: serde_json::Value,
    pub transaction: Option<JwsTransactionDecodedPayload>,
    pub transaction_json: Option<serde_json::Value>,
    pub renewal_info: Option<JwsRenewalInfoDecodedPayload>,
    pub renewal_info_json: Option<serde_json::Value>,
}

pub fn ms_to_datetime(ms: Option<i64>) -> Option<DateTime<Utc>> {
    ms.and_then(DateTime::from_timestamp_millis)
}
