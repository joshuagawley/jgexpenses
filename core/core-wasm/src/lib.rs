#[cfg(target_arch = "wasm32")]
mod app;

use chrono::Utc;
use jgexpenses_domain::{FxRate, parse_currency};
use jgexpenses_sync_core::{GroupSyncEngine, SyncResponse, json};
use uuid::Uuid;
use wasm_bindgen::prelude::*;

/// Thin WASM handle wrapping `GroupSyncEngine` for `apps/web` (`@effect/ui`).
///
/// State snapshots and payloads pass as JSON strings so Effect `Schema` can decode
/// and validate them with typed errors at the TypeScript boundary.
#[wasm_bindgen(start)]
pub fn init_panic_hook() {
    console_error_panic_hook::set_once();
}

#[wasm_bindgen]
pub struct WasmGroupClient {
    engine: GroupSyncEngine,
}

#[wasm_bindgen]
impl WasmGroupClient {
    #[wasm_bindgen(constructor)]
    pub fn new(group_id: &str, base_currency: &str) -> Result<Self, JsValue> {
        let group_id = Uuid::parse_str(group_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let currency =
            parse_currency(base_currency).map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(Self {
            engine: GroupSyncEngine::new(group_id, currency),
        })
    }

    pub fn from_snapshot_json(json: &str) -> Result<Self, JsValue> {
        let engine: GroupSyncEngine =
            serde_json::from_str(json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(Self { engine })
    }

    pub fn to_snapshot_json(&self) -> Result<String, JsValue> {
        serde_json::to_string(&self.engine).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn last_seq(&self) -> i64 {
        self.engine.committed.last_seq
    }

    pub fn pending_count(&self) -> usize {
        self.engine.pending_count()
    }

    pub fn upsert_fx_rate_json(&mut self, fx_rate_json: &str) -> Result<(), JsValue> {
        let rate: FxRate =
            serde_json::from_str(fx_rate_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.engine.upsert_fx_rate(rate);
        Ok(())
    }

    /// Bank transactions whose split has not synced yet.
    pub fn pending_bank_tx_ids(&self) -> Vec<String> {
        self.engine
            .pending_bank_tx_ids()
            .map(|id| id.to_string())
            .collect()
    }

    pub fn record_settlement(
        &mut self,
        actor_id: &str,
        from_user: &str,
        to_user: &str,
        base_amount_minor: i64,
    ) -> Result<String, JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let from_user =
            Uuid::parse_str(from_user).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let to_user = Uuid::parse_str(to_user).map_err(|e| JsValue::from_str(&e.to_string()))?;

        let event = self
            .engine
            .record_settlement(actor_id, from_user, to_user, base_amount_minor, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))?;

        serde_json::to_string(event).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn update_settlement(
        &mut self,
        actor_id: &str,
        settlement_id: &str,
        base_amount_minor: i64,
    ) -> Result<(), JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let settlement_id =
            Uuid::parse_str(settlement_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.engine
            .update_settlement(actor_id, settlement_id, base_amount_minor, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(())
    }

    pub fn delete_settlement(
        &mut self,
        actor_id: &str,
        settlement_id: &str,
    ) -> Result<(), JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let settlement_id =
            Uuid::parse_str(settlement_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.engine
            .delete_settlement(actor_id, settlement_id, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(())
    }

    pub fn snapshot_json(&self) -> Result<String, JsValue> {
        self.engine
            .snapshot_json()
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn record_expense_json(
        &mut self,
        actor_id: &str,
        input_json: &str,
    ) -> Result<String, JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.engine
            .record_expense_json(actor_id, input_json, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn update_expense_json(
        &mut self,
        actor_id: &str,
        input_json: &str,
    ) -> Result<String, JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.engine
            .update_expense_json(actor_id, input_json, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn delete_expense(&mut self, actor_id: &str, expense_id: &str) -> Result<String, JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let expense_id =
            Uuid::parse_str(expense_id).map_err(|e| JsValue::from_str(&e.to_string()))?;

        let event = self
            .engine
            .delete_expense(actor_id, expense_id, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))?;

        serde_json::to_string(event).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn apply_receipt_split_json(
        &mut self,
        actor_id: &str,
        input_json: &str,
    ) -> Result<String, JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.engine
            .apply_receipt_split_json(actor_id, input_json, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// What importing a Splitwise export would do: its members, balances and row counts.
    pub fn preview_splitwise_json(&self, csv: &str) -> Result<String, JsValue> {
        self.engine
            .preview_splitwise_json(csv)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn import_splitwise_json(
        &mut self,
        actor_id: &str,
        input_json: &str,
    ) -> Result<String, JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.engine
            .import_splitwise_json(actor_id, input_json, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn dismiss_failed(&mut self, event_id: &str) -> Result<bool, JsValue> {
        let id = Uuid::parse_str(event_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(self.engine.dismiss_failed(id))
    }

    pub fn build_sync_request_json(&self) -> Result<String, JsValue> {
        let req = self.engine.sync_request_ref();
        serde_json::to_string(&req).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn apply_sync_response_json(&mut self, response_json: &str) -> Result<(), JsValue> {
        let resp: SyncResponse =
            serde_json::from_str(response_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.engine
            .apply_sync_response(resp)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }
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
