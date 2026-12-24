//! Lives in its own test binary: tracing caches callsite interest process-wide,
//! so a thread-local subscriber races with parallel unit tests that hit the same
//! callsites without one.

use std::sync::{Arc, Mutex};

use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use jgexpenses_backend::{
    cloud_logging,
    fx::FxIngestor,
    pg_store::PgLedgerStore,
    receipts::{ConfiguredReceiptParser, ReceiptObjectStore},
    routes::build_router,
    state::{AppState, AppStateInner},
};
use sqlx::PgPool;
use tower::ServiceExt;
use tracing_subscriber::{fmt::MakeWriter, layer::SubscriberExt};

#[derive(Clone, Default)]
struct CapturedLogs(Arc<Mutex<Vec<u8>>>);

impl std::io::Write for CapturedLogs {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0
            .lock()
            .map_err(|_| std::io::Error::other("log buffer poisoned"))?
            .extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for CapturedLogs {
    type Writer = Self;
    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

#[tokio::test]
async fn rejected_request_logs_its_reason_and_route() {
    let logs = CapturedLogs::default();
    let _guard = tracing::subscriber::set_default(
        tracing_subscriber::registry().with(cloud_logging::layer(logs.clone())),
    );
    let store = PgLedgerStore::new(PgPool::connect_lazy("postgres://localhost/unused").unwrap());
    let fx_ingestor = FxIngestor::disabled(store.clone());
    let state = AppState::new(AppStateInner {
        store,
        object_store: ReceiptObjectStore::memory(),
        receipt_parser: ConfiguredReceiptParser::Fallback,
        fx_ingestor,
        fx_refresh_token: None,
        fx_scheduler_oidc: None,
        fx_scheduler_service_account: None,
        app_store_verifier: jgexpenses_backend::app_store::AppStoreVerifier::new(
            "com.jgexpenses".to_owned(),
            None,
        ),
        oidc: None,
        neon_auth_url: None,
        oidc_issuer: None,
        oidc_client_id: None,
        cors_origins: Vec::new(),
        static_dir: None,
        allow_dev_auth: false,
    });

    let resp = build_router(state)
        .oneshot(
            Request::builder()
                .uri("/v1/me")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    let raw = String::from_utf8(logs.0.lock().unwrap().clone()).unwrap();
    let lines: Vec<serde_json::Value> = raw
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    let entry = lines.iter().find(|l| l["target"] == "api_error");
    assert!(entry.is_some(), "no api_error entry in {lines:#?}");
    let entry = entry.unwrap();
    assert_eq!(entry["severity"], "INFO");
    assert_eq!(entry["status"], 401);
    assert_eq!(
        entry["message"],
        "unauthorized: missing Authorization or x-dev-user-id header"
    );
    assert_eq!(entry["span"]["method"], "GET");
    assert_eq!(entry["span"]["uri"], "/v1/me");
}
