//! Searching and filtering the ledger entries a client is showing.
//!
//! This only picks entries out of a list. Balances come from the workspace, so they always
//! cover the whole ledger.

use serde::Deserialize;

use crate::error::AppError;
use crate::workspace::EntryKind;

/// What to look for. An entry must meet every condition that is set.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct LedgerFilter {
    /// Words that must all appear in the description, merchant or payment note, in any case.
    text: String,
    /// Someone who paid, was paid, or has a share.
    member_id: Option<String>,
    /// First and last day to include, as `YYYY-MM-DD`. These sort as text.
    from: Option<String>,
    to: Option<String>,
    kind: Option<EntryKind>,
    /// The currency an entry was recorded in, not the one it was converted to.
    currency: Option<String>,
}

/// The parts of a [`LedgerEntry`](crate::workspace::LedgerEntry) that filters look at.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: String,
    kind: EntryKind,
    iso_date: String,
    title: String,
    payer_id: String,
    #[serde(default)]
    payee_id: Option<String>,
    currency: String,
    shares: Vec<Share>,
    #[serde(default)]
    receipt: Option<Receipt>,
    #[serde(default)]
    note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Share {
    user_id: String,
}

#[derive(Debug, Deserialize)]
struct Receipt {
    #[serde(default)]
    merchant: Option<String>,
}

impl Entry {
    fn involves(&self, member_id: &str) -> bool {
        self.payer_id == member_id
            || self.payee_id.as_deref() == Some(member_id)
            || self.shares.iter().any(|s| s.user_id == member_id)
    }

    /// The day clients show for this entry.
    fn day(&self) -> &str {
        self.iso_date.get(..10).unwrap_or(&self.iso_date)
    }

    fn searchable_text(&self) -> String {
        let merchant = self.receipt.as_ref().and_then(|r| r.merchant.as_deref());
        [Some(self.title.as_str()), merchant, self.note.as_deref()]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join("\n")
            .to_lowercase()
    }
}

impl LedgerFilter {
    /// `words` are those of `self.text`, in lower case.
    fn matches(&self, words: &[&str], entry: &Entry) -> bool {
        self.kind.is_none_or(|kind| entry.kind == kind)
            && self.currency.as_ref().is_none_or(|c| entry.currency == *c)
            && self.from.as_deref().is_none_or(|from| entry.day() >= from)
            && self.to.as_deref().is_none_or(|to| entry.day() <= to)
            && self.member_id.as_ref().is_none_or(|id| entry.involves(id))
            && (words.is_empty() || {
                let text = entry.searchable_text();
                words.iter().all(|word| text.contains(word))
            })
    }
}

/// Returns the ids of the entries that match, in the order given.
///
/// `entries` is a JSON array of the workspace's ledger entries, and `filter` is
/// `{text?, memberId?, from?, to?, kind?, currency?}`.
pub fn filter_ledger(entries: &str, filter: &str) -> Result<Vec<String>, AppError> {
    let entries: Vec<Entry> = serde_json::from_str(entries)?;
    let filter: LedgerFilter = serde_json::from_str(filter)?;
    let text = filter.text.to_lowercase();
    let words: Vec<&str> = text.split_whitespace().collect();
    Ok(entries
        .into_iter()
        .filter(|entry| filter.matches(&words, entry))
        .map(|entry| entry.id)
        .collect())
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    const NONE: [&str; 0] = [];

    fn expense(id: &str, day: &str, title: &str, currency: &str, people: [&str; 2]) -> Value {
        json!({
            "id": id,
            "kind": "expense",
            "isoDate": format!("{day}T23:30:00Z"),
            "title": title,
            "payerId": people[0],
            "currency": currency,
            "shares": people.map(|id| json!({"userId": id, "name": id, "amountMinor": 1})),
            "receipt": null,
            "note": null,
        })
    }

    /// Newest first, as clients hold them.
    fn ledger() -> Value {
        let mut shop = expense("shop", "2026-12-10", "Groceries", "EUR", ["me", "bob"]);
        shop["receipt"] = json!({"merchant": "Pingo Doce", "items": []});
        json!([
            {
                "id": "rent",
                "kind": "settlement",
                "isoDate": "2026-12-20T09:00:00Z",
                "title": "Cat paid you",
                "payerId": "cat",
                "payeeId": "me",
                "currency": "EUR",
                "shares": [],
                "receipt": null,
                "note": "December rent",
            },
            expense("coffee", "2026-12-13", "Airport COFFEE", "USD", ["bob", "me"]),
            shop,
            expense("taxi", "2026-11-30", "Taxi to airport", "EUR", ["cat", "bob"]),
        ])
    }

    #[allow(clippy::needless_pass_by_value)]
    fn found(filter: Value) -> Vec<String> {
        filter_ledger(&ledger().to_string(), &filter.to_string()).unwrap()
    }

    #[test]
    fn an_empty_filter_keeps_everything_in_order() {
        let all = ["rent", "coffee", "shop", "taxi"];
        assert_eq!(found(json!({})), all);
        assert_eq!(found(json!({"text": "  ", "memberId": null})), all);
    }

    #[test]
    fn searches_descriptions_merchants_and_notes_in_any_case() {
        assert_eq!(found(json!({"text": "coffee"})), ["coffee"]);
        assert_eq!(found(json!({"text": "PINGO"})), ["shop"]);
        assert_eq!(found(json!({"text": "rent"})), ["rent"]);
        assert_eq!(found(json!({"text": "cat paid"})), ["rent"]);
        assert_eq!(found(json!({"text": "sushi"})), NONE);
    }

    #[test]
    fn every_word_must_appear_in_any_order() {
        assert_eq!(found(json!({"text": "airport"})), ["coffee", "taxi"]);
        assert_eq!(found(json!({"text": " airport  taxi "})), ["taxi"]);
        assert_eq!(found(json!({"text": "doce groceries"})), ["shop"]);
        assert_eq!(found(json!({"text": "coffee taxi"})), NONE);
    }

    #[test]
    fn a_member_is_whoever_paid_was_paid_or_has_a_share() {
        assert_eq!(found(json!({"memberId": "me"})), ["rent", "coffee", "shop"]);
        assert_eq!(
            found(json!({"memberId": "bob"})),
            ["coffee", "shop", "taxi"]
        );
        assert_eq!(found(json!({"memberId": "cat"})), ["rent", "taxi"]);
        assert_eq!(found(json!({"memberId": "dan"})), NONE);
    }

    #[test]
    fn both_ends_of_a_date_range_are_included() {
        assert_eq!(found(json!({"from": "2026-12-13"})), ["rent", "coffee"]);
        assert_eq!(found(json!({"to": "2026-12-10"})), ["shop", "taxi"]);
        assert_eq!(
            found(json!({"from": "2026-12-10", "to": "2026-12-13"})),
            ["coffee", "shop"]
        );
        assert_eq!(
            found(json!({"from": "2026-12-13", "to": "2026-12-10"})),
            NONE
        );
    }

    #[test]
    fn filters_by_kind_and_currency() {
        assert_eq!(found(json!({"kind": "settlement"})), ["rent"]);
        assert_eq!(
            found(json!({"kind": "expense"})),
            ["coffee", "shop", "taxi"]
        );
        assert_eq!(found(json!({"currency": "USD"})), ["coffee"]);
        assert_eq!(found(json!({"currency": "EUR"})), ["rent", "shop", "taxi"]);
    }

    #[test]
    fn conditions_combine() {
        assert_eq!(
            found(json!({"text": "airport", "currency": "EUR"})),
            ["taxi"]
        );
        assert_eq!(
            found(json!({"memberId": "me", "kind": "expense", "currency": "EUR"})),
            ["shop"]
        );
        let everything = json!({
            "text": "airport",
            "memberId": "me",
            "from": "2026-12-01",
            "to": "2026-12-31",
            "kind": "expense",
            "currency": "USD",
        });
        assert_eq!(found(everything.clone()), ["coffee"]);
        for (key, miss) in [
            ("text", "groceries"),
            ("memberId", "cat"),
            ("from", "2026-12-14"),
            ("to", "2026-12-12"),
            ("kind", "settlement"),
            ("currency", "EUR"),
        ] {
            let mut filter = everything.clone();
            filter[key] = miss.into();
            assert!(found(filter).is_empty(), "{key} was ignored");
        }
    }

    #[test]
    fn refuses_malformed_input() {
        assert!(filter_ledger("[{}]", "{}").is_err());
        assert!(filter_ledger("[]", r#"{"kind": "gift"}"#).is_err());
    }
}
