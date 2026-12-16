use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedUser,
    error::{ApiError, NotFoundBody, UnauthorizedBody},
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
}
