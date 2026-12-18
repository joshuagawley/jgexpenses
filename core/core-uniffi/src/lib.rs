use std::sync::Mutex;

use chrono::Utc;
use jgexpenses_domain::{Money, parse_currency};
use jgexpenses_sync_core::{GroupSyncEngine, SyncResponse};
use uuid::Uuid;

uniffi::setup_scaffolding!();

#[derive(Debug, thiserror::Error, uniffi::Error)]
#[uniffi(flat_error)]
pub enum MobileCoreError {
    #[error("{0}")]
    Message(String),
}

/// Thread-safe `UniFFI` object exported to `SwiftUI` (`apps/ios`) and Jetpack Compose (`apps/android`).
#[derive(uniffi::Object)]
pub struct MobileGroupClient {
    engine: Mutex<GroupSyncEngine>,
}

#[uniffi::export]
#[allow(clippy::needless_pass_by_value)]
impl MobileGroupClient {
    #[uniffi::constructor]
    pub fn new(group_id: String, base_currency: String) -> Result<Self, MobileCoreError> {
        let group_id =
            Uuid::parse_str(&group_id).map_err(|e| MobileCoreError::Message(e.to_string()))?;
        let currency =
            parse_currency(&base_currency).map_err(|e| MobileCoreError::Message(e.to_string()))?;
        Ok(Self {
            engine: Mutex::new(GroupSyncEngine::new(group_id, currency)),
        })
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
        let actor_id =
            Uuid::parse_str(&actor_id).map_err(|e| MobileCoreError::Message(e.to_string()))?;
        let paid_by =
            Uuid::parse_str(&paid_by).map_err(|e| MobileCoreError::Message(e.to_string()))?;
        let currency =
            parse_currency(&currency_code).map_err(|e| MobileCoreError::Message(e.to_string()))?;
        let participants: Vec<Uuid> = participant_ids
            .iter()
            .map(|id| Uuid::parse_str(id).map_err(|e| MobileCoreError::Message(e.to_string())))
            .collect::<Result<_, _>>()?;

        let mut engine = self
            .engine
            .lock()
            .map_err(|e| MobileCoreError::Message(e.to_string()))?;
        let event = engine
            .record_equal_expense(
                actor_id,
                paid_by,
                description,
                Money::new(amount_minor, currency),
                &participants,
                Utc::now(),
            )
            .map_err(|e| MobileCoreError::Message(e.to_string()))?;

        serde_json::to_string(&event).map_err(|e| MobileCoreError::Message(e.to_string()))
    }

    pub fn build_sync_request_json(&self) -> Result<String, MobileCoreError> {
        let engine = self
            .engine
            .lock()
            .map_err(|e| MobileCoreError::Message(e.to_string()))?;
        serde_json::to_string(&engine.build_sync_request())
            .map_err(|e| MobileCoreError::Message(e.to_string()))
    }

    pub fn apply_sync_response_json(&self, response_json: String) -> Result<(), MobileCoreError> {
        let resp: SyncResponse = serde_json::from_str(&response_json)
            .map_err(|e| MobileCoreError::Message(e.to_string()))?;
        let mut engine = self
            .engine
            .lock()
            .map_err(|e| MobileCoreError::Message(e.to_string()))?;
        engine
            .apply_sync_response(resp)
            .map_err(|e| MobileCoreError::Message(e.to_string()))
    }

    pub fn pending_count(&self) -> Result<u64, MobileCoreError> {
        let engine = self
            .engine
            .lock()
            .map_err(|e| MobileCoreError::Message(e.to_string()))?;
        u64::try_from(engine.pending_count()).map_err(|e| MobileCoreError::Message(e.to_string()))
    }

    pub fn failed_count(&self) -> Result<u64, MobileCoreError> {
        let engine = self
            .engine
            .lock()
            .map_err(|e| MobileCoreError::Message(e.to_string()))?;
        u64::try_from(engine.failed_count()).map_err(|e| MobileCoreError::Message(e.to_string()))
    }
}
