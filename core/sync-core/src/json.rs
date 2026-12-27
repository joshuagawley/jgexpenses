//! JSON payloads shared by the WASM and `UniFFI` bindings, so every client speaks one format.

use std::collections::BTreeMap;

use chrono::{DateTime, NaiveDate, Utc};
use jgexpenses_domain::{
    DebtTransfer, DomainError, EventKind, Expense, FxRate, FxSource, LineItem, Money, Problem,
    ReceiptDetails, ReceiptSplitInput, Settlement, parse_currency, simplify_debts, split_receipt,
    split_weighted_iter,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    GroupSyncEngine, SplitSpec, SplitwiseError, SyncError, WeightedShare, parse_splitwise_csv,
};

#[derive(Debug, thiserror::Error)]
pub enum JsonApiError {
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error(transparent)]
    Domain(#[from] DomainError),
    #[error(transparent)]
    Sync(#[from] SyncError),
    #[error(transparent)]
    Splitwise(#[from] SplitwiseError),
    #[error("amount_minor and currency_code must both be provided when updating amount")]
    IncompleteAmount,
    #[error("invalid exchange rate")]
    InvalidExchangeRate,
}

#[derive(Serialize)]
struct FailedCommandView<'a> {
    event_id: Uuid,
    summary: &'a str,
    reason: &'a str,
    created_at: DateTime<Utc>,
}

/// A short label for a command, for lists of failed ones.
pub fn event_summary(kind: &EventKind) -> &str {
    match kind {
        EventKind::ExpenseCreated { description, .. } => description,
        EventKind::ExpensePatched { .. } => "Expense edit",
        EventKind::ExpenseDeleted { .. } => "Expense deletion",
        EventKind::SettlementRecorded { .. } => "Settlement",
        EventKind::SettlementPatched { .. } => "Settlement edit",
        EventKind::SettlementDeleted { .. } => "Settlement deletion",
        EventKind::ReceiptParsed { .. } => "Receipt scan",
        EventKind::MemberJoined { .. } => "Member joined",
        EventKind::MemberLeft { .. } => "Member left",
    }
}

impl JsonApiError {
    /// What to tell the user, unless this can only come from a bug.
    #[must_use]
    pub fn problem(&self) -> Option<Problem> {
        match self {
            Self::Domain(e) => e.problem(),
            Self::Sync(e) => e.problem(),
            Self::Splitwise(e) => Some(e.problem()),
            Self::Json(_) | Self::IncompleteAmount | Self::InvalidExchangeRate => None,
        }
    }
}

struct ActiveExpenses<'a>(&'a BTreeMap<Uuid, Expense>);

impl Serialize for ActiveExpenses<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_map(self.0.iter().filter(|(_, e)| !e.deleted))
    }
}

#[derive(Serialize)]
struct GroupSnapshotView<'a> {
    last_seq: i64,
    expenses: ActiveExpenses<'a>,
    settlements: &'a BTreeMap<Uuid, Settlement>,
    receipts: &'a BTreeMap<Uuid, ReceiptDetails>,
    fx_rates: BTreeMap<&'static str, String>,
    net_balances: &'a BTreeMap<Uuid, i64>,
    committed_balances: &'a BTreeMap<Uuid, i64>,
    debts: Vec<DebtTransfer>,
    pending_ids: Vec<Uuid>,
    pending_count: usize,
    failed_commands: Vec<FailedCommandView<'a>>,
}

#[derive(Deserialize)]
struct RecordExpenseInput {
    paid_by: Uuid,
    description: String,
    amount_minor: i64,
    currency_code: String,
    split: SplitSpec,
    #[serde(default)]
    occurred_on: Option<NaiveDate>,
    /// Official exchange rate for the day the expense happened.
    #[serde(default)]
    day_rate: Option<FxRate>,
    /// The actor's bank transaction that this expense splits.
    #[serde(default)]
    bank_tx_id: Option<Uuid>,
}

#[derive(Deserialize)]
struct UpdateExpenseInput {
    expense_id: Uuid,
    description: Option<String>,
    paid_by: Option<Uuid>,
    amount_minor: Option<i64>,
    currency_code: Option<String>,
    split: Option<SplitSpec>,
    #[serde(default)]
    occurred_on: Option<NaiveDate>,
    /// Official exchange rate for the day the expense happened.
    #[serde(default)]
    day_rate: Option<FxRate>,
}

#[derive(Deserialize)]
struct ImportSplitwiseInput {
    csv: String,
    /// The group member standing for each Splitwise member column, in column order.
    member_ids: Vec<Uuid>,
}

#[derive(Deserialize)]
struct ApplyReceiptSplitArgs {
    expense_id: Uuid,
    receipt_id: Uuid,
    merchant: Option<String>,
    items: Vec<LineItem>,
    tax_minor: i64,
    tip_minor: i64,
    discount_minor: i64,
    paid_by: Option<Uuid>,
}

impl GroupSyncEngine {
    /// The optimistic group view that clients render.
    pub fn snapshot_json(&self) -> Result<String, JsonApiError> {
        let effective = self.effective_state_cow();
        let net_balances = effective.net_balances();
        let debts = simplify_debts(&net_balances);
        let committed_owned = (!self.outbox.is_empty()).then(|| self.committed.net_balances());
        let committed_balances = committed_owned.as_ref().unwrap_or(&net_balances);
        let failed_commands = self
            .failed_commands()
            .iter()
            .map(|fc| FailedCommandView {
                event_id: fc.event.event_id,
                summary: event_summary(&fc.event.kind),
                reason: &fc.reason,
                created_at: fc.event.created_at,
            })
            .collect();
        let snapshot = GroupSnapshotView {
            last_seq: effective.last_seq,
            expenses: ActiveExpenses(&effective.expenses),
            settlements: &effective.settlements,
            receipts: &effective.receipts,
            fx_rates: self.fx_rates_for_base(),
            net_balances: &net_balances,
            committed_balances,
            debts,
            pending_ids: self.pending_item_ids(),
            pending_count: self.pending_count(),
            failed_commands,
        };
        Ok(serde_json::to_string(&snapshot)?)
    }

    pub fn record_expense_json(
        &mut self,
        actor_id: Uuid,
        input_json: &str,
        now: DateTime<Utc>,
    ) -> Result<String, JsonApiError> {
        let input: RecordExpenseInput = serde_json::from_str(input_json)?;
        let currency = parse_currency(&input.currency_code)?;
        let event = self.record_expense(
            actor_id,
            input.paid_by,
            input.description,
            Money::new(input.amount_minor, currency),
            input.split,
            input.occurred_on,
            input.day_rate,
            now,
        )?;
        let event_id = event.event_id;
        let event_json = serde_json::to_string(event)?;
        if let Some(bank_tx_id) = input.bank_tx_id {
            self.link_bank_transaction(event_id, bank_tx_id);
        }
        Ok(event_json)
    }

    pub fn update_expense_json(
        &mut self,
        actor_id: Uuid,
        input_json: &str,
        now: DateTime<Utc>,
    ) -> Result<String, JsonApiError> {
        let input: UpdateExpenseInput = serde_json::from_str(input_json)?;
        let original_amount = match (input.amount_minor, input.currency_code) {
            (Some(minor), Some(code)) => Some(Money::new(minor, parse_currency(&code)?)),
            (None, None) => None,
            _ => return Err(JsonApiError::IncompleteAmount),
        };
        let event = self.update_expense(
            actor_id,
            input.expense_id,
            input.description,
            input.paid_by,
            original_amount,
            input.split,
            input.occurred_on,
            input.day_rate,
            now,
        )?;
        Ok(serde_json::to_string(event)?)
    }

    pub fn apply_receipt_split_json(
        &mut self,
        actor_id: Uuid,
        input_json: &str,
        now: DateTime<Utc>,
    ) -> Result<String, JsonApiError> {
        let input: ApplyReceiptSplitArgs = serde_json::from_str(input_json)?;
        let events = self.apply_receipt_split(
            actor_id,
            input.expense_id,
            input.receipt_id,
            input.merchant,
            ReceiptSplitInput {
                items: input.items,
                tax_minor: input.tax_minor,
                tip_minor: input.tip_minor,
                discount_minor: input.discount_minor,
                paid_by: input.paid_by,
            },
            now,
        )?;
        Ok(serde_json::to_string(events)?)
    }

    /// What importing a Splitwise export would do: its members, balances and row counts.
    pub fn preview_splitwise_json(&self, csv: &str) -> Result<String, JsonApiError> {
        let preview = self.preview_splitwise(&parse_splitwise_csv(csv)?)?;
        Ok(serde_json::to_string(&preview)?)
    }

    pub fn import_splitwise_json(
        &mut self,
        actor_id: Uuid,
        input_json: &str,
        now: DateTime<Utc>,
    ) -> Result<String, JsonApiError> {
        let input: ImportSplitwiseInput = serde_json::from_str(input_json)?;
        let export = parse_splitwise_csv(&input.csv)?;
        let summary = self.import_splitwise(actor_id, &export, &input.member_ids, now)?;
        Ok(serde_json::to_string(&summary)?)
    }
}

/// Splits a receipt by its line-item assignments, for live previews.
pub fn preview_receipt_split_json(input_json: &str) -> Result<String, JsonApiError> {
    let input: ReceiptSplitInput = serde_json::from_str(input_json)?;
    Ok(serde_json::to_string(&split_receipt(&input)?)?)
}

/// Number of decimal places in `currency`'s minor unit (2 for GBP, 0 for JPY).
pub fn currency_exponent(currency: &str) -> Result<u32, JsonApiError> {
    Ok(u32::from(parse_currency(currency)?.exponent().unwrap_or(2)))
}

/// Converts minor units of `currency` into `base_currency` at `rate`, for live previews.
pub fn preview_fx_conversion(
    amount_minor: i64,
    currency: &str,
    base_currency: &str,
    rate: &str,
) -> Result<i64, JsonApiError> {
    let from = parse_currency(currency)?;
    let rate = FxRate {
        // Only the converted amount is returned, so the date is never seen.
        rate_date: NaiveDate::default(),
        from,
        to: parse_currency(base_currency)?,
        rate: rate
            .parse()
            .map_err(|_| JsonApiError::InvalidExchangeRate)?,
    };
    let fx = rate.convert(Money::new(amount_minor, from), FxSource::CachedEstimate)?;
    Ok(fx.base_amount_minor)
}

/// Splits `total_minor` by `[{user_id, weight}]`, for live previews.
pub fn preview_weighted_split_json(
    total_minor: i64,
    weights_json: &str,
    paid_by: Option<Uuid>,
) -> Result<String, JsonApiError> {
    let weights: Vec<WeightedShare> = serde_json::from_str(weights_json)?;
    let shares = split_weighted_iter(
        total_minor,
        weights.into_iter().map(|w| (w.user_id, w.weight)),
        paid_by,
    )?;
    Ok(serde_json::to_string(&shares)?)
}
