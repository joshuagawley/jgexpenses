use std::{borrow::Cow, time::Duration};

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use jgexpenses_domain::{Currency, LineItem, parse_currency};
use serde::{Deserialize, Serialize};

use crate::error::ApiError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedReceipt {
    pub merchant: Option<String>,
    pub currency: Currency,
    pub items: Vec<LineItem>,
    pub tax_minor: i64,
    pub tip_minor: i64,
    pub discount_minor: i64,
    pub total_minor: i64,
}

impl ParsedReceipt {
    pub const EMPTY: Self = Self {
        merchant: None,
        currency: Currency::GBP,
        items: Vec::new(),
        tax_minor: 0,
        tip_minor: 0,
        discount_minor: 0,
        total_minor: 0,
    };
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

    pub async fn parse_receipt(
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
    ParsedReceipt::EMPTY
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

fn strip_json_fence(raw: &str) -> &str {
    let trimmed = raw.trim();
    let Some(rest) = trimmed.strip_prefix("```") else {
        return trimmed;
    };
    let after_lang = rest.split_once('\n').map_or(rest, |(_, after)| after);
    after_lang
        .trim()
        .strip_suffix("```")
        .map_or(after_lang.trim(), str::trim)
}

pub(crate) fn decode_llm_receipt_json(raw_json: &str) -> Result<ParsedReceipt, ApiError> {
    let cleaned = strip_json_fence(raw_json);
    let parsed: LlmParsedPayload = serde_json::from_str(cleaned)
        .map_err(|e| ApiError::Internal(format!("invalid receipt parser JSON: {e}").into()))?;
    let currency = parse_currency(&parsed.currency)
        .map_err(|e| ApiError::Internal(format!("unsupported currency from parser: {e}").into()))?;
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
        .map_err(|e| ApiError::Internal(format!("receipt parser request failed: {e}").into()))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        let snippet: String = body_text.chars().take(300).collect();
        tracing::warn!(%status, body = %snippet, "receipt parser returned non-success status");
        return Err(ApiError::Internal(
            format!("receipt parser returned HTTP {status}").into(),
        ));
    }

    let chat: LlmChatResponse = resp
        .json()
        .await
        .map_err(|e| ApiError::Internal(format!("decode receipt parser response: {e}").into()))?;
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

    #[test]
    fn decodes_llm_receipt_json_with_markdown_fences() {
        let raw = "```json\n{\"merchant\":\"Waitrose\",\"currency\":\"GBP\",\"items\":[{\"name\":\"Oat Milk\",\"total_minor\":210}],\"tax_minor\":0,\"tip_minor\":0,\"discount_minor\":0,\"total_minor\":210}\n```";
        let parsed = decode_llm_receipt_json(raw).unwrap();
        assert_eq!(parsed.merchant.as_deref(), Some("Waitrose"));
        assert_eq!(parsed.items.len(), 1);
        assert_eq!(parsed.total_minor, 210);
    }

    #[tokio::test]
    async fn openai_compatible_parser_parses_image_via_mock_endpoint() {
        use axum::{Json, http::HeaderMap, routing::post};

        let app = axum::Router::new().route(
            "/v1beta/openai/chat/completions",
            post(|headers: HeaderMap, Json(body): Json<serde_json::Value>| async move {
                assert_eq!(
                    headers.get("authorization").and_then(|v| v.to_str().ok()),
                    Some("Bearer test-gemini-key")
                );
                assert_eq!(body["model"], "gemini-2.5-flash");
                let img_url = body["messages"][0]["content"][1]["image_url"]["url"]
                    .as_str()
                    .unwrap();
                assert!(img_url.starts_with("data:image/png;base64,"));
                Json(serde_json::json!({
                    "choices": [{
                        "message": {
                            "content": "{\"merchant\":\"Pret A Manger\",\"currency\":\"GBP\",\"items\":[{\"name\":\"Flat White\",\"total_minor\":360}],\"tax_minor\":0,\"tip_minor\":0,\"discount_minor\":0,\"total_minor\":360}"
                        }
                    }]
                }))
            }),
        );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let api_url = format!(
            "http://{}/v1beta/openai/chat/completions",
            listener.local_addr().unwrap()
        );
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let parser = ConfiguredReceiptParser::from_optional_config(
            Some("test-gemini-key".into()),
            api_url,
            "gemini-2.5-flash".into(),
        );
        let parsed = parser
            .parse_receipt(b"fake-png", "image/png", None)
            .await
            .unwrap();
        assert_eq!(parsed.merchant.as_deref(), Some("Pret A Manger"));
        assert_eq!(parsed.currency, Currency::GBP);
        assert_eq!(parsed.items.len(), 1);
        assert_eq!(parsed.total_minor, 360);
    }
}
