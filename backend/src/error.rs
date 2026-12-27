use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use jgexpenses_domain::{DomainError, Problem};
use serde::Serialize;

/// Why a request failed, in English, and what a client should tell the user if they can help it.
#[derive(Debug)]
pub struct Reason {
    text: String,
    problem: Option<Problem>,
}

impl Reason {
    pub fn into_parts(self) -> (String, Option<Problem>) {
        (self.text, self.problem)
    }
}

impl std::fmt::Display for Reason {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.text)
    }
}

impl From<String> for Reason {
    fn from(text: String) -> Self {
        Self {
            text,
            problem: None,
        }
    }
}

impl From<&str> for Reason {
    fn from(text: &str) -> Self {
        text.to_owned().into()
    }
}

impl From<Problem> for Reason {
    fn from(problem: Problem) -> Self {
        Self {
            text: problem.to_string(),
            problem: Some(problem),
        }
    }
}

impl From<&DomainError> for Reason {
    fn from(e: &DomainError) -> Self {
        Self {
            text: e.to_string(),
            problem: e.problem(),
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("unauthorized: {0}")]
    Unauthorized(Reason),

    #[error("forbidden: {0}")]
    Forbidden(Reason),

    #[error("not found: {0}")]
    NotFound(Reason),

    #[error("bad request: {0}")]
    BadRequest(Reason),

    #[error("conflict: {0}")]
    Conflict(Reason),

    #[error("internal error: {0}")]
    Internal(Reason),
}

impl From<sqlx::Error> for ApiError {
    fn from(err: sqlx::Error) -> Self {
        Self::Internal(format!("database error: {err}").into())
    }
}

/// Declares the status and JSON body of each `ApiError`. Each body has a single-valued
/// `code` so `OpenAPI` clients can tell error responses apart by schema, not status.
macro_rules! error_bodies {
    ($($body:ident($code:ident::$variant:ident) = $status:ident),* $(,)?) => {
        $(
            #[derive(Debug, Clone, Copy, Serialize, utoipa::ToSchema)]
            #[serde(rename_all = "snake_case")]
            pub enum $code {
                $variant,
            }

            #[derive(Debug, Serialize, utoipa::ToSchema)]
            pub struct $body {
                pub code: $code,
                /// English, for logs and app versions that predate `problem`.
                pub error: String,
                /// What to tell the user, when there is more to say than that it failed.
                #[serde(skip_serializing_if = "Option::is_none")]
                pub problem: Option<Problem>,
            }
        )*

        impl ApiError {
            const fn status_code(&self) -> StatusCode {
                match self {
                    $(Self::$variant(_) => StatusCode::$status,)*
                }
            }

            fn body(self, error: String) -> Response {
                match self {
                    $(Self::$variant(reason) => {
                        let problem = reason.problem;
                        Json($body { code: $code::$variant, error, problem }).into_response()
                    })*
                }
            }
        }
    };
}

error_bodies! {
    BadRequestBody(BadRequestCode::BadRequest) = BAD_REQUEST,
    UnauthorizedBody(UnauthorizedCode::Unauthorized) = UNAUTHORIZED,
    ForbiddenBody(ForbiddenCode::Forbidden) = FORBIDDEN,
    NotFoundBody(NotFoundCode::NotFound) = NOT_FOUND,
    ConflictBody(ConflictCode::Conflict) = CONFLICT,
    InternalBody(InternalCode::Internal) = INTERNAL_SERVER_ERROR,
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
        (status_code, self.body(error)).into_response()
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

    #[tokio::test]
    async fn a_failure_the_user_can_help_carries_its_problem() {
        let resp =
            ApiError::BadRequest(Problem::GroupNameTooLong { max: 80 }.into()).into_response();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(
            body["problem"],
            serde_json::json!({ "code": "groupNameTooLong", "max": 80 })
        );
    }
}
