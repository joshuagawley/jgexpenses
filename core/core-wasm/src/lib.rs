#[cfg(target_arch = "wasm32")]
mod app;

use jgexpenses_sync_core::json;
use uuid::Uuid;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(start)]
pub fn init_panic_hook() {
    console_error_panic_hook::set_once();
}

/// Pure receipt-split helper exposed directly to the Web UI for live item assignment previews.
#[wasm_bindgen]
pub fn preview_receipt_split_json(input_json: &str) -> Result<String, JsValue> {
    json::preview_receipt_split_json(input_json).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Number of decimal places in `currency`'s minor unit (2 for GBP, 0 for JPY).
#[wasm_bindgen]
pub fn currency_exponent(currency: &str) -> Result<u32, JsValue> {
    json::currency_exponent(currency).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Converts minor units of `currency` into `base_currency` at `rate`, for live previews.
#[wasm_bindgen]
pub fn preview_fx_conversion(
    amount_minor: i64,
    currency: &str,
    base_currency: &str,
    rate: &str,
) -> Result<i64, JsValue> {
    json::preview_fx_conversion(amount_minor, currency, base_currency, rate)
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Splits `total_minor` by `[{user_id, weight}]`, for live previews.
#[wasm_bindgen]
pub fn preview_weighted_split_json(
    total_minor: i64,
    weights_json: &str,
    paid_by: Option<String>,
) -> Result<String, JsValue> {
    let paid_by = paid_by
        .map(|id| Uuid::parse_str(&id))
        .transpose()
        .map_err(|e| JsValue::from_str(&e.to_string()))?;
    json::preview_weighted_split_json(total_minor, weights_json, paid_by)
        .map_err(|e| JsValue::from_str(&e.to_string()))
}
