use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::DomainError;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct SplitShare {
    pub user_id: Uuid,
    pub amount_minor: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct LineItem {
    pub name: String,
    pub total_minor: i64,
    pub assigned_to: Vec<Uuid>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReceiptSplitInput {
    pub items: Vec<LineItem>,
    pub tax_minor: i64,
    pub tip_minor: i64,
    /// Positive value representing basket-level discount (e.g. Clubcard/Nectar promo) to subtract.
    pub discount_minor: i64,
    /// Optional payer UUID who absorbs any tied odd-penny remainder so counterparties are never overcharged.
    #[serde(default)]
    pub paid_by: Option<Uuid>,
}

/// Splits `total_minor` equally across `participants` using deterministic largest-remainder rounding.
pub fn split_equal(
    total_minor: i64,
    participants: &[Uuid],
) -> Result<Vec<SplitShare>, DomainError> {
    split_weighted_iter(
        total_minor,
        participants.iter().copied().map(|id| (id, 1)),
        None,
    )
}

/// Splits `total_minor` equally across `participants`, assigning any tied odd-penny remainder to
/// `paid_by` first so counterparties are never overcharged by 1p (see `design/DESIGN.md` §3.2).
pub fn split_equal_for_payer(
    total_minor: i64,
    participants: &[Uuid],
    paid_by: Uuid,
) -> Result<Vec<SplitShare>, DomainError> {
    split_weighted_iter(
        total_minor,
        participants.iter().copied().map(|id| (id, 1)),
        Some(paid_by),
    )
}

/// Splits `total_minor` proportionally by integer weights using Hamilton (largest-remainder) rounding.
/// Ties are broken deterministically by ascending `Uuid` so every client computes identical pennies.
pub fn split_weighted(
    total_minor: i64,
    weights: &[(Uuid, u64)],
) -> Result<Vec<SplitShare>, DomainError> {
    split_weighted_with_payer(total_minor, weights, None)
}

/// Splits `total_minor` proportionally by integer weights using Hamilton (largest-remainder) rounding.
/// On equal remainders, `paid_by` (if present) absorbs odd pennies first so counterparties are never
/// overcharged by 1p, with ascending `Uuid` as the final deterministic tie-breaker.
pub fn split_weighted_with_payer(
    total_minor: i64,
    weights: &[(Uuid, u64)],
    paid_by: Option<Uuid>,
) -> Result<Vec<SplitShare>, DomainError> {
    split_weighted_iter(total_minor, weights.iter().copied(), paid_by)
}

/// Iterator-backed Hamilton (largest-remainder) split, avoiding intermediate `Vec<(Uuid, u64)>` allocations.
pub fn split_weighted_iter<I>(
    total_minor: i64,
    weights: I,
    paid_by: Option<Uuid>,
) -> Result<Vec<SplitShare>, DomainError>
where
    I: IntoIterator<Item = (Uuid, u64)>,
{
    if total_minor < 0 {
        return Err(DomainError::NegativeAmount(total_minor));
    }

    // Aggregate duplicate participant entries deterministically in BTreeMap order.
    let mut aggregated: BTreeMap<Uuid, u128> = BTreeMap::new();
    let mut total_weight: u128 = 0;
    for (user_id, weight) in weights {
        total_weight = total_weight
            .checked_add(u128::from(weight))
            .ok_or(DomainError::Overflow)?;
        *aggregated.entry(user_id).or_insert(0) += u128::from(weight);
    }
    if aggregated.is_empty() {
        return Err(DomainError::EmptyParticipants);
    }
    if total_weight == 0 {
        return Err(DomainError::InvalidWeight);
    }

    let total =
        u128::try_from(total_minor).map_err(|_| DomainError::NegativeAmount(total_minor))?;
    let mut entries: Vec<(Uuid, u128, u128)> = Vec::with_capacity(aggregated.len());
    let mut floor_sum: u128 = 0;

    for (user_id, weight) in aggregated {
        let numerator = total.checked_mul(weight).ok_or(DomainError::Overflow)?;
        let floor_val = numerator / total_weight;
        let remainder = numerator % total_weight;
        floor_sum += floor_val;
        entries.push((user_id, floor_val, remainder));
    }

    let mut leftover = total - floor_sum;

    // Sort by descending remainder; on equal remainders, absorb odd pennies into `paid_by` first,
    // then ascending UUID for deterministic tie-breaking across every client.
    entries.sort_by(|a, b| {
        b.2.cmp(&a.2)
            .then_with(|| (Some(b.0) == paid_by).cmp(&(Some(a.0) == paid_by)))
            .then_with(|| a.0.cmp(&b.0))
    });

    for entry in &mut entries {
        if leftover == 0 {
            break;
        }
        entry.1 += 1;
        leftover -= 1;
    }

    // Return sorted by UUID for stable output.
    entries.sort_by_key(|e| e.0);

    entries
        .into_iter()
        .map(|(user_id, amount, _)| {
            let amount_minor = i64::try_from(amount).map_err(|_| DomainError::Overflow)?;
            Ok(SplitShare {
                user_id,
                amount_minor,
            })
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct WeightedShare {
    pub user_id: Uuid,
    pub weight: u64,
}

/// How to split an expense, before its amount is known in the group's base currency.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum SplitSpec {
    Equal { participants: Vec<Uuid> },
    Weighted { weights: Vec<WeightedShare> },
    Exact { splits: Vec<SplitShare> },
}

impl SplitSpec {
    /// Splits `base_amount_minor` to the penny. Exact shares must add up to it.
    pub fn resolve(
        self,
        base_amount_minor: i64,
        paid_by: Uuid,
    ) -> Result<Vec<SplitShare>, DomainError> {
        match self {
            Self::Equal { participants } => {
                split_equal_for_payer(base_amount_minor, &participants, paid_by)
            }
            Self::Weighted { weights } => split_weighted_iter(
                base_amount_minor,
                weights.into_iter().map(|w| (w.user_id, w.weight)),
                Some(paid_by),
            ),
            Self::Exact { splits } => {
                check_exact_shares(base_amount_minor, &splits)?;
                Ok(splits)
            }
        }
    }
}

fn check_exact_shares(base_amount_minor: i64, splits: &[SplitShare]) -> Result<(), DomainError> {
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
        sum = sum
            .checked_add(share.amount_minor)
            .ok_or(DomainError::Overflow)?;
    }
    if sum != base_amount_minor {
        return Err(DomainError::SplitSumMismatch {
            expected: base_amount_minor,
            actual: sum,
        });
    }
    Ok(())
}

fn validate_receipt_adjustments(input: &ReceiptSplitInput) -> Result<(), DomainError> {
    if input.tax_minor < 0 || input.tip_minor < 0 || input.discount_minor < 0 {
        return Err(DomainError::NegativeAmount(
            input
                .tax_minor
                .min(input.tip_minor)
                .min(input.discount_minor),
        ));
    }
    Ok(())
}

fn accumulate_item_subtotals(
    input: &ReceiptSplitInput,
) -> Result<(BTreeMap<Uuid, i64>, i64), DomainError> {
    let mut subtotals: BTreeMap<Uuid, i64> = BTreeMap::new();
    let mut items_total: i64 = 0;

    for item in &input.items {
        if item.total_minor < 0 {
            return Err(DomainError::NegativeAmount(item.total_minor));
        }
        items_total = items_total
            .checked_add(item.total_minor)
            .ok_or(DomainError::Overflow)?;
        let shares = match input.paid_by {
            Some(payer) => split_equal_for_payer(item.total_minor, &item.assigned_to, payer)?,
            None => split_equal(item.total_minor, &item.assigned_to)?,
        };
        for share in shares {
            let entry = subtotals.entry(share.user_id).or_insert(0);
            *entry = entry
                .checked_add(share.amount_minor)
                .ok_or(DomainError::Overflow)?;
        }
    }

    if subtotals.is_empty() {
        return Err(DomainError::EmptyParticipants);
    }
    Ok((subtotals, items_total))
}

/// Splits an itemized supermarket/restaurant receipt, allocating tax, tip, and basket discounts
/// proportionally to each participant's itemized subtotal with penny-exact conservation.
pub fn split_receipt(input: &ReceiptSplitInput) -> Result<Vec<SplitShare>, DomainError> {
    validate_receipt_adjustments(input)?;
    let (subtotals, items_total) = accumulate_item_subtotals(input)?;

    let grand_total = items_total
        .checked_add(input.tax_minor)
        .and_then(|v| v.checked_add(input.tip_minor))
        .and_then(|v| v.checked_sub(input.discount_minor))
        .ok_or(DomainError::Overflow)?;

    if grand_total < 0 {
        return Err(DomainError::NegativeAmount(grand_total));
    }

    for &sub in subtotals.values() {
        if sub < 0 {
            return Err(DomainError::NegativeAmount(sub));
        }
    }

    // Every item can be free while tax or tip is not: share those equally.
    let all_free = items_total == 0;
    split_weighted_iter(
        grand_total,
        subtotals
            .into_iter()
            .map(|(id, sub)| (id, if all_free { 1 } else { sub.cast_unsigned() })),
        input.paid_by,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_spec_gives_odd_pennies_to_the_payer_and_checks_exact_shares() {
        let (a, b, c) = (Uuid::from_u128(1), Uuid::from_u128(2), Uuid::from_u128(3));
        let share = |user_id, amount_minor| SplitShare {
            user_id,
            amount_minor,
        };

        let equal = SplitSpec::Equal {
            participants: vec![a, b, c],
        };
        assert_eq!(
            equal.resolve(1000, c).unwrap(),
            vec![share(a, 333), share(b, 333), share(c, 334)]
        );

        let exact = |shares: Vec<SplitShare>| SplitSpec::Exact { splits: shares }.resolve(1000, a);
        assert!(exact(vec![share(a, 400), share(b, 600)]).is_ok());
        assert_eq!(
            exact(vec![share(a, 400), share(b, 500)]),
            Err(DomainError::SplitSumMismatch {
                expected: 1000,
                actual: 900
            })
        );
        assert_eq!(
            exact(vec![share(a, 400), share(a, 600)]),
            Err(DomainError::DuplicateSplitUser(a))
        );
    }

    #[test]
    fn equal_split_conserves_pennies_deterministically() {
        let a = Uuid::from_u128(1);
        let b = Uuid::from_u128(2);
        let c = Uuid::from_u128(3);

        let shares = split_equal(1000, &[c, a, b]).unwrap();
        assert_eq!(
            shares,
            vec![
                SplitShare {
                    user_id: a,
                    amount_minor: 334
                },
                SplitShare {
                    user_id: b,
                    amount_minor: 333
                },
                SplitShare {
                    user_id: c,
                    amount_minor: 333
                },
            ]
        );
        let sum: i64 = shares.iter().map(|s| s.amount_minor).sum();
        assert_eq!(sum, 1000);
    }

    #[test]
    fn receipt_split_shares_tip_equally_when_every_item_is_free() {
        let alice = Uuid::from_u128(10);
        let bob = Uuid::from_u128(20);
        let shares = split_receipt(&ReceiptSplitInput {
            items: vec![LineItem {
                name: "Free starter".into(),
                total_minor: 0,
                assigned_to: vec![alice, bob],
            }],
            tax_minor: 0,
            tip_minor: 501,
            discount_minor: 0,
            paid_by: Some(bob),
        })
        .unwrap();
        let amounts: Vec<i64> = shares.iter().map(|s| s.amount_minor).collect();
        assert_eq!(amounts, [250, 251]);
    }

    #[test]
    fn receipt_split_allocates_clubcard_discount_and_tip_proportionally() {
        let alice = Uuid::from_u128(10);
        let bob = Uuid::from_u128(20);

        let receipt = ReceiptSplitInput {
            items: vec![
                LineItem {
                    name: "Oat Milk".into(),
                    total_minor: 200,
                    assigned_to: vec![alice, bob],
                },
                LineItem {
                    name: "Steak".into(),
                    total_minor: 800,
                    assigned_to: vec![bob],
                },
            ],
            tax_minor: 0,
            tip_minor: 100,
            discount_minor: 100,
            paid_by: None,
        };

        let shares = split_receipt(&receipt).unwrap();
        // Alice subtotal 100, Bob subtotal 900, grand total = 1000
        assert_eq!(
            shares,
            vec![
                SplitShare {
                    user_id: alice,
                    amount_minor: 100
                },
                SplitShare {
                    user_id: bob,
                    amount_minor: 900
                },
            ]
        );
    }

    #[test]
    fn equal_split_for_payer_absorbs_odd_penny_regardless_of_uuid_order() {
        let lower_uuid = Uuid::from_u128(1);
        let higher_uuid = Uuid::from_u128(2);

        // £1.75 paid by higher_uuid -> higher_uuid absorbs 88p, lower_uuid owes 87p.
        let shares_high =
            split_equal_for_payer(175, &[lower_uuid, higher_uuid], higher_uuid).unwrap();
        assert_eq!(
            shares_high,
            vec![
                SplitShare {
                    user_id: lower_uuid,
                    amount_minor: 87
                },
                SplitShare {
                    user_id: higher_uuid,
                    amount_minor: 88
                },
            ]
        );

        // £8.55 paid by lower_uuid -> lower_uuid absorbs 428p, higher_uuid owes 427p.
        let shares_low =
            split_equal_for_payer(855, &[lower_uuid, higher_uuid], lower_uuid).unwrap();
        assert_eq!(
            shares_low,
            vec![
                SplitShare {
                    user_id: lower_uuid,
                    amount_minor: 428
                },
                SplitShare {
                    user_id: higher_uuid,
                    amount_minor: 427
                },
            ]
        );
    }

    #[test]
    fn three_way_split_for_payer_assigns_first_odd_penny_to_payer() {
        let a = Uuid::from_u128(1);
        let b = Uuid::from_u128(2);
        let c = Uuid::from_u128(3);

        let shares = split_equal_for_payer(1000, &[a, b, c], c).unwrap();
        assert_eq!(
            shares,
            vec![
                SplitShare {
                    user_id: a,
                    amount_minor: 333
                },
                SplitShare {
                    user_id: b,
                    amount_minor: 333
                },
                SplitShare {
                    user_id: c,
                    amount_minor: 334
                },
            ]
        );
    }

    #[test]
    fn receipt_split_assigns_odd_penny_to_payer() {
        let alice = Uuid::from_u128(10);
        let bob = Uuid::from_u128(20);

        let receipt = ReceiptSplitInput {
            items: vec![LineItem {
                name: "Milk".into(),
                total_minor: 175,
                assigned_to: vec![alice, bob],
            }],
            tax_minor: 0,
            tip_minor: 0,
            discount_minor: 0,
            paid_by: Some(bob),
        };

        let shares = split_receipt(&receipt).unwrap();
        assert_eq!(
            shares,
            vec![
                SplitShare {
                    user_id: alice,
                    amount_minor: 87
                },
                SplitShare {
                    user_id: bob,
                    amount_minor: 88
                },
            ]
        );
    }

    mod property_tests {
        use proptest::prelude::*;

        use super::*;

        proptest! {
            #[test]
            fn weighted_split_conserves_pennies_and_is_order_invariant(
                total_minor in 0_i64..=1_000_000,
                raw_weights in prop::collection::vec(1_u64..=1_000, 1..=8),
                payer_idx in any::<prop::sample::Index>(),
            ) {
                let weighted: Vec<(Uuid, u64)> = raw_weights
                    .into_iter()
                    .enumerate()
                    .map(|(i, w)| (Uuid::from_u128(u128::try_from(i + 1).unwrap()), w))
                    .collect();
                let payer = weighted[payer_idx.index(weighted.len())].0;

                let forward = split_weighted_with_payer(total_minor, &weighted, Some(payer)).unwrap();
                let reversed_inputs: Vec<(Uuid, u64)> = weighted.iter().copied().rev().collect();
                let reversed = split_weighted_with_payer(total_minor, &reversed_inputs, Some(payer)).unwrap();

                let sum: i64 = forward.iter().map(|s| s.amount_minor).sum();
                prop_assert_eq!(sum, total_minor);
                prop_assert!(forward.iter().all(|s| s.amount_minor >= 0));
                prop_assert_eq!(forward, reversed);
            }

            #[test]
            fn equal_split_for_payer_favors_payer_with_bounded_diff(
                total_minor in 0_i64..=1_000_000,
                participant_count in 1_usize..=10,
                payer_idx in any::<prop::sample::Index>(),
            ) {
                let participants: Vec<Uuid> = (1..=participant_count)
                    .map(|i| Uuid::from_u128(u128::try_from(i).unwrap()))
                    .collect();
                let payer = participants[payer_idx.index(participants.len())];

                let shares = split_equal_for_payer(total_minor, &participants, payer).unwrap();
                let sum: i64 = shares.iter().map(|s| s.amount_minor).sum();
                let min_share = shares.iter().map(|s| s.amount_minor).min().unwrap();
                let max_share = shares.iter().map(|s| s.amount_minor).max().unwrap();
                let payer_share = shares.iter().find(|s| s.user_id == payer).unwrap().amount_minor;

                prop_assert_eq!(sum, total_minor);
                prop_assert!(max_share - min_share <= 1);
                prop_assert_eq!(payer_share, max_share);
            }

            #[test]
            fn receipt_split_conserves_net_total(
                item_specs in prop::collection::vec((0_i64..=50_000, 1_usize..=5), 1..=6),
                tax_minor in 0_i64..=5_000,
                tip_minor in 0_i64..=5_000,
                discount_minor in 0_i64..=2_000,
            ) {
                let items: Vec<LineItem> = item_specs
                    .into_iter()
                    .enumerate()
                    .map(|(idx, (total, assignee_count))| LineItem {
                        name: format!("Item {idx}"),
                        total_minor: total,
                        assigned_to: (1..=assignee_count)
                            .map(|u| Uuid::from_u128(u128::try_from(u).unwrap()))
                            .collect(),
                    })
                    .collect();
                let items_sum: i64 = items.iter().map(|i| i.total_minor).sum();
                let net_total = items_sum + tax_minor + tip_minor - discount_minor;
                prop_assume!(net_total >= 0);

                let receipt = ReceiptSplitInput {
                    items,
                    tax_minor,
                    tip_minor,
                    discount_minor,
                    paid_by: Some(Uuid::from_u128(1)),
                };
                let shares = split_receipt(&receipt).unwrap();
                let sum: i64 = shares.iter().map(|s| s.amount_minor).sum();
                prop_assert_eq!(sum, net_total);
                prop_assert!(shares.iter().all(|s| s.amount_minor >= 0));
            }
        }
    }
}
