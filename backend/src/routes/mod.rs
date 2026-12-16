pub mod auth;
pub mod bank_inbox;
pub mod health;
pub mod sync;

use axum::http::HeaderValue;
use axum::{Json, Router, routing::get, routing::post};
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    services::{ServeDir, ServeFile},
    trace::TraceLayer,
};
use utoipa::OpenApi;
use utoipa_scalar::{Scalar, Servable};

use crate::{openapi::ApiDoc, state::AppState};

async fn openapi_json() -> Json<utoipa::openapi::OpenApi> {
    Json(ApiDoc::openapi())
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

    let router = Router::new()
        .route("/healthz", get(health::healthz))
        .route("/openapi.json", get(openapi_json))
        .merge(Scalar::with_url("/docs", ApiDoc::openapi()))
        .route("/v1/auth/config", get(auth::auth_config))
        .route("/v1/me", get(auth::me))
        .route(
            "/v1/groups",
            get(sync::list_groups).post(sync::create_group),
        )
        .route("/v1/groups/{group_id}/sync", post(sync::sync_group))
        .route(
            "/v1/groups/{group_id}/members",
            post(sync::add_group_member),
        )
        .route(
            "/v1/groups/{group_id}/invites",
            post(sync::create_group_invite),
        )
        .route("/v1/invites/{code}/join", post(sync::join_group_invite))
        .route("/v1/bank-inbox", get(bank_inbox::list_bank_inbox))
        .route(
            "/v1/bank-inbox/{tx_id}/dismiss",
            post(bank_inbox::dismiss_bank_transaction),
        )
        .route(
            "/v1/bank-inbox/{tx_id}/promote",
            post(bank_inbox::promote_bank_transaction),
        );

    let router = if let Some(dir) = state.static_dir.clone() {
        router.fallback_service(
            ServeDir::new(&dir).fallback(ServeFile::new(format!("{dir}/index.html"))),
        )
    } else {
        router
    };

    router
        .layer(cors)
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

        let mut state = AppState::for_tests();
        state.static_dir = Some(dir.to_string_lossy().into_owned());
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
