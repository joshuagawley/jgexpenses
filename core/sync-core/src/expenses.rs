use std::collections::HashSet;

use chrono::{DateTime, NaiveDate, Utc};
use jgexpenses_domain::{
    DomainError, EventKind, Expense, ExpenseAmountPatch, ExpensePatch, FxRate, FxSnapshot,
    FxSource, GroupEvent, Money, ReceiptSplitInput, SplitShare, split_equal_for_payer,
    split_receipt, split_weighted_iter,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{GroupSyncEngine, SyncError};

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

pub(crate) fn resolve_splits(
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

/// Whether two splits, each naming a person once, give everyone the same share in any order.
fn same_shares(a: &[SplitShare], b: &[SplitShare]) -> bool {
    a.len() == b.len() && a.iter().all(|share| b.contains(share))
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

impl GroupSyncEngine {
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
                || !same_shares(&new_splits, &existing.splits))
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
}
