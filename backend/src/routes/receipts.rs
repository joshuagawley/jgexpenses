use axum::{
    Json,
    body::Bytes,
    extract::{Path, State},
    http::{HeaderValue, StatusCode, header::CACHE_CONTROL},
};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use chrono::{DateTime, Utc};
use jgexpenses_domain::{LineItem, Problem};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedUser,
    error::{ApiError, BadRequestBody, ForbiddenBody, NotFoundBody, UnauthorizedBody},
    pg_store::ReceiptRecord,
    receipts::{ConfiguredReceiptParser, ParsedReceipt, RECEIPT_TYPES},
    state::AppState,
};

const MAX_RECEIPT_MB: u32 = 8;
pub const MAX_RECEIPT_BYTES: usize = MAX_RECEIPT_MB as usize * 1024 * 1024;
pub const MAX_RECEIPT_BODY_BYTES: usize = 12 * 1024 * 1024;

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct UploadReceiptRequest {
    pub content_type: String,
    pub data_base64: String,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct ReceiptResponse {
    pub receipt_id: Uuid,
    pub group_id: Uuid,
    pub expense_id: Option<Uuid>,
    pub parse_status: String,
    pub merchant: Option<String>,
    pub currency: String,
    pub items: Vec<LineItem>,
    pub tax_minor: i64,
    pub tip_minor: i64,
    pub discount_minor: i64,
    pub total_minor: i64,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct ReceiptImageResponse {
    pub content_type: String,
    pub data_base64: String,
}

fn extension_for_content_type(
    content_type: &str,
) -> Result<(&'static str, &'static str), ApiError> {
    RECEIPT_TYPES
        .into_iter()
        .find(|(_, known)| *known == content_type)
        .ok_or_else(|| ApiError::BadRequest(Problem::UnsupportedReceipt.into()))
}

fn content_type_for_key(object_key: &str) -> &'static str {
    RECEIPT_TYPES
        .into_iter()
        .find(|(ext, _)| object_key.ends_with(ext))
        .map_or("image/jpeg", |(_, content_type)| content_type)
}

async fn parse_receipt_or_fallback(
    parser: &ConfiguredReceiptParser,
    group_id: Uuid,
    receipt_id: Uuid,
    bytes: &[u8],
    content_type: &str,
    base64_hint: Option<&str>,
) -> (&'static str, ParsedReceipt) {
    match parser.parse_receipt(bytes, content_type, base64_hint).await {
        Ok(parsed) => {
            let status = if parsed.items.is_empty() {
                "needs_review"
            } else {
                "parsed"
            };
            (status, parsed)
        }
        Err(err) => {
            tracing::warn!(error = %err, %group_id, %receipt_id, "receipt parser failed; saving for manual review");
            ("failed", ParsedReceipt::EMPTY)
        }
    }
}

fn receipt_response_from_record(rec: ReceiptRecord) -> ReceiptResponse {
    let parsed = rec.parsed_payload.unwrap_or(ParsedReceipt::EMPTY);
    ReceiptResponse {
        receipt_id: rec.id,
        group_id: rec.group_id,
        expense_id: rec.expense_id,
        parse_status: rec.parse_status,
        merchant: parsed.merchant,
        currency: parsed.currency.code().to_owned(),
        items: parsed.items,
        tax_minor: parsed.tax_minor,
        tip_minor: parsed.tip_minor,
        discount_minor: parsed.discount_minor,
        total_minor: parsed.total_minor,
        created_at: rec.created_at,
    }
}

fn decode_receipt_payload(
    content_type: &str,
    data_base64: &str,
) -> Result<(&'static str, &'static str, Bytes), ApiError> {
    let (ext, canonical_ct) = extension_for_content_type(content_type.trim())?;
    let bytes = BASE64
        .decode(data_base64.trim())
        .map_err(|_| ApiError::BadRequest("invalid base64 receipt payload".into()))?;
    if bytes.is_empty() {
        return Err(ApiError::BadRequest(
            Problem::ReceiptSize {
                max_mb: MAX_RECEIPT_MB,
            }
            .into(),
        ));
    }
    if bytes.len() > MAX_RECEIPT_BYTES {
        return Err(ApiError::BadRequest(
            Problem::ReceiptSize {
                max_mb: MAX_RECEIPT_MB,
            }
            .into(),
        ));
    }
    Ok((ext, canonical_ct, Bytes::from(bytes)))
}

#[utoipa::path(
    post,
    path = "/v1/groups/{group_id}/expenses/{expense_id}/receipt",
    tag = "Receipts",
    security(("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier"),
        ("expense_id" = Uuid, Path, description = "Expense identifier")
    ),
    request_body = UploadReceiptRequest,
    responses(
        (status = 201, description = "Receipt stored, parsed, and appended to event log", body = ReceiptResponse),
        (status = 400, description = "Invalid receipt payload", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a group member", body = ForbiddenBody),
        (status = 404, description = "Group not found", body = NotFoundBody)
    )
)]
pub async fn upload_receipt(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path((group_id, expense_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UploadReceiptRequest>,
) -> Result<(StatusCode, Json<ReceiptResponse>), ApiError> {
    let UploadReceiptRequest {
        content_type: raw_content_type,
        data_base64,
    } = req;
    let (ext, content_type, bytes) = decode_receipt_payload(&raw_content_type, &data_base64)?;
    drop(raw_content_type);

    // Free the raw base64 string early unless an LLM image parser can reuse it without re-encoding.
    let keep_base64_for_llm = content_type != "text/plain"
        && matches!(
            state.receipt_parser,
            ConfiguredReceiptParser::OpenAiCompatible { .. }
        );
    let mut data_base64 = if keep_base64_for_llm {
        Some(data_base64)
    } else {
        drop(data_base64);
        None
    };

    state
        .store
        .verify_group_member(group_id, user.user_id)
        .await?;

    let receipt_id = Uuid::now_v7();
    let object_key = format!("groups/{group_id}/receipts/{receipt_id}.{ext}");
    state
        .object_store
        .put_object(&object_key, bytes.clone())
        .await?;

    let (parse_status, parsed) = parse_receipt_or_fallback(
        &state.receipt_parser,
        group_id,
        receipt_id,
        &bytes,
        content_type,
        data_base64.as_deref().map(str::trim),
    )
    .await;
    drop(data_base64.take());
    drop(bytes);

    let record = state
        .store
        .save_receipt_and_append_event(
            receipt_id,
            group_id,
            expense_id,
            user.user_id,
            object_key,
            parse_status,
            parsed,
        )
        .await?;

    Ok((
        StatusCode::CREATED,
        Json(receipt_response_from_record(record)),
    ))
}

#[utoipa::path(
    get,
    path = "/v1/groups/{group_id}/receipts/{receipt_id}",
    tag = "Receipts",
    security(("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier"),
        ("receipt_id" = Uuid, Path, description = "Receipt identifier")
    ),
    responses(
        (status = 200, description = "Stored receipt metadata and parsed payload", body = ReceiptResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a group member", body = ForbiddenBody),
        (status = 404, description = "Receipt not found", body = NotFoundBody)
    )
)]
pub async fn get_receipt(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path((group_id, receipt_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<ReceiptResponse>, ApiError> {
    let record = state
        .store
        .get_receipt(group_id, receipt_id, user.user_id)
        .await?;
    Ok(Json(receipt_response_from_record(record)))
}

#[utoipa::path(
    get,
    path = "/v1/groups/{group_id}/receipts/{receipt_id}/image",
    tag = "Receipts",
    security(("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier"),
        ("receipt_id" = Uuid, Path, description = "Receipt identifier")
    ),
    responses(
        (status = 200, description = "Stored receipt bytes as base64", body = ReceiptImageResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a group member", body = ForbiddenBody),
        (status = 404, description = "Receipt not found", body = NotFoundBody)
    )
)]
pub async fn get_receipt_image(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path((group_id, receipt_id)): Path<(Uuid, Uuid)>,
) -> Result<
    (
        [(axum::http::header::HeaderName, HeaderValue); 1],
        Json<ReceiptImageResponse>,
    ),
    ApiError,
> {
    let record = state
        .store
        .get_receipt(group_id, receipt_id, user.user_id)
        .await?;
    let bytes = state.object_store.get_object(&record.object_key).await?;
    Ok((
        [(
            CACHE_CONTROL,
            HeaderValue::from_static("private, max-age=31536000, immutable"),
        )],
        Json(ReceiptImageResponse {
            content_type: content_type_for_key(&record.object_key).to_owned(),
            data_base64: BASE64.encode(&bytes),
        }),
    ))
}

#[utoipa::path(
    post,
    path = "/v1/groups/{group_id}/receipts/{receipt_id}/reparse",
    tag = "Receipts",
    security(("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier"),
        ("receipt_id" = Uuid, Path, description = "Receipt identifier")
    ),
    responses(
        (status = 200, description = "Receipt re-parsed and appended to event log", body = ReceiptResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a group member", body = ForbiddenBody),
        (status = 404, description = "Receipt not found", body = NotFoundBody)
    )
)]
pub async fn reparse_receipt(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path((group_id, receipt_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<ReceiptResponse>, ApiError> {
    let record = state
        .store
        .get_receipt(group_id, receipt_id, user.user_id)
        .await?;
    let bytes = state.object_store.get_object(&record.object_key).await?;
    let content_type = content_type_for_key(&record.object_key);
    let (parse_status, parsed) = parse_receipt_or_fallback(
        &state.receipt_parser,
        group_id,
        receipt_id,
        &bytes,
        content_type,
        None,
    )
    .await;
    drop(bytes);

    let updated = state
        .store
        .update_receipt_parse_and_append_event(
            receipt_id,
            group_id,
            user.user_id,
            parse_status,
            parsed,
        )
        .await?;
    Ok(Json(receipt_response_from_record(updated)))
}

#[cfg(test)]
mod tests;
