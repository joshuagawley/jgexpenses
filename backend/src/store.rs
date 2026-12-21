use chrono::{DateTime, NaiveDate, Utc};
use jgexpenses_domain::{Currency, RecurrenceFrequency, ScheduledSettlementStatus};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, utoipa::ToSchema)]
pub struct MemberSummary {
    pub user_id: Uuid,
    pub display_name: String,
    pub email: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, utoipa::ToSchema)]
pub struct GroupSummary {
    pub group_id: Uuid,
    pub name: String,
    #[schema(value_type = String, example = "GBP")]
    pub base_currency: Currency,
    pub current_seq: i64,
    pub members: Vec<MemberSummary>,
    #[serde(default)]
    pub active_scheduled_settlement_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, utoipa::ToSchema)]
pub struct ScheduledSettlement {
    pub id: Uuid,
    pub group_id: Uuid,
    pub from_user: Uuid,
    pub to_user: Uuid,
    pub base_amount_minor: i64,
    pub note: Option<String>,
    pub frequency: RecurrenceFrequency,
    pub start_date: NaiveDate,
    pub end_date: Option<NaiveDate>,
    pub next_run_date: Option<NaiveDate>,
    pub status: ScheduledSettlementStatus,
    pub created_by: Uuid,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, utoipa::ToSchema)]
pub struct GroupInvite {
    pub code: String,
    pub group_id: Uuid,
    pub expires_at: DateTime<Utc>,
    #[serde(default)]
    pub use_count: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, utoipa::ToSchema)]
pub struct BankInboxItem {
    pub id: Uuid,
    pub iso_date: DateTime<Utc>,
    pub merchant: String,
    pub bank: String,
    pub amount_minor: i64,
    #[schema(value_type = String, example = "GBP")]
    pub currency: Currency,
}

/// Dev fixture IDs shared across backend dev seeding and tests.
pub mod dev_seed {
    use chrono::{DateTime, Utc};
    use jgexpenses_domain::Currency;
    use uuid::Uuid;

    use super::{BankInboxItem, MemberSummary};

    pub const USER_JOSHUA: &str = "0193b8a0-0000-7000-8000-000000000010";
    pub const USER_NICHOLAS: &str = "0193b8a0-0000-7000-8000-000000000020";
    pub const USER_MEGAN: &str = "0193b8a0-0000-7000-8000-000000000030";
    pub const USER_ROWAN: &str = "0193b8a0-0000-7000-8000-000000000040";
    pub const USER_DOM: &str = "0193b8a0-0000-7000-8000-000000000050";
    pub const USER_SPLODGE: &str = "0193b8a0-0000-7000-8000-000000000060";

    pub const GROUP_TWINS: &str = "0193b8a0-0000-7000-8000-000000000001";
    pub const GROUP_MEGAN_JOSH: &str = "0193b8a0-0000-7000-8000-000000000002";
    pub const GROUP_COAKHEADS: &str = "0193b8a0-0000-7000-8000-000000000003";

    pub const BANK_TX_1: &str = "0193b8a0-0000-7000-8000-00000000b001";
    pub const BANK_TX_2: &str = "0193b8a0-0000-7000-8000-00000000b002";
    pub const BANK_TX_3: &str = "0193b8a0-0000-7000-8000-00000000b003";

    const USER_JOSHUA_UUID: Uuid = Uuid::from_u128(0x0193_b8a0_0000_7000_8000_0000_0000_0010);
    const USER_NICHOLAS_UUID: Uuid = Uuid::from_u128(0x0193_b8a0_0000_7000_8000_0000_0000_0020);
    const USER_MEGAN_UUID: Uuid = Uuid::from_u128(0x0193_b8a0_0000_7000_8000_0000_0000_0030);
    const USER_ROWAN_UUID: Uuid = Uuid::from_u128(0x0193_b8a0_0000_7000_8000_0000_0000_0040);
    const USER_DOM_UUID: Uuid = Uuid::from_u128(0x0193_b8a0_0000_7000_8000_0000_0000_0050);
    const USER_SPLODGE_UUID: Uuid = Uuid::from_u128(0x0193_b8a0_0000_7000_8000_0000_0000_0060);

    const GROUP_TWINS_UUID: Uuid = Uuid::from_u128(0x0193_b8a0_0000_7000_8000_0000_0000_0001);
    const GROUP_MEGAN_JOSH_UUID: Uuid = Uuid::from_u128(0x0193_b8a0_0000_7000_8000_0000_0000_0002);
    const GROUP_COAKHEADS_UUID: Uuid = Uuid::from_u128(0x0193_b8a0_0000_7000_8000_0000_0000_0003);

    const BANK_TX_1_UUID: Uuid = Uuid::from_u128(0x0193_b8a0_0000_7000_8000_0000_0000_b001);
    const BANK_TX_2_UUID: Uuid = Uuid::from_u128(0x0193_b8a0_0000_7000_8000_0000_0000_b002);
    const BANK_TX_3_UUID: Uuid = Uuid::from_u128(0x0193_b8a0_0000_7000_8000_0000_0000_b003);

    pub fn users() -> Vec<MemberSummary> {
        vec![
            MemberSummary {
                user_id: USER_JOSHUA_UUID,
                display_name: "Joshua Gawley".into(),
                email: "self@joshuagawley.com".into(),
            },
            MemberSummary {
                user_id: USER_NICHOLAS_UUID,
                display_name: "Nicholas Gawley".into(),
                email: "nicholas@example.com".into(),
            },
            MemberSummary {
                user_id: USER_MEGAN_UUID,
                display_name: "Megan S".into(),
                email: "megan@example.com".into(),
            },
            MemberSummary {
                user_id: USER_ROWAN_UUID,
                display_name: "Rowan Browning".into(),
                email: "rowan@example.com".into(),
            },
            MemberSummary {
                user_id: USER_DOM_UUID,
                display_name: "Dom K".into(),
                email: "dom@example.com".into(),
            },
            MemberSummary {
                user_id: USER_SPLODGE_UUID,
                display_name: "Splodge".into(),
                email: "splodge@example.com".into(),
            },
        ]
    }

    pub fn groups() -> Vec<(Uuid, &'static str, Currency, Vec<&'static str>)> {
        vec![
            (
                GROUP_TWINS_UUID,
                "Twins",
                Currency::GBP,
                vec![USER_JOSHUA, USER_NICHOLAS],
            ),
            (
                GROUP_MEGAN_JOSH_UUID,
                "Megan & Josh",
                Currency::GBP,
                vec![USER_JOSHUA, USER_MEGAN],
            ),
            (
                GROUP_COAKHEADS_UUID,
                "Coakheads",
                Currency::GBP,
                vec![USER_JOSHUA, USER_ROWAN, USER_DOM, USER_SPLODGE],
            ),
        ]
    }

    pub fn bank_inbox() -> Vec<(Uuid, BankInboxItem)> {
        let owner = USER_JOSHUA_UUID;
        let dt = |iso: &str| {
            DateTime::parse_from_rfc3339(iso).map_or_else(|_| Utc::now(), |d| d.with_timezone(&Utc))
        };
        vec![
            (
                owner,
                BankInboxItem {
                    id: BANK_TX_1_UUID,
                    iso_date: dt("2026-12-14T11:30:00Z"),
                    merchant: "Sainsbury's Local".into(),
                    bank: "Monzo".into(),
                    amount_minor: 1640,
                    currency: Currency::GBP,
                },
            ),
            (
                owner,
                BankInboxItem {
                    id: BANK_TX_2_UUID,
                    iso_date: dt("2026-12-13T09:15:00Z"),
                    merchant: "TfL Travel Charge".into(),
                    bank: "Monzo".into(),
                    amount_minor: 560,
                    currency: Currency::GBP,
                },
            ),
            (
                owner,
                BankInboxItem {
                    id: BANK_TX_3_UUID,
                    iso_date: dt("2026-12-11T19:45:00Z"),
                    merchant: "Dishoom King's Cross".into(),
                    bank: "Monzo".into(),
                    amount_minor: 6850,
                    currency: Currency::GBP,
                },
            ),
        ]
    }
}

pub(crate) fn generate_invite_code() -> String {
    format!("jg-{}", Uuid::new_v4().simple())
}

#[cfg(test)]
mod tests {
    use uuid::Uuid;

    use super::{dev_seed, generate_invite_code};

    #[test]
    fn generate_invite_code_uses_full_uuid_v4_entropy() {
        let first = generate_invite_code();
        let second = generate_invite_code();

        assert!(first.starts_with("jg-"));
        assert_eq!(first.len(), 35);
        assert!(second.starts_with("jg-"));
        assert_eq!(second.len(), 35);
        assert_ne!(first, second);
    }

    #[test]
    fn dev_seed_uuid_constants_match_string_exports() {
        let user_strs = [
            dev_seed::USER_JOSHUA,
            dev_seed::USER_NICHOLAS,
            dev_seed::USER_MEGAN,
            dev_seed::USER_ROWAN,
            dev_seed::USER_DOM,
            dev_seed::USER_SPLODGE,
        ];
        for (user, raw) in dev_seed::users().into_iter().zip(user_strs) {
            assert_eq!(user.user_id, Uuid::parse_str(raw).unwrap());
        }

        let group_strs = [
            dev_seed::GROUP_TWINS,
            dev_seed::GROUP_MEGAN_JOSH,
            dev_seed::GROUP_COAKHEADS,
        ];
        for ((group_id, _, _, _), raw) in dev_seed::groups().into_iter().zip(group_strs) {
            assert_eq!(group_id, Uuid::parse_str(raw).unwrap());
        }

        let tx_strs = [
            dev_seed::BANK_TX_1,
            dev_seed::BANK_TX_2,
            dev_seed::BANK_TX_3,
        ];
        for ((_, item), raw) in dev_seed::bank_inbox().into_iter().zip(tx_strs) {
            assert_eq!(item.id, Uuid::parse_str(raw).unwrap());
        }
    }
}
