use std::collections::BTreeMap;
use std::time::Duration;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};

/// `Send + Sync` on native targets. Browser handles are neither, so WASM asks for nothing.
#[cfg(not(target_arch = "wasm32"))]
pub trait PlatformBounds: Send + Sync {}
#[cfg(not(target_arch = "wasm32"))]
impl<T: Send + Sync> PlatformBounds for T {}
#[cfg(target_arch = "wasm32")]
pub trait PlatformBounds {}
#[cfg(target_arch = "wasm32")]
impl<T> PlatformBounds for T {}

/// An API request. `path` is relative; the platform knows the server's origin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct HttpRequest {
    pub method: &'static str,
    pub path: String,
    pub headers: BTreeMap<String, String>,
    /// JSON text.
    pub body: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
    /// The `Retry-After` header.
    #[serde(default)]
    pub retry_after: Option<String>,
}

/// Why the identity provider turned down an email sign-in step.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct IdentityFailure {
    /// The provider answered and said no, rather than the request failing.
    #[serde(default)]
    pub rejected: bool,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub message: Option<String>,
}

/// What each client supplies: networking, storage, timers and its identity provider SDK.
/// Error strings are only logged.
#[cfg_attr(not(target_arch = "wasm32"), async_trait)]
#[cfg_attr(target_arch = "wasm32", async_trait(?Send))]
pub trait Platform: PlatformBounds {
    /// Fails only when no response arrived; error statuses are responses.
    async fn http(&self, request: HttpRequest) -> Result<HttpResponse, String>;

    async fn storage_get(&self, key: &str) -> Result<Option<String>, String>;
    async fn storage_set(&self, key: &str, value: &str) -> Result<(), String>;
    async fn storage_remove(&self, key: &str) -> Result<(), String>;

    async fn sleep(&self, duration: Duration);
    fn warn(&self, message: &str);

    /// A JWT for the provider's current session, if there is one.
    async fn identity_token(&self, auth_url: &str, force_refresh: bool) -> Option<String>;
    async fn identity_send_otp(&self, auth_url: &str, email: &str) -> Result<(), IdentityFailure>;
    async fn identity_verify_otp(
        &self,
        auth_url: &str,
        email: &str,
        otp: &str,
    ) -> Result<(), IdentityFailure>;
    async fn identity_sign_out(&self, auth_url: &str) -> Result<(), String>;
}
