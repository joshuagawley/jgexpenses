use crate::routes::test_support::json;
use axum::{
    Router,
    body::Body,
    http::{HeaderValue, Request, StatusCode},
    response::Response,
};
use http_body_util::BodyExt;
use sqlx::PgPool;
use tower::ServiceExt;

use super::{build_router, test_support::get};
use crate::state::AppState;

#[tokio::test]
async fn openapi_json_and_docs_are_served() {
    let pool = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
    let app = build_router(AppState::for_tests_with_pool(pool));

    let json_resp = get(&app, "/openapi.json").await;
    assert_eq!(json_resp.status(), StatusCode::OK);
    let spec: serde_json::Value = json(json_resp).await;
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
        "/v1/bank-inbox/{tx_id}/restore",
    ] {
        assert!(
            paths.contains_key(expected),
            "missing path {expected} in OpenAPI spec"
        );
    }

    for excluded in [
        "/v1/internal/fx/refresh",
        "/v1/internal/scheduled-settlements/run",
        "/v1/webhooks/app-store/production",
        "/v1/webhooks/app-store/sandbox",
    ] {
        assert!(
            !paths.contains_key(excluded),
            "internal path {excluded} must not appear in OpenAPI spec"
        );
    }

    let security_schemes = spec["components"]["securitySchemes"].as_object().unwrap();
    assert!(security_schemes.contains_key("bearer_auth"));
    assert!(!security_schemes.contains_key("dev_user_id"));

    let spec_lower = serde_json::to_string(&spec).unwrap().to_lowercase();
    for forbidden in [
        "x-dev-user-id",
        "allow_dev_auth",
        "dev_users",
        "dev_user_id",
        "joshua",
    ] {
        assert!(
            !spec_lower.contains(forbidden),
            "dev term {forbidden} must not appear in OpenAPI spec"
        );
    }
}

#[tokio::test]
async fn docs_routes_serve_stoplight_elements() {
    let pool = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
    let app = build_router(AppState::for_tests_with_pool(pool));

    let docs_resp = get(&app, "/docs").await;
    assert_eq!(docs_resp.status(), StatusCode::OK);
    assert!(
        docs_resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.starts_with("text/html"))
    );
    let docs_bytes = docs_resp.into_body().collect().await.unwrap().to_bytes();
    let html = String::from_utf8(docs_bytes.to_vec()).unwrap();
    assert!(html.contains("elements-api"));
    assert!(html.contains("/openapi.json"));
    assert!(html.contains("JGExpenses API"));

    let docs_slash_resp = get(&app, "/docs/").await;
    assert_eq!(docs_slash_resp.status(), StatusCode::OK);
    let docs_slash_bytes = docs_slash_resp
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes();
    let slash_html = String::from_utf8(docs_slash_bytes.to_vec()).unwrap();
    assert!(slash_html.contains("elements-api"));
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

    let root_resp = get(&app, "/").await;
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

    let fallback_resp = get(&app, "/unknown/client/route").await;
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

    let health_resp = get(&app, "/healthz").await;
    assert_eq!(health_resp.status(), StatusCode::OK);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn serves_app_link_files_as_json_ahead_of_the_spa() {
    let pool = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
    let mut state = AppState::for_tests_with_pool(pool);
    state.inner_mut().static_dir = Some(std::env::temp_dir().to_string_lossy().into_owned());
    let app = build_router(state);

    for path in [
        "/.well-known/apple-app-site-association",
        "/.well-known/assetlinks.json",
    ] {
        let response = get(&app, path).await;
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        assert_eq!(
            response.headers()["content-type"],
            "application/json",
            "{path}"
        );
    }
}

async fn get_accepting(app: &Router, uri: &str, accept_encoding: &str) -> Response {
    let request = Request::builder()
        .uri(uri)
        .header("accept-encoding", accept_encoding)
        .body(Body::empty())
        .unwrap();
    app.clone().oneshot(request).await.unwrap()
}

async fn assert_static_asset(
    app: &Router,
    path: &str,
    accept: &str,
    encoding: Option<&str>,
    content_type: &str,
    body: &str,
) {
    let response = get_accepting(app, path, accept).await;
    let label = format!("{path} accepting {accept}");
    assert_eq!(response.status(), StatusCode::OK, "{label}");
    let headers = response.headers();
    assert_eq!(
        headers.get("content-encoding").map(HeaderValue::as_bytes),
        encoding.map(str::as_bytes),
        "{label}"
    );
    assert_eq!(headers["content-type"], content_type, "{label}");
    assert_eq!(headers["vary"], "accept-encoding", "{label}");
    assert_eq!(
        headers["cache-control"], "public, max-age=31536000, immutable",
        "{label}"
    );
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(bytes, body.as_bytes(), "{label}");
}

/// The `/assets` contract: compressed copies are served as written, with the same headers as the
/// uncompressed file.
async fn assert_precompressed_assets(app: &Router, dir: &std::path::Path) {
    let assets = dir.join("assets");
    // Marker bytes, not real streams: receiving them proves the file was served as written.
    std::fs::write(assets.join("app-abc123.js.br"), "js-br").unwrap();
    std::fs::write(assets.join("app-abc123.js.gz"), "js-gz").unwrap();
    std::fs::write(assets.join("core-abc123.wasm.br"), "wasm-br").unwrap();
    let css = "body{margin:0}".repeat(100);
    std::fs::write(assets.join("plain-abc123.css"), &css).unwrap();

    let browser = "gzip, deflate, br, zstd";
    let (js, js_type) = ("/assets/app-abc123.js", "text/javascript");
    let (wasm, wasm_type) = ("/assets/core-abc123.wasm", "application/wasm");
    let plain = "/assets/plain-abc123.css";
    for (path, accept, encoding, content_type, body) in [
        (js, browser, Some("br"), js_type, "js-br"),
        (js, "gzip", Some("gzip"), js_type, "js-gz"),
        (js, "identity", None, js_type, "console.log('cached');"),
        (wasm, browser, Some("br"), wasm_type, "wasm-br"),
        (wasm, "identity", None, wasm_type, "\0asm\x01\0\0\0"),
        (plain, "identity", None, "text/css", css.as_str()),
    ] {
        assert_static_asset(app, path, accept, encoding, content_type, body).await;
    }

    // A file without a compressed copy is still compressed per request.
    let on_the_fly = get_accepting(app, plain, "br").await;
    assert_eq!(on_the_fly.status(), StatusCode::OK);
    assert_eq!(on_the_fly.headers()["content-encoding"], "br");
    assert_eq!(on_the_fly.headers()["vary"], "accept-encoding");
    let compressed = on_the_fly.into_body().collect().await.unwrap().to_bytes();
    assert!(compressed.len() < css.len());

    let missing = get_accepting(app, "/assets/app-old999.js", "br, gzip").await;
    assert_eq!(missing.status(), StatusCode::NOT_FOUND);
    assert!(!missing.headers().contains_key("cache-control"));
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

    assert_precompressed_assets(&app, &dir).await;

    let gzip_resp = get_accepting(&app, "/openapi.json", "gzip").await;
    assert_eq!(gzip_resp.status(), StatusCode::OK);
    assert_eq!(
        gzip_resp
            .headers()
            .get("content-encoding")
            .and_then(|v| v.to_str().ok()),
        Some("gzip")
    );

    let asset_resp = get(&app, "/assets/app-abc123.js").await;
    assert_eq!(asset_resp.status(), StatusCode::OK);
    assert_eq!(
        asset_resp
            .headers()
            .get("cache-control")
            .and_then(|v| v.to_str().ok()),
        Some("public, max-age=31536000, immutable")
    );

    let index_resp = get(&app, "/").await;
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

    let wasm_resp = get(&app, "/assets/core-abc123.wasm").await;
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

    let missing_wasm_resp = get(&app, "/assets/missing-old.wasm").await;
    assert_eq!(missing_wasm_resp.status(), StatusCode::NOT_FOUND);
    assert!(missing_wasm_resp.headers().get("cache-control").is_none());

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn serves_pwa_manifest_and_service_worker_with_expected_headers() {
    let dir = std::env::temp_dir().join(format!("jgexpenses_pwa_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("index.html"),
        "<!doctype html><html><body>SPA</body></html>",
    )
    .unwrap();
    std::fs::write(
        dir.join("manifest.webmanifest"),
        r#"{"name":"JGExpenses","display":"standalone"}"#,
    )
    .unwrap();
    std::fs::write(
        dir.join("sw.js"),
        "self.addEventListener('fetch', () => {});",
    )
    .unwrap();

    let pool = PgPool::connect_lazy("postgres://localhost/unused").unwrap();
    let mut state = AppState::for_tests_with_pool(pool);
    state.inner_mut().static_dir = Some(dir.to_string_lossy().into_owned());
    let app = build_router(state);

    let manifest_resp = get(&app, "/manifest.webmanifest").await;
    assert_eq!(manifest_resp.status(), StatusCode::OK);
    let manifest_ct = manifest_resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(
        manifest_ct.starts_with("application/manifest+json"),
        "expected application/manifest+json, got {manifest_ct}"
    );
    assert_eq!(
        manifest_resp
            .headers()
            .get("cache-control")
            .and_then(|v| v.to_str().ok()),
        Some("no-cache")
    );

    let sw_resp = get(&app, "/sw.js").await;
    assert_eq!(sw_resp.status(), StatusCode::OK);
    let sw_ct = sw_resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(
        sw_ct.starts_with("text/javascript") || sw_ct.starts_with("application/javascript"),
        "expected JavaScript content-type, got {sw_ct}"
    );
    assert_eq!(
        sw_resp
            .headers()
            .get("cache-control")
            .and_then(|v| v.to_str().ok()),
        Some("no-cache")
    );

    let _ = std::fs::remove_dir_all(&dir);
}
