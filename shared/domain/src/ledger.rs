use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    Currency, DomainError, EventKind, ExpensePatch, FxSnapshot, GroupEvent, LineItem, Money,
    SplitShare,
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "StoredExpense")]
pub struct Expense {
    pub expense_id: Uuid,
    pub description: String,
    pub paid_by: Uuid,
    pub original_amount: Money,
    pub fx_snapshot: FxSnapshot,
    pub splits: Vec<SplitShare>,
    pub deleted: bool,
    pub updated_at: DateTime<Utc>,
    pub concurrent_edit_flagged: bool,
    pub occurred_on: NaiveDate,
    /// The recurring expense that produced this one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recurring_expense_id: Option<Uuid>,
}

/// `Expense` as saved in client snapshots, which can predate the optional fields.
#[derive(Deserialize)]
struct StoredExpense {
    expense_id: Uuid,
    description: String,
    paid_by: Uuid,
    original_amount: Money,
    fx_snapshot: FxSnapshot,
    splits: Vec<SplitShare>,
    deleted: bool,
    updated_at: DateTime<Utc>,
    concurrent_edit_flagged: bool,
    occurred_on: Option<NaiveDate>,
    recurring_expense_id: Option<Uuid>,
}

impl From<StoredExpense> for Expense {
    fn from(s: StoredExpense) -> Self {
        Self {
            occurred_on: s.occurred_on.unwrap_or_else(|| s.updated_at.date_naive()),
            expense_id: s.expense_id,
            description: s.description,
            paid_by: s.paid_by,
            original_amount: s.original_amount,
            fx_snapshot: s.fx_snapshot,
            splits: s.splits,
            deleted: s.deleted,
            updated_at: s.updated_at,
            concurrent_edit_flagged: s.concurrent_edit_flagged,
            recurring_expense_id: s.recurring_expense_id,
        }
    }
}

impl Expense {
    fn apply_patch(&mut self, patch: ExpensePatch, created_at: DateTime<Utc>) {
        // Flag if an out-of-order offline edit arrived after a newer timestamp.
        if created_at < self.updated_at {
            self.concurrent_edit_flagged = true;
        }
        if let Some(desc) = patch.description {
            self.description = desc;
        }
        if let Some(paid_by) = patch.paid_by {
            self.paid_by = paid_by;
        }
        if let Some(fin) = patch.financial {
            self.original_amount = fin.original_amount;
            self.fx_snapshot = fin.fx_snapshot;
            self.splits = fin.splits;
        }
        if let Some(occurred_on) = patch.occurred_on {
            self.occurred_on = occurred_on;
        }
        if created_at > self.updated_at {
            self.updated_at = created_at;
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DebtTransfer {
    pub from: Uuid,
    pub to: Uuid,
    pub amount_minor: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Settlement {
    pub from: Uuid,
    pub to: Uuid,
    pub amount_minor: i64,
    #[serde(default = "Utc::now")]
    pub created_at: DateTime<Utc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scheduled_settlement_id: Option<Uuid>,
}

/// Parsed receipt items and adjustments linked to an expense.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReceiptDetails {
    pub receipt_id: Uuid,
    pub merchant: Option<String>,
    pub items: Vec<LineItem>,
    pub tax_minor: i64,
    pub tip_minor: i64,
    pub discount_minor: i64,
    pub needs_review: bool,
}

/// Deterministic materialized projection for a single group.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GroupState {
    pub group_id: Uuid,
    pub base_currency: Currency,
    pub last_seq: i64,
    #[serde(default)]
    pub members: BTreeSet<Uuid>,
    pub expenses: BTreeMap<Uuid, Expense>,
    /// Recorded settlements affecting net balances.
    pub settlements: BTreeMap<Uuid, Settlement>,
    /// Parsed receipt details keyed by `expense_id`.
    #[serde(default)]
    pub receipts: BTreeMap<Uuid, ReceiptDetails>,
}

impl GroupState {
    #[allow(clippy::too_many_arguments)]
    fn insert_created_expense(
        &mut self,
        expense_id: Uuid,
        description: String,
        paid_by: Uuid,
        original_amount: Money,
        fx_snapshot: FxSnapshot,
        splits: Vec<SplitShare>,
        occurred_on: Option<NaiveDate>,
        recurring_expense_id: Option<Uuid>,
        created_at: DateTime<Utc>,
    ) {
        self.expenses.insert(
            expense_id,
            Expense {
                expense_id,
                description,
                paid_by,
                original_amount,
                fx_snapshot,
                splits,
                deleted: false,
                updated_at: created_at,
                concurrent_edit_flagged: false,
                occurred_on: occurred_on.unwrap_or_else(|| created_at.date_naive()),
                recurring_expense_id,
            },
        );
    }

    #[allow(clippy::too_many_arguments)]
    fn insert_settlement(
        &mut self,
        settlement_id: Uuid,
        from: Uuid,
        to: Uuid,
        amount_minor: i64,
        created_at: DateTime<Utc>,
        note: Option<String>,
        scheduled_settlement_id: Option<Uuid>,
    ) {
        self.settlements.insert(
            settlement_id,
            Settlement {
                from,
                to,
                amount_minor,
                created_at,
                note,
                scheduled_settlement_id,
            },
        );
    }

    fn apply_settlement_event(&mut self, kind: EventKind, created_at: DateTime<Utc>) {
        match kind {
            EventKind::SettlementRecorded {
                settlement_id,
                from_user,
                to_user,
                base_amount_minor,
                note,
                scheduled_settlement_id,
            } => self.insert_settlement(
                settlement_id,
                from_user,
                to_user,
                base_amount_minor,
                created_at,
                note,
                scheduled_settlement_id,
            ),
            EventKind::SettlementPatched {
                settlement_id,
                base_amount_minor,
            } => {
                if let Some(settlement) = self.settlements.get_mut(&settlement_id) {
                    settlement.amount_minor = base_amount_minor;
                }
            }
            EventKind::SettlementDeleted { settlement_id } => {
                self.settlements.remove(&settlement_id);
            }
            _ => {}
        }
    }

    pub fn new(group_id: Uuid, base_currency: Currency) -> Self {
        Self {
            group_id,
            base_currency,
            last_seq: 0,
            members: BTreeSet::new(),
            expenses: BTreeMap::new(),
            settlements: BTreeMap::new(),
            receipts: BTreeMap::new(),
        }
    }

    fn advance_seq(&mut self, seq: Option<i64>) -> bool {
        if let Some(s) = seq {
            if s <= self.last_seq {
                return false;
            }
            self.last_seq = s;
        }
        true
    }

    /// Folds a single event into the materialized group projection.
    pub fn apply(&mut self, event: &GroupEvent) {
        self.apply_owned(event.clone());
    }

    /// Folds an owned event into the materialized group projection without cloning fields.
    pub fn apply_owned(&mut self, event: GroupEvent) {
        if !self.advance_seq(event.seq) {
            return;
        }

        match event.kind {
            EventKind::ExpenseCreated {
                expense_id,
                description,
                paid_by,
                original_amount,
                fx_snapshot,
                splits,
                occurred_on,
                recurring_expense_id,
            } => self.insert_created_expense(
                expense_id,
                description,
                paid_by,
                original_amount,
                fx_snapshot,
                splits,
                occurred_on,
                recurring_expense_id,
                event.created_at,
            ),
            EventKind::ExpensePatched { expense_id, patch } => {
                if let Some(expense) = self.expenses.get_mut(&expense_id) {
                    expense.apply_patch(patch, event.created_at);
                }
            }
            EventKind::ExpenseDeleted { expense_id } => {
                if let Some(expense) = self.expenses.get_mut(&expense_id) {
                    expense.deleted = true;
                    expense.updated_at = event.created_at;
                }
            }
            kind @ (EventKind::SettlementRecorded { .. }
            | EventKind::SettlementPatched { .. }
            | EventKind::SettlementDeleted { .. }) => {
                self.apply_settlement_event(kind, event.created_at);
            }
            EventKind::ReceiptParsed {
                expense_id,
                receipt_id,
                merchant,
                items,
                tax_minor,
                tip_minor,
                discount_minor,
                needs_review,
            } => {
                self.receipts.insert(
                    expense_id,
                    ReceiptDetails {
                        receipt_id,
                        merchant,
                        items,
                        tax_minor,
                        tip_minor,
                        discount_minor,
                        needs_review,
                    },
                );
            }
            EventKind::MemberJoined { user_id } => {
                self.members.insert(user_id);
            }
            EventKind::MemberLeft { user_id } => {
                self.members.remove(&user_id);
            }
        }
    }

    /// Validates an event against membership and ledger rules as of `self.last_seq`, then applies it.
    pub fn apply_validated(&mut self, event: &GroupEvent) -> Result<(), DomainError> {
        if event.seq.is_some_and(|seq| seq <= self.last_seq) {
            return Ok(());
        }
        event.validate_in_log(self.base_currency, &self.members)?;
        self.apply(event);
        Ok(())
    }

    /// Replays a sequence-ordered event log from scratch, validating each event against
    /// membership as of its position in the log.
    pub fn replay_validated(
        group_id: Uuid,
        base_currency: Currency,
        events: &[GroupEvent],
    ) -> Result<Self, DomainError> {
        let mut state = Self::new(group_id, base_currency);
        for event in events {
            state.apply_validated(event)?;
        }
        Ok(state)
    }

    /// Computes net balance per member in `base_currency` minor units.
    /// Positive = owed money; negative = owes money. Sum across all members is always 0.
    pub fn net_balances(&self) -> BTreeMap<Uuid, i64> {
        let mut balances: BTreeMap<Uuid, i64> = BTreeMap::new();

        for expense in self.expenses.values().filter(|e| !e.deleted) {
            *balances.entry(expense.paid_by).or_insert(0) += expense.fx_snapshot.base_amount_minor;
            for share in &expense.splits {
                *balances.entry(share.user_id).or_insert(0) -= share.amount_minor;
            }
        }

        for settlement in self.settlements.values() {
            *balances.entry(settlement.from).or_insert(0) += settlement.amount_minor;
            *balances.entry(settlement.to).or_insert(0) -= settlement.amount_minor;
        }

        balances
    }

    pub fn simplified_debts(&self) -> Vec<DebtTransfer> {
        simplify_debts(&self.net_balances())
    }
}

/// Deterministic greedy min-cash-flow debt simplification per group.
pub fn simplify_debts(net_balances: &BTreeMap<Uuid, i64>) -> Vec<DebtTransfer> {
    let mut debtors: Vec<(Uuid, i64)> = net_balances
        .iter()
        .filter(|&(_, &bal)| bal < 0)
        .map(|(&id, &bal)| (id, -bal))
        .collect();
    let mut creditors: Vec<(Uuid, i64)> = net_balances
        .iter()
        .filter(|&(_, &bal)| bal > 0)
        .map(|(&id, &bal)| (id, bal))
        .collect();

    debtors.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    creditors.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    let mut transfers = Vec::new();
    let (mut di, mut ci) = (0, 0);

    while di < debtors.len() && ci < creditors.len() {
        let transfer_amount = debtors[di].1.min(creditors[ci].1);
        if transfer_amount > 0 {
            transfers.push(DebtTransfer {
                from: debtors[di].0,
                to: creditors[ci].0,
                amount_minor: transfer_amount,
            });
            debtors[di].1 -= transfer_amount;
            creditors[ci].1 -= transfer_amount;
        }
        if debtors[di].1 == 0 {
            di += 1;
        }
        if creditors[ci].1 == 0 {
            ci += 1;
        }
    }

    transfers
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use super::*;
    use crate::{Decimal, ExpenseAmountPatch, ExpensePatch, FxSource, split_equal};

    fn gbp_snapshot(amount_minor: i64) -> FxSnapshot {
        FxSnapshot {
            rate_date: NaiveDate::from_ymd_opt(2026, 12, 11).unwrap(),
            rate: Decimal::ONE,
            source: FxSource::DailyOfficial,
            base_currency: Currency::GBP,
            base_amount_minor: amount_minor,
        }
    }

    #[test]
    fn merges_non_overlapping_offline_patches_and_simplifies_debts() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let expense_id = Uuid::now_v7();
        let now = Utc::now();

        let mut state = GroupState::new(group_id, Currency::GBP);
        state.apply(&GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(1),
            actor_id: alice,
            created_at: now,
            kind: EventKind::ExpenseCreated {
                recurring_expense_id: None,
                occurred_on: None,
                expense_id,
                description: "Tesco".into(),
                paid_by: alice,
                original_amount: Money::new(4000, Currency::GBP),
                fx_snapshot: gbp_snapshot(4000),
                splits: split_equal(4000, &[alice, bob]).unwrap(),
            },
        });

        // Alice patches description; Bob patches financial bundle independently.
        state.apply(&GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(2),
            actor_id: alice,
            created_at: now,
            kind: EventKind::ExpensePatched {
                expense_id,
                patch: ExpensePatch {
                    description: Some("Tesco Extra".into()),
                    ..Default::default()
                },
            },
        });
        state.apply(&GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(3),
            actor_id: bob,
            created_at: now,
            kind: EventKind::ExpensePatched {
                expense_id,
                patch: ExpensePatch {
                    financial: Some(ExpenseAmountPatch {
                        original_amount: Money::new(4000, Currency::GBP),
                        fx_snapshot: gbp_snapshot(4000),
                        splits: vec![
                            SplitShare {
                                user_id: alice,
                                amount_minor: 1500,
                            },
                            SplitShare {
                                user_id: bob,
                                amount_minor: 2500,
                            },
                        ],
                    }),
                    ..Default::default()
                },
            },
        });

        let exp = state.expenses.get(&expense_id).unwrap();
        assert_eq!(exp.description, "Tesco Extra");
        let debts = state.simplified_debts();
        assert_eq!(
            debts,
            vec![DebtTransfer {
                from: bob,
                to: alice,
                amount_minor: 2500
            }]
        );
    }

    #[test]
    fn concurrent_financial_patches_converge_to_balanced_expense() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let expense_id = Uuid::now_v7();
        let now = Utc::now();
        let date = NaiveDate::from_ymd_opt(2026, 12, 11).unwrap();
        let gbp = |amount| FxSnapshot {
            rate_date: date,
            rate: Decimal::ONE,
            source: FxSource::DailyOfficial,
            base_currency: Currency::GBP,
            base_amount_minor: amount,
        };

        let mut state = GroupState::new(group_id, Currency::GBP);
        state.apply(&GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(1),
            actor_id: alice,
            created_at: now,
            kind: EventKind::ExpenseCreated {
                recurring_expense_id: None,
                occurred_on: None,
                expense_id,
                description: "Dinner".into(),
                paid_by: alice,
                original_amount: Money::new(2000, Currency::GBP),
                fx_snapshot: gbp(2000),
                splits: split_equal(2000, &[alice, bob]).unwrap(),
            },
        });

        // Device A changes amount to 3000 with matching splits; Device B edits splits for old 2000.
        state.apply(&GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(2),
            actor_id: alice,
            created_at: now,
            kind: EventKind::ExpensePatched {
                expense_id,
                patch: ExpensePatch {
                    financial: Some(ExpenseAmountPatch {
                        original_amount: Money::new(3000, Currency::GBP),
                        fx_snapshot: gbp(3000),
                        splits: split_equal(3000, &[alice, bob]).unwrap(),
                    }),
                    ..Default::default()
                },
            },
        });
        state.apply(&GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(3),
            actor_id: bob,
            created_at: now,
            kind: EventKind::ExpensePatched {
                expense_id,
                patch: ExpensePatch {
                    financial: Some(ExpenseAmountPatch {
                        original_amount: Money::new(2000, Currency::GBP),
                        fx_snapshot: gbp(2000),
                        splits: vec![
                            SplitShare {
                                user_id: alice,
                                amount_minor: 500,
                            },
                            SplitShare {
                                user_id: bob,
                                amount_minor: 1500,
                            },
                        ],
                    }),
                    ..Default::default()
                },
            },
        });

        let exp = state.expenses.get(&expense_id).unwrap();
        let split_sum: i64 = exp.splits.iter().map(|s| s.amount_minor).sum();
        assert_eq!(split_sum, exp.fx_snapshot.base_amount_minor);
        assert_eq!(state.net_balances().values().sum::<i64>(), 0);
    }

    #[test]
    fn replay_validated_checks_membership_at_event_position() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let now = Utc::now();
        let ev = |seq, actor_id, kind| GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(seq),
            actor_id,
            created_at: now,
            kind,
        };
        let expense_for = |seq, splits| {
            ev(
                seq,
                alice,
                EventKind::ExpenseCreated {
                    recurring_expense_id: None,
                    occurred_on: None,
                    expense_id: Uuid::now_v7(),
                    description: "Dinner".into(),
                    paid_by: alice,
                    original_amount: Money::new(1000, Currency::GBP),
                    fx_snapshot: gbp_snapshot(1000),
                    splits,
                },
            )
        };

        let history = vec![
            ev(1, alice, EventKind::MemberJoined { user_id: alice }),
            ev(2, alice, EventKind::MemberJoined { user_id: bob }),
            expense_for(3, split_equal(1000, &[alice, bob]).unwrap()),
            ev(4, alice, EventKind::MemberLeft { user_id: bob }),
        ];

        let state = GroupState::replay_validated(group_id, Currency::GBP, &history).unwrap();
        assert_eq!(state.members, BTreeSet::from([alice]));
        assert_eq!(state.expenses.len(), 1);
        assert_eq!(state.net_balances().get(&bob).copied(), Some(-500));

        // Referencing Bob after MemberLeft(bob) fails replay validation.
        let mut with_late_expense = history;
        with_late_expense.push(expense_for(5, split_equal(1000, &[alice, bob]).unwrap()));
        assert!(matches!(
            GroupState::replay_validated(group_id, Currency::GBP, &with_late_expense),
            Err(DomainError::NonMemberUser(id)) if id == bob
        ));

        // Legacy GroupState JSON without `"members"` deserializes cleanly.
        let mut val = serde_json::to_value(&state).unwrap();
        val.as_object_mut().unwrap().remove("members");
        let restored: GroupState = serde_json::from_value(val).unwrap();
        assert!(restored.members.is_empty());
    }

    #[test]
    fn settlement_recorded_preserves_event_created_at() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let settlement_id = Uuid::now_v7();
        let recorded_at = DateTime::parse_from_rfc3339("2026-12-10T14:30:00Z")
            .unwrap()
            .with_timezone(&Utc);

        let mut state = GroupState::new(group_id, Currency::GBP);
        let schedule_id = Uuid::now_v7();
        state.apply(&GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(1),
            actor_id: bob,
            created_at: recorded_at,
            kind: EventKind::SettlementRecorded {
                settlement_id,
                from_user: bob,
                to_user: alice,
                base_amount_minor: 1500,
                note: Some("Rent transfer".into()),
                scheduled_settlement_id: Some(schedule_id),
            },
        });

        let settlement = state.settlements.get(&settlement_id).unwrap();
        assert_eq!(settlement.from, bob);
        assert_eq!(settlement.to, alice);
        assert_eq!(settlement.amount_minor, 1500);
        assert_eq!(settlement.created_at, recorded_at);
        assert_eq!(settlement.note.as_deref(), Some("Rent transfer"));
        assert_eq!(settlement.scheduled_settlement_id, Some(schedule_id));

        // Legacy GroupState / Settlement JSON without `note` or `scheduled_settlement_id` deserializes cleanly.
        let legacy_json = format!(
            r#"{{"from":"{bob}","to":"{alice}","amount_minor":1500,"created_at":"2026-12-10T14:30:00Z"}}"#
        );
        let legacy: Settlement = serde_json::from_str(&legacy_json).unwrap();
        assert_eq!(legacy.note, None);
        assert_eq!(legacy.scheduled_settlement_id, None);
    }

    #[test]
    fn expense_occurred_on_defaults_to_created_date_and_survives_later_edits() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let (dated, undated) = (Uuid::now_v7(), Uuid::now_v7());
        let created_at = DateTime::parse_from_rfc3339("2026-12-10T14:30:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let june_5 = NaiveDate::from_ymd_opt(2026, 6, 5).unwrap();
        let created = |seq, expense_id, occurred_on| GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(seq),
            actor_id: alice,
            created_at,
            kind: EventKind::ExpenseCreated {
                recurring_expense_id: None,
                expense_id,
                description: "Dinner".into(),
                paid_by: alice,
                original_amount: Money::new(1000, Currency::GBP),
                fx_snapshot: gbp_snapshot(1000),
                splits: split_equal(1000, &[alice]).unwrap(),
                occurred_on,
            },
        };

        let mut state = GroupState::new(group_id, Currency::GBP);
        state.apply(&created(1, dated, Some(june_5)));
        state.apply(&created(2, undated, None));
        assert_eq!(state.expenses[&dated].occurred_on, june_5);
        assert_eq!(
            state.expenses[&undated].occurred_on,
            created_at.date_naive()
        );

        // A later edit moves `updated_at` but not the day the expense happened.
        state.apply(&GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(3),
            actor_id: alice,
            created_at: created_at + chrono::Duration::days(30),
            kind: EventKind::ExpensePatched {
                expense_id: dated,
                patch: ExpensePatch {
                    description: Some("Wine bar".into()),
                    ..ExpensePatch::default()
                },
            },
        });
        assert_eq!(state.expenses[&dated].occurred_on, june_5);

        let june_6 = june_5.succ_opt().unwrap();
        state.apply(&GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(4),
            actor_id: alice,
            created_at: created_at + chrono::Duration::days(31),
            kind: EventKind::ExpensePatched {
                expense_id: dated,
                patch: ExpensePatch {
                    occurred_on: Some(june_6),
                    ..ExpensePatch::default()
                },
            },
        });
        assert_eq!(state.expenses[&dated].occurred_on, june_6);
        assert_eq!(state.expenses[&dated].description, "Wine bar");

        // Snapshots saved before `occurred_on` existed fall back to the `updated_at` day.
        let mut value = serde_json::to_value(&state.expenses[&undated]).unwrap();
        value.as_object_mut().unwrap().remove("occurred_on");
        let legacy: Expense = serde_json::from_value(value).unwrap();
        assert_eq!(legacy.occurred_on, created_at.date_naive());
    }

    #[test]
    fn receipt_parsed_updates_receipts_and_legacy_json_deserializes() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let expense_id = Uuid::now_v7();
        let receipt_id = Uuid::now_v7();

        let mut state = GroupState::new(group_id, Currency::GBP);
        state.apply(&GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(1),
            actor_id: alice,
            created_at: Utc::now(),
            kind: EventKind::ReceiptParsed {
                expense_id,
                receipt_id,
                merchant: Some("Tesco".into()),
                items: vec![LineItem {
                    name: "Milk".into(),
                    total_minor: 150,
                    assigned_to: vec![alice],
                }],
                tax_minor: 0,
                tip_minor: 0,
                discount_minor: 25,
                needs_review: true,
            },
        });

        let receipt = state.receipts.get(&expense_id).unwrap();
        assert_eq!(receipt.receipt_id, receipt_id);
        assert_eq!(receipt.merchant.as_deref(), Some("Tesco"));
        assert_eq!(receipt.items.len(), 1);
        assert_eq!(receipt.discount_minor, 25);
        assert!(receipt.needs_review);

        // Legacy GroupState JSON without `receipts` field still deserializes cleanly.
        let mut value = serde_json::to_value(&state).unwrap();
        value.as_object_mut().unwrap().remove("receipts");
        let restored: GroupState = serde_json::from_value(value).unwrap();
        assert!(restored.receipts.is_empty());
    }

    fn settlement_corrections(settlement_id: Uuid) -> [EventKind; 2] {
        [
            EventKind::SettlementPatched {
                settlement_id,
                base_amount_minor: 400,
            },
            EventKind::SettlementDeleted { settlement_id },
        ]
    }

    fn sample_events_all_kinds(group_id: Uuid, alice: Uuid, bob: Uuid) -> Vec<GroupEvent> {
        let (expense_id, receipt_id, settlement_id) =
            (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
        let t0 = Utc::now();
        let ev = |seq, actor_id, kind| GroupEvent {
            event_id: Uuid::now_v7(),
            group_id,
            seq: Some(seq),
            actor_id,
            created_at: t0,
            kind,
        };
        let fx = gbp_snapshot;
        let split = |a, b| {
            let s = |user_id, amount_minor| SplitShare {
                user_id,
                amount_minor,
            };
            vec![s(alice, a), s(bob, b)]
        };
        let patch = ExpensePatch {
            occurred_on: None,
            description: Some("Updated Dinner".into()),
            paid_by: Some(bob),
            financial: Some(ExpenseAmountPatch {
                original_amount: Money::new(3000, Currency::GBP),
                fx_snapshot: fx(3000),
                splits: split(1500, 1500),
            }),
        };
        let item = LineItem {
            name: "Chai".into(),
            total_minor: 500,
            assigned_to: vec![alice, bob],
        };
        let receipt = EventKind::ReceiptParsed {
            expense_id,
            receipt_id,
            merchant: Some("Dishoom".into()),
            items: vec![item],
            tax_minor: 0,
            tip_minor: 100,
            discount_minor: 0,
            needs_review: false,
        };
        let created = EventKind::ExpenseCreated {
            recurring_expense_id: None,
            occurred_on: None,
            expense_id,
            description: "Dinner".into(),
            paid_by: alice,
            original_amount: Money::new(2000, Currency::GBP),
            fx_snapshot: fx(2000),
            splits: split(1000, 1000),
        };
        let settled = EventKind::SettlementRecorded {
            settlement_id,
            from_user: bob,
            to_user: alice,
            base_amount_minor: 500,
            note: Some("Monthly rent".into()),
            scheduled_settlement_id: Some(Uuid::now_v7()),
        };
        let [patched, unsettled] = settlement_corrections(settlement_id);

        vec![
            ev(1, alice, EventKind::MemberJoined { user_id: alice }),
            ev(2, alice, EventKind::MemberJoined { user_id: bob }),
            ev(3, alice, created),
            ev(4, bob, EventKind::ExpensePatched { expense_id, patch }),
            ev(5, alice, receipt),
            ev(6, bob, settled),
            ev(7, bob, patched),
            ev(8, bob, unsettled),
            ev(9, alice, EventKind::ExpenseDeleted { expense_id }),
            ev(10, alice, EventKind::MemberLeft { user_id: bob }),
        ]
    }

    #[test]
    fn expense_remembers_its_recurring_expense_and_older_ones_have_none() {
        let recurring = Uuid::now_v7();
        let mut event = serde_json::json!({
            "type": "expense_created",
            "expense_id": Uuid::from_u128(9),
            "description": "Rent",
            "paid_by": Uuid::from_u128(1),
            "original_amount": Money::new(1000, Currency::GBP),
            "fx_snapshot": gbp_snapshot(1000),
            "splits": split_equal(1000, &[Uuid::from_u128(1)]).unwrap(),
        });
        let fold = |payload: &serde_json::Value| {
            let mut state = GroupState::new(Uuid::from_u128(5), Currency::GBP);
            state.apply_owned(GroupEvent {
                event_id: Uuid::now_v7(),
                group_id: state.group_id,
                seq: None,
                actor_id: Uuid::from_u128(1),
                created_at: Utc::now(),
                kind: serde_json::from_value(payload.clone()).unwrap(),
            });
            let saved = serde_json::to_string(&state).unwrap();
            let state: GroupState = serde_json::from_str(&saved).unwrap();
            state.expenses[&Uuid::from_u128(9)].recurring_expense_id
        };

        assert_eq!(fold(&event), None);
        event["recurring_expense_id"] = serde_json::json!(recurring);
        assert_eq!(fold(&event), Some(recurring));
    }

    #[test]
    fn settlement_corrections_move_the_balance_and_reject_empty_amounts() {
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let settlement_id = Uuid::now_v7();
        let mut state = GroupState::new(Uuid::now_v7(), Currency::GBP);
        state.members = BTreeSet::from([alice, bob]);
        let ev = |kind| GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: state.group_id,
            seq: None,
            actor_id: bob,
            created_at: Utc::now(),
            kind,
        };
        let recorded = ev(EventKind::SettlementRecorded {
            settlement_id,
            from_user: bob,
            to_user: alice,
            base_amount_minor: 500,
            note: None,
            scheduled_settlement_id: None,
        });
        let patched = |base_amount_minor| EventKind::SettlementPatched {
            settlement_id,
            base_amount_minor,
        };
        let (patch, empty) = (ev(patched(200)), ev(patched(0)));
        let deleted = ev(EventKind::SettlementDeleted { settlement_id });

        state.apply_validated(&recorded).unwrap();
        assert_eq!(state.net_balances()[&bob], 500);
        state.apply_validated(&patch).unwrap();
        assert_eq!(state.net_balances()[&bob], 200);
        assert!(matches!(
            state.apply_validated(&empty),
            Err(DomainError::InvalidSettlementAmount(0))
        ));
        state.apply_validated(&deleted).unwrap();
        // A correction that lost the race with a deletion must not bring it back.
        state.apply_validated(&patch).unwrap();
        assert!(state.net_balances().is_empty());
    }

    #[test]
    fn apply_owned_matches_apply_across_all_event_kinds() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let events = sample_events_all_kinds(group_id, alice, bob);

        let mut borrowed_state = GroupState::new(group_id, Currency::GBP);
        for ev in &events {
            borrowed_state.apply(ev);
        }

        let mut owned_state = GroupState::new(group_id, Currency::GBP);
        for ev in events {
            owned_state.apply_owned(ev);
        }

        assert_eq!(owned_state, borrowed_state);
    }

    mod property_tests {
        use proptest::prelude::*;

        use super::*;

        proptest! {
            #[test]
            fn simplify_debts_preserves_net_balances_and_bounds_transfer_count(
                raw_balances in prop::collection::vec(-100_000_i64..=100_000, 1..=9),
            ) {
                let mut balances = BTreeMap::new();
                let mut running_sum = 0_i64;
                for (idx, val) in raw_balances.iter().enumerate() {
                    let id = Uuid::from_u128(u128::try_from(idx + 1).unwrap());
                    balances.insert(id, *val);
                    running_sum += *val;
                }
                let balancing_id = Uuid::from_u128(u128::try_from(raw_balances.len() + 1).unwrap());
                balances.insert(balancing_id, -running_sum);

                let transfers = simplify_debts(&balances);
                let non_zero_count = balances.values().filter(|&&v| v != 0).count();
                prop_assert!(transfers.len() <= non_zero_count.saturating_sub(1));

                let mut settled: BTreeMap<Uuid, i64> =
                    balances.keys().map(|&id| (id, 0_i64)).collect();
                for t in &transfers {
                    prop_assert!(t.amount_minor > 0);
                    prop_assert_ne!(t.from, t.to);
                    // Paying `amount_minor` from debtor (`from`, negative balance) to creditor
                    // (`to`, positive balance) clears `from`'s negative balance and `to`'s credit.
                    *settled.entry(t.from).or_insert(0) -= t.amount_minor;
                    *settled.entry(t.to).or_insert(0) += t.amount_minor;
                }

                for (id, expected) in &balances {
                    prop_assert_eq!(settled.get(id).copied().unwrap_or(0), *expected);
                }
            }
        }
    }
}
