use axum::body::Bytes;
use chrono::NaiveDate;
use jgexpenses_domain::{Currency, FxRate, LineItem};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::ApiError;

/// Vendor-agnostic object storage boundary (`MinIO` / local disk in dev; R2, S3, B2, or GCS in prod).
pub trait ObjectStore: Send + Sync {
    fn put_object(
        &self,
        key: &str,
        bytes: Bytes,
        content_type: &str,
    ) -> impl Future<Output = Result<(), ApiError>> + Send;

    fn get_object(&self, key: &str) -> impl Future<Output = Result<Bytes, ApiError>> + Send;
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedReceipt {
    pub merchant: Option<String>,
    pub currency: Currency,
    pub items: Vec<LineItem>,
    pub tax_minor: i64,
    pub tip_minor: i64,
    pub discount_minor: i64,
    pub total_minor: i64,
}

/// Vendor-agnostic receipt parser boundary (e.g. Multimodal LLM with strict JSON schema).
pub trait ReceiptParser: Send + Sync {
    fn parse_receipt(
        &self,
        bytes: &[u8],
        content_type: &str,
        base64_hint: Option<&str>,
    ) -> impl Future<Output = Result<ParsedReceipt, ApiError>> + Send;
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BankTransactionRecord {
    pub external_tx_id: String,
    pub amount_minor: i64,
    pub currency: Currency,
    pub merchant: String,
    pub booked_at: chrono::DateTime<chrono::Utc>,
}

/// Vendor-agnostic UK Open Banking / statement import boundary (`GoCardless`, CSV/OFX, Mock).
pub trait BankProvider: Send + Sync {
    fn fetch_transactions(
        &self,
        user_id: Uuid,
        connection_id: Uuid,
    ) -> impl Future<Output = Result<Vec<BankTransactionRecord>, ApiError>> + Send;
}

/// Daily FX rate feed boundary (e.g. ECB / Frankfurter API).
pub trait FxRateProvider: Send + Sync {
    fn fetch_daily_rates(
        &self,
        date: NaiveDate,
        base: Currency,
    ) -> impl Future<Output = Result<Vec<FxRate>, ApiError>> + Send;
}
