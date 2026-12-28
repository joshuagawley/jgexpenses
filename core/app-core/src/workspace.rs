//! What clients render, and how a group's ledger becomes it.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use chrono::{DateTime, SecondsFormat, Utc};
use jgexpenses_domain::{
    DebtTransfer, Expense, FxSource, Problem, ReceiptDetails, Settlement, simplify_debts,
};
use jgexpenses_sync_core::GroupSyncEngine;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api;
use crate::auth::{AuthView, UserProfile};
use crate::labels::Labels;

/// A group member as saved on the device and shown to the user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberProfile {
    pub user_id: String,
    pub name: String,
    pub full_name: String,
    pub email: String,
    pub initials: String,
    pub is_me: bool,
}

/// A group's settings, as saved on the device.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupConfig {
    pub group_id: String,
    pub name: String,
    pub base_currency: String,
    pub server_seq: i64,
    pub members: Vec<MemberProfile>,
    #[serde(default)]
    pub active_scheduled_count: i64,
    #[serde(default)]
    pub active_recurring_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BankTransaction {
    pub id: String,
    pub iso_date: String,
    pub merchant: String,
    pub bank: String,
    pub amount_minor: i64,
    /// Early versions saved rows without one.
    #[serde(default = "default_bank_currency")]
    pub currency: String,
}

fn default_bank_currency() -> String {
    "GBP".to_owned()
}

impl From<api::BankRow> for BankTransaction {
    fn from(row: api::BankRow) -> Self {
        Self {
            id: row.id,
            iso_date: row.iso_date,
            merchant: row.merchant,
            bank: row.bank,
            amount_minor: row.amount_minor,
            currency: row.currency,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Impact {
    Credit,
    Debt,
    Settled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BreakdownLine {
    pub other_user_id: String,
    pub other_name: String,
    pub direction: Impact,
    pub amount_minor: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemberBalance {
    #[serde(flatten)]
    pub profile: MemberProfile,
    pub net_minor: i64,
    pub breakdown: Vec<BreakdownLine>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareSummary {
    pub user_id: String,
    pub name: String,
    pub amount_minor: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptItemView {
    pub name: String,
    pub total_minor: i64,
    pub assigned_to: Vec<Uuid>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptView {
    pub receipt_id: Uuid,
    pub merchant: Option<String>,
    pub items: Vec<ReceiptItemView>,
    pub tax_minor: i64,
    pub tip_minor: i64,
    pub discount_minor: i64,
    pub needs_review: bool,
}

impl From<&ReceiptDetails> for ReceiptView {
    fn from(r: &ReceiptDetails) -> Self {
        Self {
            receipt_id: r.receipt_id,
            merchant: r.merchant.clone(),
            items: r
                .items
                .iter()
                .map(|item| ReceiptItemView {
                    name: item.name.clone(),
                    total_minor: item.total_minor,
                    assigned_to: item.assigned_to.clone(),
                })
                .collect(),
            tax_minor: r.tax_minor,
            tip_minor: r.tip_minor,
            discount_minor: r.discount_minor,
            needs_review: r.needs_review,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EntryKind {
    Expense,
    Settlement,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)]
pub struct LedgerEntry {
    pub id: String,
    pub group_id: String,
    pub group_name: String,
    pub kind: EntryKind,
    pub iso_date: String,
    pub title: String,
    pub payer_id: String,
    pub payer_name: String,
    pub payer_is_me: bool,
    /// Who a settlement went to.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payee_id: Option<String>,
    pub amount_minor: i64,
    pub currency: String,
    pub base_currency: String,
    pub base_amount_minor: i64,
    /// Rate into the base currency, for entries in another one. Clients format it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fx_rate_value: Option<String>,
    pub fx_is_estimate: bool,
    pub impact_type: Impact,
    pub impact_minor: i64,
    pub unsynced: bool,
    pub concurrent_edit_flagged: bool,
    pub shares: Vec<ShareSummary>,
    pub receipt: Option<ReceiptView>,
    pub note: Option<String>,
    pub scheduled_settlement_id: Option<Uuid>,
    pub recurring_expense_id: Option<Uuid>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FailedSyncItem {
    pub event_id: Uuid,
    pub group_id: String,
    pub group_name: String,
    pub summary: String,
    /// Missing when a bug caused it, or when an older version saved it.
    pub problem: Option<Problem>,
    pub iso_date: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupSnapshot {
    pub group_id: String,
    pub name: String,
    pub base_currency: String,
    pub fx_rates: BTreeMap<&'static str, String>,
    pub pending_count: usize,
    pub last_seq: i64,
    pub your_net_minor: i64,
    pub your_synced_net_minor: i64,
    pub members: Vec<MemberBalance>,
    pub entries: Vec<LedgerEntry>,
    pub failed_items: Vec<FailedSyncItem>,
    /// Active scheduled settlements.
    pub active_scheduled_count: i64,
    /// Active recurring expenses.
    pub active_recurring_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub current_user_id: String,
    pub current_user: UserProfile,
    pub auth: AuthView,
    #[serde(serialize_with = "serialize_groups")]
    pub groups: Vec<Arc<GroupSnapshot>>,
    pub bank_inbox: Vec<BankTransaction>,
    pub total_pending_count: usize,
    pub total_failed_count: usize,
    /// Groups whose saved copy on this device could not be read.
    pub unreadable_group_ids: Vec<String>,
}

fn serialize_groups<S: serde::Serializer>(
    groups: &[Arc<GroupSnapshot>],
    serializer: S,
) -> Result<S::Ok, S::Error> {
    serializer.collect_seq(groups.iter().map(AsRef::as_ref))
}

pub fn initials(name: &str) -> String {
    let parts: Vec<&str> = name.split_whitespace().collect();
    let letters: String = match parts.as_slice() {
        [] => return "??".to_owned(),
        [only] => only.chars().take(2).collect(),
        [first, .., last] => first.chars().take(1).chain(last.chars().take(1)).collect(),
    };
    letters.to_uppercase()
}

fn fallback_name(display_name: &str, email: &str) -> String {
    let local_part = email.split('@').next().unwrap_or_default();
    [display_name.trim(), local_part.trim(), "Member"]
        .into_iter()
        .find(|name| !name.is_empty())
        .unwrap_or_default()
        .to_owned()
}

impl MemberProfile {
    fn new(user_id: String, display_name: &str, email: String, is_me: bool) -> Self {
        let full_name = fallback_name(display_name, &email);
        Self {
            user_id,
            name: if is_me {
                "You".to_owned()
            } else {
                full_name.clone()
            },
            initials: initials(&full_name),
            full_name,
            email,
            is_me,
        }
    }

    /// Repairs names saved by versions that kept blank ones.
    pub fn normalized(self) -> Self {
        let name = if self.full_name.is_empty() {
            &self.name
        } else {
            &self.full_name
        };
        Self::new(self.user_id, name, self.email, self.is_me)
    }
}

impl GroupConfig {
    pub fn from_api(group: api::Group, current_user_id: &str) -> Self {
        Self {
            group_id: group.id,
            name: group.name,
            base_currency: group.base_currency,
            server_seq: group.current_seq,
            members: group
                .members
                .into_iter()
                .map(|m| {
                    let is_me = m.user_id == current_user_id;
                    MemberProfile::new(m.user_id, &m.display_name, m.email, is_me)
                })
                .collect(),
            active_scheduled_count: group.active_scheduled_settlement_count,
            active_recurring_count: group.active_recurring_expense_count,
        }
    }
}

/// The same text serde writes for timestamps in events.
fn iso(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::AutoSi, true)
}

struct Projection<'a> {
    labels: &'a Labels,
    config: &'a GroupConfig,
    me: &'a str,
    members: HashMap<&'a str, &'a MemberProfile>,
    pending: HashSet<Uuid>,
}

impl Projection<'_> {
    fn name(&self, id: &str) -> String {
        self.members
            .get(id)
            .map_or(&self.labels.former_member, |m| {
                if m.is_me { &self.labels.you } else { &m.name }
            })
            .clone()
    }

    fn short_name(&self, id: &str) -> String {
        let name = self.name(id);
        match self.members.get(id) {
            Some(m) if !m.is_me => name.split(' ').next().unwrap_or(&name).to_owned(),
            _ => name,
        }
    }

    fn breakdown(&self, member_id: &str, debts: &[DebtTransfer]) -> Vec<BreakdownLine> {
        debts
            .iter()
            .filter_map(|d| {
                let (from, to) = (d.from.to_string(), d.to.to_string());
                let (other_user_id, direction) = if to == member_id {
                    (from, Impact::Credit)
                } else if from == member_id {
                    (to, Impact::Debt)
                } else {
                    return None;
                };
                Some(BreakdownLine {
                    other_name: self.name(&other_user_id),
                    other_user_id,
                    direction,
                    amount_minor: d.amount_minor,
                })
            })
            .collect()
    }

    fn expense(&self, e: &Expense, receipt: Option<&ReceiptDetails>) -> LedgerEntry {
        let payer_id = e.paid_by.to_string();
        let shares: Vec<ShareSummary> = e
            .splits
            .iter()
            .map(|s| {
                let user_id = s.user_id.to_string();
                ShareSummary {
                    name: self.name(&user_id),
                    user_id,
                    amount_minor: s.amount_minor,
                }
            })
            .collect();
        let my_share = shares
            .iter()
            .find(|s| s.user_id == self.me)
            .map_or(0, |s| s.amount_minor);
        let paid = if payer_id == self.me {
            e.fx_snapshot.base_amount_minor
        } else {
            0
        };
        let net = paid - my_share;
        let is_foreign = e.original_amount.currency != e.fx_snapshot.base_currency;
        let updated_at = iso(e.updated_at);
        LedgerEntry {
            id: e.expense_id.to_string(),
            group_id: self.config.group_id.clone(),
            group_name: self.config.name.clone(),
            kind: EntryKind::Expense,
            // The day it happened, with the last edit's time of day to order entries within a day.
            iso_date: format!(
                "{}{}",
                e.occurred_on,
                updated_at.get(10..).unwrap_or_default()
            ),
            title: e.description.clone(),
            payer_name: self.short_name(&payer_id),
            payer_is_me: payer_id == self.me,
            payer_id,
            payee_id: None,
            amount_minor: e.original_amount.amount_minor,
            currency: e.original_amount.currency.code().to_owned(),
            base_currency: self.config.base_currency.clone(),
            base_amount_minor: e.fx_snapshot.base_amount_minor,
            fx_rate_value: is_foreign.then(|| e.fx_snapshot.rate.to_string()),
            fx_is_estimate: is_foreign && e.fx_snapshot.source == FxSource::CachedEstimate,
            impact_type: match net.cmp(&0) {
                std::cmp::Ordering::Greater => Impact::Credit,
                std::cmp::Ordering::Less => Impact::Debt,
                std::cmp::Ordering::Equal => Impact::Settled,
            },
            impact_minor: net.abs(),
            unsynced: self.pending.contains(&e.expense_id),
            concurrent_edit_flagged: e.concurrent_edit_flagged,
            shares,
            receipt: receipt.map(Into::into),
            note: None,
            scheduled_settlement_id: None,
            recurring_expense_id: e.recurring_expense_id,
        }
    }

    fn settlement(&self, id: Uuid, s: &Settlement) -> LedgerEntry {
        let (from, to) = (s.from.to_string(), s.to.to_string());
        let payer_name = self.short_name(&from);
        let template = if from == self.me {
            &self.labels.you_paid
        } else if to == self.me {
            &self.labels.paid_you
        } else {
            &self.labels.paid
        };
        let title = template
            .replace("{payee}", &self.short_name(&to))
            .replace("{payer}", &payer_name);
        LedgerEntry {
            id: id.to_string(),
            group_id: self.config.group_id.clone(),
            group_name: self.config.name.clone(),
            kind: EntryKind::Settlement,
            iso_date: iso(s.created_at),
            title,
            payer_is_me: from == self.me,
            payer_id: from,
            payer_name,
            payee_id: Some(to),
            amount_minor: s.amount_minor,
            currency: self.config.base_currency.clone(),
            base_currency: self.config.base_currency.clone(),
            base_amount_minor: s.amount_minor,
            fx_rate_value: None,
            fx_is_estimate: false,
            impact_type: Impact::Settled,
            impact_minor: s.amount_minor,
            unsynced: self.pending.contains(&id),
            concurrent_edit_flagged: false,
            shares: Vec::new(),
            receipt: None,
            note: s.note.clone(),
            scheduled_settlement_id: s.scheduled_settlement_id,
            recurring_expense_id: None,
        }
    }
}

/// Builds the view of one group for the user `me`.
pub fn project(
    config: &GroupConfig,
    engine: &GroupSyncEngine,
    me: &str,
    labels: &Labels,
) -> GroupSnapshot {
    let state = engine.effective_state_cow();
    let net = state.net_balances();
    let debts = simplify_debts(&net);
    let committed = engine.committed.net_balances();
    let my_id = Uuid::parse_str(me).ok();
    let balance_of = |balances: &BTreeMap<Uuid, i64>, id: Option<Uuid>| {
        id.and_then(|id| balances.get(&id)).copied().unwrap_or(0)
    };
    let view = Projection {
        labels,
        config,
        me,
        members: config
            .members
            .iter()
            .map(|m| (m.user_id.as_str(), m))
            .collect(),
        pending: engine.pending_item_ids().into_iter().collect(),
    };

    let mut entries: Vec<LedgerEntry> = state
        .expenses
        .values()
        .filter(|e| !e.deleted)
        .map(|e| view.expense(e, state.receipts.get(&e.expense_id)))
        .chain(
            state
                .settlements
                .iter()
                .map(|(id, s)| view.settlement(*id, s)),
        )
        .collect();
    entries.sort_by(|a, b| b.iso_date.cmp(&a.iso_date));

    GroupSnapshot {
        group_id: config.group_id.clone(),
        name: config.name.clone(),
        base_currency: config.base_currency.clone(),
        fx_rates: engine.fx_rates_for_base(),
        pending_count: engine.pending_count(),
        last_seq: state.last_seq,
        your_net_minor: balance_of(&net, my_id),
        your_synced_net_minor: balance_of(&committed, my_id),
        members: config
            .members
            .iter()
            .map(|m| MemberBalance {
                profile: MemberProfile {
                    name: view.name(&m.user_id),
                    ..m.clone()
                },
                net_minor: balance_of(&net, Uuid::parse_str(&m.user_id).ok()),
                breakdown: view.breakdown(&m.user_id, &debts),
            })
            .collect(),
        entries,
        failed_items: engine
            .failed_commands()
            .iter()
            .map(|failed| FailedSyncItem {
                event_id: failed.event.event_id,
                group_id: config.group_id.clone(),
                group_name: config.name.clone(),
                summary: labels.change(&failed.event.kind).to_owned(),
                problem: failed.problem.clone(),
                iso_date: iso(failed.event.created_at),
            })
            .collect(),
        active_scheduled_count: config.active_scheduled_count,
        active_recurring_count: config.active_recurring_count,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    const ME: &str = "00000000-0000-0000-0000-000000000001";
    const BOB: &str = "00000000-0000-0000-0000-000000000002";
    const GROUP: &str = "00000000-0000-0000-0000-000000000010";
    const EXPENSE: &str = "00000000-0000-0000-0000-0000000000e1";
    const DELETED: &str = "00000000-0000-0000-0000-0000000000e2";
    const SETTLEMENT: &str = "00000000-0000-0000-0000-0000000000f1";
    const SCHEDULE: &str = "00000000-0000-0000-0000-0000000000f2";
    const RECEIPT: &str = "00000000-0000-0000-0000-0000000000c1";

    fn config() -> GroupConfig {
        let member = |id: &str, name: &str, is_me| {
            MemberProfile::new(id.to_owned(), name, format!("{name}@example.com"), is_me)
        };
        GroupConfig {
            group_id: GROUP.to_owned(),
            name: "Lisbon Trip".to_owned(),
            base_currency: "EUR".to_owned(),
            server_seq: 2,
            members: vec![
                member(ME, "Alice Example", true),
                member(BOB, "Bob Example", false),
            ],
            active_scheduled_count: 2,
            active_recurring_count: 1,
        }
    }

    fn expense(id: &str, currency: &str, base_minor: i64, deleted: bool, day: &str) -> Value {
        json!({
            "expense_id": id,
            "description": "Airport Coffee",
            "paid_by": ME,
            "original_amount": {"amount_minor": 1000, "currency": currency},
            "fx_snapshot": {
                "rate_date": day,
                "rate": "0.92",
                "source": "cached_estimate",
                "base_currency": "EUR",
                "base_amount_minor": base_minor,
            },
            "splits": [
                {"user_id": ME, "amount_minor": base_minor / 2},
                {"user_id": BOB, "amount_minor": base_minor / 2},
            ],
            "deleted": deleted,
            "updated_at": "2026-12-15T10:00:00Z",
            "concurrent_edit_flagged": true,
            "occurred_on": day,
        })
    }

    /// The view of a group saved with `state` and `outbox`, as JSON.
    fn view(expenses: &Value, settlements: &Value, receipts: &Value, extra: &Value) -> Value {
        let mut saved = json!({
            "committed": {
                "group_id": GROUP,
                "base_currency": "EUR",
                "last_seq": 2,
                "members": [ME, BOB],
                "expenses": expenses,
                "settlements": settlements,
                "receipts": receipts,
            },
            "outbox": [],
            "fx_table": serde_json::to_value(jgexpenses_domain::FxTable::default()).unwrap(),
            "failed": [],
        });
        for (key, value) in extra.as_object().unwrap() {
            saved[key] = value.clone();
        }
        let engine: GroupSyncEngine = serde_json::from_value(saved).unwrap();
        serde_json::to_value(project(&config(), &engine, ME, &Labels::english())).unwrap()
    }

    fn event(kind: &Value) -> Value {
        json!({
            "event_id": "00000000-0000-0000-0000-0000000000d1",
            "group_id": GROUP,
            "seq": null,
            "actor_id": BOB,
            "created_at": "2026-12-16T09:30:00Z",
            "kind": kind,
        })
    }

    /// A synced foreign expense, a deleted one, and a settlement still in the outbox.
    fn trip() -> Value {
        let pending = event(&json!({
            "type": "settlement_recorded",
            "settlement_id": SETTLEMENT,
            "from_user": BOB,
            "to_user": ME,
            "base_amount_minor": 200,
        }));
        view(
            &json!({
                EXPENSE: expense(EXPENSE, "USD", 920, false, "2026-12-13"),
                DELETED: expense(DELETED, "EUR", 500, true, "2026-12-15"),
            }),
            &json!({}),
            &json!({}),
            &json!({"outbox": [pending]}),
        )
    }

    #[test]
    fn shows_balances_with_and_without_unsynced_changes() {
        let group = trip();
        assert_eq!(group["yourNetMinor"], 260);
        assert_eq!(group["yourSyncedNetMinor"], 460);
        assert_eq!(group["pendingCount"], 1);
        assert_eq!(
            group["members"][0]["breakdown"],
            json!([{
                "otherUserId": BOB,
                "otherName": "Bob Example",
                "direction": "credit",
                "amountMinor": 260,
            }])
        );
        assert_eq!(group["members"][1]["breakdown"][0]["direction"], "debt");
    }

    #[test]
    fn shows_rates_dates_and_unsynced_entries() {
        let group = trip();
        assert_eq!(group["entries"].as_array().unwrap().len(), 2);

        let settlement = &group["entries"][0];
        assert_eq!(settlement["isoDate"], "2026-12-16T09:30:00Z");
        assert_eq!(settlement["title"], "Bob paid you");
        assert_eq!(settlement["impactType"], "settled");
        assert_eq!(settlement["unsynced"], true);

        let coffee = &group["entries"][1];
        assert_eq!(coffee["isoDate"], "2026-12-13T10:00:00Z");
        assert_eq!(coffee["fxRateValue"], "0.92");
        assert_eq!(coffee["fxIsEstimate"], true);
        assert_eq!(coffee["impactType"], "credit");
        assert_eq!(coffee["impactMinor"], 460);
        assert_eq!(coffee["unsynced"], false);
    }

    #[test]
    fn shows_failed_commands() {
        let failed = json!({
            "event": event(&json!({"type": "expense_deleted", "expense_id": EXPENSE})),
            "reason": "user is not a member of this group",
            "problem": {"code": "personNotInGroup"},
        });
        let group = view(
            &json!({}),
            &json!({}),
            &json!({}),
            &json!({"failed": [failed]}),
        );
        assert_eq!(
            group["failedItems"],
            json!([{
                "eventId": "00000000-0000-0000-0000-0000000000d1",
                "groupId": GROUP,
                "groupName": "Lisbon Trip",
                "summary": "Expense deletion",
                "problem": {"code": "personNotInGroup"},
                "isoDate": "2026-12-16T09:30:00Z",
            }])
        );
    }

    #[test]
    fn shows_receipts_and_scheduled_settlements() {
        let mut recurring = expense(EXPENSE, "EUR", 1000, false, "2026-12-13");
        recurring["recurring_expense_id"] = json!(SCHEDULE);
        let group = view(
            &json!({EXPENSE: recurring}),
            &json!({SETTLEMENT: {
                "from": ME,
                "to": BOB,
                "amount_minor": 2000,
                "created_at": "2027-01-01T12:00:00Z",
                "note": "Rent transfer",
                "scheduled_settlement_id": SCHEDULE,
            }}),
            &json!({EXPENSE: {
                "receipt_id": RECEIPT,
                "merchant": "Pingo Doce",
                "items": [{"name": "Wine", "total_minor": 600, "assigned_to": [ME]}],
                "tax_minor": 0,
                "tip_minor": 0,
                "discount_minor": 0,
                "needs_review": true,
            }}),
            &json!({}),
        );
        assert_eq!(group["activeScheduledCount"], 2);
        assert_eq!(group["activeRecurringCount"], 1);
        let rent = &group["entries"][0];
        assert_eq!(rent["title"], "You paid Bob");
        assert_eq!(rent["note"], "Rent transfer");
        assert_eq!(rent["scheduledSettlementId"], SCHEDULE);
        assert_eq!(rent["recurringExpenseId"], Value::Null);

        let shop = &group["entries"][1];
        assert_eq!(shop["recurringExpenseId"], SCHEDULE);
        assert_eq!(shop["concurrentEditFlagged"], true);
        assert_eq!(shop.get("fxRateValue"), None);
        assert_eq!(shop["fxIsEstimate"], false);
        assert_eq!(shop["receipt"]["merchant"], "Pingo Doce");
        assert_eq!(shop["receipt"]["needsReview"], true);
        assert_eq!(
            shop["receipt"]["items"],
            json!([{"name": "Wine", "totalMinor": 600, "assignedTo": [ME]}])
        );
    }

    #[test]
    fn entries_can_be_filtered_as_shown() {
        let entries = trip()["entries"].to_string();
        let found = |filter: &Value| crate::filter_ledger(&entries, &filter.to_string()).unwrap();
        // I only received this payment, so its payee has to count as a member.
        let payments_to_me = json!({"memberId": ME, "kind": "settlement"});
        assert_eq!(found(&payments_to_me), [SETTLEMENT]);
        assert_eq!(
            found(&json!({"text": "coffee", "to": "2026-12-13"})),
            [EXPENSE]
        );
    }

    #[test]
    fn marks_zero_impact_expenses_as_settled() {
        let mut uninvolved = expense(EXPENSE, "EUR", 1000, false, "2026-12-13");
        uninvolved["paid_by"] = json!(BOB);
        uninvolved["splits"] = json!([{"user_id": BOB, "amount_minor": 1000}]);

        let mut self_only = expense(DELETED, "EUR", 800, false, "2026-12-14");
        self_only["paid_by"] = json!(ME);
        self_only["splits"] = json!([{"user_id": ME, "amount_minor": 800}]);

        let group = view(
            &json!({EXPENSE: uninvolved, DELETED: self_only}),
            &json!({}),
            &json!({}),
            &json!({}),
        );
        let entries = group["entries"].as_array().unwrap();
        let entry_for = |id: &str| entries.iter().find(|e| e["id"] == id).unwrap();

        let other_only = entry_for(EXPENSE);
        assert_eq!(other_only["payerIsMe"], false);
        assert_eq!(other_only["impactType"], "settled");
        assert_eq!(other_only["impactMinor"], 0);

        let mine_only = entry_for(DELETED);
        assert_eq!(mine_only["payerIsMe"], true);
        assert_eq!(mine_only["impactType"], "settled");
        assert_eq!(mine_only["impactMinor"], 0);
    }

    #[test]
    fn abbreviates_names() {
        assert_eq!(initials("alice example"), "AE");
        assert_eq!(initials("megan.s"), "ME");
        assert_eq!(initials("Ana Maria da Silva"), "AS");
        assert_eq!(initials("  "), "??");
    }
}
