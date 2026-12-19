pub mod auth;
pub mod bank_inbox;
pub mod client_errors;
pub mod health;
pub mod receipts;
pub mod sync;

use axum::body::Bytes;
use axum::http::{HeaderValue, header::CONTENT_TYPE};
use axum::{Router, extract::DefaultBodyLimit, routing::get};
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    services::{ServeDir, ServeFile},
    trace::{DefaultMakeSpan, TraceLayer},
};
use tracing::Level;
use utoipa::OpenApi;
use utoipa_axum::{router::OpenApiRouter, routes};
use utoipa_scalar::{Scalar, Servable};

use crate::{openapi::ApiDoc, state::AppState};

fn receipts_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(receipts::get_receipt))
        .routes(routes!(receipts::get_receipt_image))
        .merge(
            OpenApiRouter::new()
                .routes(routes!(receipts::upload_receipt))
                .layer(DefaultBodyLimit::max(receipts::MAX_RECEIPT_BODY_BYTES)),
        )
}

pub fn api_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi())
        .routes(routes!(health::healthz))
        .routes(routes!(auth::auth_config))
        .routes(routes!(auth::me))
        .routes(routes!(sync::list_groups, sync::create_group))
        .routes(routes!(sync::sync_group))
        .routes(routes!(sync::add_group_member))
        .routes(routes!(sync::create_group_invite))
        .routes(routes!(sync::join_group_invite))
        .routes(routes!(bank_inbox::list_bank_inbox))
        .routes(routes!(bank_inbox::dismiss_bank_transaction))
        .routes(routes!(bank_inbox::promote_bank_transaction))
        .merge(receipts_router())
        .merge(
            OpenApiRouter::new()
                .routes(routes!(client_errors::report_client_error))
                .layer(DefaultBodyLimit::max(client_errors::MAX_REPORT_BYTES)),
        )
}

pub fn openapi_spec() -> utoipa::openapi::OpenApi {
    api_router().split_for_parts().1
}

pub fn build_router(state: AppState) -> Router {
    let cors = if state.cors_origins.is_empty() {
        CorsLayer::permissive()
    } else {
        let origins: Vec<HeaderValue> = state
            .cors_origins
            .iter()
            .filter_map(|origin| HeaderValue::from_str(origin).ok())
            .collect();
        CorsLayer::very_permissive().allow_origin(AllowOrigin::list(origins))
    };

    let (router, api) = api_router().split_for_parts();
    let openapi_json = Bytes::from(api.to_json().unwrap_or_else(|_| "{}".into()));

    let router = router
        .route(
            "/openapi.json",
            get(move || {
                let body = openapi_json.clone();
                async move {
                    (
                        [(CONTENT_TYPE, HeaderValue::from_static("application/json"))],
                        body,
                    )
                }
            }),
        )
        .merge(Scalar::with_url("/docs", api));

    let router = if let Some(dir) = state.static_dir.as_deref() {
        router.fallback_service(
            ServeDir::new(dir).fallback(ServeFile::new(format!("{dir}/index.html"))),
        )
    } else {
        router
    };

    router
        .layer(cors)
        // INFO span so app logs (e.g. `api_error`) carry method and uri in production.
        .layer(TraceLayer::new_for_http().make_span_with(DefaultMakeSpan::new().level(Level::INFO)))
        .with_state(state)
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

    use super::build_router;
    use crate::state::AppState;

    #[tokio::test]
    async fn openapi_json_and_scalar_docs_are_served() {
        let pool = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        let app = build_router(AppState::for_tests_with_pool(pool));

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
            "/v1/auth/config",
            "/v1/me",
            "/v1/groups",
            "/v1/groups/{group_id}/sync",
            "/v1/groups/{group_id}/members",
            "/v1/groups/{group_id}/invites",
            "/v1/invites/{code}/join",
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

    #[tokio::test]
    async fn serves_static_spa_with_index_fallback_when_static_dir_set() {
        let dir = std::env::temp_dir().join(format!("jgexpenses_static_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("index.html"),
            "<!doctype html><html><body>JGExpenses SPA</body></html>",
        )
        .unwrap();

        let pool = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        let mut state = AppState::for_tests_with_pool(pool);
        state.inner_mut().static_dir = Some(dir.to_string_lossy().into_owned());
        let app = build_router(state);

        let root_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(root_resp.status(), StatusCode::OK);
        let root_body = String::from_utf8(
            root_resp
                .into_body()
                .collect()
                .await
                .unwrap()
                .to_bytes()
                .to_vec(),
        )
        .unwrap();
        assert!(root_body.contains("JGExpenses SPA"));

        let fallback_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/unknown/client/route")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(fallback_resp.status(), StatusCode::OK);
        let fallback_body = String::from_utf8(
            fallback_resp
                .into_body()
                .collect()
                .await
                .unwrap()
                .to_bytes()
                .to_vec(),
        )
        .unwrap();
        assert!(fallback_body.contains("JGExpenses SPA"));

        let health_resp = app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/healthz")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(health_resp.status(), StatusCode::OK);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
