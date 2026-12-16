use std::collections::HashSet;
use std::hash::BuildHasher;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{Decimal, DomainError, FxSnapshot, LineItem, Money, SplitShare};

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

fn validate_splits<S: BuildHasher>(
    splits: &[SplitShare],
    members: &HashSet<Uuid, S>,
) -> Result<i64, DomainError> {
    if splits.is_empty() {
        return Err(DomainError::EmptyParticipants);
    }
    let mut sum: i64 = 0;
    for share in splits {
        if share.amount_minor < 0 {
            return Err(DomainError::NegativeAmount(share.amount_minor));
        }
        if !members.contains(&share.user_id) {
            return Err(DomainError::NonMemberUser(share.user_id));
        }
        sum = sum
            .checked_add(share.amount_minor)
            .ok_or(DomainError::Overflow)?;
    }
    Ok(sum)
}

impl GroupEvent {
    /// Validates domain invariants for an incoming or locally created group event.
    pub fn validate<S: BuildHasher>(
        &self,
        expected_actor: Uuid,
        members: &HashSet<Uuid, S>,
    ) -> Result<(), DomainError> {
        if self.actor_id != expected_actor {
            return Err(DomainError::ActorMismatch {
                expected: expected_actor,
                actual: self.actor_id,
            });
        }

        match &self.kind {
            EventKind::ExpenseCreated {
                description,
                paid_by,
                original_amount,
                fx_snapshot,
                splits,
                ..
            } => {
                if description.trim().is_empty() {
                    return Err(DomainError::EmptyDescription);
                }
                if original_amount.amount_minor < 0 {
                    return Err(DomainError::NegativeAmount(original_amount.amount_minor));
                }
                if fx_snapshot.base_amount_minor < 0 {
                    return Err(DomainError::NegativeAmount(fx_snapshot.base_amount_minor));
                }
                if fx_snapshot.rate <= Decimal::ZERO {
                    return Err(DomainError::InvalidFxRate(fx_snapshot.rate));
                }
                if !members.contains(paid_by) {
                    return Err(DomainError::NonMemberUser(*paid_by));
                }
                let split_sum = validate_splits(splits, members)?;
                if split_sum != fx_snapshot.base_amount_minor {
                    return Err(DomainError::SplitSumMismatch {
                        expected: fx_snapshot.base_amount_minor,
                        actual: split_sum,
                    });
                }
            }
            EventKind::ExpensePatched { patch, .. } => {
                if let Some(desc) = &patch.description
                    && desc.trim().is_empty()
                {
                    return Err(DomainError::EmptyDescription);
                }
                if let Some(paid_by) = &patch.paid_by
                    && !members.contains(paid_by)
                {
                    return Err(DomainError::NonMemberUser(*paid_by));
                }
                if let Some(orig) = &patch.original_amount
                    && orig.amount_minor < 0
                {
                    return Err(DomainError::NegativeAmount(orig.amount_minor));
                }
                if let Some(fx) = &patch.fx_snapshot {
                    if fx.base_amount_minor < 0 {
                        return Err(DomainError::NegativeAmount(fx.base_amount_minor));
                    }
                    if fx.rate <= Decimal::ZERO {
                        return Err(DomainError::InvalidFxRate(fx.rate));
                    }
                }
                if let Some(splits) = &patch.splits {
                    let split_sum = validate_splits(splits, members)?;
                    if let Some(fx) = &patch.fx_snapshot
                        && split_sum != fx.base_amount_minor
                    {
                        return Err(DomainError::SplitSumMismatch {
                            expected: fx.base_amount_minor,
                            actual: split_sum,
                        });
                    }
                }
            }
            EventKind::SettlementRecorded {
                from_user,
                to_user,
                base_amount_minor,
                ..
            } => {
                if *base_amount_minor <= 0 {
                    return Err(DomainError::InvalidSettlementAmount(*base_amount_minor));
                }
                if from_user == to_user {
                    return Err(DomainError::SelfSettlement(*from_user));
                }
                if !members.contains(from_user) {
                    return Err(DomainError::NonMemberUser(*from_user));
                }
                if !members.contains(to_user) {
                    return Err(DomainError::NonMemberUser(*to_user));
                }
            }
            EventKind::ExpenseDeleted { .. } | EventKind::ReceiptParsed { .. } => {}
        }

        Ok(())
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
        assert!(valid.validate(alice, &members).is_ok());

        assert!(matches!(
            valid.validate(bob, &members),
            Err(DomainError::ActorMismatch { .. })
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
            bad_sum.validate(alice, &members),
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
            non_member_split.validate(alice, &members),
            Err(DomainError::NonMemberUser(id)) if id == outsider
        ));
    }

    #[test]
    fn validates_settlement_invariants() {
        let alice = Uuid::from_u128(1);
        let bob = Uuid::from_u128(2);
        let members = HashSet::from([alice, bob]);

        let make_settlement = |from_user: Uuid, to_user: Uuid, base_amount_minor: i64| GroupEvent {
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
            },
        };

        assert!(
            make_settlement(alice, bob, 500)
                .validate(alice, &members)
                .is_ok()
        );
        assert!(matches!(
            make_settlement(alice, bob, 0).validate(alice, &members),
            Err(DomainError::InvalidSettlementAmount(0))
        ));
        assert!(matches!(
            make_settlement(alice, alice, 500).validate(alice, &members),
            Err(DomainError::SelfSettlement(id)) if id == alice
        ));
    }
}
