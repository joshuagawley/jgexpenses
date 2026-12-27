//! The backend's HTTP API: payloads, error mapping and retries.

use std::collections::BTreeMap;
use std::time::Duration;

use chrono::{DateTime, Utc};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{AppError, ErrorKind};
use crate::platform::{HttpRequest, HttpResponse, Platform};

pub type Headers = BTreeMap<String, String>;

#[derive(Debug, Clone, Deserialize)]
pub struct Member {
    pub user_id: String,
    pub display_name: String,
    pub email: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Group {
    #[serde(rename = "group_id")]
    pub id: String,
    pub name: String,
    pub base_currency: String,
    #[serde(default)]
    pub current_seq: i64,
    #[serde(default)]
    pub active_scheduled_settlement_count: i64,
    #[serde(default)]
    pub active_recurring_expense_count: i64,
    pub members: Vec<Member>,
}

#[derive(Deserialize)]
pub struct Groups {
    pub groups: Vec<Group>,
}

#[derive(Deserialize)]
pub struct RemovedMember {
    #[serde(default)]
    pub group: Option<Group>,
    pub group_deleted: bool,
}

#[derive(Deserialize)]
pub struct Me {
    pub user_id: String,
    pub display_name: String,
    pub email: String,
    pub needs_display_name: bool,
}

#[derive(Deserialize)]
pub struct AuthConfigBody {
    pub oidc_enabled: bool,
    #[serde(default)]
    pub neon_auth_url: Option<String>,
    /// Sent by development servers only.
    #[serde(default)]
    pub allow_dev_auth: bool,
    #[serde(default)]
    pub dev_users: Vec<Member>,
}

#[derive(Deserialize)]
pub struct BankRow {
    pub id: String,
    pub iso_date: String,
    pub merchant: String,
    pub bank: String,
    pub amount_minor: i64,
    pub currency: String,
}

#[derive(Deserialize)]
pub struct BankInbox {
    pub transactions: Vec<BankRow>,
}

#[derive(Deserialize)]
pub struct ImportedStatement {
    pub bank_name: String,
    pub imported_count: u64,
    pub duplicate_count: u64,
    pub skipped_count: u64,
    pub transactions: Vec<BankRow>,
}

#[derive(Deserialize)]
pub struct Invite {
    pub code: String,
    pub group_id: String,
    pub expires_at: String,
    #[serde(default)]
    pub use_count: i64,
}

#[derive(Deserialize)]
pub struct Invites {
    pub invites: Vec<Invite>,
}

#[derive(Deserialize)]
pub struct ReceiptImage {
    pub content_type: String,
    pub data_base64: String,
}

/// Machine-readable failure sent with most 4xx responses.
#[derive(Deserialize)]
struct ErrorBody {
    code: String,
    error: String,
}

const MAX_BACKOFF_STEPS: u32 = 3;

const fn is_transient(status: u16) -> bool {
    matches!(status, 408 | 429 | 500 | 502 | 503 | 504)
}

/// Turns an error response into the failure the user should see.
fn to_error(response: &HttpResponse) -> AppError {
    let status = response.status;
    let detail = serde_json::from_str::<ErrorBody>(&response.body)
        .ok()
        .map(|b| {
            if b.error.is_empty() {
                format!("Request failed ({})", b.code)
            } else {
                b.error
            }
        });
    let (kind, fallback) = match status {
        401 => (
            ErrorKind::Unauthenticated,
            "Your session has expired. Please sign in again.".to_owned(),
        ),
        408 | 429 | 500.. => (
            ErrorKind::Network,
            format!("The server is unavailable ({status}). Try again shortly."),
        ),
        _ => (ErrorKind::ApiRejected, format!("Request failed ({status})")),
    };
    AppError::new(kind, detail.unwrap_or(fallback)).with_status(status)
}

fn retry_after(response: &HttpResponse, now: DateTime<Utc>) -> Option<Duration> {
    let raw = response.retry_after.as_deref()?.trim();
    if let Ok(seconds) = raw.parse() {
        return Some(Duration::from_secs(seconds));
    }
    let at = DateTime::parse_from_rfc2822(raw).ok()?;
    (at.with_timezone(&Utc) - now).to_std().ok()
}

/// Exponential backoff from 250 ms, jittered between 80% and 120%.
fn backoff(attempt: u32) -> Duration {
    let base = Duration::from_millis(250) * 2_u32.pow(attempt.min(MAX_BACKOFF_STEPS));
    let random = Uuid::now_v7().as_bytes()[15];
    base * (80 + u32::from(random) * 40 / 255) / 100
}

/// Sends a request, retrying connection failures and transient statuses up to `retries` times.
pub async fn send(
    platform: &dyn Platform,
    request: HttpRequest,
    retries: u32,
) -> Result<HttpResponse, AppError> {
    let mut attempt = 0;
    loop {
        let result = platform.http(request.clone()).await;
        let server_delay = match &result {
            Ok(response) if !is_transient(response.status) => None,
            Ok(response) => Some(retry_after(response, Utc::now()).unwrap_or_default()),
            Err(_) => Some(Duration::ZERO),
        };
        if let Some(delay) = server_delay.filter(|_| attempt < retries) {
            platform.sleep(delay.max(backoff(attempt))).await;
            attempt += 1;
            continue;
        }
        let response = result.map_err(|e| {
            platform.warn(&format!("{} {} failed: {e}", request.method, request.path));
            AppError::new(
                ErrorKind::Network,
                "Network request failed. Check your connection and try again.",
            )
        })?;
        return if (200..300).contains(&response.status) {
            Ok(response)
        } else {
            Err(to_error(&response))
        };
    }
}

pub fn request(
    method: &'static str,
    path: impl Into<String>,
    headers: Headers,
    body: Option<&impl Serialize>,
) -> Result<HttpRequest, AppError> {
    Ok(HttpRequest {
        method,
        path: path.into(),
        headers,
        body: body.map(serde_json::to_string).transpose()?,
    })
}

pub fn decode<T: DeserializeOwned>(response: &HttpResponse) -> Result<T, AppError> {
    serde_json::from_str(&response.body)
        .map_err(|e| AppError::local(format!("Invalid server response: {e}")))
}

/// Escapes one path segment.
pub fn segment(raw: &str) -> String {
    use std::fmt::Write as _;

    raw.bytes().fold(String::new(), |mut out, b| {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(char::from(b));
        } else {
            let _ = write!(out, "%{b:02X}");
        }
        out
    })
}
