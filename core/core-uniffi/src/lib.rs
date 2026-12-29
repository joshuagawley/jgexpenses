use jgexpenses_sync_core::json;
use uuid::Uuid;

mod app;
#[cfg(test)]
mod tests;
mod text;

pub use app::{
    MobileApp, MobileAppError, MobileHttpRequest, MobileHttpResponse, MobileIdentityFailure,
    MobilePlatform, MobilePlatformError,
};

uniffi::setup_scaffolding!();

#[derive(Debug, thiserror::Error, uniffi::Error)]
#[uniffi(flat_error)]
pub enum MobileCoreError {
    #[error("{0}")]
    Message(String),
}

#[allow(clippy::needless_pass_by_value)]
fn message(e: impl ToString) -> MobileCoreError {
    MobileCoreError::Message(e.to_string())
}

fn parse_id(id: &str) -> Result<Uuid, MobileCoreError> {
    Uuid::parse_str(id).map_err(message)
}

/// Splits a receipt by its line-item assignments, for live previews.
#[uniffi::export]
#[allow(clippy::needless_pass_by_value)]
pub fn preview_receipt_split_json(input_json: String) -> Result<String, MobileCoreError> {
    json::preview_receipt_split_json(&input_json).map_err(message)
}

/// Number of decimal places in `currency`'s minor unit (2 for GBP, 0 for JPY).
#[uniffi::export]
#[allow(clippy::needless_pass_by_value)]
pub fn currency_exponent(currency: String) -> Result<u32, MobileCoreError> {
    json::currency_exponent(&currency).map_err(message)
}

/// Converts minor units of `currency` into `base_currency` at `rate`, for live previews.
#[uniffi::export]
#[allow(clippy::needless_pass_by_value)]
pub fn preview_fx_conversion(
    amount_minor: i64,
    currency: String,
    base_currency: String,
    rate: String,
) -> Result<i64, MobileCoreError> {
    json::preview_fx_conversion(amount_minor, &currency, &base_currency, &rate).map_err(message)
}

/// Splits `total_minor` by `[{user_id, weight}]`, for live previews.
#[uniffi::export]
#[allow(clippy::needless_pass_by_value)]
pub fn preview_weighted_split_json(
    total_minor: i64,
    weights_json: String,
    paid_by: Option<String>,
) -> Result<String, MobileCoreError> {
    let paid_by = paid_by.as_deref().map(parse_id).transpose()?;
    json::preview_weighted_split_json(total_minor, &weights_json, paid_by).map_err(message)
}
