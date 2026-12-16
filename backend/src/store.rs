use chrono::{DateTime, Utc};
use jgexpenses_domain::Currency;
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
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, utoipa::ToSchema)]
pub struct GroupInvite {
    pub code: String,
    pub group_id: Uuid,
    pub expires_at: DateTime<Utc>,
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

    fn parse_uuid(raw: &str) -> Uuid {
        Uuid::parse_str(raw).unwrap_or_else(|_| Uuid::nil())
    }

    pub fn users() -> Vec<MemberSummary> {
        vec![
            MemberSummary {
                user_id: parse_uuid(USER_JOSHUA),
                display_name: "Joshua Gawley".into(),
                email: "self@joshuagawley.com".into(),
            },
            MemberSummary {
                user_id: parse_uuid(USER_NICHOLAS),
                display_name: "Nicholas Gawley".into(),
                email: "nicholas@example.com".into(),
            },
            MemberSummary {
                user_id: parse_uuid(USER_MEGAN),
                display_name: "Megan S".into(),
                email: "megan@example.com".into(),
            },
            MemberSummary {
                user_id: parse_uuid(USER_ROWAN),
                display_name: "Rowan Browning".into(),
                email: "rowan@example.com".into(),
            },
            MemberSummary {
                user_id: parse_uuid(USER_DOM),
                display_name: "Dom K".into(),
                email: "dom@example.com".into(),
            },
            MemberSummary {
                user_id: parse_uuid(USER_SPLODGE),
                display_name: "Splodge".into(),
                email: "splodge@example.com".into(),
            },
        ]
    }

    pub fn groups() -> Vec<(Uuid, &'static str, Currency, Vec<&'static str>)> {
        vec![
            (
                parse_uuid(GROUP_TWINS),
                "Twins",
                Currency::GBP,
                vec![USER_JOSHUA, USER_NICHOLAS],
            ),
            (
                parse_uuid(GROUP_MEGAN_JOSH),
                "Megan & Josh",
                Currency::GBP,
                vec![USER_JOSHUA, USER_MEGAN],
            ),
            (
                parse_uuid(GROUP_COAKHEADS),
                "Coakheads",
                Currency::GBP,
                vec![USER_JOSHUA, USER_ROWAN, USER_DOM, USER_SPLODGE],
            ),
        ]
    }

    pub fn bank_inbox() -> Vec<(Uuid, BankInboxItem)> {
        let owner = parse_uuid(USER_JOSHUA);
        let dt = |iso: &str| {
            DateTime::parse_from_rfc3339(iso).map_or_else(|_| Utc::now(), |d| d.with_timezone(&Utc))
        };
        vec![
            (
                owner,
                BankInboxItem {
                    id: parse_uuid(BANK_TX_1),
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
                    id: parse_uuid(BANK_TX_2),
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
                    id: parse_uuid(BANK_TX_3),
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
    use super::generate_invite_code;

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
}
