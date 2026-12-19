use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("unauthorized: {0}")]
    Unauthorized(String),

    #[error("forbidden: {0}")]
    Forbidden(String),

    #[error("not found: {0}")]
    NotFound(String),

    #[error("bad request: {0}")]
    BadRequest(String),

    #[error("conflict: {0}")]
    Conflict(String),

    #[error("internal error: {0}")]
    Internal(String),
}

impl From<sqlx::Error> for ApiError {
    fn from(err: sqlx::Error) -> Self {
        Self::Internal(format!("database error: {err}"))
    }
}

/// Declares one JSON error body per status. Each has a single-valued `code`
/// so `OpenAPI` clients can tell error responses apart by schema, not status.
macro_rules! error_bodies {
    ($($body:ident($code:ident::$variant:ident)),* $(,)?) => {
        $(
            #[derive(Debug, Clone, Copy, Serialize, utoipa::ToSchema)]
            #[serde(rename_all = "snake_case")]
            pub enum $code {
                $variant,
            }

            #[derive(Debug, Serialize, utoipa::ToSchema)]
            pub struct $body {
                pub code: $code,
                pub error: String,
            }
        )*
    };
}

error_bodies! {
    BadRequestBody(BadRequestCode::BadRequest),
    UnauthorizedBody(UnauthorizedCode::Unauthorized),
    ForbiddenBody(ForbiddenCode::Forbidden),
    NotFoundBody(NotFoundCode::NotFound),
    ConflictBody(ConflictCode::Conflict),
    InternalBody(InternalCode::Internal),
}

impl ApiError {
    const fn status_code(&self) -> StatusCode {
        match self {
            Self::BadRequest(_) => StatusCode::BAD_REQUEST,
            Self::Unauthorized(_) => StatusCode::UNAUTHORIZED,
            Self::Forbidden(_) => StatusCode::FORBIDDEN,
            Self::NotFound(_) => StatusCode::NOT_FOUND,
            Self::Conflict(_) => StatusCode::CONFLICT,
            Self::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let error = self.to_string();
        let status_code = self.status_code();
        let status = status_code.as_u16();
        // 4xx (incl. scanner 401s) is expected traffic; only 5xx is an error.
        if status_code.is_server_error() {
            tracing::error!(target: "api_error", status, "{error}");
        } else {
            tracing::info!(target: "api_error", status, "{error}");
        }
        match self {
            Self::BadRequest(_) => (
                status_code,
                Json(BadRequestBody {
                    code: BadRequestCode::BadRequest,
                    error,
                }),
            )
                .into_response(),
            Self::Unauthorized(_) => (
                status_code,
                Json(UnauthorizedBody {
                    code: UnauthorizedCode::Unauthorized,
                    error,
                }),
            )
                .into_response(),
            Self::Forbidden(_) => (
                status_code,
                Json(ForbiddenBody {
                    code: ForbiddenCode::Forbidden,
                    error,
                }),
            )
                .into_response(),
            Self::NotFound(_) => (
                status_code,
                Json(NotFoundBody {
                    code: NotFoundCode::NotFound,
                    error,
                }),
            )
                .into_response(),
            Self::Conflict(_) => (
                status_code,
                Json(ConflictBody {
                    code: ConflictCode::Conflict,
                    error,
                }),
            )
                .into_response(),
            Self::Internal(_) => (
                status_code,
                Json(InternalBody {
                    code: InternalCode::Internal,
                    error,
                }),
            )
                .into_response(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use http_body_util::BodyExt;

    fn assert_schema_matches_wire<T: Serialize + utoipa::PartialSchema>(code: &T) {
        let wire = serde_json::to_value(code).unwrap();
        let schema = serde_json::to_value(T::schema()).unwrap();
        assert_eq!(schema["enum"], serde_json::json!([wire]));
    }

    #[test]
    fn error_code_schemas_match_serialized_codes() {
        assert_schema_matches_wire(&BadRequestCode::BadRequest);
        assert_schema_matches_wire(&UnauthorizedCode::Unauthorized);
        assert_schema_matches_wire(&ForbiddenCode::Forbidden);
        assert_schema_matches_wire(&NotFoundCode::NotFound);
        assert_schema_matches_wire(&ConflictCode::Conflict);
        assert_schema_matches_wire(&InternalCode::Internal);
    }

    #[tokio::test]
    async fn each_error_variant_has_a_status_and_a_distinct_code() {
        let cases = [
            (ApiError::BadRequest("x".into()), 400, "bad_request"),
            (ApiError::Unauthorized("x".into()), 401, "unauthorized"),
            (ApiError::Forbidden("x".into()), 403, "forbidden"),
            (ApiError::NotFound("x".into()), 404, "not_found"),
            (ApiError::Conflict("x".into()), 409, "conflict"),
            (ApiError::Internal("x".into()), 500, "internal"),
        ];
        for (err, status, code) in cases {
            let message = err.to_string();
            let resp = err.into_response();
            assert_eq!(resp.status().as_u16(), status);
            let bytes = resp.into_body().collect().await.unwrap().to_bytes();
            let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(body, serde_json::json!({ "code": code, "error": message }));
        }
    }
}
