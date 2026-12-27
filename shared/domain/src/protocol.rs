use std::collections::BTreeMap;

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{FxRate, GroupEvent, Problem};

pub const DEFAULT_SYNC_PAGE_LIMIT: u32 = 200;
pub const MAX_SYNC_PAGE_LIMIT: u32 = 500;

/// Wire payload pushed by offline clients to `POST /v1/groups/{group_id}/sync`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct SyncRequest {
    pub group_id: Uuid,
    pub last_seq: i64,
    pub commands: Vec<GroupEvent>,
    /// Optional FX watermark: only return rates strictly newer than this date.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fx_since: Option<NaiveDate>,
    /// Optional maximum number of delta events to return per page (clamped to `1..=MAX_SYNC_PAGE_LIMIT`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    /// Bank transaction that each command splits, keyed by `event_id`. Bank rows are private
    /// to their owner, so the link travels beside the event and never enters the group log.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub bank_links: BTreeMap<Uuid, Uuid>,
}

impl SyncRequest {
    #[must_use]
    pub fn new(group_id: Uuid, last_seq: i64, commands: Vec<GroupEvent>) -> Self {
        Self {
            group_id,
            last_seq,
            commands,
            fx_since: None,
            limit: None,
            bank_links: BTreeMap::new(),
        }
    }
}

/// Borrowed serialization view of [`SyncRequest`] so clients can serialize the outbox without cloning it.
#[derive(Debug, Serialize)]
pub struct SyncRequestRef<'a> {
    pub group_id: Uuid,
    pub last_seq: i64,
    pub commands: &'a [GroupEvent],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fx_since: Option<NaiveDate>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub bank_links: &'a BTreeMap<Uuid, Uuid>,
}

/// Outcome for a single pushed command in `SyncResponse.results`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CommandResult {
    Accepted {
        event_id: Uuid,
        seq: i64,
    },
    Rejected {
        event_id: Uuid,
        /// English, for logs and app versions that predate `problem`.
        reason: String,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "Problem::deserialize_known"
        )]
        problem: Option<Problem>,
    },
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
    pub has_more: bool,
}
