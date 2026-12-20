use axum::{
    Json,
    body::Bytes,
    extract::{Path, State},
    http::{HeaderValue, StatusCode, header::CACHE_CONTROL},
};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use chrono::{DateTime, Utc};
use jgexpenses_domain::{Currency, LineItem};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedUser,
    error::{ApiError, BadRequestBody, ForbiddenBody, NotFoundBody, UnauthorizedBody},
    pg_store::ReceiptRecord,
    ports::{ObjectStore, ParsedReceipt, ReceiptParser},
    receipts::ConfiguredReceiptParser,
    state::AppState,
};

pub const MAX_RECEIPT_BYTES: usize = 8 * 1024 * 1024;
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
    match content_type {
        "image/jpeg" => Ok(("jpg", "image/jpeg")),
        "image/png" => Ok(("png", "image/png")),
        "image/webp" => Ok(("webp", "image/webp")),
        "text/plain" => Ok(("txt", "text/plain")),
        other => Err(ApiError::BadRequest(format!(
            "unsupported receipt content_type: {other}"
        ))),
    }
}

fn content_type_for_key(object_key: &str) -> &'static str {
    match std::path::Path::new(object_key)
        .extension()
        .and_then(|e| e.to_str())
    {
        Some(ext) if ext.eq_ignore_ascii_case("png") => "image/png",
        Some(ext) if ext.eq_ignore_ascii_case("webp") => "image/webp",
        Some(ext) if ext.eq_ignore_ascii_case("txt") => "text/plain",
        _ => "image/jpeg",
    }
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
            (
                "failed",
                ParsedReceipt {
                    merchant: None,
                    currency: Currency::GBP,
                    items: Vec::new(),
                    tax_minor: 0,
                    tip_minor: 0,
                    discount_minor: 0,
                    total_minor: 0,
                },
            )
        }
    }
}

fn receipt_response_from_record(rec: ReceiptRecord) -> ReceiptResponse {
    let parsed = rec.parsed_payload.unwrap_or(ParsedReceipt {
        merchant: None,
        currency: Currency::GBP,
        items: Vec::new(),
        tax_minor: 0,
        tip_minor: 0,
        discount_minor: 0,
        total_minor: 0,
    });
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
            "receipt payload must not be empty".into(),
        ));
    }
    if bytes.len() > MAX_RECEIPT_BYTES {
        return Err(ApiError::BadRequest(format!(
            "receipt exceeds {MAX_RECEIPT_BYTES} byte limit"
        )));
    }
    Ok((ext, canonical_ct, Bytes::from(bytes)))
}

#[utoipa::path(
    post,
    path = "/v1/groups/{group_id}/expenses/{expense_id}/receipt",
    tag = "Receipts",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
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
        .put_object(&object_key, bytes.clone(), content_type)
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
    security(("dev_user_id" = []), ("bearer_auth" = [])),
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
    security(("dev_user_id" = []), ("bearer_auth" = [])),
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
    security(("dev_user_id" = []), ("bearer_auth" = [])),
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
mod tests {
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
    use http_body_util::BodyExt;
    use jgexpenses_domain::{EventKind, SyncRequest, SyncResponse};
    use sqlx::PgPool;
    use tower::ServiceExt;
    use uuid::Uuid;

    use super::{ReceiptImageResponse, ReceiptResponse};
    use crate::{routes::build_router, state::AppState, store::dev_seed};

    async fn post_receipt(
        app: &axum::Router,
        group_id: &str,
        expense_id: Uuid,
        user_id: &str,
        content_type: &str,
        bytes: &[u8],
    ) -> (StatusCode, Vec<u8>) {
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!(
                        "/v1/groups/{group_id}/expenses/{expense_id}/receipt"
                    ))
                    .header("x-dev-user-id", user_id)
                    .header("content-type", "application/json")
                    .body(Body::from(
                        serde_json::json!({
                            "content_type": content_type,
                            "data_base64": BASE64.encode(bytes),
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = resp.status();
        let body = resp
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec();
        (status, body)
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn uploads_parses_text_receipt_and_syncs_event(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool).await);
        let group_id = Uuid::parse_str(dev_seed::GROUP_TWINS).unwrap();
        let expense_id = Uuid::now_v7();
        let raw_receipt = "Tesco\nMilk £1.50\nBread £2.50\nClubcard Discount -£0.50\nTotal £3.50\n";

        let (status, bytes) = post_receipt(
            &app,
            dev_seed::GROUP_TWINS,
            expense_id,
            dev_seed::USER_JOSHUA,
            "text/plain",
            raw_receipt.as_bytes(),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        let uploaded: ReceiptResponse = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(uploaded.parse_status, "parsed");
        assert_eq!(uploaded.merchant.as_deref(), Some("Tesco"));
        assert_eq!(uploaded.items.len(), 2);
        assert_eq!(uploaded.discount_minor, 50);

        let sync_resp = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{group_id}/sync"))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .header("content-type", "application/json")
                    .body(Body::from(
                        serde_json::to_vec(&SyncRequest {
                            group_id,
                            last_seq: 0,
                            commands: vec![],
                            fx_since: None,
                            limit: None,
                        })
                        .unwrap(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(sync_resp.status(), StatusCode::OK);
        let sync_body: SyncResponse =
            serde_json::from_slice(&sync_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert!(sync_body.events.iter().any(|ev| {
            matches!(&ev.kind, EventKind::ReceiptParsed { receipt_id, .. } if *receipt_id == uploaded.receipt_id)
        }));
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn stores_and_returns_jpeg_receipt_and_enforces_access_control(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool).await);
        let expense_id = Uuid::now_v7();
        let jpeg_bytes = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10];

        let (forbidden, _) = post_receipt(
            &app,
            dev_seed::GROUP_MEGAN_JOSH,
            expense_id,
            dev_seed::USER_NICHOLAS,
            "image/jpeg",
            &jpeg_bytes,
        )
        .await;
        assert_eq!(forbidden, StatusCode::FORBIDDEN);

        let (bad_type, _) = post_receipt(
            &app,
            dev_seed::GROUP_TWINS,
            expense_id,
            dev_seed::USER_JOSHUA,
            "application/pdf",
            b"%PDF",
        )
        .await;
        assert_eq!(bad_type, StatusCode::BAD_REQUEST);

        let (ok_status, ok_bytes) = post_receipt(
            &app,
            dev_seed::GROUP_TWINS,
            expense_id,
            dev_seed::USER_JOSHUA,
            "image/jpeg",
            &jpeg_bytes,
        )
        .await;
        assert_eq!(ok_status, StatusCode::CREATED);
        let rec: ReceiptResponse = serde_json::from_slice(&ok_bytes).unwrap();
        assert_eq!(rec.parse_status, "needs_review");

        let img_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(format!(
                        "/v1/groups/{}/receipts/{}/image",
                        dev_seed::GROUP_TWINS,
                        rec.receipt_id
                    ))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(img_resp.status(), StatusCode::OK);
        let img: ReceiptImageResponse =
            serde_json::from_slice(&img_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(img.content_type, "image/jpeg");
        assert_eq!(BASE64.decode(img.data_base64).unwrap(), jpeg_bytes);

        let wrong_group = app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri(format!(
                        "/v1/groups/{}/receipts/{}",
                        dev_seed::GROUP_MEGAN_JOSH,
                        rec.receipt_id
                    ))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(wrong_group.status(), StatusCode::NOT_FOUND);
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn reparses_existing_receipt_updates_status_and_appends_event(pool: PgPool) {
        use axum::{Json, routing::post};

        let mock_llm = axum::Router::new().route(
            "/v1beta/openai/chat/completions",
            post(|| async {
                Json(serde_json::json!({
                    "choices": [{
                        "message": {
                            "content": "{\"merchant\":\"Waitrose\",\"currency\":\"GBP\",\"items\":[{\"name\":\"Sourdough\",\"total_minor\":280},{\"name\":\"Butter\",\"total_minor\":220}],\"tax_minor\":0,\"tip_minor\":0,\"discount_minor\":0,\"total_minor\":500}"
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
        tokio::spawn(async move { axum::serve(listener, mock_llm).await.unwrap() });

        let mut state = AppState::for_seeded_tests(pool).await;
        let group_id = Uuid::parse_str(dev_seed::GROUP_TWINS).unwrap();
        let expense_id = Uuid::now_v7();
        let jpeg_bytes = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10];

        // Initially uploaded with Fallback parser -> needs_review with 0 items.
        let app_initial = build_router(state.clone());
        let (status, bytes) = post_receipt(
            &app_initial,
            dev_seed::GROUP_TWINS,
            expense_id,
            dev_seed::USER_JOSHUA,
            "image/jpeg",
            &jpeg_bytes,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
        let uploaded: ReceiptResponse = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(uploaded.parse_status, "needs_review");
        assert_eq!(uploaded.items.len(), 0);

        // Enable vision parser and reparse the stored receipt.
        state.inner_mut().receipt_parser =
            crate::receipts::ConfiguredReceiptParser::from_optional_config(
                Some("test-key".into()),
                api_url,
                "gemini-2.5-flash".into(),
            );
        let app_reparse = build_router(state);

        let forbidden = app_reparse
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!(
                        "/v1/groups/{}/receipts/{}/reparse",
                        dev_seed::GROUP_MEGAN_JOSH,
                        uploaded.receipt_id
                    ))
                    .header("x-dev-user-id", dev_seed::USER_NICHOLAS)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(forbidden.status(), StatusCode::FORBIDDEN);

        let ok = app_reparse
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!(
                        "/v1/groups/{}/receipts/{}/reparse",
                        dev_seed::GROUP_TWINS,
                        uploaded.receipt_id
                    ))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ok.status(), StatusCode::OK);
        let reparsed: ReceiptResponse =
            serde_json::from_slice(&ok.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(reparsed.parse_status, "parsed");
        assert_eq!(reparsed.merchant.as_deref(), Some("Waitrose"));
        assert_eq!(reparsed.items.len(), 2);

        let sync_resp = app_reparse
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{group_id}/sync"))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .header("content-type", "application/json")
                    .body(Body::from(
                        serde_json::to_vec(&SyncRequest {
                            group_id,
                            last_seq: 0,
                            commands: vec![],
                            fx_since: None,
                            limit: None,
                        })
                        .unwrap(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(sync_resp.status(), StatusCode::OK);
        let sync_body: SyncResponse =
            serde_json::from_slice(&sync_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        let receipt_events = sync_body
            .events
            .iter()
            .filter(|ev| {
                matches!(
                    &ev.kind,
                    EventKind::ReceiptParsed { receipt_id, merchant, .. }
                        if *receipt_id == uploaded.receipt_id && merchant.as_deref() == Some("Waitrose")
                )
            })
            .count();
        assert_eq!(receipt_events, 1);
    }
}
