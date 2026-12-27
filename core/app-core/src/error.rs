use jgexpenses_domain::Problem;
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
    /// What to tell the user, who sees it in the app's language.
    pub problem: Box<Problem>,
    /// What went wrong, in English, for logs.
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

impl AppError {
    pub fn new(kind: ErrorKind, problem: Problem) -> Self {
        Self {
            kind,
            message: problem.to_string(),
            problem: Box::new(problem),
            status: None,
            code: None,
        }
    }

    /// A failure the user can do something about, found without asking the server.
    pub fn local(problem: Problem) -> Self {
        Self::new(ErrorKind::LocalState, problem)
    }

    /// A failure that only a bug can cause. The user is told that something went wrong.
    pub fn bug(message: impl Into<String>) -> Self {
        Self::local(Problem::Unexpected).with_message(message)
    }

    pub(crate) fn with_message(mut self, message: impl Into<String>) -> Self {
        self.message = message.into();
        self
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

/// Failures that only a bug can cause.
macro_rules! bug_from {
    ($($source:ty),+ $(,)?) => {
        $(impl From<$source> for AppError {
            fn from(e: $source) -> Self {
                Self::bug(e.to_string())
            }
        })+
    };
}

bug_from!(serde_json::Error, uuid::Error);

/// Failures inside the ledger engine and its JSON formats.
macro_rules! ledger_from {
    ($($source:ty),+ $(,)?) => {
        $(impl From<$source> for AppError {
            fn from(e: $source) -> Self {
                Self::local(e.problem().unwrap_or(Problem::Unexpected)).with_message(e.to_string())
            }
        })+
    };
}

ledger_from!(
    jgexpenses_domain::DomainError,
    jgexpenses_sync_core::SyncError,
    jgexpenses_sync_core::json::JsonApiError,
);

impl From<jgexpenses_sync_core::SplitwiseError> for AppError {
    fn from(e: jgexpenses_sync_core::SplitwiseError) -> Self {
        Self::local(e.problem()).with_message(e.to_string())
    }
}
