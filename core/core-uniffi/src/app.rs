//! The shared application (`jgexpenses-app-core`) for iOS and Android.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use futures_timer::Delay;
use jgexpenses_app_core::{
    AppCore, AppError, HttpRequest, HttpResponse, IdentityFailure, Platform,
};

/// `path` is relative to the server's origin, and `body` is JSON.
#[derive(Debug, Clone, uniffi::Record)]
pub struct MobileHttpRequest {
    pub method: String,
    pub path: String,
    pub headers: HashMap<String, String>,
    pub body: Option<String>,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct MobileHttpResponse {
    pub status: u16,
    pub body: String,
    /// The `Retry-After` header.
    pub retry_after: Option<String>,
}

/// Why the identity provider turned down an email sign-in step. `rejected` means it answered
/// and said no, rather than the request failing.
#[derive(Debug, Clone, thiserror::Error, uniffi::Error)]
pub enum MobileIdentityFailure {
    #[error("identity provider failure")]
    Failure {
        rejected: bool,
        code: Option<String>,
        reason: Option<String>,
    },
}

impl From<uniffi::UnexpectedUniFFICallbackError> for MobileIdentityFailure {
    fn from(e: uniffi::UnexpectedUniFFICallbackError) -> Self {
        Self::Failure {
            rejected: false,
            code: None,
            reason: Some(e.reason),
        }
    }
}

/// A failed platform call. The message is only logged.
#[derive(Debug, Clone, thiserror::Error, uniffi::Error)]
pub enum MobilePlatformError {
    #[error("{reason}")]
    Failed { reason: String },
}

impl From<uniffi::UnexpectedUniFFICallbackError> for MobilePlatformError {
    fn from(e: uniffi::UnexpectedUniFFICallbackError) -> Self {
        Self::Failed { reason: e.reason }
    }
}

/// What the app supplies: networking, storage and its identity provider SDK.
#[uniffi::export(with_foreign)]
#[async_trait]
pub trait MobilePlatform: Send + Sync {
    /// Throws only when no response arrived; error statuses are responses.
    async fn http(
        &self,
        request: MobileHttpRequest,
    ) -> Result<MobileHttpResponse, MobilePlatformError>;
    async fn storage_get(&self, key: String) -> Result<Option<String>, MobilePlatformError>;
    async fn storage_set(&self, key: String, value: String) -> Result<(), MobilePlatformError>;
    async fn storage_remove(&self, key: String) -> Result<(), MobilePlatformError>;
    fn warn(&self, message: String);
    /// A JWT for the provider's current session, if there is one.
    async fn identity_token(&self, auth_url: String, force_refresh: bool) -> Option<String>;
    async fn identity_send_otp(
        &self,
        auth_url: String,
        email: String,
    ) -> Result<(), MobileIdentityFailure>;
    async fn identity_verify_otp(
        &self,
        auth_url: String,
        email: String,
        otp: String,
    ) -> Result<(), MobileIdentityFailure>;
    async fn identity_sign_out(&self, auth_url: String) -> Result<(), MobilePlatformError>;
}

struct Device(Arc<dyn MobilePlatform>);

#[allow(clippy::needless_pass_by_value)]
fn describe(e: MobilePlatformError) -> String {
    e.to_string()
}

impl From<MobileIdentityFailure> for IdentityFailure {
    fn from(failure: MobileIdentityFailure) -> Self {
        let MobileIdentityFailure::Failure {
            rejected,
            code,
            reason,
        } = failure;
        Self {
            rejected,
            code,
            message: reason,
        }
    }
}

#[async_trait]
impl Platform for Device {
    async fn http(&self, request: HttpRequest) -> Result<HttpResponse, String> {
        let request = MobileHttpRequest {
            method: request.method.to_owned(),
            path: request.path,
            headers: request.headers.into_iter().collect(),
            body: request.body,
        };
        let response = self.0.http(request).await.map_err(describe)?;
        Ok(HttpResponse {
            status: response.status,
            body: response.body,
            retry_after: response.retry_after,
        })
    }
    async fn storage_get(&self, key: &str) -> Result<Option<String>, String> {
        self.0.storage_get(key.to_owned()).await.map_err(describe)
    }
    async fn storage_set(&self, key: &str, value: &str) -> Result<(), String> {
        let saved = self.0.storage_set(key.to_owned(), value.to_owned());
        saved.await.map_err(describe)
    }
    async fn storage_remove(&self, key: &str) -> Result<(), String> {
        self.0
            .storage_remove(key.to_owned())
            .await
            .map_err(describe)
    }
    async fn sleep(&self, duration: Duration) {
        Delay::new(duration).await;
    }
    fn warn(&self, message: &str) {
        self.0.warn(message.to_owned());
    }
    async fn identity_token(&self, auth_url: &str, force_refresh: bool) -> Option<String> {
        self.0
            .identity_token(auth_url.to_owned(), force_refresh)
            .await
    }
    async fn identity_send_otp(&self, auth_url: &str, email: &str) -> Result<(), IdentityFailure> {
        let sent = self
            .0
            .identity_send_otp(auth_url.to_owned(), email.to_owned());
        sent.await.map_err(Into::into)
    }
    async fn identity_verify_otp(
        &self,
        auth_url: &str,
        email: &str,
        otp: &str,
    ) -> Result<(), IdentityFailure> {
        let verified =
            self.0
                .identity_verify_otp(auth_url.to_owned(), email.to_owned(), otp.to_owned());
        verified.await.map_err(Into::into)
    }
    async fn identity_sign_out(&self, auth_url: &str) -> Result<(), String> {
        self.0
            .identity_sign_out(auth_url.to_owned())
            .await
            .map_err(describe)
    }
}

/// `kind` is one of the names in `jgexpenses_app_core::ErrorKind`, as every client sees it.
#[derive(Debug, Clone, thiserror::Error, uniffi::Error)]
pub enum MobileAppError {
    #[error("{reason}")]
    Failed {
        kind: String,
        reason: String,
        status: Option<u16>,
        code: Option<String>,
    },
}

impl From<AppError> for MobileAppError {
    fn from(e: AppError) -> Self {
        Self::Failed {
            kind: e.kind.name().to_owned(),
            reason: e.message,
            status: e.status,
            code: e.code,
        }
    }
}

#[derive(uniffi::Object)]
pub struct MobileApp {
    core: AppCore,
}

#[uniffi::export]
impl MobileApp {
    #[uniffi::constructor]
    pub fn new(platform: Arc<dyn MobilePlatform>) -> Self {
        Self {
            core: AppCore::new(Arc::new(Device(platform))),
        }
    }

    /// Runs an operation given as JSON tagged with `op`, and returns its result as JSON.
    pub async fn execute(&self, operation: String) -> Result<String, MobileAppError> {
        match self.core.execute_json(&operation).await {
            Ok(json) => Ok(json),
            Err(error) => {
                self.core.report_error(&operation, &error).await;
                Err(error.into())
            }
        }
    }
}
