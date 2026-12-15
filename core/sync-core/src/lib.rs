use std::collections::HashSet;

use chrono::{DateTime, Utc};
use jgexpenses_domain::{
    Currency, DomainError, EventKind, ExpensePatch, FxRate, FxSource, FxTable, GroupEvent,
    GroupState, Money, SplitShare, split_equal_for_payer,
};
pub use jgexpenses_domain::{SyncRequest, SyncResponse};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    #[error(transparent)]
    Domain(#[from] DomainError),

    #[error("sync response group {actual} does not match engine group {expected}")]
    GroupMismatch { expected: Uuid, actual: Uuid },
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
}

impl GroupSyncEngine {
    pub fn new(group_id: Uuid, base_currency: Currency) -> Self {
        Self {
            committed: GroupState::new(group_id, base_currency),
            outbox: Vec::new(),
            fx_table: FxTable::default(),
        }
    }

    pub fn upsert_fx_rate(&mut self, rate: FxRate) {
        self.fx_table.upsert(rate);
    }

    /// Returns the optimistic state (server-committed state + pending offline outbox).
    pub fn effective_state(&self) -> GroupState {
        let mut state = self.committed.clone();
        for event in &self.outbox {
            state.apply(event);
        }
        state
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
    ) -> Result<GroupEvent, SyncError> {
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
                expense_id: Uuid::now_v7(),
                description,
                paid_by,
                original_amount,
                fx_snapshot,
                splits,
            },
        };
        self.outbox.push(event.clone());
        Ok(event)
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
    ) -> Result<GroupEvent, SyncError> {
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
                expense_id: Uuid::now_v7(),
                description,
                paid_by,
                original_amount,
                fx_snapshot,
                splits,
            },
        };
        self.outbox.push(event.clone());
        Ok(event)
    }

    /// Enqueues a settlement payment into the offline outbox.
    pub fn record_settlement(
        &mut self,
        actor_id: Uuid,
        from_user: Uuid,
        to_user: Uuid,
        base_amount_minor: i64,
        now: DateTime<Utc>,
    ) -> Result<GroupEvent, SyncError> {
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
            },
        };
        self.outbox.push(event.clone());
        Ok(event)
    }

    /// Returns IDs of expenses and settlements that currently have unsynced events in the outbox.
    pub fn pending_item_ids(&self) -> Vec<Uuid> {
        let mut ids = Vec::new();
        for event in &self.outbox {
            match &event.kind {
                EventKind::ExpenseCreated { expense_id, .. }
                | EventKind::ExpensePatched { expense_id, .. }
                | EventKind::ExpenseDeleted { expense_id } => {
                    if !ids.contains(expense_id) {
                        ids.push(*expense_id);
                    }
                }
                EventKind::SettlementRecorded { settlement_id, .. } => {
                    if !ids.contains(settlement_id) {
                        ids.push(*settlement_id);
                    }
                }
                EventKind::ReceiptParsed { .. } => {}
            }
        }
        ids
    }

    /// Enqueues a field-level LWW patch for an existing expense while offline.
    pub fn patch_expense(
        &mut self,
        actor_id: Uuid,
        expense_id: Uuid,
        patch: ExpensePatch,
        now: DateTime<Utc>,
    ) -> GroupEvent {
        let event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: self.committed.group_id,
            seq: None,
            actor_id,
            created_at: now,
            kind: EventKind::ExpensePatched { expense_id, patch },
        };
        self.outbox.push(event.clone());
        event
    }

    pub fn build_sync_request(&self) -> SyncRequest {
        SyncRequest {
            group_id: self.committed.group_id,
            last_seq: self.committed.last_seq,
            commands: self.outbox.clone(),
        }
    }

    /// Applies a server sync response: folds committed events, drops acked outbox entries,
    /// and updates locally cached daily FX rates.
    pub fn apply_sync_response(&mut self, response: SyncResponse) -> Result<(), SyncError> {
        if response.group_id != self.committed.group_id {
            return Err(SyncError::GroupMismatch {
                expected: self.committed.group_id,
                actual: response.group_id,
            });
        }

        let mut acked_ids = HashSet::new();
        for event in &response.events {
            acked_ids.insert(event.event_id);
            self.committed.apply(event);
        }

        if response.new_seq > self.committed.last_seq {
            self.committed.last_seq = response.new_seq;
        }

        self.outbox.retain(|cmd| !acked_ids.contains(&cmd.event_id));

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

        // Simulate server assigning monotonic sequence numbers.
        let mut server_log: Vec<GroupEvent> = Vec::new();
        let mut sync_with_server = |engine: &mut GroupSyncEngine| {
            let req = engine.build_sync_request();
            for mut cmd in req.commands {
                if !server_log.iter().any(|e| e.event_id == cmd.event_id) {
                    let next_seq = i64::try_from(server_log.len() + 1).unwrap();
                    cmd.seq = Some(next_seq);
                    server_log.push(cmd);
                }
            }
            let delta: Vec<GroupEvent> = server_log
                .iter()
                .filter(|e| e.seq.unwrap_or(0) > req.last_seq)
                .cloned()
                .collect();
            let new_seq = i64::try_from(server_log.len()).unwrap();
            engine
                .apply_sync_response(SyncResponse {
                    group_id,
                    new_seq,
                    events: delta,
                    fx_rates: vec![],
                })
                .unwrap();
        };

        sync_with_server(&mut phone_a);
        sync_with_server(&mut phone_b);
        sync_with_server(&mut phone_a);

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
}
