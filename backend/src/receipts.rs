use std::{
    borrow::Cow,
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
    time::Duration,
};

use axum::body::Bytes;
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use jgexpenses_domain::{Currency, LineItem, parse_currency};
use serde::Deserialize;

use crate::{
    error::ApiError,
    ports::{ObjectStore, ParsedReceipt, ReceiptParser},
};

#[derive(Clone)]
pub enum ReceiptObjectStore {
    Local { root: PathBuf },
    Memory(Arc<RwLock<HashMap<String, Bytes>>>),
}

impl ReceiptObjectStore {
    pub fn local(root: impl Into<PathBuf>) -> Self {
        Self::Local { root: root.into() }
    }

    pub fn memory() -> Self {
        Self::Memory(Arc::new(RwLock::new(HashMap::new())))
    }

    fn resolve_safe_path(root: &Path, key: &str) -> Result<PathBuf, ApiError> {
        if key.is_empty()
            || key.starts_with('/')
            || key.contains('\\')
            || key.contains('\0')
            || key
                .split('/')
                .any(|seg| seg.is_empty() || seg == "." || seg == "..")
        {
            return Err(ApiError::BadRequest("invalid object key".into()));
        }
        Ok(root.join(key))
    }
}

impl ObjectStore for ReceiptObjectStore {
    async fn put_object(
        &self,
        key: &str,
        bytes: Bytes,
        _content_type: &str,
    ) -> Result<(), ApiError> {
        match self {
            Self::Local { root } => {
                let path = Self::resolve_safe_path(root, key)?;
                if let Some(parent) = path.parent() {
                    tokio::fs::create_dir_all(parent)
                        .await
                        .map_err(|e| ApiError::Internal(format!("create receipt dir: {e}")))?;
                }
                tokio::fs::write(&path, &bytes)
                    .await
                    .map_err(|e| ApiError::Internal(format!("write receipt object: {e}")))
            }
            Self::Memory(map) => {
                Self::resolve_safe_path(Path::new("."), key)?;
                let mut guard = map
                    .write()
                    .map_err(|_| ApiError::Internal("receipt store lock poisoned".into()))?;
                guard.insert(key.to_owned(), bytes);
                Ok(())
            }
        }
    }

    async fn get_object(&self, key: &str) -> Result<Bytes, ApiError> {
        match self {
            Self::Local { root } => {
                let path = Self::resolve_safe_path(root, key)?;
                tokio::fs::read(&path).await.map(Bytes::from).map_err(|e| {
                    if e.kind() == std::io::ErrorKind::NotFound {
                        ApiError::NotFound("receipt object not found".into())
                    } else {
                        ApiError::Internal(format!("read receipt object: {e}"))
                    }
                })
            }
            Self::Memory(map) => {
                Self::resolve_safe_path(Path::new("."), key)?;
                let guard = map
                    .read()
                    .map_err(|_| ApiError::Internal("receipt store lock poisoned".into()))?;
                guard
                    .get(key)
                    .cloned()
                    .ok_or_else(|| ApiError::NotFound("receipt object not found".into()))
            }
        }
    }
}

#[derive(Clone)]
pub enum ConfiguredReceiptParser {
    OpenAiCompatible {
        http: reqwest::Client,
        api_url: String,
        api_key: String,
        model: String,
    },
    Fallback,
}

impl ConfiguredReceiptParser {
    pub fn from_optional_config(api_key: Option<String>, api_url: String, model: String) -> Self {
        match api_key {
            Some(key) if !key.trim().is_empty() => {
                let http = reqwest::Client::builder()
                    .connect_timeout(Duration::from_secs(10))
                    .timeout(Duration::from_secs(45))
                    .build()
                    .unwrap_or_else(|_| reqwest::Client::new());
                Self::OpenAiCompatible {
                    http,
                    api_url,
                    api_key: key,
                    model,
                }
            }
            _ => Self::Fallback,
        }
    }
}

impl ReceiptParser for ConfiguredReceiptParser {
    async fn parse_receipt(
        &self,
        bytes: &[u8],
        content_type: &str,
        base64_hint: Option<&str>,
    ) -> Result<ParsedReceipt, ApiError> {
        match self {
            Self::OpenAiCompatible {
                http,
                api_url,
                api_key,
                model,
            } => {
                parse_with_llm(
                    http,
                    api_url,
                    api_key,
                    model,
                    bytes,
                    content_type,
                    base64_hint,
                )
                .await
            }
            Self::Fallback => Ok(parse_fallback(bytes, content_type)),
        }
    }
}

fn parse_fallback(bytes: &[u8], content_type: &str) -> ParsedReceipt {
    if content_type == "text/plain" {
        let text = String::from_utf8_lossy(bytes);
        return parse_text_receipt(&text);
    }
    ParsedReceipt {
        merchant: None,
        currency: Currency::GBP,
        items: Vec::new(),
        tax_minor: 0,
        tip_minor: 0,
        discount_minor: 0,
        total_minor: 0,
    }
}

fn parse_minor_token(token: &str) -> Option<(Option<Currency>, i64)> {
    let unsigned = token
        .trim()
        .trim_start_matches(['-', '+'])
        .trim()
        .trim_end_matches(|c: char| !c.is_ascii_digit());
    let (currency, rest) = if let Some(s) = unsigned.strip_prefix('£') {
        (Some(Currency::GBP), s)
    } else if let Some(s) = unsigned.strip_prefix('€') {
        (Some(Currency::EUR), s)
    } else if let Some(s) = unsigned.strip_prefix('$') {
        (Some(Currency::USD), s)
    } else {
        (None, unsigned)
    };
    let clean = rest.trim_start_matches(['-', '+']).trim();
    let (whole, frac) = clean.split_once('.')?;
    if whole.is_empty()
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || frac.len() != 2
        || !frac.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let major: i64 = whole.parse().ok()?;
    let minor: i64 = frac.parse().ok()?;
    let total = major.checked_mul(100)?.checked_add(minor)?;
    Some((currency, total))
}

fn split_line_item(line: &str) -> Option<(&str, Option<Currency>, i64)> {
    let trimmed = line.trim();
    let idx = trimmed.rfind(char::is_whitespace)?;
    let label = trimmed[..idx].trim();
    let price_token = trimmed[idx..].trim();
    if label.is_empty() {
        return None;
    }
    let (ccy, amount) = parse_minor_token(price_token)?;
    Some((label, ccy, amount))
}

pub fn parse_text_receipt(text: &str) -> ParsedReceipt {
    let mut merchant: Option<String> = None;
    let mut currency = Currency::GBP;
    let mut items = Vec::new();
    let mut tax_minor = 0_i64;
    let mut tip_minor = 0_i64;
    let mut discount_minor = 0_i64;
    let mut explicit_total: Option<i64> = None;

    for raw in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let Some((label, ccy, amount)) = split_line_item(raw) else {
            if merchant.is_none() && raw.chars().any(char::is_alphabetic) {
                merchant = Some(raw.to_owned());
            }
            continue;
        };
        if let Some(detected) = ccy {
            currency = detected;
        }
        let lower = label.to_ascii_lowercase();
        if lower.contains("subtotal") {
            continue;
        }
        if lower == "total" || lower.ends_with(" total") {
            explicit_total = Some(amount);
        } else if lower.contains("tax") || lower.contains("vat") {
            tax_minor = tax_minor.saturating_add(amount);
        } else if lower.contains("tip") || lower.contains("service") {
            tip_minor = tip_minor.saturating_add(amount);
        } else if lower.contains("discount")
            || lower.contains("clubcard")
            || lower.contains("nectar")
            || lower.contains("promo")
        {
            discount_minor = discount_minor.saturating_add(amount);
        } else {
            items.push(LineItem {
                name: label.to_owned(),
                total_minor: amount,
                assigned_to: Vec::new(),
            });
        }
    }

    let items_sum: i64 = items.iter().map(|i| i.total_minor).sum();
    let computed_total = (items_sum + tax_minor + tip_minor - discount_minor).max(0);
    ParsedReceipt {
        merchant,
        currency,
        items,
        tax_minor,
        tip_minor,
        discount_minor,
        total_minor: explicit_total.unwrap_or(computed_total),
    }
}

#[derive(Deserialize)]
struct LlmChatResponse {
    choices: Vec<LlmChoice>,
}

#[derive(Deserialize)]
struct LlmChoice {
    message: LlmMessage,
}

#[derive(Deserialize)]
struct LlmMessage {
    content: String,
}

#[derive(Deserialize)]
struct LlmParsedItem {
    name: String,
    total_minor: i64,
}

#[derive(Deserialize)]
struct LlmParsedPayload {
    merchant: Option<String>,
    currency: String,
    items: Vec<LlmParsedItem>,
    #[serde(default)]
    tax_minor: i64,
    #[serde(default)]
    tip_minor: i64,
    #[serde(default)]
    discount_minor: i64,
    #[serde(default)]
    total_minor: i64,
}

pub(crate) fn decode_llm_receipt_json(raw_json: &str) -> Result<ParsedReceipt, ApiError> {
    let parsed: LlmParsedPayload = serde_json::from_str(raw_json)
        .map_err(|e| ApiError::Internal(format!("invalid receipt parser JSON: {e}")))?;
    let currency = parse_currency(&parsed.currency)
        .map_err(|e| ApiError::Internal(format!("unsupported currency from parser: {e}")))?;
    let items = parsed
        .items
        .into_iter()
        .filter(|i| !i.name.trim().is_empty() && i.total_minor >= 0)
        .map(|i| LineItem {
            name: i.name.trim().to_owned(),
            total_minor: i.total_minor,
            assigned_to: Vec::new(),
        })
        .collect();
    Ok(ParsedReceipt {
        merchant: parsed.merchant.filter(|m| !m.trim().is_empty()),
        currency,
        items,
        tax_minor: parsed.tax_minor.max(0),
        tip_minor: parsed.tip_minor.max(0),
        discount_minor: parsed.discount_minor.max(0),
        total_minor: parsed.total_minor.max(0),
    })
}

async fn parse_with_llm(
    http: &reqwest::Client,
    api_url: &str,
    api_key: &str,
    model: &str,
    bytes: &[u8],
    content_type: &str,
    base64_hint: Option<&str>,
) -> Result<ParsedReceipt, ApiError> {
    let prompt = "Extract receipt line items as JSON with keys: merchant (string|null), currency (ISO 4217 3-letter code), items ([{name, total_minor}]), tax_minor (int), tip_minor (int), discount_minor (positive int), total_minor (int). All money values must be integer minor units.";
    let user_content = if content_type == "text/plain" {
        serde_json::json!([
            { "type": "text", "text": prompt },
            { "type": "text", "text": String::from_utf8_lossy(bytes) }
        ])
    } else {
        let encoded: Cow<'_, str> = match base64_hint {
            Some(hint) => Cow::Borrowed(hint),
            None => Cow::Owned(BASE64.encode(bytes)),
        };
        let data_uri = format!("data:{content_type};base64,{encoded}");
        serde_json::json!([
            { "type": "text", "text": prompt },
            { "type": "image_url", "image_url": { "url": data_uri } }
        ])
    };

    let body = serde_json::json!({
        "model": model,
        "response_format": { "type": "json_object" },
        "messages": [{ "role": "user", "content": user_content }],
        "temperature": 0
    });

    let resp = http
        .post(api_url)
        .bearer_auth(api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| ApiError::Internal(format!("receipt parser request failed: {e}")))?;

    if !resp.status().is_success() {
        return Err(ApiError::Internal(format!(
            "receipt parser returned HTTP {}",
            resp.status()
        )));
    }

    let chat: LlmChatResponse = resp
        .json()
        .await
        .map_err(|e| ApiError::Internal(format!("decode receipt parser response: {e}")))?;
    let content = chat
        .choices
        .into_iter()
        .next()
        .map(|c| c.message.content)
        .ok_or_else(|| ApiError::Internal("receipt parser returned no choices".into()))?;
    decode_llm_receipt_json(&content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn local_object_store_round_trips_and_rejects_traversal() {
        let dir = std::env::temp_dir().join(format!("jgexpenses-test-{}", uuid::Uuid::now_v7()));
        let store = ReceiptObjectStore::local(&dir);

        store
            .put_object(
                "groups/g1/receipts/r1.txt",
                Bytes::from_static(b"hello"),
                "text/plain",
            )
            .await
            .unwrap();
        let bytes = store.get_object("groups/g1/receipts/r1.txt").await.unwrap();
        assert_eq!(bytes.as_ref(), b"hello");

        assert!(matches!(
            store.get_object("../etc/passwd").await,
            Err(ApiError::BadRequest(_))
        ));
        assert!(matches!(
            store
                .put_object("/abs/path", Bytes::from_static(&[1]), "image/jpeg")
                .await,
            Err(ApiError::BadRequest(_))
        ));
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[test]
    fn parses_text_receipt_with_clubcard_discount_tax_and_tip() {
        let sample = "\
Tesco Express
Semi Skimmed Milk £1.50
Sourdough Bread £2.50
Clubcard Discount -£0.80
VAT £0.20
Service Tip £0.50
Total £3.90
";
        let parsed = parse_text_receipt(sample);
        assert_eq!(parsed.merchant.as_deref(), Some("Tesco Express"));
        assert_eq!(parsed.currency, Currency::GBP);
        assert_eq!(parsed.items.len(), 2);
        assert_eq!(parsed.items[0].name, "Semi Skimmed Milk");
        assert_eq!(parsed.items[0].total_minor, 150);
        assert_eq!(parsed.discount_minor, 80);
        assert_eq!(parsed.tax_minor, 20);
        assert_eq!(parsed.tip_minor, 50);
        assert_eq!(parsed.total_minor, 390);
    }

    #[test]
    fn decodes_llm_receipt_json_and_filters_empty_items() {
        let raw = r#"{
            "merchant": "Sainsbury's",
            "currency": "EUR",
            "items": [
                { "name": "Coffee", "total_minor": 350 },
                { "name": "   ", "total_minor": 100 }
            ],
            "tax_minor": 20,
            "tip_minor": 0,
            "discount_minor": 50,
            "total_minor": 320
        }"#;
        let parsed = decode_llm_receipt_json(raw).unwrap();
        assert_eq!(parsed.merchant.as_deref(), Some("Sainsbury's"));
        assert_eq!(parsed.currency, Currency::EUR);
        assert_eq!(parsed.items.len(), 1);
        assert_eq!(parsed.items[0].total_minor, 350);
        assert_eq!(parsed.discount_minor, 50);
    }
}
