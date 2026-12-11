use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::DomainError;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SplitShare {
    pub user_id: Uuid,
    pub amount_minor: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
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
}

/// Splits `total_minor` equally across `participants` using deterministic largest-remainder rounding.
pub fn split_equal(
    total_minor: i64,
    participants: &[Uuid],
) -> Result<Vec<SplitShare>, DomainError> {
    let weighted: Vec<(Uuid, u64)> = participants.iter().copied().map(|id| (id, 1)).collect();
    split_weighted(total_minor, &weighted)
}

/// Splits `total_minor` proportionally by integer weights using Hamilton (largest-remainder) rounding.
/// Ties are broken deterministically by ascending `Uuid` so every client computes identical pennies.
pub fn split_weighted(
    total_minor: i64,
    weights: &[(Uuid, u64)],
) -> Result<Vec<SplitShare>, DomainError> {
    if total_minor < 0 {
        return Err(DomainError::NegativeAmount(total_minor));
    }
    if weights.is_empty() {
        return Err(DomainError::EmptyParticipants);
    }

    // Aggregate duplicate participant entries deterministically in BTreeMap order.
    let mut aggregated: BTreeMap<Uuid, u128> = BTreeMap::new();
    let mut total_weight: u128 = 0;
    for &(user_id, weight) in weights {
        total_weight = total_weight
            .checked_add(u128::from(weight))
            .ok_or(DomainError::Overflow)?;
        *aggregated.entry(user_id).or_insert(0) += u128::from(weight);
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

    // Sort by descending remainder, then ascending UUID for deterministic tie-breaking.
    entries.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| a.0.cmp(&b.0)));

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

/// Splits an itemized supermarket/restaurant receipt, allocating tax, tip, and basket discounts
/// proportionally to each participant's itemized subtotal with penny-exact conservation.
pub fn split_receipt(input: &ReceiptSplitInput) -> Result<Vec<SplitShare>, DomainError> {
    if input.tax_minor < 0 || input.tip_minor < 0 || input.discount_minor < 0 {
        return Err(DomainError::NegativeAmount(
            input
                .tax_minor
                .min(input.tip_minor)
                .min(input.discount_minor),
        ));
    }

    let mut subtotals: BTreeMap<Uuid, i64> = BTreeMap::new();
    let mut items_total: i64 = 0;

    for item in &input.items {
        if item.total_minor < 0 {
            return Err(DomainError::NegativeAmount(item.total_minor));
        }
        items_total = items_total
            .checked_add(item.total_minor)
            .ok_or(DomainError::Overflow)?;
        let shares = split_equal(item.total_minor, &item.assigned_to)?;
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

    let grand_total = items_total
        .checked_add(input.tax_minor)
        .and_then(|v| v.checked_add(input.tip_minor))
        .and_then(|v| v.checked_sub(input.discount_minor))
        .ok_or(DomainError::Overflow)?;

    if grand_total < 0 {
        return Err(DomainError::NegativeAmount(grand_total));
    }

    let weights: Vec<(Uuid, u64)> = subtotals
        .into_iter()
        .map(|(id, sub)| {
            let w = u64::try_from(sub).map_err(|_| DomainError::NegativeAmount(sub))?;
            Ok((id, w))
        })
        .collect::<Result<_, DomainError>>()?;

    split_weighted(grand_total, &weights)
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
