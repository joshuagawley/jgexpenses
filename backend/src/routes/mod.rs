pub mod bank_inbox;
pub mod health;
pub mod sync;

use axum::{Json, Router, routing::get, routing::post};
use tower_http::{cors::CorsLayer, trace::TraceLayer};
use utoipa::OpenApi;
use utoipa_scalar::{Scalar, Servable};

use crate::{openapi::ApiDoc, state::AppState};

async fn openapi_json() -> Json<utoipa::openapi::OpenApi> {
    Json(ApiDoc::openapi())
}

pub fn build_router(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(health::healthz))
        .route("/openapi.json", get(openapi_json))
        .merge(Scalar::with_url("/docs", ApiDoc::openapi()))
        .route(
            "/v1/groups",
            get(sync::list_groups).post(sync::create_group),
        )
        .route("/v1/groups/{group_id}/sync", post(sync::sync_group))
        .route("/v1/bank-inbox", get(bank_inbox::list_bank_inbox))
        .route(
            "/v1/bank-inbox/{tx_id}/dismiss",
            post(bank_inbox::dismiss_bank_transaction),
        )
        .route(
            "/v1/bank-inbox/{tx_id}/promote",
            post(bank_inbox::promote_bank_transaction),
        )
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    use super::build_router;
    use crate::state::AppState;

    #[tokio::test]
    async fn openapi_json_and_scalar_docs_are_served() {
        let app = build_router(AppState::for_tests());

        let json_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/openapi.json")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(json_resp.status(), StatusCode::OK);
        let json_bytes = json_resp.into_body().collect().await.unwrap().to_bytes();
        let spec: serde_json::Value = serde_json::from_slice(&json_bytes).unwrap();
        let version = spec["openapi"].as_str().unwrap_or("");
        assert!(
            version.starts_with("3.1"),
            "expected OpenAPI 3.1.x, got {version}"
        );
        let paths = spec["paths"].as_object().unwrap();
        for expected in [
            "/healthz",
            "/v1/groups",
            "/v1/groups/{group_id}/sync",
            "/v1/bank-inbox",
            "/v1/bank-inbox/{tx_id}/dismiss",
            "/v1/bank-inbox/{tx_id}/promote",
        ] {
            assert!(
                paths.contains_key(expected),
                "missing path {expected} in OpenAPI spec"
            );
        }

        let docs_resp = app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/docs")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(docs_resp.status(), StatusCode::OK);
        let docs_bytes = docs_resp.into_body().collect().await.unwrap().to_bytes();
        let html = String::from_utf8(docs_bytes.to_vec()).unwrap();
        assert!(html.to_lowercase().contains("scalar"));
        assert!(html.contains("JGExpenses API"));
    }
}
