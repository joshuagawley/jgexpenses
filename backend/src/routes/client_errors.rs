use axum::{
    Json,
    http::{HeaderMap, StatusCode, header::USER_AGENT},
};
use serde::Deserialize;

use crate::{auth::AuthenticatedUser, error::UnauthorizedBody};

/// Larger report bodies are rejected with 413 before deserialisation.
pub const MAX_REPORT_BYTES: usize = 8 * 1024;

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct ClientErrorReport {
    /// Client operation that failed, e.g. `syncGroup`.
    pub operation: String,
    /// Client-side error classification, e.g. `LocalStateError`.
    pub kind: String,
    pub message: String,
    /// HTTP status the API answered with, when the failure was an API rejection.
    pub status: Option<u16>,
}

#[utoipa::path(
    post,
    path = "/v1/client-errors",
    tag = "Diagnostics",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    request_body = ClientErrorReport,
    responses(
        (status = 204, description = "Report logged"),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody)
    )
)]
pub async fn report_client_error(
    user: AuthenticatedUser,
    headers: HeaderMap,
    Json(report): Json<ClientErrorReport>,
) -> StatusCode {
    let user_agent = headers
        .get(USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    tracing::warn!(
        target: "client_error",
        user_id = %user.user_id,
        operation = truncate(&report.operation),
        kind = truncate(&report.kind),
        status = report.status,
        user_agent = truncate(user_agent),
        "client error: {}",
        truncate(&report.message),
    );
    StatusCode::NO_CONTENT
}

/// Caps client-controlled strings before they reach the log.
fn truncate(s: &str) -> &str {
    const MAX_CHARS: usize = 512;
    s.char_indices()
        .nth(MAX_CHARS)
        .map_or(s, |(end, _)| &s[..end])
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use sqlx::PgPool;
    use tower::ServiceExt;
    use tracing_subscriber::{fmt::MakeWriter, layer::SubscriberExt};

    use super::MAX_REPORT_BYTES;
    use crate::{routes::build_router, state::AppState, store::dev_seed};

    #[derive(Clone, Default)]
    struct CapturedLogs(Arc<Mutex<Vec<u8>>>);

    impl std::io::Write for CapturedLogs {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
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

    impl CapturedLogs {
        fn json_lines(&self) -> Vec<serde_json::Value> {
            String::from_utf8(self.0.lock().unwrap().clone())
                .unwrap()
                .lines()
                .map(|line| serde_json::from_str(line).unwrap())
                .collect()
        }
    }

    fn report_request(user: Option<&str>, body: String) -> Request<Body> {
        let mut req = Request::builder()
            .method("POST")
            .uri("/v1/client-errors")
            .header("content-type", "application/json")
            .header("user-agent", "test-agent");
        if let Some(user) = user {
            req = req.header("x-dev-user-id", user);
        }
        req.body(Body::from(body)).unwrap()
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn report_is_logged_as_a_cloud_logging_warning(pool: PgPool) {
        let logs = CapturedLogs::default();
        let _guard = tracing::subscriber::set_default(
            tracing_subscriber::registry()
                .with(tracing_stackdriver::layer().with_writer(logs.clone())),
        );
        let app = build_router(AppState::for_seeded_tests(pool).await);

        let long_message = "x".repeat(2_000);
        let body = serde_json::json!({
            "operation": "syncGroup",
            "kind": "LocalStateError",
            "message": long_message,
            "status": null,
        });
        let resp = app
            .oneshot(report_request(
                Some(dev_seed::USER_JOSHUA),
                body.to_string(),
            ))
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::NO_CONTENT);

        let lines = logs.json_lines();
        let entry = lines.iter().find(|l| l["target"] == "client_error");
        assert!(entry.is_some(), "no client_error entry in {lines:#?}");
        let entry = entry.unwrap();
        assert_eq!(entry["severity"], "WARNING");
        assert_eq!(entry["operation"], "syncGroup");
        assert_eq!(entry["kind"], "LocalStateError");
        assert_eq!(entry["userId"], dev_seed::USER_JOSHUA);
        assert_eq!(entry["userAgent"], "test-agent");
        let message = entry["message"].as_str().unwrap();
        assert!(
            message.len() < 600,
            "message not truncated: {} bytes",
            message.len()
        );
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn report_requires_auth_and_a_small_body(pool: PgPool) {
        let app = build_router(AppState::for_seeded_tests(pool).await);
        let small =
            serde_json::json!({ "operation": "o", "kind": "k", "message": "m" }).to_string();

        let anonymous = app
            .clone()
            .oneshot(report_request(None, small))
            .await
            .unwrap();
        assert_eq!(anonymous.status(), StatusCode::UNAUTHORIZED);

        let huge = serde_json::json!({
            "operation": "o",
            "kind": "k",
            "message": "x".repeat(MAX_REPORT_BYTES),
        })
        .to_string();
        let oversized = app
            .oneshot(report_request(Some(dev_seed::USER_JOSHUA), huge))
            .await
            .unwrap();
        assert_eq!(oversized.status(), StatusCode::PAYLOAD_TOO_LARGE);
    }
}
