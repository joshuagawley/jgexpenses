pub mod health;
pub mod sync;

use axum::{Router, routing::get, routing::post};
use tower_http::{cors::CorsLayer, trace::TraceLayer};

use crate::state::AppState;

pub fn build_router(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(health::healthz))
        .route("/v1/groups", post(sync::create_group))
        .route("/v1/groups/{group_id}/sync", post(sync::sync_group))
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
