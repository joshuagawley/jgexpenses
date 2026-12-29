pub mod app_links;
pub mod app_store;
pub mod auth;
pub mod bank_inbox;
pub mod client_errors;
pub mod fx;
pub mod health;
pub mod receipts;
pub mod recurring_expenses;
pub mod scheduled_settlements;
pub mod sync;
#[cfg(test)]
mod test_support;

use axum::body::Bytes;
use axum::http::{
    HeaderValue,
    header::{CACHE_CONTROL, CONTENT_TYPE},
};
use axum::middleware::{self, Next};
use axum::response::{Html, Response};
use axum::{
    Router,
    extract::{DefaultBodyLimit, Request},
    routing::{get, post},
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

use crate::{openapi::ApiDoc, state::AppState};

const DOCS_HTML: &str = r#"<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>JGExpenses API</title>
    <link rel="stylesheet" href="https://unpkg.com/@stoplight/elements@9/styles.min.css" />
    <script src="https://unpkg.com/@stoplight/elements@9/web-components.min.js"></script>
    <style>
      html,
      body {
        height: 100%;
        margin: 0;
      }
    </style>
  </head>
  <body>
    <elements-api
      apiDescriptionUrl="/openapi.json"
      router="hash"
      layout="responsive"
    ></elements-api>
  </body>
</html>
"#;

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

fn recurring_expenses_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(
            recurring_expenses::list_recurring_expenses,
            recurring_expenses::create_recurring_expense
        ))
        .routes(routes!(
            recurring_expenses::update_recurring_expense,
            recurring_expenses::delete_recurring_expense
        ))
}

pub fn api_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi())
        .routes(routes!(health::healthz))
        .routes(routes!(fx::get_fx_rate))
        .merge(auth_router())
        .merge(groups_router())
        .merge(scheduled_settlements_router())
        .merge(recurring_expenses_router())
        .routes(routes!(bank_inbox::list_bank_inbox))
        .routes(routes!(bank_inbox::dismiss_bank_transaction))
        .routes(routes!(bank_inbox::restore_bank_transaction))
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
        .route("/v1/internal/fx/refresh", post(fx::refresh_fx_rates))
        .route(
            "/v1/internal/scheduled-settlements/run",
            post(scheduled_settlements::run_scheduled_settlements),
        )
        .merge(
            Router::new()
                .route(
                    "/v1/webhooks/app-store/production",
                    post(app_store::handle_production_notification),
                )
                .route(
                    "/v1/webhooks/app-store/sandbox",
                    post(app_store::handle_sandbox_notification),
                )
                .layer(DefaultBodyLimit::max(
                    crate::app_store::MAX_NOTIFICATION_BODY_BYTES,
                )),
        )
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
        .route(
            "/.well-known/apple-app-site-association",
            get(app_links::apple_app_site_association),
        )
        .route(
            "/.well-known/assetlinks.json",
            get(app_links::android_asset_links),
        )
        .route("/docs", get(|| async { Html(DOCS_HTML) }))
        .route("/docs/", get(|| async { Html(DOCS_HTML) }));

    let router = if let Some(dir) = state.static_dir.as_deref() {
        // The web build writes .br and .gz copies here; files without one use `CompressionLayer`.
        let assets_router: Router<AppState> = Router::new().fallback_service(
            ServeDir::new(format!("{dir}/assets"))
                .precompressed_br()
                .precompressed_gzip(),
        );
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
mod tests;
