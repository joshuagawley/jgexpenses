use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedUser,
    bank_import,
    error::{ApiError, BadRequestBody, NotFoundBody, UnauthorizedBody},
    state::AppState,
    store::BankInboxItem,
};

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct BankInboxResponse {
    pub transactions: Vec<BankInboxItem>,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct PromoteBankTxRequest {
    pub expense_id: Uuid,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct ImportBankStatementRequest {
    pub filename: String,
    pub content: String,
    pub bank_name: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct ImportBankStatementResponse {
    pub detected_format: String,
    pub bank_name: String,
    pub imported_count: usize,
    pub duplicate_count: usize,
    pub skipped_count: usize,
    pub transactions: Vec<BankInboxItem>,
}

#[utoipa::path(
    get,
    path = "/v1/bank-inbox",
    tag = "Bank inbox",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    responses(
        (status = 200, description = "Owner-private unpromoted bank transactions", body = BankInboxResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody)
    )
)]
pub async fn list_bank_inbox(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<Json<BankInboxResponse>, ApiError> {
    let transactions = state.store.list_bank_inbox(user.user_id).await?;
    Ok(Json(BankInboxResponse { transactions }))
}

#[utoipa::path(
    post,
    path = "/v1/bank-inbox/{tx_id}/dismiss",
    tag = "Bank inbox",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("tx_id" = Uuid, Path, description = "Bank transaction identifier")
    ),
    responses(
        (status = 204, description = "Bank transaction dismissed"),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 404, description = "Bank transaction not found", body = NotFoundBody)
    )
)]
pub async fn dismiss_bank_transaction(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(tx_id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    state
        .store
        .dismiss_bank_transaction(user.user_id, tx_id)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/v1/bank-inbox/{tx_id}/promote",
    tag = "Bank inbox",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("tx_id" = Uuid, Path, description = "Bank transaction identifier")
    ),
    request_body = PromoteBankTxRequest,
    responses(
        (status = 204, description = "Bank transaction marked as promoted to a group expense"),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 404, description = "Bank transaction not found", body = NotFoundBody)
    )
)]
pub async fn promote_bank_transaction(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(tx_id): Path<Uuid>,
    Json(req): Json<PromoteBankTxRequest>,
) -> Result<StatusCode, ApiError> {
    state
        .store
        .promote_bank_transaction(user.user_id, tx_id, req.expense_id)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/v1/bank-inbox/import",
    tag = "Bank inbox",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    request_body = ImportBankStatementRequest,
    responses(
        (status = 200, description = "Statement parsed and imported idempotently into caller's private bank inbox", body = ImportBankStatementResponse),
        (status = 400, description = "Unsupported or invalid statement file", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody)
    )
)]
pub async fn import_bank_statement(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Json(req): Json<ImportBankStatementRequest>,
) -> Result<Json<ImportBankStatementResponse>, ApiError> {
    let parsed =
        bank_import::parse_statement(&req.filename, &req.content, req.bank_name.as_deref())?;
    let (imported_count, duplicate_count) = state
        .store
        .import_bank_transactions(user.user_id, &parsed.transactions)
        .await?;
    let transactions = state.store.list_bank_inbox(user.user_id).await?;
    Ok(Json(ImportBankStatementResponse {
        detected_format: parsed.detected_format.to_owned(),
        bank_name: parsed.bank_name,
        imported_count,
        duplicate_count,
        skipped_count: parsed.skipped_count,
        transactions,
    }))
}

#[cfg(test)]
mod tests {
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use http_body_util::BodyExt;
    use sqlx::PgPool;
    use tower::ServiceExt;
    use uuid::Uuid;

    use super::BankInboxResponse;
    use crate::{routes::build_router, state::AppState, store::dev_seed};

    #[sqlx::test(migrations = "./migrations")]
    async fn bank_inbox_is_strictly_owner_private(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool).await);

        // Owner sees seeded private transactions.
        let owner_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/bank-inbox")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(owner_resp.status(), StatusCode::OK);
        let bytes = owner_resp.into_body().collect().await.unwrap().to_bytes();
        let inbox: BankInboxResponse = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(inbox.transactions.len(), 3);

        // Another group member sees zero of owner's bank transactions.
        let other_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/bank-inbox")
                    .header("x-dev-user-id", dev_seed::USER_NICHOLAS)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(other_resp.status(), StatusCode::OK);
        let other_bytes = other_resp.into_body().collect().await.unwrap().to_bytes();
        let other_inbox: BankInboxResponse = serde_json::from_slice(&other_bytes).unwrap();
        assert_eq!(other_inbox.transactions.len(), 0);

        // Another member cannot dismiss or promote owner's bank transaction.
        let cross_dismiss = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/bank-inbox/{}/dismiss", dev_seed::BANK_TX_1))
                    .header("x-dev-user-id", dev_seed::USER_NICHOLAS)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(cross_dismiss.status(), StatusCode::NOT_FOUND);

        // Owner can dismiss tx 1 and promote tx 2.
        let dismiss_ok = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/bank-inbox/{}/dismiss", dev_seed::BANK_TX_1))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(dismiss_ok.status(), StatusCode::NO_CONTENT);

        let promote_ok = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/bank-inbox/{}/promote", dev_seed::BANK_TX_2))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::from(format!(
                        r#"{{"expense_id":"{}"}}"#,
                        Uuid::now_v7()
                    )))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(promote_ok.status(), StatusCode::NO_CONTENT);

        // Only 1 transaction remains in owner's inbox.
        let after_resp = app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/bank-inbox")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let after_bytes = after_resp.into_body().collect().await.unwrap().to_bytes();
        let after_inbox: BankInboxResponse = serde_json::from_slice(&after_bytes).unwrap();
        assert_eq!(after_inbox.transactions.len(), 1);
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn import_bank_statement_is_idempotent_owner_private_and_preserves_bank_and_currency(
        pool: PgPool,
    ) {
        use super::ImportBankStatementResponse;

        let app = build_router(AppState::for_seeded_tests(pool).await);
        let csv = "Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\nCARD_PAYMENT,Current,2026-12-18 10:00:00,2026-12-18 10:01:00,Cafe de Flore,-18.50,0.00,EUR,COMPLETED,100.00\nCARD_PAYMENT,Current,2026-12-18 11:00:00,2026-12-18 11:01:00,Salary,500.00,0.00,EUR,COMPLETED,600.00\n";

        let import_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/bank-inbox/import")
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_NICHOLAS)
                    .body(Body::from(
                        serde_json::json!({
                            "filename": "revolut-dec.csv",
                            "content": csv,
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(import_resp.status(), StatusCode::OK);
        let body: ImportBankStatementResponse =
            serde_json::from_slice(&import_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(body.detected_format, "revolut_csv");
        assert_eq!(body.bank_name, "Revolut");
        assert_eq!(body.imported_count, 1);
        assert_eq!(body.duplicate_count, 0);
        assert_eq!(body.skipped_count, 1);
        assert_eq!(body.transactions.len(), 1);
        assert_eq!(body.transactions[0].bank, "Revolut");
        assert_eq!(body.transactions[0].currency.code(), "EUR");
        assert_eq!(body.transactions[0].amount_minor, 1850);

        // Joshua's inbox does not include Nicholas's imported transaction.
        let joshua_inbox_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/v1/bank-inbox")
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let joshua_inbox: BankInboxResponse = serde_json::from_slice(
            &joshua_inbox_resp
                .into_body()
                .collect()
                .await
                .unwrap()
                .to_bytes(),
        )
        .unwrap();
        assert!(
            !joshua_inbox
                .transactions
                .iter()
                .any(|t| t.merchant == "Cafe de Flore")
        );

        // Dismissing and re-importing does not resurrect the transaction.
        let tx_id = body.transactions[0].id;
        let dismiss = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/bank-inbox/{tx_id}/dismiss"))
                    .header("x-dev-user-id", dev_seed::USER_NICHOLAS)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(dismiss.status(), StatusCode::NO_CONTENT);

        let repeat = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/bank-inbox/import")
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", dev_seed::USER_NICHOLAS)
                    .body(Body::from(
                        serde_json::json!({
                            "filename": "revolut-dec.csv",
                            "content": csv,
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(repeat.status(), StatusCode::OK);
        let repeat_body: ImportBankStatementResponse =
            serde_json::from_slice(&repeat.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(repeat_body.imported_count, 0);
        assert_eq!(repeat_body.duplicate_count, 1);
        assert_eq!(repeat_body.transactions.len(), 0);
    }
}
