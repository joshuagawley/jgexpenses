pub mod auth;
pub mod bank_inbox;
pub mod client_errors;
pub mod fx;
pub mod health;
pub mod receipts;
pub mod scheduled_settlements;
pub mod sync;

use axum::body::Bytes;
use axum::http::{
    HeaderValue,
    header::{CACHE_CONTROL, CONTENT_TYPE},
};
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::{
    Router,
    extract::{DefaultBodyLimit, Request},
    routing::get,
};
use tower_http::{
    compression::CompressionLayer,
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
        .routes(routes!(receipts::reparse_receipt))
        .merge(
            OpenApiRouter::new()
                .routes(routes!(receipts::upload_receipt))
                .layer(DefaultBodyLimit::max(receipts::MAX_RECEIPT_BODY_BYTES)),
        )
}

fn auth_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(auth::auth_config))
        .routes(routes!(auth::me, auth::update_me, auth::delete_me))
        .routes(routes!(auth::export_me))
}

fn groups_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(sync::list_groups, sync::create_group))
        .routes(routes!(sync::update_group, sync::delete_group))
        .routes(routes!(sync::sync_group))
        .routes(routes!(sync::add_group_member))
        .routes(routes!(sync::remove_group_member))
        .routes(routes!(sync::list_group_invites, sync::create_group_invite))
        .routes(routes!(sync::revoke_group_invite))
        .routes(routes!(sync::join_group_invite))
}

fn scheduled_settlements_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(
            scheduled_settlements::list_scheduled_settlements,
            scheduled_settlements::create_scheduled_settlement
        ))
        .routes(routes!(
            scheduled_settlements::update_scheduled_settlement,
            scheduled_settlements::delete_scheduled_settlement
        ))
}

pub fn api_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi())
        .routes(routes!(health::healthz))
        .routes(routes!(fx::refresh_fx_rates))
        .routes(routes!(fx::get_fx_rate))
        .routes(routes!(scheduled_settlements::run_scheduled_settlements))
        .merge(auth_router())
        .merge(groups_router())
        .merge(scheduled_settlements_router())
        .routes(routes!(bank_inbox::list_bank_inbox))
        .routes(routes!(bank_inbox::dismiss_bank_transaction))
        .merge(
            OpenApiRouter::new()
                .routes(routes!(bank_inbox::import_bank_statement))
                .layer(DefaultBodyLimit::max(
                    crate::bank_import::MAX_STATEMENT_BODY_BYTES,
                )),
        )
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
        let assets_router: Router<AppState> =
            Router::new().fallback_service(ServeDir::new(format!("{dir}/assets")));
        let static_router: Router<AppState> = Router::new()
            .nest("/assets", assets_router)
            .fallback_service(
                ServeDir::new(dir).fallback(ServeFile::new(format!("{dir}/index.html"))),
            )
            .layer(middleware::from_fn(apply_static_cache_headers));
        router.merge(static_router)
    } else {
        router
    };

    router
        .layer(CompressionLayer::new())
        .layer(cors)
        // INFO span so app logs (e.g. `api_error`) carry method and uri in production.
        .layer(TraceLayer::new_for_http().make_span_with(DefaultMakeSpan::new().level(Level::INFO)))
        .with_state(state)
}

async fn apply_static_cache_headers(req: Request, next: Next) -> Response {
    let is_hashed_asset = req.uri().path().starts_with("/assets/");
    let mut resp = next.run(req).await;
    if resp.status().is_success() && !resp.headers().contains_key(CACHE_CONTROL) {
        let value = if is_hashed_asset {
            HeaderValue::from_static("public, max-age=31536000, immutable")
        } else {
            HeaderValue::from_static("no-cache")
        };
        resp.headers_mut().insert(CACHE_CONTROL, value);
    }
    resp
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
            "/v1/internal/fx/refresh",
            "/v1/internal/scheduled-settlements/run",
            "/v1/auth/config",
            "/v1/me",
            "/v1/me/export",
            "/v1/groups",
            "/v1/groups/{group_id}",
            "/v1/groups/{group_id}/sync",
            "/v1/groups/{group_id}/members",
            "/v1/groups/{group_id}/members/{user_id}",
            "/v1/groups/{group_id}/invites",
            "/v1/groups/{group_id}/invites/{code}",
            "/v1/groups/{group_id}/scheduled-settlements",
            "/v1/groups/{group_id}/scheduled-settlements/{schedule_id}",
            "/v1/invites/{code}/join",
            "/v1/groups/{group_id}/receipts/{receipt_id}/reparse",
            "/v1/bank-inbox",
            "/v1/bank-inbox/import",
            "/v1/bank-inbox/{tx_id}/dismiss",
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

    #[tokio::test]
    async fn compresses_responses_and_sets_static_cache_headers() {
        let dir = std::env::temp_dir().join(format!("jgexpenses_cache_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        std::fs::write(
            dir.join("index.html"),
            "<!doctype html><html><body>SPA</body></html>",
        )
        .unwrap();
        std::fs::write(
            dir.join("assets").join("app-abc123.js"),
            "console.log('cached');",
        )
        .unwrap();
        std::fs::write(
            dir.join("assets").join("core-abc123.wasm"),
            b"\0asm\x01\0\0\0",
        )
        .unwrap();

        let pool = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        let mut state = AppState::for_tests_with_pool(pool);
        state.inner_mut().static_dir = Some(dir.to_string_lossy().into_owned());
        let app = build_router(state);

        let gzip_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/openapi.json")
                    .header("accept-encoding", "gzip")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(gzip_resp.status(), StatusCode::OK);
        assert_eq!(
            gzip_resp
                .headers()
                .get("content-encoding")
                .and_then(|v| v.to_str().ok()),
            Some("gzip")
        );

        let asset_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/assets/app-abc123.js")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(asset_resp.status(), StatusCode::OK);
        assert_eq!(
            asset_resp
                .headers()
                .get("cache-control")
                .and_then(|v| v.to_str().ok()),
            Some("public, max-age=31536000, immutable")
        );

        let index_resp = app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(index_resp.status(), StatusCode::OK);
        assert_eq!(
            index_resp
                .headers()
                .get("cache-control")
                .and_then(|v| v.to_str().ok()),
            Some("no-cache")
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn serves_wasm_assets_and_404s_missing_assets_without_spa_fallback() {
        let dir = std::env::temp_dir().join(format!("jgexpenses_assets_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        std::fs::write(
            dir.join("index.html"),
            "<!doctype html><html><body>SPA</body></html>",
        )
        .unwrap();
        std::fs::write(
            dir.join("assets").join("core-abc123.wasm"),
            b"\0asm\x01\0\0\0",
        )
        .unwrap();

        let pool = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
        let mut state = AppState::for_tests_with_pool(pool);
        state.inner_mut().static_dir = Some(dir.to_string_lossy().into_owned());
        let app = build_router(state);

        let wasm_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/assets/core-abc123.wasm")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(wasm_resp.status(), StatusCode::OK);
        assert_eq!(
            wasm_resp
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok()),
            Some("application/wasm")
        );
        assert_eq!(
            wasm_resp
                .headers()
                .get("cache-control")
                .and_then(|v| v.to_str().ok()),
            Some("public, max-age=31536000, immutable")
        );

        let missing_wasm_resp = app
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/assets/missing-old.wasm")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(missing_wasm_resp.status(), StatusCode::NOT_FOUND);
        assert!(missing_wasm_resp.headers().get("cache-control").is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
