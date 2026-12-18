use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{FxRate, GroupEvent};

/// Wire payload pushed by offline clients to `POST /v1/groups/{group_id}/sync`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct SyncRequest {
    pub group_id: Uuid,
    pub last_seq: i64,
    pub commands: Vec<GroupEvent>,
}

/// Outcome for a single pushed command in `SyncResponse.results`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CommandResult {
    Accepted { event_id: Uuid, seq: i64 },
    Rejected { event_id: Uuid, reason: String },
}

impl CommandResult {
    /// Returns the client-generated event ID this result corresponds to.
    #[must_use]
    pub const fn event_id(&self) -> Uuid {
        match self {
            Self::Accepted { event_id, .. } | Self::Rejected { event_id, .. } => *event_id,
        }
    }
}

/// Wire payload returned by `POST /v1/groups/{group_id}/sync`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct SyncResponse {
    pub group_id: Uuid,
    pub new_seq: i64,
    pub events: Vec<GroupEvent>,
    pub fx_rates: Vec<FxRate>,
    pub results: Vec<CommandResult>,
}
