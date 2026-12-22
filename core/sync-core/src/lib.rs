use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{DateTime, NaiveDate, Utc};
use jgexpenses_domain::{
    CommandResult, Currency, DomainError, EventKind, Expense, ExpenseAmountPatch, ExpensePatch,
    FxRate, FxSnapshot, FxSource, FxTable, GroupEvent, GroupState, Money, ReceiptSplitInput,
    SplitShare, split_equal_for_payer, split_receipt, split_weighted_iter,
};
pub use jgexpenses_domain::{SyncRequest, SyncRequestRef, SyncResponse};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

mod splitwise;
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
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WeightedShare {
    pub user_id: Uuid,
    pub weight: u64,
}

/// Declarative split specification resolved into penny-exact `SplitShare`s by `GroupSyncEngine`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum SplitSpec {
    Equal { participants: Vec<Uuid> },
    Weighted { weights: Vec<WeightedShare> },
    Exact { splits: Vec<SplitShare> },
}

fn resolve_splits(
    base_amount_minor: i64,
    paid_by: Uuid,
    split: SplitSpec,
) -> Result<Vec<SplitShare>, SyncError> {
    match split {
        SplitSpec::Equal { participants } => Ok(split_equal_for_payer(
            base_amount_minor,
            &participants,
            paid_by,
        )?),
        SplitSpec::Weighted { weights } => Ok(split_weighted_iter(
            base_amount_minor,
            weights.into_iter().map(|w| (w.user_id, w.weight)),
            Some(paid_by),
        )?),
        SplitSpec::Exact { splits } => {
            if splits.is_empty() {
                return Err(DomainError::EmptyParticipants.into());
            }
            let mut seen = HashSet::with_capacity(splits.len());
            let mut sum: i64 = 0;
            for share in &splits {
                if !seen.insert(share.user_id) {
                    return Err(DomainError::DuplicateSplitUser(share.user_id).into());
                }
                if share.amount_minor < 0 {
                    return Err(DomainError::NegativeAmount(share.amount_minor).into());
                }
                sum = sum
                    .checked_add(share.amount_minor)
                    .ok_or(DomainError::Overflow)?;
            }
            if sum != base_amount_minor {
                return Err(DomainError::SplitSumMismatch {
                    expected: base_amount_minor,
                    actual: sum,
                }
                .into());
            }
            Ok(splits)
        }
    }
}

/// Converts `amount`, in the expense's own currency, at the rate the expense already has.
fn convert_at_existing_rate(expense: &Expense, amount: Money) -> Result<FxSnapshot, DomainError> {
    let fx = expense.fx_snapshot;
    FxRate {
        rate_date: fx.rate_date,
        from: expense.original_amount.currency,
        to: fx.base_currency,
        rate: fx.rate,
    }
    .convert(amount, fx.source)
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
    fn resolve_effective_expense(&self, expense_id: Uuid) -> Option<Expense> {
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

    fn push_outbox_event(&mut self, event: GroupEvent) -> &GroupEvent {
        let idx = self.outbox.len();
        self.outbox.push(event);
        &self.outbox[idx]
    }

    pub fn pending_count(&self) -> usize {
        self.outbox.len()
    }

    /// Records a new equal-split expense into the offline outbox using the local FX table.
    pub fn record_equal_expense(
        &mut self,
        actor_id: Uuid,
        paid_by: Uuid,
        description: String,
        original_amount: Money,
        participants: &[Uuid],
        now: DateTime<Utc>,
    ) -> Result<&GroupEvent, SyncError> {
        let fx_snapshot = self.fx_table.convert_to_base(
            original_amount,
            self.committed.base_currency,
            now.date_naive(),
            FxSource::CachedEstimate,
        )?;
        let splits = split_equal_for_payer(fx_snapshot.base_amount_minor, participants, paid_by)?;

        let event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.committed.group_id,
            seq: None,
            actor_id,
            created_at: now,
            kind: EventKind::ExpenseCreated {
                occurred_on: None,
                expense_id: Uuid::now_v7(),
                description,
                paid_by,
                original_amount,
                fx_snapshot,
                splits,
            },
        };
        Ok(self.push_outbox_event(event))
    }

    /// Marks a queued expense as splitting one of the actor's bank transactions.
    pub fn link_bank_transaction(&mut self, event_id: Uuid, bank_tx_id: Uuid) {
        self.bank_links.insert(event_id, bank_tx_id);
    }

    /// Bank transactions whose split the server has not answered yet.
    pub fn pending_bank_tx_ids(&self) -> impl Iterator<Item = Uuid> {
        self.bank_links.values().copied()
    }

    /// Records an expense with explicit pre-computed splits (e.g. from itemized receipt math).
    pub fn record_custom_expense(
        &mut self,
        actor_id: Uuid,
        paid_by: Uuid,
        description: String,
        original_amount: Money,
        splits: Vec<SplitShare>,
        now: DateTime<Utc>,
    ) -> Result<&GroupEvent, SyncError> {
        let fx_snapshot = self.fx_table.convert_to_base(
            original_amount,
            self.committed.base_currency,
            now.date_naive(),
            FxSource::CachedEstimate,
        )?;
        let split_sum: i64 = splits.iter().map(|s| s.amount_minor).sum();
        if split_sum != fx_snapshot.base_amount_minor {
            return Err(DomainError::SplitSumMismatch {
                expected: fx_snapshot.base_amount_minor,
                actual: split_sum,
            }
            .into());
        }

        let event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.committed.group_id,
            seq: None,
            actor_id,
            created_at: now,
            kind: EventKind::ExpenseCreated {
                occurred_on: None,
                expense_id: Uuid::now_v7(),
                description,
                paid_by,
                original_amount,
                fx_snapshot,
                splits,
            },
        };
        Ok(self.push_outbox_event(event))
    }

    /// Enqueues a settlement payment into the offline outbox.
    pub fn record_settlement(
        &mut self,
        actor_id: Uuid,
        from_user: Uuid,
        to_user: Uuid,
        base_amount_minor: i64,
        now: DateTime<Utc>,
    ) -> Result<&GroupEvent, SyncError> {
        if base_amount_minor <= 0 {
            return Err(DomainError::NegativeAmount(base_amount_minor).into());
        }
        let event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.committed.group_id,
            seq: None,
            actor_id,
            created_at: now,
            kind: EventKind::SettlementRecorded {
                settlement_id: Uuid::now_v7(),
                from_user,
                to_user,
                base_amount_minor,
                note: None,
                scheduled_settlement_id: None,
            },
        };
        Ok(self.push_outbox_event(event))
    }

    /// Changes the amount of a recorded settlement.
    pub fn update_settlement(
        &mut self,
        actor_id: Uuid,
        settlement_id: Uuid,
        base_amount_minor: i64,
        now: DateTime<Utc>,
    ) -> Result<&GroupEvent, SyncError> {
        if base_amount_minor <= 0 {
            return Err(DomainError::InvalidSettlementAmount(base_amount_minor).into());
        }
        if self.effective_settlement_amount(settlement_id)? == base_amount_minor {
            return Err(DomainError::EmptyPatch.into());
        }
        Ok(self.push_settlement_change(
            actor_id,
            EventKind::SettlementPatched {
                settlement_id,
                base_amount_minor,
            },
            now,
        ))
    }

    /// Removes a recorded settlement, which restores the debt it cleared.
    pub fn delete_settlement(
        &mut self,
        actor_id: Uuid,
        settlement_id: Uuid,
        now: DateTime<Utc>,
    ) -> Result<&GroupEvent, SyncError> {
        self.effective_settlement_amount(settlement_id)?;
        Ok(self.push_settlement_change(
            actor_id,
            EventKind::SettlementDeleted { settlement_id },
            now,
        ))
    }

    fn effective_settlement_amount(&self, settlement_id: Uuid) -> Result<i64, SyncError> {
        self.effective_state_cow()
            .settlements
            .get(&settlement_id)
            .map(|s| s.amount_minor)
            .ok_or(SyncError::SettlementNotFound(settlement_id))
    }

    fn push_settlement_change(
        &mut self,
        actor_id: Uuid,
        kind: EventKind,
        now: DateTime<Utc>,
    ) -> &GroupEvent {
        self.push_outbox_event(GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.committed.group_id,
            seq: None,
            actor_id,
            created_at: now,
            kind,
        })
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

    /// Converts an expense amount at the official rate for its day if known, else at the rate
    /// the expense already has, else at the latest cached rate.
    fn convert_expense(
        &self,
        amount: Money,
        day_rate: Option<FxRate>,
        existing: Option<&Expense>,
        now: DateTime<Utc>,
    ) -> Result<FxSnapshot, DomainError> {
        let base_currency = self.committed.base_currency;
        if let Some(rate) = day_rate.filter(|_| amount.currency != base_currency) {
            if rate.to != base_currency {
                return Err(DomainError::CurrencyMismatch {
                    expected: base_currency,
                    actual: rate.to,
                });
            }
            return rate.convert(amount, FxSource::DailyOfficial);
        }
        if let Some(expense) = existing
            && expense.original_amount.currency == amount.currency
        {
            return convert_at_existing_rate(expense, amount);
        }
        self.fx_table.convert_to_base(
            amount,
            base_currency,
            now.date_naive(),
            FxSource::CachedEstimate,
        )
    }

    /// Records a new expense using a `SplitSpec` (equal, weighted, or exact) into the outbox.
    /// `day_rate` is the official exchange rate for the day it happened, when known.
    #[allow(clippy::too_many_arguments)]
    pub fn record_expense(
        &mut self,
        actor_id: Uuid,
        paid_by: Uuid,
        description: impl Into<String>,
        original_amount: Money,
        split: SplitSpec,
        occurred_on: Option<NaiveDate>,
        day_rate: Option<FxRate>,
        now: DateTime<Utc>,
    ) -> Result<&GroupEvent, SyncError> {
        let raw = description.into();
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err(DomainError::EmptyDescription.into());
        }
        let description = if trimmed.len() == raw.len() {
            raw
        } else {
            trimmed.to_owned()
        };
        let fx_snapshot = self.convert_expense(original_amount, day_rate, None, now)?;
        let splits = resolve_splits(fx_snapshot.base_amount_minor, paid_by, split)?;

        let event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.committed.group_id,
            seq: None,
            actor_id,
            created_at: now,
            kind: EventKind::ExpenseCreated {
                occurred_on,
                expense_id: Uuid::now_v7(),
                description,
                paid_by,
                original_amount,
                fx_snapshot,
                splits,
            },
        };
        Ok(self.push_outbox_event(event))
    }

    /// Updates an existing non-deleted expense via a minimal field-level LWW `ExpensePatch`.
    /// Preserves the expense's existing FX snapshot when only splits (not amount/currency) change
    /// and no different `day_rate` is given.
    #[allow(clippy::too_many_arguments)]
    pub fn update_expense(
        &mut self,
        actor_id: Uuid,
        expense_id: Uuid,
        description: Option<String>,
        paid_by: Option<Uuid>,
        original_amount: Option<Money>,
        split: Option<SplitSpec>,
        occurred_on: Option<NaiveDate>,
        day_rate: Option<FxRate>,
        now: DateTime<Utc>,
    ) -> Result<&GroupEvent, SyncError> {
        let existing = self
            .resolve_effective_expense(expense_id)
            .ok_or(SyncError::ExpenseNotFound(expense_id))?;

        let patch_description = match description {
            Some(raw) => {
                let trimmed = raw.trim();
                if trimmed.is_empty() {
                    return Err(DomainError::EmptyDescription.into());
                }
                if trimmed == existing.description {
                    None
                } else if trimmed.len() == raw.len() {
                    Some(raw)
                } else {
                    Some(trimmed.to_owned())
                }
            }
            None => None,
        };

        let patch_paid_by = paid_by.filter(|&p| p != existing.paid_by);
        let effective_paid_by = paid_by.unwrap_or(existing.paid_by);

        let new_amount = original_amount.unwrap_or(existing.original_amount);
        let reconvert = new_amount != existing.original_amount || day_rate.is_some();
        let patch_financial = if reconvert || split.is_some() {
            let new_fx = if reconvert {
                self.convert_expense(new_amount, day_rate, Some(&existing), now)?
            } else {
                existing.fx_snapshot
            };

            let new_splits = if let Some(spec) = split {
                resolve_splits(new_fx.base_amount_minor, effective_paid_by, spec)?
            } else {
                let participants: Vec<Uuid> = existing.splits.iter().map(|s| s.user_id).collect();
                split_equal_for_payer(new_fx.base_amount_minor, &participants, effective_paid_by)?
            };

            (new_amount != existing.original_amount
                || new_fx != existing.fx_snapshot
                || new_splits != existing.splits)
                .then_some(ExpenseAmountPatch {
                    original_amount: new_amount,
                    fx_snapshot: new_fx,
                    splits: new_splits,
                })
        } else {
            None
        };

        let patch_occurred_on = occurred_on.filter(|&d| d != existing.occurred_on);

        if patch_description.is_none()
            && patch_paid_by.is_none()
            && patch_financial.is_none()
            && patch_occurred_on.is_none()
        {
            return Err(DomainError::EmptyPatch.into());
        }

        let patch = ExpensePatch {
            description: patch_description,
            paid_by: patch_paid_by,
            financial: patch_financial,
            occurred_on: patch_occurred_on,
        };
        drop(existing);
        Ok(self.patch_expense(actor_id, expense_id, patch, now))
    }

    /// Marks an existing non-deleted expense as deleted in the offline outbox.
    pub fn delete_expense(
        &mut self,
        actor_id: Uuid,
        expense_id: Uuid,
        now: DateTime<Utc>,
    ) -> Result<&GroupEvent, SyncError> {
        if self.resolve_effective_expense(expense_id).is_none() {
            return Err(SyncError::ExpenseNotFound(expense_id));
        }
        let event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.committed.group_id,
            seq: None,
            actor_id,
            created_at: now,
            kind: EventKind::ExpenseDeleted { expense_id },
        };
        Ok(self.push_outbox_event(event))
    }

    fn resolve_receipt_financial(
        existing: &Expense,
        orig_shares: Vec<SplitShare>,
        paid_by: Option<Uuid>,
    ) -> Result<ExpenseAmountPatch, SyncError> {
        let grand_total: i64 = orig_shares.iter().map(|s| s.amount_minor).sum();
        let (new_amount, new_fx) = if grand_total == existing.original_amount.amount_minor {
            (existing.original_amount, existing.fx_snapshot)
        } else {
            let next_amount = Money::new(grand_total, existing.original_amount.currency);
            let next_fx = convert_at_existing_rate(existing, next_amount)?;
            (next_amount, next_fx)
        };

        let base_splits = if new_fx.base_amount_minor == grand_total {
            orig_shares
        } else {
            for s in &orig_shares {
                if s.amount_minor < 0 {
                    return Err(DomainError::NegativeAmount(s.amount_minor).into());
                }
            }
            split_weighted_iter(
                new_fx.base_amount_minor,
                orig_shares
                    .into_iter()
                    .map(|s| (s.user_id, s.amount_minor.cast_unsigned())),
                paid_by,
            )?
        };

        Ok(ExpenseAmountPatch {
            original_amount: new_amount,
            fx_snapshot: new_fx,
            splits: base_splits,
        })
    }

    /// Records confirmed receipt line-item assignments (`ReceiptParsed`) and atomically patches the
    /// linked expense's financial splits (`ExpensePatched`) in a single offline-capable action.
    pub fn apply_receipt_split(
        &mut self,
        actor_id: Uuid,
        expense_id: Uuid,
        receipt_id: Uuid,
        merchant: Option<String>,
        mut input: ReceiptSplitInput,
        now: DateTime<Utc>,
    ) -> Result<&[GroupEvent], SyncError> {
        let existing = self
            .resolve_effective_expense(expense_id)
            .ok_or(SyncError::ExpenseNotFound(expense_id))?;

        let paid_by = input.paid_by.or(Some(existing.paid_by));
        input.paid_by = paid_by;
        let orig_shares = split_receipt(&input)?;
        let financial = Self::resolve_receipt_financial(&existing, orig_shares, paid_by)?;
        drop(existing);

        let receipt_ev = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.committed.group_id,
            seq: None,
            actor_id,
            created_at: now,
            kind: EventKind::ReceiptParsed {
                expense_id,
                receipt_id,
                merchant,
                items: input.items,
                tax_minor: input.tax_minor,
                tip_minor: input.tip_minor,
                discount_minor: input.discount_minor,
                needs_review: false,
            },
        };
        let patch_ev = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.committed.group_id,
            seq: None,
            actor_id,
            created_at: now,
            kind: EventKind::ExpensePatched {
                expense_id,
                patch: ExpensePatch {
                    occurred_on: None,
                    description: None,
                    paid_by: None,
                    financial: Some(financial),
                },
            },
        };

        let start = self.outbox.len();
        self.outbox.push(receipt_ev);
        self.outbox.push(patch_ev);
        Ok(&self.outbox[start..])
    }

    /// Returns cached FX rates converting into this group's `base_currency`, keyed by source ISO code.
    #[must_use]
    pub fn fx_rates_for_base(&self) -> BTreeMap<&'static str, String> {
        self.fx_table
            .iter_for_target(self.committed.base_currency)
            .map(|r| (r.from.code(), r.rate.to_string()))
            .collect()
    }

    /// Enqueues a field-level LWW patch for an existing expense while offline.
    pub fn patch_expense(
        &mut self,
        actor_id: Uuid,
        expense_id: Uuid,
        patch: ExpensePatch,
        now: DateTime<Utc>,
    ) -> &GroupEvent {
        let event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.committed.group_id,
            seq: None,
            actor_id,
            created_at: now,
            kind: EventKind::ExpensePatched { expense_id, patch },
        };
        self.push_outbox_event(event)
    }

    /// Returns a borrowed view of the pending sync request so FFI/WASM can serialize without cloning `outbox`.
    pub fn sync_request_ref(&self) -> SyncRequestRef<'_> {
        SyncRequestRef {
            group_id: self.committed.group_id,
            last_seq: self.committed.last_seq,
            commands: &self.outbox,
            fx_since: self.fx_table.latest_rate_date(self.committed.base_currency),
            limit: None,
            bank_links: &self.bank_links,
        }
    }

    pub fn build_sync_request(&self) -> SyncRequest {
        SyncRequest {
            group_id: self.committed.group_id,
            last_seq: self.committed.last_seq,
            commands: self.outbox.clone(),
            fx_since: self.fx_table.latest_rate_date(self.committed.base_currency),
            limit: None,
            bank_links: self.bank_links.clone(),
        }
    }

    fn reconcile_outbox(
        &mut self,
        acked_ids: &HashSet<Uuid>,
        mut rejected_reasons: HashMap<Uuid, String>,
    ) {
        let mut failed_ids = (!rejected_reasons.is_empty()).then(|| {
            self.failed
                .iter()
                .map(|fc| fc.event.event_id)
                .collect::<HashSet<Uuid>>()
        });
        let mut remaining_outbox = Vec::with_capacity(self.outbox.len());
        for cmd in std::mem::take(&mut self.outbox) {
            if acked_ids.contains(&cmd.event_id) {
                continue;
            }
            if let Some(reason) = rejected_reasons.remove(&cmd.event_id) {
                if let Some(seen_failed) = failed_ids.as_mut()
                    && seen_failed.insert(cmd.event_id)
                {
                    self.failed.push(FailedCommand { event: cmd, reason });
                }
                continue;
            }
            remaining_outbox.push(cmd);
        }
        self.outbox = remaining_outbox;
        self.bank_links
            .retain(|event_id, _| self.outbox.iter().any(|e| e.event_id == *event_id));
    }

    /// Applies a server sync response: folds committed events, drops acked outbox entries,
    /// moves rejected commands into `failed`, and updates locally cached daily FX rates.
    pub fn apply_sync_response(&mut self, response: SyncResponse) -> Result<(), SyncError> {
        if response.group_id != self.committed.group_id {
            return Err(SyncError::GroupMismatch {
                expected: self.committed.group_id,
                actual: response.group_id,
            });
        }

        if self.outbox.is_empty() && response.results.is_empty() {
            for event in response.events {
                self.committed.apply_owned(event);
            }
        } else {
            let mut acked_ids =
                HashSet::with_capacity(response.events.len() + response.results.len());
            for event in response.events {
                acked_ids.insert(event.event_id);
                self.committed.apply_owned(event);
            }

            let mut rejected_reasons = HashMap::new();
            for result in response.results {
                match result {
                    CommandResult::Accepted { event_id, .. } => {
                        acked_ids.insert(event_id);
                    }
                    CommandResult::Rejected { event_id, reason } => {
                        rejected_reasons.insert(event_id, reason);
                    }
                }
            }

            if !self.outbox.is_empty() {
                self.reconcile_outbox(&acked_ids, rejected_reasons);
            }
        }

        if response.new_seq > self.committed.last_seq {
            self.committed.last_seq = response.new_seq;
        }

        for rate in response.fx_rates {
            self.fx_table.upsert(rate);
        }

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use super::*;
    use jgexpenses_domain::Decimal;

    fn sync_against_log(engine: &mut GroupSyncEngine, server_log: &mut Vec<GroupEvent>) {
        let req = engine.build_sync_request();
        let mut results = Vec::new();
        for mut cmd in req.commands {
            if let Some(existing) = server_log.iter().find(|e| e.event_id == cmd.event_id) {
                results.push(CommandResult::Accepted {
                    event_id: cmd.event_id,
                    seq: existing.seq.unwrap_or(0),
                });
            } else {
                let next_seq = i64::try_from(server_log.len() + 1).unwrap_or(0);
                cmd.seq = Some(next_seq);
                results.push(CommandResult::Accepted {
                    event_id: cmd.event_id,
                    seq: next_seq,
                });
                server_log.push(cmd);
            }
        }
        let delta: Vec<GroupEvent> = server_log
            .iter()
            .filter(|e| e.seq.unwrap_or(0) > req.last_seq)
            .cloned()
            .collect();
        let new_seq = i64::try_from(server_log.len()).unwrap_or(0);
        engine
            .apply_sync_response(SyncResponse {
                group_id: req.group_id,
                new_seq,
                events: delta,
                fx_rates: vec![],
                results,
                has_more: false,
            })
            .ok();
    }

    #[test]
    fn two_offline_clients_converge_via_append_only_sync() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();
        let date = NaiveDate::from_ymd_opt(2026, 12, 11).unwrap();

        let mut phone_a = GroupSyncEngine::new(group_id, Currency::GBP);
        let mut phone_b = GroupSyncEngine::new(group_id, Currency::GBP);

        let eur_rate = FxRate {
            rate_date: date,
            from: Currency::EUR,
            to: Currency::GBP,
            rate: Decimal::new(85, 2),
        };
        phone_a.upsert_fx_rate(eur_rate);
        phone_b.upsert_fx_rate(eur_rate);

        // Phone A logs an offline EUR coffee on the Eurostar.
        phone_a
            .record_equal_expense(
                alice,
                alice,
                "Eurostar coffee".into(),
                Money::new(1000, Currency::EUR),
                &[alice, bob],
                now,
            )
            .unwrap();
        assert_eq!(phone_a.pending_count(), 1);
        assert_eq!(phone_a.effective_state().expenses.len(), 1);

        // Phone B logs an offline GBP Tesco shop simultaneously.
        phone_b
            .record_equal_expense(
                bob,
                bob,
                "Tesco Express".into(),
                Money::new(2000, Currency::GBP),
                &[alice, bob],
                now,
            )
            .unwrap();

        let mut server_log: Vec<GroupEvent> = Vec::new();
        sync_against_log(&mut phone_a, &mut server_log);
        sync_against_log(&mut phone_b, &mut server_log);
        sync_against_log(&mut phone_a, &mut server_log);

        assert_eq!(phone_a.pending_count(), 0);
        assert_eq!(phone_b.pending_count(), 0);
        assert_eq!(phone_a.committed, phone_b.committed);
        assert_eq!(phone_a.committed.expenses.len(), 2);
        // Alice paid £8.50 (425 each), Bob paid £20.00 (1000 each) => Alice owes Bob £5.75 (575p)
        let debts = phone_a.committed.simplified_debts();
        assert_eq!(debts.len(), 1);
        assert_eq!(debts[0].from, alice);
        assert_eq!(debts[0].to, bob);
        assert_eq!(debts[0].amount_minor, 575);

        // Verify full engine snapshot serializes cleanly to JSON (including FxTable).
        let snap = serde_json::to_string(&phone_a).unwrap();
        let restored: GroupSyncEngine = serde_json::from_str(&snap).unwrap();
        assert_eq!(restored, phone_a);
    }

    #[test]
    fn record_equal_expense_absorbs_odd_penny_into_payer_share() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        engine
            .record_equal_expense(
                bob,
                bob,
                "Milk".into(),
                Money::new(175, Currency::GBP),
                &[alice, bob],
                now,
            )
            .unwrap();

        let balances = engine.effective_state().net_balances();
        // Bob paid £1.75, absorbs 88p share -> Bob is owed 87p, Alice owes 87p.
        assert_eq!(balances.get(&bob).copied(), Some(87));
        assert_eq!(balances.get(&alice).copied(), Some(-87));
    }

    #[test]
    fn rejected_commands_move_to_failed_without_blocking_subsequent_syncs() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let outsider = Uuid::from_u128(99);
        let now = Utc::now();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        let bad_ev_id = engine
            .record_equal_expense(
                alice,
                alice,
                "Ghost expense".into(),
                Money::new(1000, Currency::GBP),
                &[alice, outsider],
                now,
            )
            .unwrap()
            .event_id;
        let mut committed_good = engine
            .record_equal_expense(
                alice,
                alice,
                "Coffee".into(),
                Money::new(400, Currency::GBP),
                &[alice, bob],
                now,
            )
            .unwrap()
            .clone();
        let good_ev_id = committed_good.event_id;
        assert_eq!(engine.pending_count(), 2);

        committed_good.seq = Some(1);
        engine
            .apply_sync_response(SyncResponse {
                group_id,
                new_seq: 1,
                events: vec![committed_good],
                fx_rates: vec![],
                results: vec![
                    CommandResult::Rejected {
                        event_id: bad_ev_id,
                        reason: format!("user {outsider} is not a member of this group"),
                    },
                    CommandResult::Accepted {
                        event_id: good_ev_id,
                        seq: 1,
                    },
                ],
                has_more: false,
            })
            .unwrap();

        assert_eq!(engine.pending_count(), 0);
        assert_eq!(engine.failed_count(), 1);
        assert_eq!(engine.failed_commands()[0].event.event_id, bad_ev_id);
        assert_eq!(engine.effective_state().expenses.len(), 1);
        assert_eq!(engine.build_sync_request().commands.len(), 0);

        // Dismiss removes the failed entry cleanly.
        assert!(engine.dismiss_failed(bad_ev_id));
        assert!(!engine.dismiss_failed(bad_ev_id));
        assert_eq!(engine.failed_count(), 0);
    }

    #[test]
    fn idempotent_accepted_result_clears_outbox_and_legacy_snapshot_deserializes() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        let ev_id = engine
            .record_equal_expense(
                alice,
                alice,
                "Tea".into(),
                Money::new(300, Currency::GBP),
                &[alice, bob],
                now,
            )
            .unwrap()
            .event_id;

        // Simulate retry where delta events is empty because server already committed seq=1 <= last_seq.
        engine.committed.last_seq = 1;
        engine
            .apply_sync_response(SyncResponse {
                group_id,
                new_seq: 1,
                events: vec![],
                fx_rates: vec![],
                results: vec![CommandResult::Accepted {
                    event_id: ev_id,
                    seq: 1,
                }],
                has_more: false,
            })
            .unwrap();
        assert_eq!(engine.pending_count(), 0);

        // Legacy snapshot JSON without `"failed"` field must deserialize with empty failed list.
        let mut raw_val = serde_json::to_value(&engine).unwrap();
        raw_val.as_object_mut().unwrap().remove("failed");
        let legacy_json = serde_json::to_string(&raw_val).unwrap();
        let restored: GroupSyncEngine = serde_json::from_str(&legacy_json).unwrap();
        assert_eq!(restored.failed_count(), 0);
    }

    #[test]
    fn sync_response_folds_membership_events_into_committed_and_effective_state() {
        use std::collections::BTreeSet;

        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        engine
            .apply_sync_response(SyncResponse {
                group_id,
                new_seq: 3,
                events: vec![
                    GroupEvent {
                        event_id: Uuid::now_v7(),
                        group_id,
                        seq: Some(1),
                        actor_id: alice,
                        created_at: now,
                        kind: EventKind::MemberJoined { user_id: alice },
                    },
                    GroupEvent {
                        event_id: Uuid::now_v7(),
                        group_id,
                        seq: Some(2),
                        actor_id: alice,
                        created_at: now,
                        kind: EventKind::MemberJoined { user_id: bob },
                    },
                    GroupEvent {
                        event_id: Uuid::now_v7(),
                        group_id,
                        seq: Some(3),
                        actor_id: alice,
                        created_at: now,
                        kind: EventKind::MemberLeft { user_id: bob },
                    },
                ],
                fx_rates: vec![],
                results: vec![],
                has_more: false,
            })
            .unwrap();

        assert_eq!(engine.committed.members, BTreeSet::from([alice]));
        assert_eq!(engine.effective_state().members, BTreeSet::from([alice]));
    }

    #[test]
    fn build_sync_request_sets_fx_watermark_for_group_base_currency() {
        let group_id = Uuid::now_v7();
        let dec10 = NaiveDate::from_ymd_opt(2026, 12, 10).unwrap();
        let dec15 = NaiveDate::from_ymd_opt(2026, 12, 15).unwrap();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        assert_eq!(engine.build_sync_request().fx_since, None);

        engine.upsert_fx_rate(FxRate {
            rate_date: dec10,
            from: Currency::EUR,
            to: Currency::GBP,
            rate: Decimal::new(855, 3),
        });
        engine.upsert_fx_rate(FxRate {
            rate_date: dec15,
            from: Currency::USD,
            to: Currency::EUR,
            rate: Decimal::new(920, 3),
        });
        assert_eq!(engine.build_sync_request().fx_since, Some(dec10));
    }

    #[test]
    fn paginated_sync_advances_last_seq_per_page_without_skipping_events() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();
        let dec10 = NaiveDate::from_ymd_opt(2026, 12, 10).unwrap();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        let mut committed_local = engine
            .record_equal_expense(
                alice,
                alice,
                "Local coffee".into(),
                Money::new(400, Currency::GBP),
                &[alice, bob],
                now,
            )
            .unwrap()
            .clone();
        let local_ev_id = committed_local.event_id;

        let make_remote = |seq, desc: &str| GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(seq),
            actor_id: bob,
            created_at: now,
            kind: EventKind::ExpenseCreated {
                occurred_on: None,
                expense_id: Uuid::now_v7(),
                description: desc.into(),
                paid_by: bob,
                original_amount: Money::new(500, Currency::GBP),
                fx_snapshot: FxSnapshot {
                    rate_date: dec10,
                    rate: Decimal::ONE,
                    source: FxSource::DailyOfficial,
                    base_currency: Currency::GBP,
                    base_amount_minor: 500,
                },
                splits: vec![SplitShare {
                    user_id: bob,
                    amount_minor: 500,
                }],
            },
        };

        // Page 1 returns seq 1..=2 while local_ev landed at seq 4.
        committed_local.seq = Some(4);
        engine
            .apply_sync_response(SyncResponse {
                group_id,
                new_seq: 2,
                events: vec![make_remote(1, "E1"), make_remote(2, "E2")],
                fx_rates: vec![],
                results: vec![CommandResult::Accepted {
                    event_id: local_ev_id,
                    seq: 4,
                }],
                has_more: true,
            })
            .unwrap();
        assert_eq!(engine.pending_count(), 0);
        assert_eq!(engine.committed.last_seq, 2);

        // Page 2 delivers seq 3..=4 and completes sync.
        engine
            .apply_sync_response(SyncResponse {
                group_id,
                new_seq: 4,
                events: vec![make_remote(3, "E3"), committed_local],
                fx_rates: vec![],
                results: vec![],
                has_more: false,
            })
            .unwrap();
        assert_eq!(engine.committed.last_seq, 4);
        assert_eq!(engine.committed.expenses.len(), 4);
    }

    fn unwrap_created(
        ev: &GroupEvent,
    ) -> Option<(Uuid, jgexpenses_domain::FxSnapshot, Vec<SplitShare>)> {
        match &ev.kind {
            EventKind::ExpenseCreated {
                expense_id,
                fx_snapshot,
                splits,
                ..
            } => Some((*expense_id, *fx_snapshot, splits.clone())),
            _ => None,
        }
    }

    #[test]
    fn record_expense_supports_weighted_and_exact_splits() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        let weighted_ev = engine
            .record_expense(
                alice,
                alice,
                "Dinner",
                Money::new(1000, Currency::GBP),
                SplitSpec::Weighted {
                    weights: vec![
                        WeightedShare {
                            user_id: alice,
                            weight: 2,
                        },
                        WeightedShare {
                            user_id: bob,
                            weight: 1,
                        },
                    ],
                },
                None,
                None,
                now,
            )
            .unwrap();
        let (_, _, weighted_splits) = unwrap_created(weighted_ev).unwrap();
        assert_eq!(
            weighted_splits,
            vec![
                SplitShare {
                    user_id: alice,
                    amount_minor: 667,
                },
                SplitShare {
                    user_id: bob,
                    amount_minor: 333,
                },
            ]
        );

        let exact_err = engine.record_expense(
            alice,
            alice,
            "Bad exact",
            Money::new(1000, Currency::GBP),
            SplitSpec::Exact {
                splits: vec![
                    SplitShare {
                        user_id: alice,
                        amount_minor: 500,
                    },
                    SplitShare {
                        user_id: bob,
                        amount_minor: 400,
                    },
                ],
            },
            None,
            None,
            now,
        );
        assert!(matches!(
            exact_err,
            Err(SyncError::Domain(DomainError::SplitSumMismatch {
                expected: 1000,
                actual: 900
            }))
        ));
    }

    #[test]
    fn update_and_delete_expense_preserve_fx_on_split_only_edits() {
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();

        let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
        engine.upsert_fx_rate(FxRate {
            rate_date: NaiveDate::from_ymd_opt(2026, 12, 10).unwrap(),
            from: Currency::EUR,
            to: Currency::GBP,
            rate: Decimal::new(855, 3),
        });
        assert_eq!(
            engine.fx_rates_for_base().get("EUR").map(String::as_str),
            Some("0.855")
        );

        let created = engine
            .record_expense(
                alice,
                alice,
                "Paris lunch",
                Money::new(1000, Currency::EUR),
                SplitSpec::Equal {
                    participants: vec![alice, bob],
                },
                None,
                None,
                now,
            )
            .unwrap();
        let (expense_id, initial_fx, _) = unwrap_created(created).unwrap();

        engine.upsert_fx_rate(FxRate {
            rate_date: NaiveDate::from_ymd_opt(2026, 12, 12).unwrap(),
            from: Currency::EUR,
            to: Currency::GBP,
            rate: Decimal::new(900, 3),
        });

        let patch_ev = engine
            .update_expense(
                alice,
                expense_id,
                Some("Paris bistro".into()),
                None,
                None,
                Some(SplitSpec::Exact {
                    splits: vec![
                        SplitShare {
                            user_id: alice,
                            amount_minor: 500,
                        },
                        SplitShare {
                            user_id: bob,
                            amount_minor: 355,
                        },
                    ],
                }),
                None,
                None,
                now,
            )
            .unwrap();
        assert!(matches!(
            &patch_ev.kind,
            EventKind::ExpensePatched { patch, .. }
            if patch.description.as_deref() == Some("Paris bistro")
                && patch.financial.as_ref().map(|f| f.fx_snapshot) == Some(initial_fx)
        ));

        let noop = engine.update_expense(
            alice,
            expense_id,
            Some("Paris bistro".into()),
            None,
            None,
            None,
            None,
            None,
            now,
        );
        assert!(matches!(
            noop,
            Err(SyncError::Domain(DomainError::EmptyPatch))
        ));
    }

    #[test]
    fn update_expense_patches_occurred_on_only_when_it_changes() {
        let alice = Uuid::from_u128(1);
        let now = Utc::now();
        let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
        let created = engine
            .record_expense(
                alice,
                alice,
                "Dinner",
                Money::new(1000, Currency::GBP),
                SplitSpec::Equal {
                    participants: vec![alice],
                },
                None,
                None,
                now,
            )
            .unwrap();
        let (expense_id, _, _) = unwrap_created(created).unwrap();

        let same_day = engine.update_expense(
            alice,
            expense_id,
            None,
            None,
            None,
            None,
            Some(now.date_naive()),
            None,
            now,
        );
        assert!(matches!(
            same_day,
            Err(SyncError::Domain(DomainError::EmptyPatch))
        ));

        let june_5 = NaiveDate::from_ymd_opt(2026, 6, 5).unwrap();
        let redated = engine
            .update_expense(
                alice,
                expense_id,
                None,
                None,
                None,
                None,
                Some(june_5),
                None,
                now,
            )
            .unwrap();
        assert!(matches!(
            &redated.kind,
            EventKind::ExpensePatched { patch, .. }
            if patch.occurred_on == Some(june_5) && patch.financial.is_none()
        ));
        assert_eq!(
            engine.effective_state().expenses[&expense_id].occurred_on,
            june_5
        );
    }

    #[test]
    fn single_expense_view_matches_effective_state_for_committed_and_offline_expenses() {
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();
        let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
        let record = |engine: &mut GroupSyncEngine, name: &str| {
            let amount = Money::new(400, Currency::GBP);
            let event = engine
                .record_equal_expense(alice, alice, name.into(), amount, &[alice, bob], now)
                .unwrap()
                .clone();
            (event.kind.expense_id().unwrap(), event)
        };

        let (committed, event) = record(&mut engine, "Committed");
        engine.committed.apply(&event);
        engine.outbox.clear();
        let (offline, _) = record(&mut engine, "Offline");
        for (id, name) in [(committed, "Committed v2"), (offline, "Offline v2")] {
            let patch = ExpensePatch {
                description: Some(name.into()),
                ..ExpensePatch::default()
            };
            // Older than the expense, so the fold must flag a concurrent edit.
            let earlier = now - chrono::TimeDelta::minutes(5);
            engine.patch_expense(bob, id, patch, earlier);
        }
        let (deleted, _) = record(&mut engine, "Deleted");
        engine.delete_expense(alice, deleted, now).unwrap();

        let state = engine.effective_state();
        for id in [committed, offline] {
            let view = engine.resolve_effective_expense(id).unwrap();
            assert_eq!(&view, &state.expenses[&id]);
            assert!(view.concurrent_edit_flagged);
        }
        assert!(engine.resolve_effective_expense(deleted).is_none());
        assert!(engine.resolve_effective_expense(Uuid::now_v7()).is_none());
    }

    #[test]
    fn delete_expense_marks_deleted_and_rejects_repeat_delete() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        let created = engine
            .record_expense(
                alice,
                alice,
                "Coffee",
                Money::new(400, Currency::GBP),
                SplitSpec::Equal {
                    participants: vec![alice, bob],
                },
                None,
                None,
                now,
            )
            .unwrap();
        let (expense_id, _, _) = unwrap_created(created).unwrap();

        engine.delete_expense(alice, expense_id, now).unwrap();
        assert!(
            engine
                .effective_state()
                .expenses
                .get(&expense_id)
                .unwrap()
                .deleted
        );
        assert!(matches!(
            engine.delete_expense(alice, expense_id, now),
            Err(SyncError::ExpenseNotFound(_))
        ));
    }

    #[test]
    fn apply_receipt_split_records_receipt_and_updates_expense_splits() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        let created = engine
            .record_expense(
                alice,
                alice,
                "Tesco",
                Money::new(1000, Currency::GBP),
                SplitSpec::Equal {
                    participants: vec![alice, bob],
                },
                None,
                None,
                now,
            )
            .unwrap();
        let (expense_id, _, _) = unwrap_created(created).unwrap();
        let receipt_id = Uuid::now_v7();

        let events = engine
            .apply_receipt_split(
                alice,
                expense_id,
                receipt_id,
                Some("Tesco Express".into()),
                ReceiptSplitInput {
                    items: vec![
                        jgexpenses_domain::LineItem {
                            name: "Milk".into(),
                            total_minor: 600,
                            assigned_to: vec![alice],
                        },
                        jgexpenses_domain::LineItem {
                            name: "Bread".into(),
                            total_minor: 400,
                            assigned_to: vec![bob],
                        },
                    ],
                    tax_minor: 0,
                    tip_minor: 0,
                    discount_minor: 100,
                    paid_by: None,
                },
                now,
            )
            .unwrap();
        assert_eq!(events.len(), 2);

        let effective = engine.effective_state();
        let expense = effective.expenses.get(&expense_id).unwrap();
        assert_eq!(expense.original_amount.amount_minor, 900);
        assert_eq!(expense.fx_snapshot.base_amount_minor, 900);
        assert_eq!(
            expense.splits,
            vec![
                SplitShare {
                    user_id: alice,
                    amount_minor: 540,
                },
                SplitShare {
                    user_id: bob,
                    amount_minor: 360,
                },
            ]
        );
        let receipt = effective.receipts.get(&expense_id).unwrap();
        assert!(!receipt.needs_review);
        assert_eq!(receipt.discount_minor, 100);
    }

    #[test]
    fn pending_item_ids_deduplicates_preserving_first_seen_order() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        let first = engine
            .record_expense(
                alice,
                alice,
                "First",
                Money::new(1000, Currency::GBP),
                SplitSpec::Equal {
                    participants: vec![alice, bob],
                },
                None,
                None,
                now,
            )
            .unwrap();
        let (first_id, _, _) = unwrap_created(first).unwrap();

        let second = engine
            .record_expense(
                alice,
                alice,
                "Second",
                Money::new(2000, Currency::GBP),
                SplitSpec::Equal {
                    participants: vec![alice, bob],
                },
                None,
                None,
                now,
            )
            .unwrap();
        let (second_id, _, _) = unwrap_created(second).unwrap();

        engine
            .update_expense(
                alice,
                first_id,
                Some("First edited".into()),
                None,
                None,
                None,
                None,
                None,
                now,
            )
            .unwrap();

        assert_eq!(engine.pending_item_ids(), vec![first_id, second_id]);
    }

    #[test]
    fn apply_sync_response_handles_empty_outbox_and_dedups_rejected_commands() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let now = Utc::now();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        let incoming = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(1),
            actor_id: alice,
            created_at: now,
            kind: EventKind::MemberJoined { user_id: alice },
        };
        engine
            .apply_sync_response(SyncResponse {
                group_id,
                new_seq: 1,
                events: vec![incoming],
                fx_rates: vec![],
                results: vec![],
                has_more: false,
            })
            .unwrap();
        assert_eq!(engine.committed.last_seq, 1);
        assert!(engine.committed.members.contains(&alice));

        let bad_ev = engine
            .record_expense(
                alice,
                alice,
                "Bad",
                Money::new(500, Currency::GBP),
                SplitSpec::Equal {
                    participants: vec![alice],
                },
                None,
                None,
                now,
            )
            .unwrap()
            .clone();
        engine.failed.push(FailedCommand {
            event: bad_ev.clone(),
            reason: "already failed".into(),
        });
        engine
            .apply_sync_response(SyncResponse {
                group_id,
                new_seq: 1,
                events: vec![],
                fx_rates: vec![],
                results: vec![CommandResult::Rejected {
                    event_id: bad_ev.event_id,
                    reason: "duplicate rejection".into(),
                }],
                has_more: false,
            })
            .unwrap();
        assert_eq!(engine.pending_count(), 0);
        assert_eq!(engine.failed_count(), 1);
    }

    #[test]
    fn foreign_expenses_use_the_rate_of_their_day_and_keep_it_when_edited() {
        let alice = Uuid::from_u128(1);
        let now = Utc::now();
        let eur = |amount| Money::new(amount, Currency::EUR);
        let alone = || SplitSpec::Equal {
            participants: vec![alice],
        };
        let rate_on = |month, thousandths| FxRate {
            rate_date: NaiveDate::from_ymd_opt(2026, month, 5).unwrap(),
            from: Currency::EUR,
            to: Currency::GBP,
            rate: Decimal::new(thousandths, 3),
        };
        let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
        engine.upsert_fx_rate(rate_on(12, 900));
        let (june, july) = (rate_on(6, 800), rate_on(7, 850));

        let created = engine
            .record_expense(
                alice,
                alice,
                "Hotel",
                eur(1000),
                alone(),
                None,
                Some(june),
                now,
            )
            .unwrap();
        let (id, fx, _) = unwrap_created(created).unwrap();
        assert_eq!((fx.base_amount_minor, fx.rate_date), (800, june.rate_date));
        assert_eq!(fx.source, FxSource::DailyOfficial);

        let mut edit = |amount, day_rate| {
            engine
                .update_expense(
                    alice,
                    id,
                    None,
                    None,
                    Some(eur(amount)),
                    Some(alone()),
                    None,
                    day_rate,
                    now,
                )
                .unwrap();
            engine.effective_state().expenses[&id].fx_snapshot
        };
        // Offline, a new amount keeps June's rate instead of taking December's.
        assert_eq!(edit(2000, None).base_amount_minor, 1600);
        // Moving the expense to July converts the same amount again.
        assert_eq!(edit(2000, Some(july)).base_amount_minor, 1700);

        let dollars = FxRate {
            to: Currency::USD,
            ..june
        };
        assert!(matches!(
            engine.record_expense(
                alice,
                alice,
                "Taxi",
                eur(500),
                alone(),
                None,
                Some(dollars),
                now
            ),
            Err(SyncError::Domain(DomainError::CurrencyMismatch { .. }))
        ));
    }

    #[test]
    fn settlements_can_be_corrected_and_deleted_offline() {
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();
        let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
        let recorded = engine.record_settlement(bob, bob, alice, 500, now).unwrap();
        let id = recorded.kind.settlement_id().unwrap();

        engine.update_settlement(alice, id, 200, now).unwrap();
        assert_eq!(engine.effective_state().net_balances()[&bob], 200);
        assert_eq!(engine.pending_item_ids(), [id]);
        assert!(matches!(
            engine.update_settlement(alice, id, 200, now),
            Err(SyncError::Domain(DomainError::EmptyPatch))
        ));

        engine.delete_settlement(alice, id, now).unwrap();
        assert!(engine.effective_state().settlements.is_empty());
        assert!(matches!(
            engine.delete_settlement(alice, id, now),
            Err(SyncError::SettlementNotFound(missing)) if missing == id
        ));
    }

    #[test]
    fn bank_link_travels_beside_the_split_until_the_server_answers() {
        let alice = Uuid::from_u128(1);
        let bank_tx = Uuid::from_u128(99);
        let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
        let amount = Money::new(2450, Currency::GBP);
        let event_id = engine
            .record_expense(
                alice,
                alice,
                "Waitrose",
                amount,
                SplitSpec::Equal {
                    participants: vec![alice],
                },
                None,
                None,
                Utc::now(),
            )
            .unwrap()
            .event_id;
        engine.link_bank_transaction(event_id, bank_tx);

        let req = engine.build_sync_request();
        assert_eq!(req.bank_links, BTreeMap::from([(event_id, bank_tx)]));
        // Other members read the event itself, so it must not name the bank row.
        let event_json = serde_json::to_string(&req.commands[0]).unwrap();
        assert!(!event_json.contains(&bank_tx.to_string()));

        let respond = |results| SyncResponse {
            group_id: req.group_id,
            new_seq: 0,
            events: vec![],
            fx_rates: vec![],
            results,
            has_more: false,
        };
        engine.apply_sync_response(respond(vec![])).unwrap();
        assert_eq!(engine.pending_bank_tx_ids().collect::<Vec<_>>(), [bank_tx]);

        let rejected = CommandResult::Rejected {
            event_id,
            reason: "already split".into(),
        };
        engine.apply_sync_response(respond(vec![rejected])).unwrap();
        assert_eq!(engine.pending_bank_tx_ids().count(), 0);
        assert_eq!(engine.failed_count(), 1);
    }

    #[test]
    fn engines_saved_before_bank_links_still_load() {
        let engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
        let mut saved = serde_json::to_value(&engine).unwrap();
        saved.as_object_mut().unwrap().remove("bank_links").unwrap();
        let restored: GroupSyncEngine = serde_json::from_value(saved).unwrap();
        assert_eq!(restored, engine);
    }
}
