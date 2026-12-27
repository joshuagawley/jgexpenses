//! The shared application (`jgexpenses-app-core`) for the browser.

use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use jgexpenses_app_core::{
    AppCore, AppError, HttpRequest, HttpResponse, IdentityFailure, Platform, UploadKind,
};
use js_sys::Promise;
use serde::de::DeserializeOwned;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::{future_to_promise, spawn_local};

#[wasm_bindgen(typescript_custom_section)]
const HOST_TYPES: &str = r#"
/** What the page supplies to `WasmApp`. Payloads are JSON unless noted. */
export interface AppHost {
  /** Takes `{method, path, headers, body}` and resolves to `{status, body, retryAfter}`. */
  http(request: string): Promise<string>;
  storageGet(key: string): Promise<string | undefined>;
  storageSet(key: string, value: string): Promise<void>;
  storageRemove(key: string): Promise<void>;
  sleep(milliseconds: number): Promise<void>;
  warn(message: string): void;
  identityToken(authUrl: string, forceRefresh: boolean): Promise<string | undefined>;
  /** Resolves to nothing, or to why the step failed: `{rejected, code, message}`. */
  identitySendOtp(authUrl: string, email: string): Promise<string | undefined>;
  identityVerifyOtp(authUrl: string, email: string, otp: string): Promise<string | undefined>;
  identitySignOut(authUrl: string): Promise<void>;
}
"#;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(typescript_type = "AppHost")]
    pub type AppHost;

    #[wasm_bindgen(method, catch)]
    async fn http(this: &AppHost, request: String) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = storageGet)]
    async fn storage_get(this: &AppHost, key: String) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = storageSet)]
    async fn storage_set(this: &AppHost, key: String, value: String) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = storageRemove)]
    async fn storage_remove(this: &AppHost, key: String) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch)]
    async fn sleep(this: &AppHost, milliseconds: u32) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method)]
    fn warn(this: &AppHost, message: &str);
    #[wasm_bindgen(method, catch, js_name = identityToken)]
    async fn identity_token(
        this: &AppHost,
        auth_url: String,
        force_refresh: bool,
    ) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = identitySendOtp)]
    async fn identity_send_otp(
        this: &AppHost,
        auth_url: String,
        email: String,
    ) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = identityVerifyOtp)]
    async fn identity_verify_otp(
        this: &AppHost,
        auth_url: String,
        email: String,
        otp: String,
    ) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = identitySignOut)]
    async fn identity_sign_out(this: &AppHost, auth_url: String) -> Result<JsValue, JsValue>;
}

struct Browser(AppHost);

#[allow(clippy::needless_pass_by_value)]
fn describe(e: JsValue) -> String {
    e.as_string()
        .or_else(|| js_sys::Error::from(e).message().as_string())
        .unwrap_or_else(|| "unknown error".to_owned())
}

fn parse<T: DeserializeOwned>(value: &JsValue) -> Result<T, String> {
    let json = value.as_string().ok_or("expected a JSON string")?;
    serde_json::from_str(&json).map_err(|e| e.to_string())
}

fn otp_outcome(result: Result<JsValue, JsValue>) -> Result<(), IdentityFailure> {
    let request_failed = |message| IdentityFailure {
        message: Some(message),
        ..IdentityFailure::default()
    };
    match result {
        Ok(v) if v.is_undefined() || v.is_null() => Ok(()),
        Ok(v) => Err(parse(&v).unwrap_or_else(request_failed)),
        Err(e) => Err(request_failed(describe(e))),
    }
}

#[async_trait(?Send)]
impl Platform for Browser {
    async fn http(&self, request: HttpRequest) -> Result<HttpResponse, String> {
        let request = serde_json::to_string(&request).map_err(|e| e.to_string())?;
        parse(&self.0.http(request).await.map_err(describe)?)
    }
    async fn storage_get(&self, key: &str) -> Result<Option<String>, String> {
        let saved = self.0.storage_get(key.to_owned()).await;
        saved.map(|v| v.as_string()).map_err(describe)
    }
    async fn storage_set(&self, key: &str, value: &str) -> Result<(), String> {
        let saved = self.0.storage_set(key.to_owned(), value.to_owned()).await;
        saved.map(drop).map_err(describe)
    }
    async fn storage_remove(&self, key: &str) -> Result<(), String> {
        let removed = self.0.storage_remove(key.to_owned()).await;
        removed.map(drop).map_err(describe)
    }
    async fn sleep(&self, duration: Duration) {
        let milliseconds = u32::try_from(duration.as_millis()).unwrap_or(u32::MAX);
        // A timer that fails just means retrying sooner.
        let _ = self.0.sleep(milliseconds).await;
    }
    fn warn(&self, message: &str) {
        self.0.warn(message);
    }
    async fn identity_token(&self, auth_url: &str, force_refresh: bool) -> Option<String> {
        let token = self.0.identity_token(auth_url.to_owned(), force_refresh);
        token.await.ok()?.as_string()
    }
    async fn identity_send_otp(&self, auth_url: &str, email: &str) -> Result<(), IdentityFailure> {
        let sent = self
            .0
            .identity_send_otp(auth_url.to_owned(), email.to_owned());
        otp_outcome(sent.await)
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
        otp_outcome(verified.await)
    }
    async fn identity_sign_out(&self, auth_url: &str) -> Result<(), String> {
        let signed_out = self.0.identity_sign_out(auth_url.to_owned()).await;
        signed_out.map(drop).map_err(describe)
    }
}

/// Errors cross as JSON: `{kind, problem, message, status?, code?}`.
fn to_js(error: &AppError) -> JsValue {
    JsValue::from_str(&serde_json::to_string(error).unwrap_or_else(|e| e.to_string()))
}

#[wasm_bindgen]
pub struct WasmApp {
    core: Arc<AppCore>,
}

#[wasm_bindgen]
impl WasmApp {
    /// `labels` is the JSON of `jgexpenses_app_core::Labels`.
    #[wasm_bindgen(constructor)]
    // Browser handles are not `Send`, and WASM has one thread, so the `Arc` is never shared.
    #[allow(clippy::arc_with_non_send_sync)]
    pub fn new(host: AppHost, labels: &str) -> Result<Self, JsValue> {
        let labels =
            serde_json::from_str(labels).map_err(|e| to_js(&AppError::bug(e.to_string())))?;
        Ok(Self {
            core: Arc::new(AppCore::new(Arc::new(Browser(host)), labels)),
        })
    }

    /// Runs an operation given as JSON tagged with `op`. Resolves to the result as JSON.
    #[wasm_bindgen(unchecked_return_type = "Promise<string>")]
    pub fn execute(&self, operation: String) -> Promise {
        let core = Arc::clone(&self.core);
        future_to_promise(async move {
            match core.execute_json(&operation).await {
                Ok(json) => Ok(JsValue::from_str(&json)),
                Err(error) => {
                    let rejection = to_js(&error);
                    spawn_local(async move { core.report_error(&operation, &error).await });
                    Err(rejection)
                }
            }
        })
    }
}

/// Checks a file before reading it. `kind` is `receipt`, `statement` or `splitwise`.
#[wasm_bindgen]
pub fn check_upload(kind: &str, name: &str, mime_type: &str, size: usize) -> Result<(), JsValue> {
    let kind: UploadKind =
        serde_json::from_value(kind.into()).map_err(|e| to_js(&AppError::bug(e.to_string())))?;
    jgexpenses_app_core::check_upload(kind, name, mime_type, size)
        .map(drop)
        .map_err(|e| to_js(&e))
}

/// Ids of the ledger entries that match a filter, both given as JSON. Works offline.
#[wasm_bindgen]
pub fn filter_ledger(entries: &str, filter: &str) -> Result<Vec<String>, JsValue> {
    jgexpenses_app_core::filter_ledger(entries, filter).map_err(|e| to_js(&e))
}
