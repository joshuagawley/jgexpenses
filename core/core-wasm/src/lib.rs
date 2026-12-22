use std::collections::BTreeMap;

use chrono::{DateTime, NaiveDate, Utc};
use jgexpenses_domain::{
    DebtTransfer, EventKind, Expense, FxRate, FxSource, LineItem, Money, ReceiptDetails,
    ReceiptSplitInput, Settlement, parse_currency, split_receipt, split_weighted_iter,
};
use jgexpenses_sync_core::{
    GroupSyncEngine, SplitSpec, SyncResponse, WeightedShare, parse_splitwise_csv,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use wasm_bindgen::prelude::*;

#[derive(Serialize)]
struct WasmFailedCommand<'a> {
    event_id: Uuid,
    summary: &'a str,
    reason: &'a str,
    created_at: DateTime<Utc>,
}

fn event_summary(kind: &EventKind) -> &str {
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

struct ActiveExpenses<'a>(&'a BTreeMap<Uuid, Expense>);

impl Serialize for ActiveExpenses<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_map(self.0.iter().filter(|(_, e)| !e.deleted))
    }
}

#[derive(Serialize)]
struct WasmGroupSnapshot<'a> {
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
    failed_commands: Vec<WasmFailedCommand<'a>>,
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

/// Thin WASM handle wrapping `GroupSyncEngine` for `apps/web` (`@effect/ui`).
///
/// State snapshots and payloads pass as JSON strings so Effect `Schema` can decode
/// and validate them with typed errors at the TypeScript boundary.
#[wasm_bindgen(start)]
pub fn init_panic_hook() {
    console_error_panic_hook::set_once();
}

#[wasm_bindgen]
pub struct WasmGroupClient {
    engine: GroupSyncEngine,
}

#[wasm_bindgen]
impl WasmGroupClient {
    #[wasm_bindgen(constructor)]
    pub fn new(group_id: &str, base_currency: &str) -> Result<Self, JsValue> {
        let group_id = Uuid::parse_str(group_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let currency =
            parse_currency(base_currency).map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(Self {
            engine: GroupSyncEngine::new(group_id, currency),
        })
    }

    pub fn from_snapshot_json(json: &str) -> Result<Self, JsValue> {
        let engine: GroupSyncEngine =
            serde_json::from_str(json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(Self { engine })
    }

    pub fn to_snapshot_json(&self) -> Result<String, JsValue> {
        serde_json::to_string(&self.engine).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn last_seq(&self) -> i64 {
        self.engine.committed.last_seq
    }

    pub fn pending_count(&self) -> usize {
        self.engine.pending_count()
    }

    pub fn upsert_fx_rate_json(&mut self, fx_rate_json: &str) -> Result<(), JsValue> {
        let rate: FxRate =
            serde_json::from_str(fx_rate_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.engine.upsert_fx_rate(rate);
        Ok(())
    }

    /// Bank transactions whose split has not synced yet.
    pub fn pending_bank_tx_ids(&self) -> Vec<String> {
        self.engine
            .pending_bank_tx_ids()
            .map(|id| id.to_string())
            .collect()
    }

    pub fn record_settlement(
        &mut self,
        actor_id: &str,
        from_user: &str,
        to_user: &str,
        base_amount_minor: i64,
    ) -> Result<String, JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let from_user =
            Uuid::parse_str(from_user).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let to_user = Uuid::parse_str(to_user).map_err(|e| JsValue::from_str(&e.to_string()))?;

        let event = self
            .engine
            .record_settlement(actor_id, from_user, to_user, base_amount_minor, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))?;

        serde_json::to_string(event).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn update_settlement(
        &mut self,
        actor_id: &str,
        settlement_id: &str,
        base_amount_minor: i64,
    ) -> Result<(), JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let settlement_id =
            Uuid::parse_str(settlement_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.engine
            .update_settlement(actor_id, settlement_id, base_amount_minor, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(())
    }

    pub fn delete_settlement(
        &mut self,
        actor_id: &str,
        settlement_id: &str,
    ) -> Result<(), JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let settlement_id =
            Uuid::parse_str(settlement_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.engine
            .delete_settlement(actor_id, settlement_id, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(())
    }

    fn snapshot_json_inner(&self) -> Result<String, serde_json::Error> {
        let effective = self.engine.effective_state_cow();
        let net_balances = effective.net_balances();
        let debts = jgexpenses_domain::simplify_debts(&net_balances);
        let committed_owned =
            (!self.engine.outbox.is_empty()).then(|| self.engine.committed.net_balances());
        let committed_balances = committed_owned.as_ref().unwrap_or(&net_balances);
        let pending_ids = self.engine.pending_item_ids();
        let pending_count = self.engine.pending_count();
        let failed_commands = self
            .engine
            .failed_commands()
            .iter()
            .map(|fc| WasmFailedCommand {
                event_id: fc.event.event_id,
                summary: event_summary(&fc.event.kind),
                reason: &fc.reason,
                created_at: fc.event.created_at,
            })
            .collect();
        let snapshot = WasmGroupSnapshot {
            last_seq: effective.last_seq,
            expenses: ActiveExpenses(&effective.expenses),
            settlements: &effective.settlements,
            receipts: &effective.receipts,
            fx_rates: self.engine.fx_rates_for_base(),
            net_balances: &net_balances,
            committed_balances,
            debts,
            pending_ids,
            pending_count,
            failed_commands,
        };
        serde_json::to_string(&snapshot)
    }

    pub fn snapshot_json(&self) -> Result<String, JsValue> {
        self.snapshot_json_inner()
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn record_expense_json(
        &mut self,
        actor_id: &str,
        input_json: &str,
    ) -> Result<String, JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let input: RecordExpenseInput =
            serde_json::from_str(input_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let currency =
            parse_currency(&input.currency_code).map_err(|e| JsValue::from_str(&e.to_string()))?;

        let event = self
            .engine
            .record_expense(
                actor_id,
                input.paid_by,
                input.description,
                Money::new(input.amount_minor, currency),
                input.split,
                input.occurred_on,
                input.day_rate,
                Utc::now(),
            )
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        let event_id = event.event_id;
        let event_json =
            serde_json::to_string(event).map_err(|e| JsValue::from_str(&e.to_string()))?;
        if let Some(bank_tx_id) = input.bank_tx_id {
            self.engine.link_bank_transaction(event_id, bank_tx_id);
        }
        Ok(event_json)
    }

    pub fn update_expense_json(
        &mut self,
        actor_id: &str,
        input_json: &str,
    ) -> Result<String, JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let input: UpdateExpenseInput =
            serde_json::from_str(input_json).map_err(|e| JsValue::from_str(&e.to_string()))?;

        let original_amount = match (input.amount_minor, input.currency_code) {
            (Some(minor), Some(code)) => {
                let currency =
                    parse_currency(&code).map_err(|e| JsValue::from_str(&e.to_string()))?;
                Some(Money::new(minor, currency))
            }
            (None, None) => None,
            _ => {
                return Err(JsValue::from_str(
                    "amount_minor and currency_code must both be provided when updating amount",
                ));
            }
        };

        let event = self
            .engine
            .update_expense(
                actor_id,
                input.expense_id,
                input.description,
                input.paid_by,
                original_amount,
                input.split,
                input.occurred_on,
                input.day_rate,
                Utc::now(),
            )
            .map_err(|e| JsValue::from_str(&e.to_string()))?;

        serde_json::to_string(event).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn delete_expense(&mut self, actor_id: &str, expense_id: &str) -> Result<String, JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let expense_id =
            Uuid::parse_str(expense_id).map_err(|e| JsValue::from_str(&e.to_string()))?;

        let event = self
            .engine
            .delete_expense(actor_id, expense_id, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))?;

        serde_json::to_string(event).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn apply_receipt_split_json(
        &mut self,
        actor_id: &str,
        input_json: &str,
    ) -> Result<String, JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let input: ApplyReceiptSplitArgs =
            serde_json::from_str(input_json).map_err(|e| JsValue::from_str(&e.to_string()))?;

        let events = self
            .engine
            .apply_receipt_split(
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
                Utc::now(),
            )
            .map_err(|e| JsValue::from_str(&e.to_string()))?;

        serde_json::to_string(events).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// What importing a Splitwise export would do: its members, balances and row counts.
    pub fn preview_splitwise_json(&self, csv: &str) -> Result<String, JsValue> {
        let export = parse_splitwise_csv(csv).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let preview = self
            .engine
            .preview_splitwise(&export)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        serde_json::to_string(&preview).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn import_splitwise_json(
        &mut self,
        actor_id: &str,
        input_json: &str,
    ) -> Result<String, JsValue> {
        let actor_id = Uuid::parse_str(actor_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let input: ImportSplitwiseInput =
            serde_json::from_str(input_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let export =
            parse_splitwise_csv(&input.csv).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let summary = self
            .engine
            .import_splitwise(actor_id, &export, &input.member_ids, Utc::now())
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        serde_json::to_string(&summary).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn dismiss_failed(&mut self, event_id: &str) -> Result<bool, JsValue> {
        let id = Uuid::parse_str(event_id).map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(self.engine.dismiss_failed(id))
    }

    pub fn build_sync_request_json(&self) -> Result<String, JsValue> {
        let req = self.engine.sync_request_ref();
        serde_json::to_string(&req).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn apply_sync_response_json(&mut self, response_json: &str) -> Result<(), JsValue> {
        let resp: SyncResponse =
            serde_json::from_str(response_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.engine
            .apply_sync_response(resp)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }
}

/// Pure receipt-split helper exposed directly to the Web UI for live item assignment previews.
#[wasm_bindgen]
pub fn preview_receipt_split_json(input_json: &str) -> Result<String, JsValue> {
    let input: ReceiptSplitInput =
        serde_json::from_str(input_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let shares = split_receipt(&input).map_err(|e| JsValue::from_str(&e.to_string()))?;
    serde_json::to_string(&shares).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Number of decimal places in `currency`'s minor unit (2 for GBP, 0 for JPY).
#[wasm_bindgen]
pub fn currency_exponent(currency: &str) -> Result<u32, JsValue> {
    let currency = parse_currency(currency).map_err(|e| JsValue::from_str(&e.to_string()))?;
    Ok(u32::from(currency.exponent().unwrap_or(2)))
}

/// Converts minor units of `currency` into `base_currency` at `rate`, for live previews.
#[wasm_bindgen]
pub fn preview_fx_conversion(
    amount_minor: i64,
    currency: &str,
    base_currency: &str,
    rate: &str,
) -> Result<i64, JsValue> {
    let from = parse_currency(currency).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let to = parse_currency(base_currency).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let rate = FxRate {
        rate_date: Utc::now().date_naive(),
        from,
        to,
        rate: rate
            .parse()
            .map_err(|_| JsValue::from_str("invalid exchange rate"))?,
    };
    rate.convert(Money::new(amount_minor, from), FxSource::CachedEstimate)
        .map(|fx| fx.base_amount_minor)
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Splits `total_minor` by `[{user_id, weight}]`, for live previews.
#[wasm_bindgen]
pub fn preview_weighted_split_json(
    total_minor: i64,
    weights_json: &str,
    paid_by: Option<String>,
) -> Result<String, JsValue> {
    let weights: Vec<WeightedShare> =
        serde_json::from_str(weights_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let paid_by = paid_by
        .map(|id| Uuid::parse_str(&id))
        .transpose()
        .map_err(|e| JsValue::from_str(&e.to_string()))?;
    let shares = split_weighted_iter(
        total_minor,
        weights.into_iter().map(|w| (w.user_id, w.weight)),
        paid_by,
    )
    .map_err(|e| JsValue::from_str(&e.to_string()))?;
    serde_json::to_string(&shares).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[cfg(test)]
mod tests {
    use jgexpenses_domain::{Currency, EventKind, Money};

    use super::*;

    #[test]
    fn snapshot_omits_deleted_expenses_and_reports_pending_count() {
        let group_id = Uuid::now_v7();
        let alice = Uuid::from_u128(1);
        let now = Utc::now();

        let mut engine = GroupSyncEngine::new(group_id, Currency::GBP);
        let kept_ev = engine
            .record_expense(
                alice,
                alice,
                "Kept",
                Money::new(1000, Currency::GBP),
                SplitSpec::Equal {
                    participants: vec![alice],
                },
                None,
                None,
                now,
            )
            .unwrap()
            .clone();
        let deleted_ev = engine
            .record_expense(
                alice,
                alice,
                "Deleted",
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
        let EventKind::ExpenseCreated {
            expense_id: deleted_id,
            ..
        } = deleted_ev.kind
        else {
            unreachable!();
        };
        let EventKind::ExpenseCreated {
            expense_id: kept_id,
            ..
        } = kept_ev.kind
        else {
            unreachable!();
        };
        engine.delete_expense(alice, deleted_id, now).unwrap();

        let client = WasmGroupClient { engine };
        assert_eq!(client.pending_count(), 3);

        let val: serde_json::Value =
            serde_json::from_str(&client.snapshot_json_inner().unwrap()).unwrap();
        let expenses = val["expenses"].as_object().unwrap();
        assert_eq!(expenses.len(), 1);
        assert!(expenses.contains_key(&kept_id.to_string()));
        assert!(!expenses.contains_key(&deleted_id.to_string()));
        assert_eq!(val["pending_count"].as_u64(), Some(3));
    }
}
