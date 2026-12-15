use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{FxSnapshot, LineItem, Money, SplitShare};

/// Append-only group mutation event shared between offline clients and the server event log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct GroupEvent {
    /// Client-generated `UUIDv7` used for idempotency across retries.
    pub event_id: Uuid,
    pub group_id: Uuid,
    /// Server-assigned monotonic per-group sequence number (`None` while unacked in local outbox).
    pub seq: Option<i64>,
    pub actor_id: Uuid,
    pub created_at: DateTime<Utc>,
    pub kind: EventKind,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum EventKind {
    ExpenseCreated {
        expense_id: Uuid,
        description: String,
        paid_by: Uuid,
        original_amount: Money,
        fx_snapshot: FxSnapshot,
        splits: Vec<SplitShare>,
    },
    /// Field-level LWW patch so non-overlapping offline edits merge cleanly.
    ExpensePatched {
        expense_id: Uuid,
        patch: ExpensePatch,
    },
    ExpenseDeleted {
        expense_id: Uuid,
    },
    SettlementRecorded {
        settlement_id: Uuid,
        from_user: Uuid,
        to_user: Uuid,
        base_amount_minor: i64,
    },
    ReceiptParsed {
        expense_id: Uuid,
        receipt_id: Uuid,
        merchant: Option<String>,
        items: Vec<LineItem>,
        tax_minor: i64,
        tip_minor: i64,
        discount_minor: i64,
        needs_review: bool,
    },
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ExpensePatch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paid_by: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub original_amount: Option<Money>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fx_snapshot: Option<FxSnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub splits: Option<Vec<SplitShare>>,
}
