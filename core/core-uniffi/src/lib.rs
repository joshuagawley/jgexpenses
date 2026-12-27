use std::sync::{Mutex, MutexGuard};

use chrono::Utc;
use jgexpenses_domain::{FxRate, Money, parse_currency};
use jgexpenses_sync_core::{GroupSyncEngine, SyncResponse, json};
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

/// Thread-safe `UniFFI` object exported to `SwiftUI` (`apps/ios`) and Jetpack Compose (`apps/android`).
#[derive(uniffi::Object)]
pub struct MobileGroupClient {
    engine: Mutex<GroupSyncEngine>,
}

impl MobileGroupClient {
    fn lock(&self) -> Result<MutexGuard<'_, GroupSyncEngine>, MobileCoreError> {
        self.engine.lock().map_err(message)
    }
}

#[uniffi::export]
#[allow(clippy::needless_pass_by_value)]
impl MobileGroupClient {
    #[uniffi::constructor]
    pub fn new(group_id: String, base_currency: String) -> Result<Self, MobileCoreError> {
        let group_id = parse_id(&group_id)?;
        let currency = parse_currency(&base_currency).map_err(message)?;
        Ok(Self {
            engine: Mutex::new(GroupSyncEngine::new(group_id, currency)),
        })
    }

    /// Restores a client saved with `to_snapshot_json`.
    #[uniffi::constructor]
    pub fn from_snapshot_json(json: String) -> Result<Self, MobileCoreError> {
        let engine: GroupSyncEngine = serde_json::from_str(&json).map_err(message)?;
        Ok(Self {
            engine: Mutex::new(engine),
        })
    }

    /// The full engine state, for on-device persistence.
    pub fn to_snapshot_json(&self) -> Result<String, MobileCoreError> {
        serde_json::to_string(&*self.lock()?).map_err(message)
    }

    /// The optimistic group view to render.
    pub fn snapshot_json(&self) -> Result<String, MobileCoreError> {
        self.lock()?.snapshot_json().map_err(message)
    }

    pub fn last_seq(&self) -> Result<i64, MobileCoreError> {
        Ok(self.lock()?.committed.last_seq)
    }

    pub fn upsert_fx_rate_json(&self, fx_rate_json: String) -> Result<(), MobileCoreError> {
        let rate: FxRate = serde_json::from_str(&fx_rate_json).map_err(message)?;
        self.lock()?.upsert_fx_rate(rate);
        Ok(())
    }

    /// Bank transactions whose split has not synced yet.
    pub fn pending_bank_tx_ids(&self) -> Result<Vec<String>, MobileCoreError> {
        Ok(self
            .lock()?
            .pending_bank_tx_ids()
            .map(|id| id.to_string())
            .collect())
    }

    pub fn record_equal_expense(
        &self,
        actor_id: String,
        paid_by: String,
        description: String,
        amount_minor: i64,
        currency_code: String,
        participant_ids: Vec<String>,
    ) -> Result<String, MobileCoreError> {
        let actor_id = parse_id(&actor_id)?;
        let paid_by = parse_id(&paid_by)?;
        let currency = parse_currency(&currency_code).map_err(message)?;
        let participants: Vec<Uuid> = participant_ids
            .iter()
            .map(|id| parse_id(id))
            .collect::<Result<_, _>>()?;

        let mut engine = self.lock()?;
        let event = engine
            .record_equal_expense(
                actor_id,
                paid_by,
                description,
                Money::new(amount_minor, currency),
                &participants,
                Utc::now(),
            )
            .map_err(message)?;
        serde_json::to_string(event).map_err(message)
    }

    pub fn record_expense_json(
        &self,
        actor_id: String,
        input_json: String,
    ) -> Result<String, MobileCoreError> {
        let actor_id = parse_id(&actor_id)?;
        self.lock()?
            .record_expense_json(actor_id, &input_json, Utc::now())
            .map_err(message)
    }

    pub fn update_expense_json(
        &self,
        actor_id: String,
        input_json: String,
    ) -> Result<String, MobileCoreError> {
        let actor_id = parse_id(&actor_id)?;
        self.lock()?
            .update_expense_json(actor_id, &input_json, Utc::now())
            .map_err(message)
    }

    pub fn delete_expense(
        &self,
        actor_id: String,
        expense_id: String,
    ) -> Result<String, MobileCoreError> {
        let actor_id = parse_id(&actor_id)?;
        let expense_id = parse_id(&expense_id)?;
        let mut engine = self.lock()?;
        let event = engine
            .delete_expense(actor_id, expense_id, Utc::now())
            .map_err(message)?;
        serde_json::to_string(event).map_err(message)
    }

    pub fn record_settlement(
        &self,
        actor_id: String,
        from_user: String,
        to_user: String,
        base_amount_minor: i64,
    ) -> Result<String, MobileCoreError> {
        let actor_id = parse_id(&actor_id)?;
        let from_user = parse_id(&from_user)?;
        let to_user = parse_id(&to_user)?;
        let mut engine = self.lock()?;
        let event = engine
            .record_settlement(actor_id, from_user, to_user, base_amount_minor, Utc::now())
            .map_err(message)?;
        serde_json::to_string(event).map_err(message)
    }

    pub fn update_settlement(
        &self,
        actor_id: String,
        settlement_id: String,
        base_amount_minor: i64,
    ) -> Result<(), MobileCoreError> {
        let actor_id = parse_id(&actor_id)?;
        let settlement_id = parse_id(&settlement_id)?;
        self.lock()?
            .update_settlement(actor_id, settlement_id, base_amount_minor, Utc::now())
            .map_err(message)?;
        Ok(())
    }

    pub fn delete_settlement(
        &self,
        actor_id: String,
        settlement_id: String,
    ) -> Result<(), MobileCoreError> {
        let actor_id = parse_id(&actor_id)?;
        let settlement_id = parse_id(&settlement_id)?;
        self.lock()?
            .delete_settlement(actor_id, settlement_id, Utc::now())
            .map_err(message)?;
        Ok(())
    }

    pub fn apply_receipt_split_json(
        &self,
        actor_id: String,
        input_json: String,
    ) -> Result<String, MobileCoreError> {
        let actor_id = parse_id(&actor_id)?;
        self.lock()?
            .apply_receipt_split_json(actor_id, &input_json, Utc::now())
            .map_err(message)
    }

    /// What importing a Splitwise export would do: its members, balances and row counts.
    pub fn preview_splitwise_json(&self, csv: String) -> Result<String, MobileCoreError> {
        self.lock()?.preview_splitwise_json(&csv).map_err(message)
    }

    pub fn import_splitwise_json(
        &self,
        actor_id: String,
        input_json: String,
    ) -> Result<String, MobileCoreError> {
        let actor_id = parse_id(&actor_id)?;
        self.lock()?
            .import_splitwise_json(actor_id, &input_json, Utc::now())
            .map_err(message)
    }

    /// Drops a command the server rejected; returns whether it was there.
    pub fn dismiss_failed(&self, event_id: String) -> Result<bool, MobileCoreError> {
        let event_id = parse_id(&event_id)?;
        Ok(self.lock()?.dismiss_failed(event_id))
    }

    pub fn build_sync_request_json(&self) -> Result<String, MobileCoreError> {
        serde_json::to_string(&self.lock()?.sync_request_ref()).map_err(message)
    }

    pub fn apply_sync_response_json(&self, response_json: String) -> Result<(), MobileCoreError> {
        let resp: SyncResponse = serde_json::from_str(&response_json).map_err(message)?;
        self.lock()?.apply_sync_response(resp).map_err(message)
    }

    pub fn pending_count(&self) -> Result<u64, MobileCoreError> {
        u64::try_from(self.lock()?.pending_count()).map_err(message)
    }

    pub fn failed_count(&self) -> Result<u64, MobileCoreError> {
        u64::try_from(self.lock()?.failed_count()).map_err(message)
    }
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
