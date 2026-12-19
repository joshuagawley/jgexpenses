use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Utc};
use jgexpenses_domain::{
    CommandResult, Currency, DomainError, EventKind, ExpensePatch, FxRate, FxSource, FxTable,
    GroupEvent, GroupState, Money, SplitShare, split_equal_for_payer,
};
pub use jgexpenses_domain::{SyncRequest, SyncResponse};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// An offline command rejected by the server during sync and removed from the outbox
/// so it cannot block subsequent syncs for the group.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FailedCommand {
    pub event: GroupEvent,
    pub reason: String,
}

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
    #[serde(default)]
    pub failed: Vec<FailedCommand>,
}

impl GroupSyncEngine {
    pub fn new(group_id: Uuid, base_currency: Currency) -> Self {
        Self {
            committed: GroupState::new(group_id, base_currency),
            outbox: Vec::new(),
            fx_table: FxTable::default(),
            failed: Vec::new(),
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
                EventKind::ReceiptParsed { .. }
                | EventKind::MemberJoined { .. }
                | EventKind::MemberLeft { .. } => {}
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
            fx_since: self.fx_table.latest_rate_date(self.committed.base_currency),
            limit: None,
        }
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

        let mut acked_ids = HashSet::new();
        for event in &response.events {
            acked_ids.insert(event.event_id);
            self.committed.apply(event);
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

        if response.new_seq > self.committed.last_seq {
            self.committed.last_seq = response.new_seq;
        }

        let mut remaining_outbox = Vec::with_capacity(self.outbox.len());
        for cmd in std::mem::take(&mut self.outbox) {
            if acked_ids.contains(&cmd.event_id) {
                continue;
            }
            if let Some(reason) = rejected_reasons.remove(&cmd.event_id) {
                if !self
                    .failed
                    .iter()
                    .any(|fc| fc.event.event_id == cmd.event_id)
                {
                    self.failed.push(FailedCommand { event: cmd, reason });
                }
                continue;
            }
            remaining_outbox.push(cmd);
        }
        self.outbox = remaining_outbox;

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
    use jgexpenses_domain::{Decimal, FxSnapshot};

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
        let bad_ev = engine
            .record_equal_expense(
                alice,
                alice,
                "Ghost expense".into(),
                Money::new(1000, Currency::GBP),
                &[alice, outsider],
                now,
            )
            .unwrap();
        let good_ev = engine
            .record_equal_expense(
                alice,
                alice,
                "Coffee".into(),
                Money::new(400, Currency::GBP),
                &[alice, bob],
                now,
            )
            .unwrap();
        assert_eq!(engine.pending_count(), 2);

        let mut committed_good = good_ev.clone();
        committed_good.seq = Some(1);
        engine
            .apply_sync_response(SyncResponse {
                group_id,
                new_seq: 1,
                events: vec![committed_good],
                fx_rates: vec![],
                results: vec![
                    CommandResult::Rejected {
                        event_id: bad_ev.event_id,
                        reason: format!("user {outsider} is not a member of this group"),
                    },
                    CommandResult::Accepted {
                        event_id: good_ev.event_id,
                        seq: 1,
                    },
                ],
                has_more: false,
            })
            .unwrap();

        assert_eq!(engine.pending_count(), 0);
        assert_eq!(engine.failed_count(), 1);
        assert_eq!(engine.failed_commands()[0].event.event_id, bad_ev.event_id);
        assert_eq!(engine.effective_state().expenses.len(), 1);
        assert_eq!(engine.build_sync_request().commands.len(), 0);

        // Dismiss removes the failed entry cleanly.
        assert!(engine.dismiss_failed(bad_ev.event_id));
        assert!(!engine.dismiss_failed(bad_ev.event_id));
        assert_eq!(engine.failed_count(), 0);
    }

    #[test]
    fn idempotent_accepted_result_clears_outbox_and_legacy_snapshot_deserializes() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        let ev = engine
            .record_equal_expense(
                alice,
                alice,
                "Tea".into(),
                Money::new(300, Currency::GBP),
                &[alice, bob],
                now,
            )
            .unwrap();

        // Simulate retry where delta events is empty because server already committed seq=1 <= last_seq.
        engine.committed.last_seq = 1;
        engine
            .apply_sync_response(SyncResponse {
                group_id,
                new_seq: 1,
                events: vec![],
                fx_rates: vec![],
                results: vec![CommandResult::Accepted {
                    event_id: ev.event_id,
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
        let local_ev = engine
            .record_equal_expense(
                alice,
                alice,
                "Local coffee".into(),
                Money::new(400, Currency::GBP),
                &[alice, bob],
                now,
            )
            .unwrap();

        let make_remote = |seq, desc: &str| GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(seq),
            actor_id: bob,
            created_at: now,
            kind: EventKind::ExpenseCreated {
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
        let mut committed_local = local_ev.clone();
        committed_local.seq = Some(4);
        engine
            .apply_sync_response(SyncResponse {
                group_id,
                new_seq: 2,
                events: vec![make_remote(1, "E1"), make_remote(2, "E2")],
                fx_rates: vec![],
                results: vec![CommandResult::Accepted {
                    event_id: local_ev.event_id,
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
}
