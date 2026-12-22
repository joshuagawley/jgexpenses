use serde_json::{Value, json};

use super::*;

const GROUP: &str = "00000000-0000-0000-0000-0000000000aa";
const ALICE: &str = "00000000-0000-0000-0000-000000000001";
const BOB: &str = "00000000-0000-0000-0000-000000000002";
const BANK_TX: &str = "00000000-0000-0000-0000-0000000000bb";
const RECEIPT: &str = "00000000-0000-0000-0000-0000000000cc";

fn client() -> MobileGroupClient {
    MobileGroupClient::new(GROUP.into(), "GBP".into()).unwrap()
}

fn parse(json: &str) -> Value {
    serde_json::from_str(json).unwrap()
}

fn snapshot(client: &MobileGroupClient) -> Value {
    parse(&client.snapshot_json().unwrap())
}

/// The only key of a snapshot map such as `expenses` or `settlements`.
fn only_id(map: &Value) -> String {
    let map = map.as_object().unwrap();
    assert_eq!(map.len(), 1);
    map.keys().next().unwrap().clone()
}

fn record_dinner(client: &MobileGroupClient) -> Value {
    let input = json!({
        "paid_by": ALICE,
        "description": "Dinner",
        "amount_minor": 1000,
        "currency_code": "EUR",
        "split": {
            "mode": "weighted",
            "weights": [{"user_id": ALICE, "weight": 1}, {"user_id": BOB, "weight": 3}],
        },
        "occurred_on": "2026-03-01",
        "day_rate": {"rate_date": "2026-03-01", "from": "EUR", "to": "GBP", "rate": "0.80"},
        "bank_tx_id": BANK_TX,
    });
    parse(
        &client
            .record_expense_json(ALICE.into(), input.to_string())
            .unwrap(),
    )
}

#[test]
fn expense_uses_day_rate_and_custom_split_and_survives_a_restart() {
    let client = client();
    record_dinner(&client);

    let view = snapshot(&client);
    assert_eq!(view["net_balances"], json!({ALICE: 600, BOB: -600}));
    let expense = &view["expenses"][only_id(&view["expenses"])];
    assert_eq!(expense["occurred_on"], "2026-03-01");
    assert_eq!(client.pending_bank_tx_ids().unwrap(), [BANK_TX]);

    let saved = client.to_snapshot_json().unwrap();
    let restored = MobileGroupClient::from_snapshot_json(saved).unwrap();
    assert_eq!(snapshot(&restored), view);
    assert_eq!(restored.pending_bank_tx_ids().unwrap(), [BANK_TX]);
    assert_eq!(
        restored.build_sync_request_json().unwrap(),
        client.build_sync_request_json().unwrap()
    );
}

#[test]
fn expense_can_be_updated_and_deleted() {
    let client = client();
    record_dinner(&client);
    let id = only_id(&snapshot(&client)["expenses"]);

    let half_amount = json!({"expense_id": id, "amount_minor": 2000}).to_string();
    let err = client
        .update_expense_json(ALICE.into(), half_amount)
        .unwrap_err();
    assert_eq!(
        err.to_string(),
        "amount_minor and currency_code must both be provided when updating amount"
    );
    assert_eq!(client.pending_count().unwrap(), 1);

    let update = json!({
        "expense_id": id,
        "description": "Late dinner",
        "amount_minor": 2000,
        "currency_code": "EUR",
        "split": {
            "mode": "weighted",
            "weights": [{"user_id": ALICE, "weight": 1}, {"user_id": BOB, "weight": 3}],
        },
    });
    client
        .update_expense_json(BOB.into(), update.to_string())
        .unwrap();
    let view = snapshot(&client);
    assert_eq!(view["expenses"][&id]["description"], "Late dinner");
    assert_eq!(view["net_balances"], json!({ALICE: 1200, BOB: -1200}));

    client.delete_expense(ALICE.into(), id).unwrap();
    assert_eq!(snapshot(&client)["expenses"], json!({}));
}

#[test]
fn settlement_can_be_recorded_corrected_and_deleted() {
    let client = client();
    client
        .record_settlement(BOB.into(), BOB.into(), ALICE.into(), 500)
        .unwrap();
    let id = only_id(&snapshot(&client)["settlements"]);

    client
        .update_settlement(BOB.into(), id.clone(), 700)
        .unwrap();
    assert_eq!(
        snapshot(&client)["settlements"][&id]["amount_minor"],
        json!(700)
    );

    client.delete_settlement(BOB.into(), id).unwrap();
    assert_eq!(snapshot(&client)["settlements"], json!({}));
}

#[test]
fn receipt_split_replaces_expense_shares() {
    let client = client();
    client
        .record_equal_expense(
            ALICE.into(),
            ALICE.into(),
            "Groceries".into(),
            1000,
            "GBP".into(),
            vec![ALICE.into(), BOB.into()],
        )
        .unwrap();
    let id = only_id(&snapshot(&client)["expenses"]);
    let mut receipt = json!({
        "items": [
            {"name": "Bread", "total_minor": 300, "assigned_to": [ALICE]},
            {"name": "Wine", "total_minor": 700, "assigned_to": [BOB]},
        ],
        "tax_minor": 0,
        "tip_minor": 0,
        "discount_minor": 0,
        "paid_by": ALICE,
    });

    let preview = parse(&preview_receipt_split_json(receipt.to_string()).unwrap());
    assert_eq!(
        preview,
        json!([
            {"user_id": ALICE, "amount_minor": 300},
            {"user_id": BOB, "amount_minor": 700},
        ])
    );

    receipt["expense_id"] = json!(id);
    receipt["receipt_id"] = json!(RECEIPT);
    receipt["merchant"] = json!("Corner shop");
    client
        .apply_receipt_split_json(ALICE.into(), receipt.to_string())
        .unwrap();
    let view = snapshot(&client);
    assert_eq!(view["net_balances"], json!({ALICE: 700, BOB: -700}));
    assert_eq!(view["receipts"].as_object().unwrap().len(), 1);
}

#[test]
fn sync_advances_last_seq_and_a_rejected_command_can_be_dismissed() {
    let client = client();
    let event_id = record_dinner(&client)["event_id"].clone();
    let response = json!({
        "group_id": GROUP,
        "new_seq": 4,
        "events": [],
        "fx_rates": [],
        "results": [{"status": "rejected", "event_id": event_id, "reason": "not a member"}],
        "has_more": false,
    });
    client
        .apply_sync_response_json(response.to_string())
        .unwrap();

    assert_eq!(client.last_seq().unwrap(), 4);
    let failed = &snapshot(&client)["failed_commands"][0];
    assert_eq!(failed["summary"], "Dinner");
    assert_eq!(failed["reason"], "not a member");

    let event_id = event_id.as_str().unwrap().to_owned();
    assert!(client.dismiss_failed(event_id.clone()).unwrap());
    assert!(!client.dismiss_failed(event_id).unwrap());
    assert_eq!(client.failed_count().unwrap(), 0);
}

#[test]
fn splitwise_export_is_previewed_then_imported() {
    let client = client();
    let joined: Vec<Value> = [ALICE, BOB]
        .iter()
        .zip(1..)
        .map(|(user, seq)| {
            json!({
                "event_id": Uuid::now_v7(),
                "group_id": GROUP,
                "seq": seq,
                "actor_id": user,
                "created_at": Utc::now(),
                "kind": {"type": "member_joined", "user_id": user},
            })
        })
        .collect();
    let response = json!({
        "group_id": GROUP,
        "new_seq": 2,
        "events": joined,
        "fx_rates": [],
        "results": [],
        "has_more": false,
    });
    client
        .apply_sync_response_json(response.to_string())
        .unwrap();
    let csv = "Date,Description,Category,Cost,Currency,A,B\n\
        2026-01-02,Taxi,General,30.00,GBP,15.00,-15.00\n";

    let preview = parse(&client.preview_splitwise_json(csv.into()).unwrap());
    assert_eq!(preview["members"], json!(["A", "B"]));
    assert_eq!(preview["expenses"], 1);
    assert_eq!(client.pending_count().unwrap(), 0);

    let input = json!({"csv": csv, "member_ids": [ALICE, BOB]}).to_string();
    let summary = parse(&client.import_splitwise_json(ALICE.into(), input).unwrap());
    assert_eq!(summary["expenses"], 1);
    assert_eq!(
        snapshot(&client)["net_balances"],
        json!({ALICE: 1500, BOB: -1500})
    );
}

#[test]
fn fx_rates_are_cached_and_previews_match_the_web_helpers() {
    let client = client();
    let rate = json!({"rate_date": "2026-03-01", "from": "EUR", "to": "GBP", "rate": "0.855"});
    client.upsert_fx_rate_json(rate.to_string()).unwrap();
    assert_eq!(snapshot(&client)["fx_rates"], json!({"EUR": "0.855"}));

    assert_eq!(currency_exponent("JPY".into()).unwrap(), 0);
    assert_eq!(
        preview_fx_conversion(1000, "EUR".into(), "GBP".into(), "0.855".into()).unwrap(),
        855
    );
    let err = preview_fx_conversion(1000, "EUR".into(), "GBP".into(), "x".into()).unwrap_err();
    assert_eq!(err.to_string(), "invalid exchange rate");

    let weights = json!([{"user_id": ALICE, "weight": 1}, {"user_id": BOB, "weight": 1}]);
    let shares = preview_weighted_split_json(101, weights.to_string(), Some(ALICE.into())).unwrap();
    assert_eq!(
        parse(&shares),
        json!([
            {"user_id": ALICE, "amount_minor": 51},
            {"user_id": BOB, "amount_minor": 50},
        ])
    );
}
