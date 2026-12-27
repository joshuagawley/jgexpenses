//! Imports a Splitwise group export (CSV) into a group's offline outbox.
//!
//! Each member column holds that person's net effect for the row: positive means they paid
//! more than their share. Rows with category `Payment` are settlements between two members.

use std::collections::HashSet;
use std::str::FromStr;

use chrono::{DateTime, NaiveDate, Utc};
use jgexpenses_domain::csv::{UnterminatedQuote, parse_rfc4180};
use jgexpenses_domain::{
    Currency, Decimal, GroupState, Money, Problem, SplitShare, parse_currency,
};
use serde::Serialize;
use uuid::Uuid;

use crate::{GroupSyncEngine, SplitSpec, SyncError};

const HEADER: [&str; 5] = ["Date", "Description", "Category", "Cost", "Currency"];
const TOTAL_ROW: &str = "Total balance";
const PAYMENT_CATEGORY: &str = "Payment";

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SplitwiseError {
    #[error(transparent)]
    Csv(#[from] UnterminatedQuote),
    #[error("this is not a Splitwise group export")]
    NotSplitwise,
    #[error("{row}: {problem}")]
    Row { row: String, problem: RowProblem },
    #[error("the rows add up to different balances from the export's \"Total balance\" row")]
    TotalMismatch,
    #[error("{row}: only {base} rows can be imported into this group, not {currency}")]
    ForeignCurrency {
        row: String,
        currency: String,
        base: String,
    },
    #[error("choose a different group member for each Splitwise name")]
    BadMemberMapping,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RowProblem {
    #[error("expected {expected} columns, found {found}")]
    ColumnCount { expected: usize, found: usize },
    #[error("unreadable date {0:?}")]
    Date(String),
    #[error("unreadable amount {0:?}")]
    Amount(String),
    #[error("unknown currency {0:?}")]
    Currency(String),
    #[error("member amounts do not add up to zero")]
    Unbalanced,
    #[error("more than one person paid, which this app cannot record")]
    SeveralPayers,
    #[error("a payment must be from one person to one other")]
    Payment,
    #[error("a share is larger than the cost")]
    Share,
}

impl SplitwiseError {
    /// What to tell the user.
    #[must_use]
    pub fn problem(&self) -> Problem {
        match self {
            Self::Csv(_) => Problem::UnreadableCsv,
            Self::NotSplitwise => Problem::NotSplitwise,
            Self::TotalMismatch => Problem::SplitwiseTotals,
            Self::BadMemberMapping => Problem::SplitwiseMembers,
            Self::ForeignCurrency {
                row,
                currency,
                base,
            } => Problem::SplitwiseRowCurrency {
                row: row.clone(),
                base: base.clone(),
                currency: currency.clone(),
            },
            Self::Row { row, problem } => {
                let row = row.clone();
                let count = |n: &usize| u32::try_from(*n).unwrap_or(u32::MAX);
                match problem {
                    RowProblem::ColumnCount { expected, found } => Problem::SplitwiseRowColumns {
                        row,
                        expected: count(expected),
                        found: count(found),
                    },
                    RowProblem::Date(value)
                    | RowProblem::Amount(value)
                    | RowProblem::Currency(value) => Problem::SplitwiseRowValue {
                        row,
                        value: value.clone(),
                    },
                    RowProblem::Unbalanced => Problem::SplitwiseRowUnbalanced { row },
                    RowProblem::SeveralPayers => Problem::SplitwiseRowPayers { row },
                    RowProblem::Payment => Problem::SplitwiseRowPayment { row },
                    RowProblem::Share => Problem::SplitwiseRowShare { row },
                }
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SplitwiseRowKind {
    /// `payer` and the indexes of `shares_minor` are member columns.
    Expense {
        payer: usize,
        cost_minor: i64,
        shares_minor: Vec<i64>,
    },
    Payment {
        from: usize,
        to: usize,
        amount_minor: i64,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SplitwiseRow {
    pub date: NaiveDate,
    pub description: String,
    pub currency: Currency,
    pub kind: SplitwiseRowKind,
}

impl SplitwiseRow {
    fn label(&self) -> String {
        format!("{} \"{}\"", self.date, self.description)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SplitwiseExport {
    /// Splitwise display names, one per member column.
    pub members: Vec<String>,
    pub rows: Vec<SplitwiseRow>,
    /// Rows that changed nobody's balance, such as someone paying only for themselves.
    pub no_effect: usize,
    /// Each member's net balance across all rows, in minor units.
    pub net_minor: Vec<i64>,
}

/// What an import would do, for showing before the user confirms.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SplitwisePreview {
    pub members: Vec<String>,
    pub net_minor: Vec<i64>,
    pub expenses: usize,
    pub settlements: usize,
    pub no_effect: usize,
    pub already_recorded: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct SplitwiseImportSummary {
    pub expenses: usize,
    pub settlements: usize,
    pub already_recorded: usize,
}

pub fn parse_splitwise_csv(input: &str) -> Result<SplitwiseExport, SplitwiseError> {
    let rows = parse_rfc4180(input.trim_start_matches('\u{feff}'))?;
    let (header, body) = rows.split_first().ok_or(SplitwiseError::NotSplitwise)?;
    if header.len() <= HEADER.len()
        || header
            .iter()
            .zip(HEADER)
            .any(|(cell, want)| cell.trim() != want)
    {
        return Err(SplitwiseError::NotSplitwise);
    }
    let members: Vec<String> = header[HEADER.len()..]
        .iter()
        .map(|m| m.trim().to_owned())
        .collect();

    let mut export = SplitwiseExport {
        net_minor: vec![0; members.len()],
        members,
        rows: Vec::new(),
        no_effect: 0,
    };
    let mut total: Option<Vec<i64>> = None;
    for cells in body {
        let line = parse_line(cells, header.len()).map_err(|problem| {
            let cell = |i: usize| cells.get(i).map_or("", |c| c.trim());
            SplitwiseError::Row {
                row: format!("{} \"{}\"", cell(0), cell(1)),
                problem,
            }
        })?;
        match line {
            Line::Total(nets) => total = Some(nets),
            Line::Entry { nets, row } => {
                for (sum, net) in export.net_minor.iter_mut().zip(&nets) {
                    *sum += net;
                }
                match row {
                    Some(row) => export.rows.push(row),
                    None => export.no_effect += 1,
                }
            }
        }
    }
    // Mixed currencies cannot be summed; importing them fails on currency instead.
    let one_currency = export
        .rows
        .windows(2)
        .all(|w| w[0].currency == w[1].currency);
    if one_currency && total.is_some_and(|t| t != export.net_minor) {
        return Err(SplitwiseError::TotalMismatch);
    }
    Ok(export)
}

enum Line {
    Total(Vec<i64>),
    /// `row` is `None` when the line changed nobody's balance.
    Entry {
        nets: Vec<i64>,
        row: Option<SplitwiseRow>,
    },
}

fn parse_line(cells: &[String], width: usize) -> Result<Line, RowProblem> {
    if cells.len() != width {
        return Err(RowProblem::ColumnCount {
            expected: width,
            found: cells.len(),
        });
    }
    let code = cells[4].trim();
    let currency = parse_currency(code).map_err(|_| RowProblem::Currency(code.to_owned()))?;
    let amount =
        |raw: &String| parse_minor(raw, currency).ok_or_else(|| RowProblem::Amount(raw.clone()));
    let nets = cells[HEADER.len()..]
        .iter()
        .map(amount)
        .collect::<Result<Vec<_>, _>>()?;
    let description = cells[1].trim();
    if description == TOTAL_ROW {
        return Ok(Line::Total(nets));
    }

    let date = NaiveDate::parse_from_str(cells[0].trim(), "%Y-%m-%d")
        .map_err(|_| RowProblem::Date(cells[0].clone()))?;
    let cost_minor = amount(&cells[3])?;
    if nets.iter().sum::<i64>() != 0 {
        return Err(RowProblem::Unbalanced);
    }
    if nets.iter().all(|&n| n == 0) {
        return Ok(Line::Entry { nets, row: None });
    }
    let kind = if cells[2].trim() == PAYMENT_CATEGORY {
        payment_kind(&nets).ok_or(RowProblem::Payment)?
    } else {
        expense_kind(cost_minor, &nets)?
    };
    let row = SplitwiseRow {
        date,
        description: description.to_owned(),
        currency,
        kind,
    };
    Ok(Line::Entry {
        nets,
        row: Some(row),
    })
}

fn parse_minor(raw: &str, currency: Currency) -> Option<i64> {
    let scale = 10_i64.checked_pow(u32::from(currency.exponent().unwrap_or(2)))?;
    let scaled = Decimal::from_str(raw.trim())
        .ok()?
        .checked_mul(Decimal::from(scale))?;
    // Amounts finer than the currency's minor unit are not Splitwise output.
    (scaled.fract().is_zero())
        .then(|| i64::try_from(scaled).ok())
        .flatten()
}

fn payment_kind(nets: &[i64]) -> Option<SplitwiseRowKind> {
    let mut nonzero = nets.iter().enumerate().filter(|&(_, &n)| n != 0);
    let (Some((a, &na)), Some((b, &nb)), None) = (nonzero.next(), nonzero.next(), nonzero.next())
    else {
        return None;
    };
    let ((from, amount_minor), to) = if na > 0 { ((a, na), b) } else { ((b, nb), a) };
    Some(SplitwiseRowKind::Payment {
        from,
        to,
        amount_minor,
    })
}

fn expense_kind(cost_minor: i64, nets: &[i64]) -> Result<SplitwiseRowKind, RowProblem> {
    let mut payers = nets.iter().enumerate().filter(|&(_, &n)| n > 0);
    let (Some((payer, _)), None) = (payers.next(), payers.next()) else {
        return Err(RowProblem::SeveralPayers);
    };
    // The payer paid the whole cost, so their share is the cost less what others owe them.
    let shares_minor: Vec<i64> = nets
        .iter()
        .enumerate()
        .map(|(i, &net)| if i == payer { cost_minor - net } else { -net })
        .collect();
    if shares_minor.iter().any(|&s| s < 0 || s > cost_minor) {
        return Err(RowProblem::Share);
    }
    Ok(SplitwiseRowKind::Expense {
        payer,
        cost_minor,
        shares_minor,
    })
}

/// Whether the group already has this row, so importing the same export twice adds nothing.
/// Payments match on day and amount alone, since matching on people needs the member mapping.
fn already_recorded(state: &GroupState, row: &SplitwiseRow) -> bool {
    match &row.kind {
        SplitwiseRowKind::Expense { cost_minor, .. } => {
            let amount = Money::new(*cost_minor, row.currency);
            state.expenses.values().any(|e| {
                !e.deleted
                    && e.occurred_on == row.date
                    && e.original_amount == amount
                    && e.description == row.description
            })
        }
        SplitwiseRowKind::Payment { amount_minor, .. } => state
            .settlements
            .values()
            .any(|s| s.created_at.date_naive() == row.date && s.amount_minor == *amount_minor),
    }
}

/// Settlements have no date of their own, so an imported one is recorded at noon UTC on its day.
fn settlement_time(date: NaiveDate) -> DateTime<Utc> {
    date.and_hms_opt(12, 0, 0).unwrap_or_default().and_utc()
}

impl GroupSyncEngine {
    pub fn preview_splitwise(
        &self,
        export: &SplitwiseExport,
    ) -> Result<SplitwisePreview, SplitwiseError> {
        let state = self.effective_state_cow();
        require_currency(export, state.base_currency)?;
        let mut preview = SplitwisePreview {
            members: export.members.clone(),
            net_minor: export.net_minor.clone(),
            expenses: 0,
            settlements: 0,
            no_effect: export.no_effect,
            already_recorded: 0,
        };
        for row in &export.rows {
            if already_recorded(&state, row) {
                preview.already_recorded += 1;
            } else if matches!(row.kind, SplitwiseRowKind::Payment { .. }) {
                preview.settlements += 1;
            } else {
                preview.expenses += 1;
            }
        }
        Ok(preview)
    }

    /// Records every row not already in the group, with `member_ids[i]` standing for the export's
    /// `i`th member column. Either every row is recorded or none is.
    pub fn import_splitwise(
        &mut self,
        actor_id: Uuid,
        export: &SplitwiseExport,
        member_ids: &[Uuid],
        now: DateTime<Utc>,
    ) -> Result<SplitwiseImportSummary, SyncError> {
        let state = self.effective_state();
        require_currency(export, state.base_currency)?;
        let distinct: HashSet<&Uuid> = member_ids.iter().collect();
        if member_ids.len() != export.members.len()
            || distinct.len() != member_ids.len()
            || !member_ids.iter().all(|id| state.members.contains(id))
        {
            return Err(SplitwiseError::BadMemberMapping.into());
        }

        let mut staged = self.clone();
        let mut summary = SplitwiseImportSummary {
            expenses: 0,
            settlements: 0,
            already_recorded: 0,
        };
        for row in &export.rows {
            if already_recorded(&state, row) {
                summary.already_recorded += 1;
                continue;
            }
            match &row.kind {
                SplitwiseRowKind::Expense {
                    payer,
                    cost_minor,
                    shares_minor,
                } => {
                    let splits = member_ids
                        .iter()
                        .zip(shares_minor)
                        .filter(|&(_, &amount_minor)| amount_minor > 0)
                        .map(|(&user_id, &amount_minor)| SplitShare {
                            user_id,
                            amount_minor,
                        })
                        .collect();
                    staged.record_expense(
                        actor_id,
                        member_ids[*payer],
                        row.description.clone(),
                        Money::new(*cost_minor, row.currency),
                        SplitSpec::Exact { splits },
                        Some(row.date),
                        None,
                        now,
                    )?;
                    summary.expenses += 1;
                }
                SplitwiseRowKind::Payment {
                    from,
                    to,
                    amount_minor,
                } => {
                    staged.record_settlement(
                        actor_id,
                        member_ids[*from],
                        member_ids[*to],
                        *amount_minor,
                        settlement_time(row.date),
                    )?;
                    summary.settlements += 1;
                }
            }
        }
        *self = staged;
        Ok(summary)
    }
}

fn require_currency(export: &SplitwiseExport, base: Currency) -> Result<(), SplitwiseError> {
    match export.rows.iter().find(|r| r.currency != base) {
        Some(row) => Err(SplitwiseError::ForeignCurrency {
            row: row.label(),
            currency: row.currency.code().to_owned(),
            base: base.code().to_owned(),
        }),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXPORT: &str = "\u{feff}Date,Description,Category,Cost,Currency,Alex R,Sam P\n\
        \n\
        2026-06-05,Wine bar,Liquor,74.00,GBP,-37.00,37.00\n\
        2026-06-06,Alex R. paid Sam P.,Payment,19.65,GBP,19.65,-19.65\n\
        2026-06-24,Dinner (Alex's share),Dining out,120.00,GBP,-120.00,120.00\n\
        2026-07-01,Own lunch,General,9.50,GBP,0.00,0.00\n\
        2026-10-17,\"Thursday, Friday aperitivi\",General,54.87,GBP,27.44,-27.44\n\
        \n\
        2026-12-21,Total balance, , ,GBP,-109.91,109.91\n";

    fn engine_with(members: &[Uuid]) -> GroupSyncEngine {
        let mut engine = GroupSyncEngine::new(Uuid::now_v7(), Currency::GBP);
        engine.committed.members.extend(members);
        engine
    }

    #[test]
    fn parses_expenses_payments_and_balances() {
        let export = parse_splitwise_csv(EXPORT).unwrap();
        assert_eq!(export.members, ["Alex R", "Sam P"]);
        assert_eq!(export.net_minor, [-10991, 10991]);
        assert_eq!(export.no_effect, 1);
        assert_eq!(export.rows.len(), 4);
        assert_eq!(
            export.rows[0].kind,
            SplitwiseRowKind::Expense {
                payer: 1,
                cost_minor: 7400,
                shares_minor: vec![3700, 3700],
            }
        );
        assert_eq!(
            export.rows[1].kind,
            SplitwiseRowKind::Payment {
                from: 0,
                to: 1,
                amount_minor: 1965,
            }
        );
        assert_eq!(export.rows[3].description, "Thursday, Friday aperitivi");
        assert_eq!(
            export.rows[3].kind,
            SplitwiseRowKind::Expense {
                payer: 0,
                cost_minor: 5487,
                shares_minor: vec![2743, 2744],
            }
        );
    }

    #[test]
    fn splits_a_three_person_expense_from_net_amounts() {
        let csv = "Date,Description,Category,Cost,Currency,A,B,C\n\
            2026-01-02,Taxi,General,30.00,GBP,20.00,-10.00,-10.00\n";
        let export = parse_splitwise_csv(csv).unwrap();
        assert_eq!(
            export.rows[0].kind,
            SplitwiseRowKind::Expense {
                payer: 0,
                cost_minor: 3000,
                shares_minor: vec![1000, 1000, 1000],
            }
        );
    }

    #[test]
    fn import_matches_splitwise_balances_and_skips_rows_already_recorded() {
        let (alex, sam) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let mut engine = engine_with(&[alex, sam]);
        let export = parse_splitwise_csv(EXPORT).unwrap();
        let now = Utc::now();

        let summary = engine
            .import_splitwise(sam, &export, &[alex, sam], now)
            .unwrap();
        assert_eq!(
            summary,
            SplitwiseImportSummary {
                expenses: 3,
                settlements: 1,
                already_recorded: 0,
            }
        );

        let state = engine.effective_state();
        let balances = state.net_balances();
        assert_eq!(balances.get(&alex).copied(), Some(-10991));
        assert_eq!(balances.get(&sam).copied(), Some(10991));
        let wine = state
            .expenses
            .values()
            .find(|e| e.description == "Wine bar")
            .unwrap();
        assert_eq!(
            wine.occurred_on,
            NaiveDate::from_ymd_opt(2026, 6, 5).unwrap()
        );
        assert_eq!(wine.paid_by, sam);
        let payment = state.settlements.values().next().unwrap();
        assert_eq!((payment.from, payment.to), (alex, sam));
        assert_eq!(
            payment.created_at.date_naive(),
            NaiveDate::from_ymd_opt(2026, 6, 6).unwrap()
        );

        let pending = engine.pending_count();
        let again = engine
            .import_splitwise(sam, &export, &[alex, sam], now)
            .unwrap();
        assert_eq!(again.already_recorded, 4);
        assert_eq!(engine.pending_count(), pending);
        assert_eq!(
            engine.preview_splitwise(&export).unwrap().already_recorded,
            4
        );
    }

    #[test]
    fn rejects_imports_it_cannot_record_faithfully() {
        let (alex, sam) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let mut engine = engine_with(&[alex, sam]);
        let export = parse_splitwise_csv(EXPORT).unwrap();
        let now = Utc::now();

        let outsider = Uuid::from_u128(3);
        for mapping in [&[alex, alex][..], &[alex, outsider], &[alex]] {
            assert!(matches!(
                engine.import_splitwise(sam, &export, mapping, now),
                Err(SyncError::Splitwise(SplitwiseError::BadMemberMapping))
            ));
        }

        let euros = EXPORT.replace("74.00,GBP", "74.00,EUR");
        let euros = parse_splitwise_csv(&euros).unwrap();
        assert!(matches!(
            engine.import_splitwise(sam, &euros, &[alex, sam], now),
            Err(SyncError::Splitwise(SplitwiseError::ForeignCurrency { .. }))
        ));
        assert_eq!(engine.pending_count(), 0);

        assert_eq!(
            parse_splitwise_csv(&EXPORT.replace("-109.91,109.91", "-1.00,1.00")),
            Err(SplitwiseError::TotalMismatch)
        );
        assert_eq!(
            parse_splitwise_csv("Date,Amount\n2026-01-01,1.00\n"),
            Err(SplitwiseError::NotSplitwise)
        );
        let two_payers = "Date,Description,Category,Cost,Currency,A,B,C\n\
            2026-01-02,Taxi,General,30.00,GBP,10.00,10.00,-20.00\n";
        assert!(matches!(
            parse_splitwise_csv(two_payers),
            Err(SplitwiseError::Row {
                problem: RowProblem::SeveralPayers,
                ..
            })
        ));
    }
}
