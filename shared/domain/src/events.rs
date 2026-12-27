use std::collections::{BTreeSet, HashSet};
use std::hash::BuildHasher;

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{Currency, Decimal, DomainError, FxSnapshot, LineItem, Money, SplitShare};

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
        /// Day the expense happened; absent on older events, which fall back to `created_at`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        occurred_on: Option<NaiveDate>,
        /// The recurring expense that produced this one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        recurring_expense_id: Option<Uuid>,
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
        #[serde(default, skip_serializing_if = "Option::is_none")]
        note: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        scheduled_settlement_id: Option<Uuid>,
    },
    /// Corrects the amount of a recorded settlement.
    SettlementPatched {
        settlement_id: Uuid,
        base_amount_minor: i64,
    },
    SettlementDeleted {
        settlement_id: Uuid,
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
    /// Server-authored event recording that a user joined the group.
    MemberJoined {
        user_id: Uuid,
    },
    /// Server-authored event recording that a user left or was removed from the group.
    MemberLeft {
        user_id: Uuid,
    },
}

impl EventKind {
    /// The expense this event creates or changes, if any.
    pub const fn expense_id(&self) -> Option<Uuid> {
        match self {
            Self::ExpenseCreated { expense_id, .. }
            | Self::ExpensePatched { expense_id, .. }
            | Self::ExpenseDeleted { expense_id }
            | Self::ReceiptParsed { expense_id, .. } => Some(*expense_id),
            Self::SettlementRecorded { .. }
            | Self::SettlementPatched { .. }
            | Self::SettlementDeleted { .. }
            | Self::MemberJoined { .. }
            | Self::MemberLeft { .. } => None,
        }
    }

    /// The settlement this event creates or changes, if any.
    pub const fn settlement_id(&self) -> Option<Uuid> {
        match self {
            Self::SettlementRecorded { settlement_id, .. }
            | Self::SettlementPatched { settlement_id, .. }
            | Self::SettlementDeleted { settlement_id } => Some(*settlement_id),
            Self::ExpenseCreated { .. }
            | Self::ExpensePatched { .. }
            | Self::ExpenseDeleted { .. }
            | Self::ReceiptParsed { .. }
            | Self::MemberJoined { .. }
            | Self::MemberLeft { .. } => None,
        }
    }
}

trait MemberLookup {
    fn has_member(&self, id: &Uuid) -> bool;
}

impl<S: BuildHasher> MemberLookup for HashSet<Uuid, S> {
    fn has_member(&self, id: &Uuid) -> bool {
        self.contains(id)
    }
}

impl MemberLookup for BTreeSet<Uuid> {
    fn has_member(&self, id: &Uuid) -> bool {
        self.contains(id)
    }
}

/// Atomic financial update for an expense so amount, FX, and splits can never drift apart.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(deny_unknown_fields)]
pub struct ExpenseAmountPatch {
    pub original_amount: Money,
    pub fx_snapshot: FxSnapshot,
    pub splits: Vec<SplitShare>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(deny_unknown_fields)]
pub struct ExpensePatch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub paid_by: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub financial: Option<ExpenseAmountPatch>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub occurred_on: Option<NaiveDate>,
}

fn validate_splits<M: MemberLookup>(
    splits: &[SplitShare],
    members: &M,
) -> Result<i64, DomainError> {
    if splits.is_empty() {
        return Err(DomainError::EmptyParticipants);
    }
    let mut seen = HashSet::with_capacity(splits.len());
    let mut sum: i64 = 0;
    for share in splits {
        if !seen.insert(share.user_id) {
            return Err(DomainError::DuplicateSplitUser(share.user_id));
        }
        if share.amount_minor < 0 {
            return Err(DomainError::NegativeAmount(share.amount_minor));
        }
        if !members.has_member(&share.user_id) {
            return Err(DomainError::NonMemberUser(share.user_id));
        }
        sum = sum
            .checked_add(share.amount_minor)
            .ok_or(DomainError::Overflow)?;
    }
    Ok(sum)
}

fn validate_fx_snapshot(fx: &FxSnapshot) -> Result<(), DomainError> {
    if fx.base_amount_minor < 0 {
        return Err(DomainError::NegativeAmount(fx.base_amount_minor));
    }
    if fx.rate <= Decimal::ZERO {
        return Err(DomainError::InvalidFxRate(fx.rate));
    }
    Ok(())
}

fn validate_expense_financials<M: MemberLookup>(
    original_amount: &Money,
    fx_snapshot: &FxSnapshot,
    splits: &[SplitShare],
    group_base_currency: Currency,
    members: &M,
) -> Result<(), DomainError> {
    if original_amount.amount_minor < 0 {
        return Err(DomainError::NegativeAmount(original_amount.amount_minor));
    }
    if fx_snapshot.base_currency != group_base_currency {
        return Err(DomainError::CurrencyMismatch {
            expected: group_base_currency,
            actual: fx_snapshot.base_currency,
        });
    }
    validate_fx_snapshot(fx_snapshot)?;
    if original_amount.currency == fx_snapshot.base_currency
        && (fx_snapshot.rate != Decimal::ONE
            || fx_snapshot.base_amount_minor != original_amount.amount_minor)
    {
        return Err(DomainError::InconsistentSameCurrencyFx {
            original_minor: original_amount.amount_minor,
            base_minor: fx_snapshot.base_amount_minor,
            rate: fx_snapshot.rate,
        });
    }
    let split_sum = validate_splits(splits, members)?;
    if split_sum != fx_snapshot.base_amount_minor {
        return Err(DomainError::SplitSumMismatch {
            expected: fx_snapshot.base_amount_minor,
            actual: split_sum,
        });
    }
    Ok(())
}

fn validate_expense_created<M: MemberLookup>(
    description: &str,
    paid_by: &Uuid,
    original_amount: &Money,
    fx_snapshot: &FxSnapshot,
    splits: &[SplitShare],
    group_base_currency: Currency,
    members: &M,
) -> Result<(), DomainError> {
    if description.trim().is_empty() {
        return Err(DomainError::EmptyDescription);
    }
    if !members.has_member(paid_by) {
        return Err(DomainError::NonMemberUser(*paid_by));
    }
    validate_expense_financials(
        original_amount,
        fx_snapshot,
        splits,
        group_base_currency,
        members,
    )
}

fn validate_expense_patch<M: MemberLookup>(
    patch: &ExpensePatch,
    group_base_currency: Currency,
    members: &M,
) -> Result<(), DomainError> {
    if patch.description.is_none()
        && patch.paid_by.is_none()
        && patch.financial.is_none()
        && patch.occurred_on.is_none()
    {
        return Err(DomainError::EmptyPatch);
    }
    if let Some(desc) = &patch.description
        && desc.trim().is_empty()
    {
        return Err(DomainError::EmptyDescription);
    }
    if let Some(paid_by) = &patch.paid_by
        && !members.has_member(paid_by)
    {
        return Err(DomainError::NonMemberUser(*paid_by));
    }
    if let Some(fin) = &patch.financial {
        validate_expense_financials(
            &fin.original_amount,
            &fin.fx_snapshot,
            &fin.splits,
            group_base_currency,
            members,
        )?;
    }
    Ok(())
}

fn validate_settlement<M: MemberLookup>(
    from_user: &Uuid,
    to_user: &Uuid,
    base_amount_minor: i64,
    note: Option<&str>,
    members: &M,
) -> Result<(), DomainError> {
    if base_amount_minor <= 0 {
        return Err(DomainError::InvalidSettlementAmount(base_amount_minor));
    }
    if from_user == to_user {
        return Err(DomainError::SelfSettlement(*from_user));
    }
    if let Some(n) = note
        && (n.trim().is_empty() || n.chars().count() > 120)
    {
        return Err(DomainError::InvalidSettlementNote);
    }
    if !members.has_member(from_user) {
        return Err(DomainError::NonMemberUser(*from_user));
    }
    if !members.has_member(to_user) {
        return Err(DomainError::NonMemberUser(*to_user));
    }
    Ok(())
}

fn validate_receipt_parsed<M: MemberLookup>(
    items: &[crate::LineItem],
    tax_minor: i64,
    tip_minor: i64,
    discount_minor: i64,
    members: &M,
) -> Result<(), DomainError> {
    if tax_minor < 0 {
        return Err(DomainError::NegativeAmount(tax_minor));
    }
    if tip_minor < 0 {
        return Err(DomainError::NegativeAmount(tip_minor));
    }
    if discount_minor < 0 {
        return Err(DomainError::NegativeAmount(discount_minor));
    }
    for item in items {
        if item.name.trim().is_empty() {
            return Err(DomainError::EmptyDescription);
        }
        if item.total_minor < 0 {
            return Err(DomainError::NegativeAmount(item.total_minor));
        }
        for uid in &item.assigned_to {
            if !members.has_member(uid) {
                return Err(DomainError::NonMemberUser(*uid));
            }
        }
    }
    Ok(())
}

fn validate_ledger_kind<M: MemberLookup>(
    kind: &EventKind,
    group_base_currency: Currency,
    members: &M,
) -> Result<(), DomainError> {
    match kind {
        EventKind::ExpenseCreated {
            description,
            paid_by,
            original_amount,
            fx_snapshot,
            splits,
            ..
        } => validate_expense_created(
            description,
            paid_by,
            original_amount,
            fx_snapshot,
            splits,
            group_base_currency,
            members,
        ),
        EventKind::ExpensePatched { patch, .. } => {
            validate_expense_patch(patch, group_base_currency, members)
        }
        EventKind::SettlementRecorded {
            from_user,
            to_user,
            base_amount_minor,
            note,
            ..
        } => validate_settlement(
            from_user,
            to_user,
            *base_amount_minor,
            note.as_deref(),
            members,
        ),
        EventKind::SettlementPatched {
            base_amount_minor, ..
        } if *base_amount_minor <= 0 => {
            Err(DomainError::InvalidSettlementAmount(*base_amount_minor))
        }
        EventKind::SettlementPatched { .. }
        | EventKind::SettlementDeleted { .. }
        | EventKind::ExpenseDeleted { .. } => Ok(()),
        EventKind::ReceiptParsed {
            items,
            tax_minor,
            tip_minor,
            discount_minor,
            ..
        } => validate_receipt_parsed(items, *tax_minor, *tip_minor, *discount_minor, members),
        EventKind::MemberJoined { .. } | EventKind::MemberLeft { .. } => {
            Err(DomainError::ServerOnlyEvent)
        }
    }
}

impl GroupEvent {
    /// Validates domain invariants for an incoming or locally created client command.
    pub fn validate<S: BuildHasher>(
        &self,
        expected_actor: Uuid,
        group_base_currency: Currency,
        members: &HashSet<Uuid, S>,
    ) -> Result<(), DomainError> {
        if self.actor_id != expected_actor {
            return Err(DomainError::ActorMismatch {
                expected: expected_actor,
                actual: self.actor_id,
            });
        }
        validate_ledger_kind(&self.kind, group_base_currency, members)
    }

    /// Validates an event at its position in the authoritative group log during replay.
    pub fn validate_in_log(
        &self,
        group_base_currency: Currency,
        members: &BTreeSet<Uuid>,
    ) -> Result<(), DomainError> {
        match &self.kind {
            EventKind::MemberJoined { .. } => Ok(()),
            EventKind::MemberLeft { user_id } => {
                if !members.contains(user_id) {
                    return Err(DomainError::NonMemberUser(*user_id));
                }
                Ok(())
            }
            _ => {
                if !members.contains(&self.actor_id) {
                    return Err(DomainError::NonMemberUser(self.actor_id));
                }
                validate_ledger_kind(&self.kind, group_base_currency, members)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use super::*;
    use crate::{Currency, FxSource};

    fn sample_expense_event(actor_id: Uuid, paid_by: Uuid, splits: Vec<SplitShare>) -> GroupEvent {
        GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: Uuid::now_v7(),
            seq: None,
            actor_id,
            created_at: Utc::now(),
            kind: EventKind::ExpenseCreated {
                recurring_expense_id: None,
                occurred_on: None,
                expense_id: Uuid::now_v7(),
                description: "Lunch".into(),
                paid_by,
                original_amount: Money::new(1000, Currency::GBP),
                fx_snapshot: FxSnapshot {
                    rate_date: NaiveDate::from_ymd_opt(2026, 12, 16).unwrap(),
                    rate: Decimal::ONE,
                    source: FxSource::DailyOfficial,
                    base_currency: Currency::GBP,
                    base_amount_minor: 1000,
                },
                splits,
            },
        }
    }

    #[test]
    fn validates_expense_splits_actor_and_membership() {
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let outsider = Uuid::from_u128(3);
        let members = HashSet::from([alice, bob]);

        let valid = sample_expense_event(
            alice,
            alice,
            vec![
                SplitShare {
                    user_id: alice,
                    amount_minor: 500,
                },
                SplitShare {
                    user_id: bob,
                    amount_minor: 500,
                },
            ],
        );
        assert!(valid.validate(alice, Currency::GBP, &members).is_ok());

        assert!(matches!(
            valid.validate(bob, Currency::GBP, &members),
            Err(DomainError::ActorMismatch { .. })
        ));

        assert!(matches!(
            valid.validate(alice, Currency::EUR, &members),
            Err(DomainError::CurrencyMismatch {
                expected: Currency::EUR,
                actual: Currency::GBP,
            })
        ));

        let bad_sum = sample_expense_event(
            alice,
            alice,
            vec![SplitShare {
                user_id: alice,
                amount_minor: 400,
            }],
        );
        assert!(matches!(
            bad_sum.validate(alice, Currency::GBP, &members),
            Err(DomainError::SplitSumMismatch {
                expected: 1000,
                actual: 400,
            })
        ));

        let non_member_split = sample_expense_event(
            alice,
            alice,
            vec![SplitShare {
                user_id: outsider,
                amount_minor: 1000,
            }],
        );
        assert!(matches!(
            non_member_split.validate(alice, Currency::GBP, &members),
            Err(DomainError::NonMemberUser(id)) if id == outsider
        ));
    }

    #[test]
    fn validates_settlement_invariants() {
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let members = HashSet::from([alice, bob]);

        let make_settlement = |from_user: Uuid,
                               to_user: Uuid,
                               base_amount_minor: i64,
                               note: Option<String>| GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: Uuid::now_v7(),
            seq: None,
            actor_id: alice,
            created_at: Utc::now(),
            kind: EventKind::SettlementRecorded {
                settlement_id: Uuid::now_v7(),
                from_user,
                to_user,
                base_amount_minor,
                note,
                scheduled_settlement_id: None,
            },
        };

        assert!(
            make_settlement(alice, bob, 500, Some("Rent transfer".into()))
                .validate(alice, Currency::GBP, &members)
                .is_ok()
        );
        assert!(matches!(
            make_settlement(alice, bob, 0, None).validate(alice, Currency::GBP, &members),
            Err(DomainError::InvalidSettlementAmount(0))
        ));
        assert!(matches!(
            make_settlement(alice, alice, 500, None).validate(alice, Currency::GBP, &members),
            Err(DomainError::SelfSettlement(id)) if id == alice
        ));
        assert!(matches!(
            make_settlement(alice, bob, 500, Some("   ".into())).validate(
                alice,
                Currency::GBP,
                &members
            ),
            Err(DomainError::InvalidSettlementNote)
        ));
        assert!(matches!(
            make_settlement(alice, bob, 500, Some("a".repeat(121))).validate(
                alice,
                Currency::GBP,
                &members
            ),
            Err(DomainError::InvalidSettlementNote)
        ));
    }

    #[test]
    fn rejects_partial_and_empty_expense_patches() {
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let members = HashSet::from([alice, bob]);

        let partial_json = format!(r#"{{"splits":[{{"user_id":"{alice}","amount_minor":500}}]}}"#);
        assert!(serde_json::from_str::<ExpensePatch>(&partial_json).is_err());

        let missing_fx_json = format!(
            r#"{{"financial":{{"original_amount":{{"amount_minor":500,"currency":"GBP"}},"splits":[{{"user_id":"{alice}","amount_minor":500}}]}}}}"#
        );
        assert!(serde_json::from_str::<ExpensePatch>(&missing_fx_json).is_err());

        let empty_patch = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: Uuid::now_v7(),
            seq: None,
            actor_id: alice,
            created_at: Utc::now(),
            kind: EventKind::ExpensePatched {
                expense_id: Uuid::now_v7(),
                patch: ExpensePatch::default(),
            },
        };
        assert!(matches!(
            empty_patch.validate(alice, Currency::GBP, &members),
            Err(DomainError::EmptyPatch)
        ));

        let bad_patch = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: Uuid::now_v7(),
            seq: None,
            actor_id: alice,
            created_at: Utc::now(),
            kind: EventKind::ExpensePatched {
                expense_id: Uuid::now_v7(),
                patch: ExpensePatch {
                    financial: Some(ExpenseAmountPatch {
                        original_amount: Money::new(1000, Currency::GBP),
                        fx_snapshot: FxSnapshot {
                            rate_date: NaiveDate::from_ymd_opt(2026, 12, 16).unwrap(),
                            rate: Decimal::ONE,
                            source: FxSource::DailyOfficial,
                            base_currency: Currency::GBP,
                            base_amount_minor: 1000,
                        },
                        splits: vec![SplitShare {
                            user_id: alice,
                            amount_minor: 900,
                        }],
                    }),
                    ..Default::default()
                },
            },
        };
        assert!(matches!(
            bad_patch.validate(alice, Currency::GBP, &members),
            Err(DomainError::SplitSumMismatch {
                expected: 1000,
                actual: 900,
            })
        ));
    }

    #[test]
    fn rejects_duplicate_split_users_and_inconsistent_same_currency_fx() {
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let members = HashSet::from([alice, bob]);

        let dup_split = sample_expense_event(
            alice,
            alice,
            vec![
                SplitShare {
                    user_id: alice,
                    amount_minor: 500,
                },
                SplitShare {
                    user_id: alice,
                    amount_minor: 500,
                },
            ],
        );
        assert!(matches!(
            dup_split.validate(alice, Currency::GBP, &members),
            Err(DomainError::DuplicateSplitUser(id)) if id == alice
        ));

        let bad_same_ccy = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: Uuid::now_v7(),
            seq: None,
            actor_id: alice,
            created_at: Utc::now(),
            kind: EventKind::ExpenseCreated {
                recurring_expense_id: None,
                occurred_on: None,
                expense_id: Uuid::now_v7(),
                description: "Lunch".into(),
                paid_by: alice,
                original_amount: Money::new(1000, Currency::GBP),
                fx_snapshot: FxSnapshot {
                    rate_date: NaiveDate::from_ymd_opt(2026, 12, 16).unwrap(),
                    rate: Decimal::new(2, 0),
                    source: FxSource::DailyOfficial,
                    base_currency: Currency::GBP,
                    base_amount_minor: 2000,
                },
                splits: vec![SplitShare {
                    user_id: alice,
                    amount_minor: 2000,
                }],
            },
        };
        assert!(matches!(
            bad_same_ccy.validate(alice, Currency::GBP, &members),
            Err(DomainError::InconsistentSameCurrencyFx { .. })
        ));
    }

    #[test]
    fn rejects_client_pushed_membership_events() {
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let members = HashSet::from([alice]);

        for kind in [
            EventKind::MemberJoined { user_id: bob },
            EventKind::MemberLeft { user_id: alice },
        ] {
            let ev = GroupEvent {
                event_id: Uuid::now_v7(),
                group_id: Uuid::now_v7(),
                seq: None,
                actor_id: alice,
                created_at: Utc::now(),
                kind,
            };
            assert!(matches!(
                ev.validate(alice, Currency::GBP, &members),
                Err(DomainError::ServerOnlyEvent)
            ));
        }
    }

    #[test]
    fn validates_receipt_parsed_invariants() {
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let members = HashSet::from([alice, bob]);

        let make_receipt =
            |items: Vec<crate::LineItem>, tax: i64, tip: i64, discount: i64| GroupEvent {
                event_id: Uuid::now_v7(),
                group_id: Uuid::now_v7(),
                seq: None,
                actor_id: alice,
                created_at: Utc::now(),
                kind: EventKind::ReceiptParsed {
                    expense_id: Uuid::now_v7(),
                    receipt_id: Uuid::now_v7(),
                    merchant: Some("Tesco".into()),
                    items,
                    tax_minor: tax,
                    tip_minor: tip,
                    discount_minor: discount,
                    needs_review: true,
                },
            };

        let valid = make_receipt(
            vec![
                crate::LineItem {
                    name: "Milk".into(),
                    total_minor: 150,
                    assigned_to: vec![],
                },
                crate::LineItem {
                    name: "Bread".into(),
                    total_minor: 200,
                    assigned_to: vec![alice, bob],
                },
            ],
            0,
            50,
            25,
        );
        assert!(valid.validate(alice, Currency::GBP, &members).is_ok());
    }

    #[test]
    fn rejects_invalid_receipt_parsed_fields() {
        let alice = Uuid::from_u128(1);
        let outsider = Uuid::from_u128(99);
        let members = HashSet::from([alice]);
        let make_receipt =
            |items: Vec<crate::LineItem>, tax: i64, tip: i64, discount: i64| GroupEvent {
                event_id: Uuid::now_v7(),
                group_id: Uuid::now_v7(),
                seq: None,
                actor_id: alice,
                created_at: Utc::now(),
                kind: EventKind::ReceiptParsed {
                    expense_id: Uuid::now_v7(),
                    receipt_id: Uuid::now_v7(),
                    merchant: Some("Tesco".into()),
                    items,
                    tax_minor: tax,
                    tip_minor: tip,
                    discount_minor: discount,
                    needs_review: true,
                },
            };

        assert!(matches!(
            make_receipt(vec![], -1, 0, 0).validate(alice, Currency::GBP, &members),
            Err(DomainError::NegativeAmount(-1))
        ));
        assert!(matches!(
            make_receipt(vec![], 0, -5, 0).validate(alice, Currency::GBP, &members),
            Err(DomainError::NegativeAmount(-5))
        ));
        assert!(matches!(
            make_receipt(vec![], 0, 0, -10).validate(alice, Currency::GBP, &members),
            Err(DomainError::NegativeAmount(-10))
        ));
        assert!(matches!(
            make_receipt(
                vec![crate::LineItem {
                    name: "   ".into(),
                    total_minor: 100,
                    assigned_to: vec![],
                }],
                0,
                0,
                0,
            )
            .validate(alice, Currency::GBP, &members),
            Err(DomainError::EmptyDescription)
        ));
        assert!(matches!(
            make_receipt(
                vec![crate::LineItem {
                    name: "Refund".into(),
                    total_minor: -10,
                    assigned_to: vec![],
                }],
                0,
                0,
                0,
            )
            .validate(alice, Currency::GBP, &members),
            Err(DomainError::NegativeAmount(-10))
        ));
        assert!(matches!(
            make_receipt(
                vec![crate::LineItem {
                    name: "Coffee".into(),
                    total_minor: 350,
                    assigned_to: vec![outsider],
                }],
                0,
                0,
                0,
            )
            .validate(alice, Currency::GBP, &members),
            Err(DomainError::NonMemberUser(id)) if id == outsider
        ));
    }
}
