//! What clients render, and how a group's ledger becomes it.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use chrono::{DateTime, SecondsFormat, Utc};
use jgexpenses_domain::{
    DebtTransfer, Expense, FxSource, ReceiptDetails, Settlement, simplify_debts,
};
use jgexpenses_sync_core::GroupSyncEngine;
use jgexpenses_sync_core::json::event_summary;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api;
use crate::auth::{AuthView, UserProfile};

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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EntryKind {
    Expense,
    Settlement,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerEntry {
    pub id: String,
    pub group_id: String,
    pub group_name: String,
    pub kind: EntryKind,
    pub iso_date: String,
    pub title: String,
    pub payer_id: String,
    pub payer_name: String,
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
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FailedSyncItem {
    pub event_id: Uuid,
    pub group_id: String,
    pub group_name: String,
    pub summary: String,
    pub reason: String,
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
    pub active_scheduled_count: i64,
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

    fn short_name(&self) -> &str {
        if self.is_me {
            "You"
        } else {
            self.name.split(' ').next().unwrap_or(&self.name)
        }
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
        }
    }
}

/// The same text serde writes for timestamps in events.
fn iso(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::AutoSi, true)
}

struct Projection<'a> {
    config: &'a GroupConfig,
    me: &'a str,
    members: HashMap<&'a str, &'a MemberProfile>,
    pending: HashSet<Uuid>,
}

impl Projection<'_> {
    fn name(&self, id: &str) -> String {
        self.members
            .get(id)
            .map_or("Member", |m| &m.name)
            .to_owned()
    }

    fn short_name(&self, id: &str) -> String {
        self.members
            .get(id)
            .map_or("Member", |m| m.short_name())
            .to_owned()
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
            payer_id,
            amount_minor: e.original_amount.amount_minor,
            currency: e.original_amount.currency.code().to_owned(),
            base_currency: self.config.base_currency.clone(),
            base_amount_minor: e.fx_snapshot.base_amount_minor,
            fx_rate_value: is_foreign.then(|| e.fx_snapshot.rate.to_string()),
            fx_is_estimate: is_foreign && e.fx_snapshot.source == FxSource::CachedEstimate,
            impact_type: if net >= 0 {
                Impact::Credit
            } else {
                Impact::Debt
            },
            impact_minor: net.abs(),
            unsynced: self.pending.contains(&e.expense_id),
            concurrent_edit_flagged: e.concurrent_edit_flagged,
            shares,
            receipt: receipt.map(Into::into),
            note: None,
            scheduled_settlement_id: None,
        }
    }

    fn settlement(&self, id: Uuid, s: &Settlement) -> LedgerEntry {
        let (from, to) = (s.from.to_string(), s.to.to_string());
        let payer_name = self.short_name(&from);
        let payee = if to == self.me {
            "you".to_owned()
        } else {
            self.short_name(&to)
        };
        LedgerEntry {
            id: id.to_string(),
            group_id: self.config.group_id.clone(),
            group_name: self.config.name.clone(),
            kind: EntryKind::Settlement,
            iso_date: iso(s.created_at),
            title: format!("{payer_name} paid {payee}"),
            payer_id: from,
            payer_name,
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
        }
    }
}

/// Builds the view of one group for the user `me`.
pub fn project(config: &GroupConfig, engine: &GroupSyncEngine, me: &str) -> GroupSnapshot {
    let state = engine.effective_state_cow();
    let net = state.net_balances();
    let debts = simplify_debts(&net);
    let committed = engine.committed.net_balances();
    let my_id = Uuid::parse_str(me).ok();
    let balance_of = |balances: &BTreeMap<Uuid, i64>, id: Option<Uuid>| {
        id.and_then(|id| balances.get(&id)).copied().unwrap_or(0)
    };
    let view = Projection {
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
                profile: m.clone(),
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
                summary: event_summary(&failed.event.kind).to_owned(),
                reason: failed.reason.clone(),
                iso_date: iso(failed.event.created_at),
            })
            .collect(),
        active_scheduled_count: config.active_scheduled_count,
    }
}
