use jgexpenses_domain::EventKind;
use serde::Deserialize;

/// Words the core puts into the workspace, in the language of the app that shows it.
/// `{payer}` and `{payee}` stand for names.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Labels {
    pub you: String,
    /// Someone who is no longer in the group.
    pub former_member: String,
    pub you_paid: String,
    pub paid_you: String,
    pub paid: String,
    pub expense_edit: String,
    pub expense_deletion: String,
    pub settlement: String,
    pub settlement_edit: String,
    pub settlement_deletion: String,
    pub receipt_scan: String,
    pub other_change: String,
}

impl Labels {
    /// Names a change, for lists of failed ones.
    pub(crate) fn change<'a>(&'a self, kind: &'a EventKind) -> &'a str {
        match kind {
            EventKind::ExpenseCreated { description, .. } => description,
            EventKind::ExpensePatched { .. } => &self.expense_edit,
            EventKind::ExpenseDeleted { .. } => &self.expense_deletion,
            EventKind::SettlementRecorded { .. } => &self.settlement,
            EventKind::SettlementPatched { .. } => &self.settlement_edit,
            EventKind::SettlementDeleted { .. } => &self.settlement_deletion,
            EventKind::ReceiptParsed { .. } => &self.receipt_scan,
            EventKind::MemberJoined { .. } | EventKind::MemberLeft { .. } => &self.other_change,
        }
    }
}

#[cfg(test)]
impl Labels {
    pub(crate) fn english() -> Self {
        let text = str::to_owned;
        Self {
            you: text("You"),
            former_member: text("Member"),
            you_paid: text("You paid {payee}"),
            paid_you: text("{payer} paid you"),
            paid: text("{payer} paid {payee}"),
            expense_edit: text("Expense edit"),
            expense_deletion: text("Expense deletion"),
            settlement: text("Settlement"),
            settlement_edit: text("Settlement edit"),
            settlement_deletion: text("Settlement deletion"),
            receipt_scan: text("Receipt scan"),
            other_change: text("Other change"),
        }
    }
}
