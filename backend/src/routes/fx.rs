use axum::{Json, extract::State, http::HeaderMap};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use crate::{
    error::{ApiError, UnauthorizedBody},
    state::AppState,
};

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct FxRefreshResponse {
    pub rate_date: NaiveDate,
    pub base_currencies: Vec<String>,
    pub rates_upserted: usize,
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0_u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub(crate) async fn authorize_internal_scheduler(
    headers: &HeaderMap,
    state: &AppState,
) -> Result<(), ApiError> {
    let bearer = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "));

    if let (Some(expected), Some(token)) = (state.fx_refresh_token.as_deref(), bearer)
        && constant_time_eq(expected.as_bytes(), token.as_bytes())
    {
        return Ok(());
    }

    if let (Some(verifier), Some(expected_sa), Some(token)) = (
        state.fx_scheduler_oidc.as_ref(),
        state.fx_scheduler_service_account.as_deref(),
        bearer,
    ) {
        let claims = verifier.verify(token).await?;
        if claims.email.as_deref() == Some(expected_sa) && claims.email_verified == Some(true) {
            return Ok(());
        }
        return Err(ApiError::Unauthorized(
            "scheduler OIDC service account mismatch".into(),
        ));
    }

    if state.allow_dev_auth {
        return Ok(());
    }

    Err(ApiError::Unauthorized(
        "missing or invalid FX refresh credentials".into(),
    ))
}

#[utoipa::path(
    post,
    path = "/v1/internal/fx/refresh",
    tag = "System",
    security(("bearer_auth" = [])),
    responses(
        (status = 200, description = "Fetched and upserted latest daily ECB/Frankfurter FX rates", body = FxRefreshResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody)
    )
)]
pub async fn refresh_fx_rates(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<FxRefreshResponse>, ApiError> {
    authorize_internal_scheduler(&headers, &state).await?;
    let report = state.fx_ingestor.refresh_all_active().await?;
    Ok(Json(FxRefreshResponse {
        rate_date: report.rate_date,
        base_currencies: report
            .base_currencies
            .into_iter()
            .map(|c| c.code().to_owned())
            .collect(),
        rates_upserted: report.rates_upserted,
    }))
}

#[cfg(test)]
mod tests {
    use axum::{
        Json,
        body::Body,
        http::{Request, StatusCode},
        routing::get,
    };
    use http_body_util::BodyExt;
    use jgexpenses_domain::{Currency, Decimal, SyncRequest, SyncResponse};
    use sqlx::PgPool;
    use tower::ServiceExt;
    use uuid::Uuid;

    use super::FxRefreshResponse;
    use crate::{
        fx::{FrankfurterFxProvider, FxIngestor},
        routes::build_router,
        state::AppState,
        store::dev_seed,
    };

    async fn spawn_mock_frankfurter() -> String {
        let app = axum::Router::new().route(
            "/v1/latest",
            get(|| async {
                Json(serde_json::json!({
                    "amount": 1.0,
                    "base": "EUR",
                    "date": "2026-12-19",
                    "rates": {
                        "GBP": 0.855,
                        "USD": 1.08,
                        "JPY": 165.0
                    }
                }))
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/v1", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        url
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn refresh_fx_rates_requires_auth_upserts_idempotently_and_syncs_to_groups(pool: PgPool) {
        let fx_url = spawn_mock_frankfurter().await;
        let mut state = AppState::for_seeded_tests(pool).await;
        {
            let store = state.store.clone();
            let inner = state.inner_mut();
            inner.allow_dev_auth = false;
            inner.fx_refresh_token = Some("fx-secret-token".into());
            inner.fx_ingestor = FxIngestor::new(FrankfurterFxProvider::new(&fx_url), store, true);
        }
        let app = build_router(state.clone());

        let unauth = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/internal/fx/refresh")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

        let wrong_tok = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/internal/fx/refresh")
                    .header("authorization", "Bearer wrong")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(wrong_tok.status(), StatusCode::UNAUTHORIZED);

        let ok = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/internal/fx/refresh")
                    .header("authorization", "Bearer fx-secret-token")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ok.status(), StatusCode::OK);
        let parsed: FxRefreshResponse =
            serde_json::from_slice(&ok.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(parsed.rate_date.to_string(), "2026-12-19");
        assert!(parsed.base_currencies.contains(&"GBP".to_owned()));
        assert_eq!(parsed.rates_upserted, 9);

        // Repeat call is idempotent.
        let repeat = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/internal/fx/refresh")
                    .header("authorization", "Bearer fx-secret-token")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(repeat.status(), StatusCode::OK);

        // Newly ingested JPY->GBP rate is returned on group sync.
        let mut dev_state = state;
        dev_state.inner_mut().allow_dev_auth = true;
        let sync_app = build_router(dev_state);
        let twins = Uuid::parse_str(dev_seed::GROUP_TWINS).unwrap();
        let sync_resp = sync_app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{twins}/sync"))
                    .header("x-dev-user-id", dev_seed::USER_JOSHUA)
                    .header("content-type", "application/json")
                    .body(Body::from(
                        serde_json::to_vec(&SyncRequest::new(twins, 0, vec![])).unwrap(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(sync_resp.status(), StatusCode::OK);
        let body: SyncResponse =
            serde_json::from_slice(&sync_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert!(body.fx_rates.iter().any(|r| {
            r.from == Currency::JPY
                && r.to == Currency::GBP
                && r.rate_date.to_string() == "2026-12-19"
                && r.rate > Decimal::ZERO
        }));
    }
}
