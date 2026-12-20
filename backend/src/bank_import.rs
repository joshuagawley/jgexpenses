use std::{collections::HashMap, str::FromStr};

use chrono::{DateTime, NaiveDate, NaiveDateTime, NaiveTime, Utc};
use jgexpenses_domain::{Currency, parse_currency};
use rust_decimal::{Decimal, RoundingStrategy};
use uuid::Uuid;

use crate::error::ApiError;

pub const MAX_STATEMENT_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_STATEMENT_BODY_BYTES: usize = 6 * 1024 * 1024;
pub const MAX_STATEMENT_TRANSACTIONS: usize = 2_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedBankTransaction {
    pub external_tx_id: String,
    pub amount_minor: i64,
    pub currency: Currency,
    pub merchant: String,
    pub booked_at: DateTime<Utc>,
    pub bank_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StatementParseResult {
    pub detected_format: &'static str,
    pub bank_name: String,
    pub transactions: Vec<ParsedBankTransaction>,
    pub skipped_count: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CsvPreset {
    Monzo,
    Starling,
    Amex,
    Revolut,
    Generic,
}

impl CsvPreset {
    const fn label(self) -> &'static str {
        match self {
            Self::Monzo => "monzo_csv",
            Self::Starling => "starling_csv",
            Self::Amex => "amex_csv",
            Self::Revolut => "revolut_csv",
            Self::Generic => "generic_csv",
        }
    }

    const fn default_bank_name(self) -> Option<&'static str> {
        match self {
            Self::Monzo => Some("Monzo"),
            Self::Starling => Some("Starling"),
            Self::Amex => Some("Amex"),
            Self::Revolut => Some("Revolut"),
            Self::Generic => None,
        }
    }
}

pub fn parse_statement(
    filename: &str,
    content: &str,
    bank_name_override: Option<&str>,
) -> Result<StatementParseResult, ApiError> {
    if content.len() > MAX_STATEMENT_BYTES {
        return Err(ApiError::BadRequest(format!(
            "statement exceeds {MAX_STATEMENT_BYTES} byte limit"
        )));
    }
    let trimmed = content.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Err(ApiError::BadRequest(
            "statement file must not be empty".into(),
        ));
    }

    if is_ofx_statement(filename, trimmed) {
        return parse_ofx_statement(filename, trimmed, bank_name_override);
    }
    parse_csv_statement(filename, trimmed, bank_name_override)
}

fn is_ofx_statement(filename: &str, content: &str) -> bool {
    if std::path::Path::new(filename.trim())
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("ofx") || ext.eq_ignore_ascii_case("qfx"))
    {
        return true;
    }
    let head: String = content.chars().take(512).collect();
    let upper = head.to_ascii_uppercase();
    upper.contains("OFXHEADER:") || upper.contains("<OFX>") || upper.contains("<STMTTRN>")
}

fn infer_bank_name(
    override_name: Option<&str>,
    preset_default: Option<&str>,
    filename: &str,
) -> String {
    if let Some(name) = override_name.map(str::trim).filter(|s| !s.is_empty()) {
        return name.to_owned();
    }
    if let Some(preset_name) = preset_default {
        return preset_name.to_owned();
    }
    let lower = filename.to_ascii_lowercase();
    for (needle, label) in [
        ("monzo", "Monzo"),
        ("starling", "Starling"),
        ("barclays", "Barclays"),
        ("hsbc", "HSBC"),
        ("lloyds", "Lloyds"),
        ("natwest", "NatWest"),
        ("rbs", "RBS"),
        ("amex", "Amex"),
        ("revolut", "Revolut"),
        ("chase", "Chase UK"),
        ("halifax", "Halifax"),
        ("santander", "Santander"),
        ("nationwide", "Nationwide"),
        ("firstdirect", "First Direct"),
    ] {
        if lower.contains(needle) {
            return label.to_owned();
        }
    }
    "Bank".to_owned()
}

fn bank_slug(bank_name: &str) -> String {
    let mut out = String::with_capacity(bank_name.len());
    for ch in bank_name.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    out.trim_end_matches('-').to_owned()
}

fn deterministic_tx_id(
    slug: &str,
    booked_at: DateTime<Utc>,
    merchant: &str,
    amount_minor: i64,
    currency: Currency,
    occurrences: &mut HashMap<(NaiveDate, String, i64, Currency), usize>,
) -> String {
    let date_ymd = booked_at.date_naive();
    let merchant_key = merchant.trim().to_ascii_lowercase();
    let count_ref = occurrences
        .entry((date_ymd, merchant_key.clone(), amount_minor, currency))
        .or_insert(0);
    let idx = *count_ref;
    *count_ref = idx.saturating_add(1);

    let key = format!(
        "{slug}|{date_ymd}|{merchant_key}|{amount_minor}|{}|{idx}",
        currency.code()
    );
    let uuid = Uuid::new_v5(&Uuid::NAMESPACE_OID, key.as_bytes());
    format!("stmt:{slug}:{uuid}")
}

fn parse_decimal_signed(raw: &str) -> Option<Decimal> {
    let mut s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let mut paren_neg = false;
    if let Some(inner) = s.strip_prefix('(').and_then(|v| v.strip_suffix(')')) {
        paren_neg = true;
        s = inner.trim();
    }
    let mut cleaned = String::with_capacity(s.len());
    for ch in s.chars() {
        if matches!(ch, '£' | '€' | '$' | '¥' | ',' | ' ') {
            continue;
        }
        cleaned.push(ch);
    }
    if cleaned.is_empty() {
        return None;
    }
    let dec = Decimal::from_str(&cleaned).ok()?;
    Some(if paren_neg { -dec } else { dec })
}

fn decimal_to_positive_minor(dec: Decimal, currency: Currency) -> Option<i64> {
    if dec <= Decimal::ZERO {
        return None;
    }
    let exp = u32::from(currency.exponent().unwrap_or(2));
    let scale = Decimal::from(10_i64.checked_pow(exp)?);
    let scaled = dec.checked_mul(scale)?;
    let rounded = scaled.round_dp_with_strategy(0, RoundingStrategy::MidpointNearestEven);
    let minor = i64::try_from(rounded).ok()?;
    (minor > 0).then_some(minor)
}

fn parse_currency_hint(raw: &str) -> Option<Currency> {
    let trimmed = raw.trim();
    if trimmed.len() == 3
        && let Ok(ccy) = parse_currency(&trimmed.to_ascii_uppercase())
    {
        return Some(ccy);
    }
    if trimmed.contains('£') {
        return Some(Currency::GBP);
    }
    if trimmed.contains('€') {
        return Some(Currency::EUR);
    }
    if trimmed.contains('$') {
        return Some(Currency::USD);
    }
    None
}

fn parse_booked_at(date_raw: &str, time_raw: Option<&str>) -> Option<DateTime<Utc>> {
    let s = date_raw.trim();
    if s.is_empty() {
        return None;
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.with_timezone(&Utc));
    }
    for fmt in [
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%d/%m/%Y %H:%M:%S",
        "%d/%m/%Y %H:%M",
    ] {
        if let Ok(ndt) = NaiveDateTime::parse_from_str(s, fmt) {
            return Some(ndt.and_utc());
        }
    }
    let date = parse_naive_date(s)?;
    let time = time_raw
        .and_then(parse_naive_time)
        .unwrap_or_else(|| NaiveTime::from_hms_opt(12, 0, 0).unwrap_or(NaiveTime::MIN));
    Some(date.and_time(time).and_utc())
}

fn parse_naive_date(s: &str) -> Option<NaiveDate> {
    for fmt in ["%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d %b %Y", "%d %B %Y"] {
        if let Ok(d) = NaiveDate::parse_from_str(s, fmt) {
            return Some(d);
        }
    }
    None
}

fn parse_naive_time(raw: &str) -> Option<NaiveTime> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    for fmt in ["%H:%M:%S", "%H:%M"] {
        if let Ok(t) = NaiveTime::parse_from_str(s, fmt) {
            return Some(t);
        }
    }
    None
}

fn parse_rfc4180_csv(input: &str) -> Result<Vec<Vec<String>>, ApiError> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut chars = input.chars().peekable();
    let mut in_quotes = false;

    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(ch);
            }
            continue;
        }
        match ch {
            '"' if field.is_empty() => in_quotes = true,
            ',' => row.push(std::mem::take(&mut field)),
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                finish_csv_row(&mut rows, &mut row, &mut field);
            }
            '\n' => finish_csv_row(&mut rows, &mut row, &mut field),
            other => field.push(other),
        }
    }
    if in_quotes {
        return Err(ApiError::BadRequest("unterminated quote in CSV".into()));
    }
    if !field.is_empty() || !row.is_empty() {
        finish_csv_row(&mut rows, &mut row, &mut field);
    }
    Ok(rows)
}

fn finish_csv_row(rows: &mut Vec<Vec<String>>, row: &mut Vec<String>, field: &mut String) {
    row.push(std::mem::take(field));
    if row.iter().any(|cell| !cell.trim().is_empty()) {
        rows.push(std::mem::take(row));
    } else {
        row.clear();
    }
}

struct CsvColumns {
    date: usize,
    time: Option<usize>,
    merchant: usize,
    fallback_merchant: Option<usize>,
    amount: Option<usize>,
    debit: Option<usize>,
    currency: Option<usize>,
    header_currency: Option<Currency>,
    tx_id: Option<usize>,
    tx_type: Option<usize>,
    state: Option<usize>,
}

fn norm_header(raw: &str) -> String {
    raw.trim()
        .trim_start_matches('\u{feff}')
        .to_ascii_lowercase()
}

fn find_col(headers: &[String], candidates: &[&str]) -> Option<usize> {
    candidates
        .iter()
        .find_map(|name| headers.iter().position(|h| h == name))
}

fn detect_csv_preset(headers: &[String], filename: &str, override_name: Option<&str>) -> CsvPreset {
    let has = |name: &str| headers.iter().any(|h| h == name);
    if has("transaction id") && (has("money out") || has("local currency")) {
        return CsvPreset::Monzo;
    }
    if has("counter party")
        && (has("spending category") || headers.iter().any(|h| h.starts_with("amount (")))
    {
        return CsvPreset::Starling;
    }
    if has("started date") && has("completed date") && has("state") {
        return CsvPreset::Revolut;
    }
    let hint = override_name.unwrap_or(filename).to_ascii_lowercase();
    if hint.contains("amex") || has("card member") || has("account #") {
        return CsvPreset::Amex;
    }
    CsvPreset::Generic
}

fn extract_header_currency(headers: &[String]) -> Option<Currency> {
    for h in headers {
        if let Some(rest) = h.strip_prefix("amount (").and_then(|s| s.strip_suffix(')'))
            && let Some(ccy) = parse_currency_hint(rest)
        {
            return Some(ccy);
        }
    }
    None
}

fn resolve_csv_columns(headers: &[String], preset: CsvPreset) -> Result<CsvColumns, ApiError> {
    let date = find_col(
        headers,
        &[
            "date",
            "transaction date",
            "posting date",
            "completed date",
            "started date",
        ],
    )
    .ok_or_else(|| ApiError::BadRequest("CSV missing required date column".into()))?;

    let merchant = match preset {
        CsvPreset::Monzo => find_col(headers, &["name", "description", "merchant"]),
        CsvPreset::Starling => find_col(headers, &["counter party", "reference", "description"]),
        _ => find_col(
            headers,
            &[
                "description",
                "transaction description",
                "merchant",
                "merchant name",
                "merchant description",
                "name",
                "counter party",
                "memo",
                "payee",
                "narrative",
                "details",
            ],
        ),
    }
    .ok_or_else(|| ApiError::BadRequest("CSV missing merchant/description column".into()))?;

    let amount = find_col(
        headers,
        &["amount", "amount (gbp)", "amount (eur)", "amount (usd)"],
    )
    .or_else(|| headers.iter().position(|h| h.starts_with("amount (")));
    let debit = find_col(
        headers,
        &[
            "debit",
            "debit amount",
            "money out",
            "paid out",
            "withdrawal",
        ],
    );
    if amount.is_none() && debit.is_none() {
        return Err(ApiError::BadRequest(
            "CSV missing amount or debit column".into(),
        ));
    }

    Ok(CsvColumns {
        date,
        time: find_col(headers, &["time"]),
        merchant,
        fallback_merchant: find_col(headers, &["description", "reference", "memo"]),
        amount,
        debit,
        currency: find_col(headers, &["currency", "local currency"]),
        header_currency: extract_header_currency(headers),
        tx_id: find_col(headers, &["transaction id", "id", "reference"]),
        tx_type: find_col(headers, &["type", "category"]),
        state: find_col(headers, &["state", "status"]),
    })
}

fn should_skip_csv_row(preset: CsvPreset, cols: &CsvColumns, row: &[String]) -> bool {
    if preset == CsvPreset::Revolut
        && let Some(idx) = cols.state
    {
        let st = row.get(idx).map_or("", |s| s.trim());
        if !st.eq_ignore_ascii_case("COMPLETED") && !st.eq_ignore_ascii_case("PENDING") {
            return true;
        }
    }
    if preset == CsvPreset::Monzo
        && let Some(idx) = cols.tx_type
    {
        let ty = row.get(idx).map_or("", |s| s.trim());
        if ty.eq_ignore_ascii_case("Pot transfer") {
            return true;
        }
    }
    false
}

fn extract_csv_outflow_decimal(
    preset: CsvPreset,
    cols: &CsvColumns,
    row: &[String],
) -> Option<Decimal> {
    if let Some(debit_idx) = cols.debit
        && let Some(val) = row.get(debit_idx).and_then(|s| parse_decimal_signed(s))
        && val != Decimal::ZERO
    {
        return Some(val.abs());
    }
    let amt_idx = cols.amount?;
    let val = parse_decimal_signed(row.get(amt_idx)?)?;
    match preset {
        CsvPreset::Amex => (val > Decimal::ZERO).then_some(val),
        _ => (val < Decimal::ZERO).then(|| -val),
    }
}

fn parse_csv_row(
    row: &[String],
    preset: CsvPreset,
    cols: &CsvColumns,
    bank_name: &str,
    slug: &str,
    occurrences: &mut HashMap<(NaiveDate, String, i64, Currency), usize>,
) -> Option<ParsedBankTransaction> {
    if should_skip_csv_row(preset, cols, row) {
        return None;
    }
    let date_str = row.get(cols.date)?.trim();
    let time_str = cols.time.and_then(|i| row.get(i)).map(String::as_str);
    let booked_at = parse_booked_at(date_str, time_str)?;

    let raw_merchant = row.get(cols.merchant).map_or("", |s| s.trim());
    let merchant = if raw_merchant.is_empty() {
        cols.fallback_merchant
            .and_then(|i| row.get(i))
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or("Card transaction")
    } else {
        raw_merchant
    };

    let currency = cols
        .currency
        .and_then(|i| row.get(i))
        .and_then(|s| parse_currency_hint(s))
        .or(cols.header_currency)
        .or_else(|| {
            cols.amount
                .and_then(|i| row.get(i))
                .and_then(|s| parse_currency_hint(s))
        })
        .or_else(|| {
            cols.debit
                .and_then(|i| row.get(i))
                .and_then(|s| parse_currency_hint(s))
        })
        .unwrap_or(Currency::GBP);

    let outflow = extract_csv_outflow_decimal(preset, cols, row)?;
    let amount_minor = decimal_to_positive_minor(outflow, currency)?;

    let external_tx_id = cols
        .tx_id
        .and_then(|i| row.get(i))
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && preset != CsvPreset::Starling)
        .map_or_else(
            || {
                deterministic_tx_id(
                    slug,
                    booked_at,
                    merchant,
                    amount_minor,
                    currency,
                    occurrences,
                )
            },
            |id| format!("{slug}:{id}"),
        );

    Some(ParsedBankTransaction {
        external_tx_id,
        amount_minor,
        currency,
        merchant: merchant.to_owned(),
        booked_at,
        bank_name: bank_name.to_owned(),
    })
}

fn parse_csv_statement(
    filename: &str,
    content: &str,
    bank_name_override: Option<&str>,
) -> Result<StatementParseResult, ApiError> {
    let rows = parse_rfc4180_csv(content)?;
    let header_row = rows
        .first()
        .ok_or_else(|| ApiError::BadRequest("CSV statement has no header row".into()))?;
    let headers: Vec<String> = header_row.iter().map(|h| norm_header(h)).collect();
    let preset = detect_csv_preset(&headers, filename, bank_name_override);
    let cols = resolve_csv_columns(&headers, preset)?;
    let bank_name = infer_bank_name(bank_name_override, preset.default_bank_name(), filename);
    let slug = bank_slug(&bank_name);

    let mut transactions = Vec::new();
    let mut skipped_count = 0_usize;
    let mut occurrences = HashMap::new();

    for row in rows.iter().skip(1) {
        if let Some(tx) = parse_csv_row(row, preset, &cols, &bank_name, &slug, &mut occurrences) {
            if transactions.len() >= MAX_STATEMENT_TRANSACTIONS {
                return Err(ApiError::BadRequest(format!(
                    "statement exceeds {MAX_STATEMENT_TRANSACTIONS} transaction limit"
                )));
            }
            transactions.push(tx);
        } else {
            skipped_count = skipped_count.saturating_add(1);
        }
    }

    if transactions.is_empty() && skipped_count == 0 {
        return Err(ApiError::BadRequest(
            "CSV statement contains no transaction rows".into(),
        ));
    }

    Ok(StatementParseResult {
        detected_format: preset.label(),
        bank_name,
        transactions,
        skipped_count,
    })
}

fn extract_ofx_tag<'a>(block: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let upper = block.to_ascii_uppercase();
    let start = upper.find(&open)? + open.len();
    let rest = &block[start..];
    let end = rest.find('<').unwrap_or(rest.len());
    let val = rest[..end].trim();
    (!val.is_empty()).then_some(val)
}

fn parse_ofx_datetime(raw: &str) -> Option<DateTime<Utc>> {
    let digits: String = raw.chars().take_while(char::is_ascii_digit).collect();
    if digits.len() < 8 {
        return None;
    }
    let date = NaiveDate::parse_from_str(&digits[..8], "%Y%m%d").ok()?;
    let time = if digits.len() >= 14 {
        NaiveTime::parse_from_str(&digits[8..14], "%H%M%S").ok()
    } else {
        None
    }
    .unwrap_or_else(|| NaiveTime::from_hms_opt(12, 0, 0).unwrap_or(NaiveTime::MIN));
    Some(date.and_time(time).and_utc())
}

fn parse_ofx_statement(
    filename: &str,
    content: &str,
    bank_name_override: Option<&str>,
) -> Result<StatementParseResult, ApiError> {
    let org_hint = extract_ofx_tag(content, "ORG");
    let bank_name = infer_bank_name(bank_name_override, org_hint, filename);
    let slug = bank_slug(&bank_name);
    let default_currency = extract_ofx_tag(content, "CURDEF")
        .and_then(parse_currency_hint)
        .unwrap_or(Currency::GBP);

    let upper = content.to_ascii_uppercase();
    let mut transactions = Vec::new();
    let mut skipped_count = 0_usize;
    let mut occurrences = HashMap::new();
    let mut search_from = 0_usize;

    while let Some(rel_start) = upper[search_from..].find("<STMTTRN>") {
        let block_start = search_from + rel_start + "<STMTTRN>".len();
        let block_end = upper[block_start..]
            .find("</STMTTRN>")
            .map(|offset| block_start + offset)
            .or_else(|| {
                upper[block_start..]
                    .find("<STMTTRN>")
                    .map(|offset| block_start + offset)
            })
            .unwrap_or(content.len());
        let block = &content[block_start..block_end];
        search_from = block_end;

        if let Some(tx) =
            parse_ofx_block(block, default_currency, &bank_name, &slug, &mut occurrences)
        {
            if transactions.len() >= MAX_STATEMENT_TRANSACTIONS {
                return Err(ApiError::BadRequest(format!(
                    "statement exceeds {MAX_STATEMENT_TRANSACTIONS} transaction limit"
                )));
            }
            transactions.push(tx);
        } else {
            skipped_count = skipped_count.saturating_add(1);
        }
    }

    if transactions.is_empty() && skipped_count == 0 {
        return Err(ApiError::BadRequest(
            "OFX statement contains no <STMTTRN> transactions".into(),
        ));
    }

    Ok(StatementParseResult {
        detected_format: "ofx",
        bank_name,
        transactions,
        skipped_count,
    })
}

fn parse_ofx_block(
    block: &str,
    default_currency: Currency,
    bank_name: &str,
    slug: &str,
    occurrences: &mut HashMap<(NaiveDate, String, i64, Currency), usize>,
) -> Option<ParsedBankTransaction> {
    let raw_amt = extract_ofx_tag(block, "TRNAMT")?;
    let dec = parse_decimal_signed(raw_amt)?;
    if dec >= Decimal::ZERO {
        return None;
    }
    let currency = extract_ofx_tag(block, "CURDEF")
        .or_else(|| extract_ofx_tag(block, "CURSYM"))
        .and_then(parse_currency_hint)
        .unwrap_or(default_currency);
    let amount_minor = decimal_to_positive_minor(-dec, currency)?;
    let booked_at = extract_ofx_tag(block, "DTPOSTED").and_then(parse_ofx_datetime)?;
    let merchant = extract_ofx_tag(block, "NAME")
        .or_else(|| extract_ofx_tag(block, "MEMO"))
        .unwrap_or("Bank transaction");
    let external_tx_id = extract_ofx_tag(block, "FITID").map_or_else(
        || {
            deterministic_tx_id(
                slug,
                booked_at,
                merchant,
                amount_minor,
                currency,
                occurrences,
            )
        },
        |fitid| format!("ofx:{slug}:{fitid}"),
    );

    Some(ParsedBankTransaction {
        external_tx_id,
        amount_minor,
        currency,
        merchant: merchant.to_owned(),
        booked_at,
        bank_name: bank_name.to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_monzo_csv_with_bom_quotes_and_skips_inflows_and_pots() {
        let csv = "\u{feff}Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Notes and #tags,Address,Receipt,Description,Category split,Money Out,Money In
tx_monzo_1,14/12/2026,11:30:00,Card payment,\"Sainsbury's, Local\",🛒,Groceries,-16.40,GBP,-16.40,GBP,,,,,SAINSBURY'S,,-16.40,
tx_monzo_2,14/12/2026,12:00:00,Faster payment,Salary,,Income,1200.00,GBP,1200.00,GBP,,,,,,,1200.00
tx_monzo_3,14/12/2026,13:00:00,Pot transfer,Holiday Pot,,Savings,-50.00,GBP,-50.00,GBP,,,,,,-50.00,
";
        let res = parse_statement("monzo-export.csv", csv, None).unwrap();
        assert_eq!(res.detected_format, "monzo_csv");
        assert_eq!(res.bank_name, "Monzo");
        assert_eq!(res.transactions.len(), 1);
        assert_eq!(res.skipped_count, 2);
        let tx = &res.transactions[0];
        assert_eq!(tx.external_tx_id, "monzo:tx_monzo_1");
        assert_eq!(tx.merchant, "Sainsbury's, Local");
        assert_eq!(tx.amount_minor, 1640);
        assert_eq!(tx.currency, Currency::GBP);
    }

    #[test]
    fn parses_starling_and_lloyds_csvs() {
        let starling = "Date,Counter Party,Reference,Type,Amount (GBP),Spending Category\n15/12/2026,Pret A Manger,PRET,CARD,-4.25,EATING_OUT\n15/12/2026,Refund,REF,CARD,4.25,EATING_OUT\n";
        let s_res = parse_statement("starling.csv", starling, None).unwrap();
        assert_eq!(s_res.detected_format, "starling_csv");
        assert_eq!(s_res.bank_name, "Starling");
        assert_eq!(s_res.transactions.len(), 1);
        assert_eq!(s_res.transactions[0].amount_minor, 425);

        let lloyds = "Transaction Date,Transaction Type,Sort Code,Account Number,Transaction Description,Debit Amount,Credit Amount,Balance\n14/12/2026,DEB,11-22-33,12345678,TFL TRAVEL CHARGE,5.60,,100.00\n";
        let l_res = parse_statement("lloyds_statement.csv", lloyds, None).unwrap();
        assert_eq!(l_res.detected_format, "generic_csv");
        assert_eq!(l_res.bank_name, "Lloyds");
        assert_eq!(l_res.transactions.len(), 1);
        assert_eq!(l_res.transactions[0].amount_minor, 560);
    }

    #[test]
    fn parses_amex_and_revolut_csvs() {
        let amex = "Date,Description,Amount\n16/12/2026,DISHOOM KINGS CROSS,68.50\n16/12/2026,PAYMENT RECEIVED,-68.50\n";
        let a_res = parse_statement("amex.csv", amex, None).unwrap();
        assert_eq!(a_res.detected_format, "amex_csv");
        assert_eq!(a_res.bank_name, "Amex");
        assert_eq!(a_res.transactions.len(), 1);
        assert_eq!(a_res.transactions[0].amount_minor, 6850);

        let revolut = "Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\nCARD_PAYMENT,Current,2026-12-17 09:00:00,2026-12-17 09:01:00,Boulangerie,-12.30,0.00,EUR,COMPLETED,100.00\nCARD_PAYMENT,Current,2026-12-17 10:00:00,2026-12-17 10:01:00,Cancelled,-5.00,0.00,EUR,REVERTED,100.00\n";
        let r_res = parse_statement("revolut.csv", revolut, None).unwrap();
        assert_eq!(r_res.detected_format, "revolut_csv");
        assert_eq!(r_res.bank_name, "Revolut");
        assert_eq!(r_res.transactions.len(), 1);
        assert_eq!(r_res.transactions[0].currency, Currency::EUR);
        assert_eq!(r_res.transactions[0].amount_minor, 1230);
    }

    #[test]
    fn distinguishes_same_day_identical_charges_while_remaining_idempotent() {
        let csv =
            "Date,Description,Amount\n2026-12-18,Coffee Shop,-3.50\n2026-12-18,Coffee Shop,-3.50\n";
        let first = parse_statement("chase.csv", csv, None).unwrap();
        let second = parse_statement("chase.csv", csv, None).unwrap();

        assert_eq!(first.transactions.len(), 2);
        assert_ne!(
            first.transactions[0].external_tx_id,
            first.transactions[1].external_tx_id
        );
        assert_eq!(
            first.transactions[0].external_tx_id,
            second.transactions[0].external_tx_id
        );
        assert_eq!(
            first.transactions[1].external_tx_id,
            second.transactions[1].external_tx_id
        );
    }

    #[test]
    fn parses_ofx_sgml_and_xml_and_rejects_empty_statements() {
        let ofx_sgml = "OFXHEADER:100\nDATA:OFXSGML\n<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>Barclays</ORG></FI></SONRS></SIGNONMSGSRSV1><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>GBP</CURDEF><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261218101500<TRNAMT>-24.99<FITID>FIT123<NAME>Waitrose<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261218120000<TRNAMT>50.00<FITID>FIT124<NAME>Transfer</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>";
        let res = parse_statement("statement.ofx", ofx_sgml, None).unwrap();
        assert_eq!(res.detected_format, "ofx");
        assert_eq!(res.bank_name, "Barclays");
        assert_eq!(res.transactions.len(), 1);
        assert_eq!(res.skipped_count, 1);
        assert_eq!(res.transactions[0].external_tx_id, "ofx:barclays:FIT123");
        assert_eq!(res.transactions[0].amount_minor, 2499);

        assert!(matches!(
            parse_statement("empty.csv", "   ", None),
            Err(ApiError::BadRequest(_))
        ));
    }
}
