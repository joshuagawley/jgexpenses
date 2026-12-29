use serde_json::{Value, json};

use super::*;

const ALICE: &str = "00000000-0000-0000-0000-000000000001";
const BOB: &str = "00000000-0000-0000-0000-000000000002";

fn parse(json: &str) -> Value {
    serde_json::from_str(json).unwrap()
}

#[test]
fn receipt_split_preview_follows_item_assignments() {
    let receipt = json!({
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
}

#[test]
fn previews_match_the_web_helpers() {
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
