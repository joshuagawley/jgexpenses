//! JSON payloads shared by the WASM and `UniFFI` bindings, so every client speaks one format.

use chrono::NaiveDate;
use jgexpenses_domain::{
    DomainError, FxRate, FxSource, Money, ReceiptSplitInput, parse_currency, split_receipt,
    split_weighted_iter,
};
use uuid::Uuid;

use crate::WeightedShare;

#[derive(Debug, thiserror::Error)]
pub enum JsonApiError {
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error(transparent)]
    Domain(#[from] DomainError),
    #[error("invalid exchange rate")]
    InvalidExchangeRate,
}

/// Splits a receipt by its line-item assignments, for live previews.
pub fn preview_receipt_split_json(input_json: &str) -> Result<String, JsonApiError> {
    let input: ReceiptSplitInput = serde_json::from_str(input_json)?;
    Ok(serde_json::to_string(&split_receipt(&input)?)?)
}

/// Number of decimal places in `currency`'s minor unit (2 for GBP, 0 for JPY).
pub fn currency_exponent(currency: &str) -> Result<u32, JsonApiError> {
    Ok(u32::from(parse_currency(currency)?.exponent().unwrap_or(2)))
}

/// Converts minor units of `currency` into `base_currency` at `rate`, for live previews.
pub fn preview_fx_conversion(
    amount_minor: i64,
    currency: &str,
    base_currency: &str,
    rate: &str,
) -> Result<i64, JsonApiError> {
    let from = parse_currency(currency)?;
    let rate = FxRate {
        // Only the converted amount is returned, so the date is never seen.
        rate_date: NaiveDate::default(),
        from,
        to: parse_currency(base_currency)?,
        rate: rate
            .parse()
            .map_err(|_| JsonApiError::InvalidExchangeRate)?,
    };
    let fx = rate.convert(Money::new(amount_minor, from), FxSource::CachedEstimate)?;
    Ok(fx.base_amount_minor)
}

/// Splits `total_minor` by `[{user_id, weight}]`, for live previews.
pub fn preview_weighted_split_json(
    total_minor: i64,
    weights_json: &str,
    paid_by: Option<Uuid>,
) -> Result<String, JsonApiError> {
    let weights: Vec<WeightedShare> = serde_json::from_str(weights_json)?;
    let shares = split_weighted_iter(
        total_minor,
        weights.into_iter().map(|w| (w.user_id, w.weight)),
        paid_by,
    )?;
    Ok(serde_json::to_string(&shares)?)
}
