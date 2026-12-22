use serde::Serialize;

/// Failure categories that clients branch on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ErrorKind {
    Unauthenticated,
    Network,
    ApiRejected,
    LocalState,
    AuthNotConfigured,
    OtpRejected,
    TokenUnavailable,
    AuthRequest,
}

impl ErrorKind {
    /// The name clients see. Part of the client contract.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Unauthenticated => "UnauthenticatedError",
            Self::Network => "NetworkError",
            Self::ApiRejected => "ApiRejectedError",
            Self::LocalState => "LocalStateError",
            Self::AuthNotConfigured => "AuthNotConfiguredError",
            Self::OtpRejected => "OtpRejectedError",
            Self::TokenUnavailable => "TokenUnavailableError",
            Self::AuthRequest => "AuthRequestError",
        }
    }
}

impl Serialize for ErrorKind {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.name())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[error("{message}")]
pub struct AppError {
    pub kind: ErrorKind,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

impl AppError {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            status: None,
            code: None,
        }
    }

    pub fn local(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::LocalState, message)
    }

    pub(crate) fn with_status(mut self, status: u16) -> Self {
        self.status = Some(status);
        self
    }

    /// Failures that point at a client or API-contract bug; offline and expired sessions are
    /// expected.
    pub(crate) const fn is_reportable(&self) -> bool {
        matches!(self.kind, ErrorKind::LocalState | ErrorKind::ApiRejected)
    }
}

/// Failures inside the ledger engine and its JSON formats.
macro_rules! local_from {
    ($($source:ty),+ $(,)?) => {
        $(impl From<$source> for AppError {
            fn from(e: $source) -> Self {
                Self::local(e.to_string())
            }
        })+
    };
}

local_from!(
    serde_json::Error,
    uuid::Error,
    jgexpenses_domain::DomainError,
    jgexpenses_sync_core::SyncError,
    jgexpenses_sync_core::SplitwiseError,
    jgexpenses_sync_core::json::JsonApiError,
);
