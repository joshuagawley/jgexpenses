use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{FxRate, GroupEvent};

/// Wire payload pushed by offline clients to `POST /v1/groups/{group_id}/sync`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncRequest {
    pub group_id: Uuid,
    pub last_seq: i64,
    pub commands: Vec<GroupEvent>,
}

/// Wire payload returned by `POST /v1/groups/{group_id}/sync`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncResponse {
    pub group_id: Uuid,
    pub new_seq: i64,
    pub events: Vec<GroupEvent>,
    pub fx_rates: Vec<FxRate>,
}
