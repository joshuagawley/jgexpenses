use std::borrow::Cow;
use std::collections::{BTreeMap, HashSet};

use jgexpenses_domain::{
    Currency, DomainError, Expense, FxRate, FxTable, GroupEvent, GroupState, Problem,
};
pub use jgexpenses_domain::{SplitSpec, SyncRequest, SyncRequestRef, SyncResponse, WeightedShare};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

mod expenses;
pub mod json;
mod settlements;
mod splitwise;
mod sync;
#[cfg(test)]
mod tests;

pub use splitwise::{
    RowProblem, SplitwiseError, SplitwiseExport, SplitwiseImportSummary, SplitwisePreview,
    SplitwiseRow, SplitwiseRowKind, parse_splitwise_csv,
};

/// An offline command rejected by the server during sync and removed from the outbox
/// so it cannot block subsequent syncs for the group.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FailedCommand {
    pub event: GroupEvent,
    pub reason: String,
    /// Missing from rejections saved by older versions.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "Problem::deserialize_known"
    )]
    pub problem: Option<Problem>,
}

#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    #[error(transparent)]
    Domain(#[from] DomainError),

    #[error("expense not found: {0}")]
    ExpenseNotFound(Uuid),

    #[error("settlement not found: {0}")]
    SettlementNotFound(Uuid),

    #[error("sync response group {actual} does not match engine group {expected}")]
    GroupMismatch { expected: Uuid, actual: Uuid },

    #[error(transparent)]
    Splitwise(#[from] SplitwiseError),
}

impl SyncError {
    /// What to tell the user, unless this can only come from a bug.
    #[must_use]
    pub fn problem(&self) -> Option<Problem> {
        match self {
            Self::Domain(e) => e.problem(),
            Self::Splitwise(e) => Some(e.problem()),
            Self::ExpenseNotFound(_) | Self::SettlementNotFound(_) | Self::GroupMismatch { .. } => {
                None
            }
        }
    }
}

/// Sans-I/O offline sync engine for a single group.
///
/// Platform adapters (WASM/IndexedDB on Web, UniFFI/SQLite on iOS & Android) persist
/// this state and pass `SyncRequest`/`SyncResponse` over their native HTTP stack.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GroupSyncEngine {
    pub committed: GroupState,
    pub outbox: Vec<GroupEvent>,
    pub fx_table: FxTable,
    #[serde(default)]
    pub failed: Vec<FailedCommand>,
    /// Bank transaction split by each unsynced expense, keyed by `event_id`.
    #[serde(default)]
    bank_links: BTreeMap<Uuid, Uuid>,
}

impl GroupSyncEngine {
    pub fn new(group_id: Uuid, base_currency: Currency) -> Self {
        Self {
            committed: GroupState::new(group_id, base_currency),
            outbox: Vec::new(),
            fx_table: FxTable::default(),
            failed: Vec::new(),
            bank_links: BTreeMap::new(),
        }
    }

    pub fn failed_commands(&self) -> &[FailedCommand] {
        &self.failed
    }

    pub fn failed_count(&self) -> usize {
        self.failed.len()
    }

    pub fn dismiss_failed(&mut self, event_id: Uuid) -> bool {
        let before = self.failed.len();
        self.failed.retain(|fc| fc.event.event_id != event_id);
        self.failed.len() < before
    }

    pub fn clear_failed(&mut self) {
        self.failed.clear();
    }

    pub fn upsert_fx_rate(&mut self, rate: FxRate) {
        self.fx_table.upsert(rate);
    }

    /// Returns cached FX rates converting into this group's `base_currency`, keyed by source ISO code.
    #[must_use]
    pub fn fx_rates_for_base(&self) -> BTreeMap<&'static str, String> {
        self.fx_table
            .iter_for_target(self.committed.base_currency)
            .map(|r| (r.from.code(), r.rate.to_string()))
            .collect()
    }

    /// Returns the optimistic state, borrowing `committed` when the offline outbox is empty.
    pub fn effective_state_cow(&self) -> Cow<'_, GroupState> {
        if self.outbox.is_empty() {
            return Cow::Borrowed(&self.committed);
        }
        let mut state = self.committed.clone();
        for event in &self.outbox {
            state.apply(event);
        }
        Cow::Owned(state)
    }

    /// Returns the optimistic state (server-committed state + pending offline outbox).
    pub fn effective_state(&self) -> GroupState {
        self.effective_state_cow().into_owned()
    }

    /// The optimistic view of one live expense, without folding the whole group.
    pub(crate) fn resolve_effective_expense(&self, expense_id: Uuid) -> Option<Expense> {
        let mut state = GroupState::new(self.committed.group_id, self.committed.base_currency);
        if let Some(expense) = self.committed.expenses.get(&expense_id) {
            state.expenses.insert(expense_id, expense.clone());
        }
        for event in &self.outbox {
            if event.kind.expense_id() == Some(expense_id) {
                state.apply(event);
            }
        }
        state.expenses.remove(&expense_id).filter(|e| !e.deleted)
    }

    pub(crate) fn push_outbox_event(&mut self, event: GroupEvent) -> &GroupEvent {
        let idx = self.outbox.len();
        self.outbox.push(event);
        &self.outbox[idx]
    }

    pub fn pending_count(&self) -> usize {
        self.outbox.len()
    }

    /// Returns IDs of expenses and settlements that currently have unsynced events in the outbox.
    pub fn pending_item_ids(&self) -> Vec<Uuid> {
        let mut ids = Vec::new();
        let mut seen = HashSet::with_capacity(self.outbox.len());
        for event in &self.outbox {
            if let Some(id) = event.kind.expense_id().or(event.kind.settlement_id())
                && seen.insert(id)
            {
                ids.push(id);
            }
        }
        ids
    }

    /// Marks a queued expense as splitting one of the actor's bank transactions.
    pub fn link_bank_transaction(&mut self, event_id: Uuid, bank_tx_id: Uuid) {
        self.bank_links.insert(event_id, bank_tx_id);
    }

    /// Bank transactions whose split the server has not answered yet.
    pub fn pending_bank_tx_ids(&self) -> impl Iterator<Item = Uuid> {
        self.bank_links.values().copied()
    }
}
