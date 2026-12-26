//! Who is signed in, and the headers that prove it.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::Utc;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::api::{self, AuthConfigBody, Headers, Me};
use crate::error::{AppError, ErrorKind};
use crate::platform::{IdentityFailure, Platform};

pub const DEV_DEFAULT_USER_ID: &str = "0193b8a0-0000-7000-8000-000000000010";

// Existing installs hold data under these keys, so they must not change.
pub const DEV_USER_KEY: &str = "jgexpenses:auth:dev-user-id";
pub const SESSION_KEY: &str = "jgexpenses:auth:oidc-session";
pub const CONFIG_KEY: &str = "jgexpenses:auth:config";
pub const PROFILE_KEY: &str = "jgexpenses:auth:user-profile";

/// Tokens this close to expiry are refreshed before use.
const REFRESH_MARGIN_MS: i64 = 60_000;
/// Assumed lifetime of a token whose `exp` claim cannot be read.
const FALLBACK_TOKEN_LIFETIME_MS: i64 = 14 * 60_000;
const ME_RETRIES: u32 = 2;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub user_id: String,
    pub display_name: String,
    pub email: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs_display_name: Option<bool>,
}

impl From<Me> for UserProfile {
    fn from(me: Me) -> Self {
        Self {
            user_id: me.user_id,
            display_name: me.display_name,
            email: me.email,
            needs_display_name: Some(me.needs_display_name),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AuthMode {
    Oidc,
    Dev,
    Unauthenticated,
}

/// How this server lets people sign in, as clients render it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthView {
    pub mode: AuthMode,
    pub oidc_enabled: bool,
    pub neon_auth_enabled: bool,
    pub allow_dev_auth: bool,
    pub dev_users: Vec<UserProfile>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthConfig {
    oidc_enabled: bool,
    neon_auth_url: Option<String>,
    allow_dev_auth: bool,
    dev_users: Vec<UserProfile>,
}

impl From<AuthConfigBody> for AuthConfig {
    fn from(body: AuthConfigBody) -> Self {
        Self {
            oidc_enabled: body.oidc_enabled,
            neon_auth_url: body.neon_auth_url.filter(|url| !url.is_empty()),
            allow_dev_auth: body.allow_dev_auth,
            dev_users: body
                .dev_users
                .into_iter()
                .map(|u| UserProfile {
                    user_id: u.user_id,
                    display_name: u.display_name,
                    email: u.email,
                    needs_display_name: None,
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Session {
    access_token: String,
    expires_at_ms: i64,
}

impl Session {
    fn from_jwt(token: String) -> Self {
        let expires_at_ms = jwt_expiry_ms(&token, Utc::now().timestamp_millis());
        Self {
            access_token: token,
            expires_at_ms,
        }
    }

    fn is_fresh(&self) -> bool {
        self.expires_at_ms - Utc::now().timestamp_millis() > REFRESH_MARGIN_MS
    }

    fn is_expired(&self) -> bool {
        self.expires_at_ms <= Utc::now().timestamp_millis()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Credential {
    Oidc(Session),
    Dev(String),
    Unauthenticated,
}

impl Credential {
    const fn mode(&self) -> AuthMode {
        match self {
            Self::Oidc(_) => AuthMode::Oidc,
            Self::Dev(_) => AuthMode::Dev,
            Self::Unauthenticated => AuthMode::Unauthenticated,
        }
    }

    fn headers(&self) -> Headers {
        match self {
            Self::Oidc(s) => Headers::from([(
                "authorization".to_owned(),
                format!("Bearer {}", s.access_token),
            )]),
            Self::Dev(id) => Headers::from([("x-dev-user-id".to_owned(), id.clone())]),
            Self::Unauthenticated => Headers::new(),
        }
    }
}

/// The `exp` claim of an unverified JWT; the server does the verifying.
fn jwt_expiry_ms(token: &str, now_ms: i64) -> i64 {
    #[derive(Deserialize)]
    struct Claims {
        exp: serde_json::Number,
    }

    let exp = || {
        let payload = token.split('.').nth(1)?;
        let bytes = URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
        let claims: Claims = serde_json::from_slice(&bytes).ok()?;
        claims.exp.as_i64()?.checked_mul(1000)
    };
    exp().unwrap_or(now_ms + FALLBACK_TOKEN_LIFETIME_MS)
}

fn otp_error(failure: IdentityFailure, fallback: &str) -> AppError {
    let message = match failure.code.as_deref() {
        Some("TOO_MANY_ATTEMPTS") => "Too many attempts. Request a new code.".to_owned(),
        Some("INVALID_OTP") => {
            "That code is invalid or expired. Check your email or request a new one.".to_owned()
        }
        _ => failure
            .message
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| fallback.to_owned()),
    };
    let kind = if failure.rejected {
        ErrorKind::OtpRejected
    } else {
        ErrorKind::AuthRequest
    };
    AppError {
        code: failure.code,
        ..AppError::new(kind, message)
    }
}

struct AuthState {
    /// `None` until the server or the cache has supplied one.
    config: Option<AuthConfig>,
    credential: Credential,
    user: UserProfile,
}

impl AuthState {
    fn config(&self) -> AuthConfig {
        self.config.clone().unwrap_or_default()
    }
}

pub struct Auth {
    platform: Arc<dyn Platform>,
    state: Mutex<AuthState>,
}

impl Auth {
    pub fn new(platform: Arc<dyn Platform>) -> Self {
        Self {
            platform,
            state: Mutex::new(AuthState {
                config: None,
                credential: Credential::Dev(DEV_DEFAULT_USER_ID.to_owned()),
                user: UserProfile::default(),
            }),
        }
    }

    fn state(&self) -> MutexGuard<'_, AuthState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    async fn read<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        let saved = match self.platform.storage_get(key).await {
            Ok(saved) => saved?,
            Err(e) => {
                self.platform.warn(&format!("Failed to read {key}: {e}"));
                return None;
            }
        };
        serde_json::from_str(&saved)
            .inspect_err(|e| self.platform.warn(&format!("Failed to read {key}: {e}")))
            .ok()
    }

    async fn write(&self, key: &str, value: &impl Serialize) {
        let result = match serde_json::to_string(value) {
            Ok(json) => self.platform.storage_set(key, &json).await,
            Err(e) => Err(e.to_string()),
        };
        if let Err(e) = result {
            self.platform.warn(&format!("Failed to save {key}: {e}"));
        }
    }

    async fn remove(&self, key: &str) {
        if let Err(e) = self.platform.storage_remove(key).await {
            self.platform.warn(&format!("Failed to clear {key}: {e}"));
        }
    }

    async fn fetch_config(&self) -> Result<AuthConfig, AppError> {
        let request = api::request("GET", "/v1/auth/config", Headers::new(), None::<&()>)?;
        let response = api::send(&*self.platform, request, 0).await?;
        api::decode::<AuthConfigBody>(&response).map(Into::into)
    }

    /// The server's sign-in settings, else the last ones seen.
    async fn load_config(&self) -> Option<AuthConfig> {
        match self.fetch_config().await {
            Ok(config) => {
                self.write(CONFIG_KEY, &config).await;
                Some(config)
            }
            Err(e) => {
                let cached = self.read::<AuthConfig>(CONFIG_KEY).await;
                let used = if cached.is_some() { "cached" } else { "no" };
                self.platform.warn(&format!(
                    "Failed to fetch auth config, using {used} config: {e}"
                ));
                cached
            }
        }
    }

    async fn ensure_config(&self) -> Option<AuthConfig> {
        let known = self.state().config.clone();
        if known.is_some() {
            return known;
        }
        let config = self.load_config().await;
        self.state().config.clone_from(&config);
        config
    }

    async fn saved_dev_user(&self) -> String {
        match self.platform.storage_get(DEV_USER_KEY).await {
            Ok(saved) => saved.filter(|id| !id.is_empty()),
            Err(e) => {
                self.platform
                    .warn(&format!("Failed to read saved dev user ID: {e}"));
                None
            }
        }
        .unwrap_or_else(|| DEV_DEFAULT_USER_ID.to_owned())
    }

    async fn save_dev_user(&self, user_id: &str) {
        if let Err(e) = self.platform.storage_set(DEV_USER_KEY, user_id).await {
            self.platform
                .warn(&format!("Failed to persist dev user ID: {e}"));
        }
    }

    async fn dev_credential(&self, dev_users: &[UserProfile]) -> Credential {
        let saved = self.saved_dev_user().await;
        match dev_users.first() {
            Some(first) if dev_users.iter().all(|u| u.user_id != saved) => {
                self.save_dev_user(&first.user_id).await;
                Credential::Dev(first.user_id.clone())
            }
            _ => Credential::Dev(saved),
        }
    }

    async fn resolve(&self, config: &AuthConfig) -> Credential {
        let existing = self.read::<Session>(SESSION_KEY).await;
        if let Some(url) = &config.neon_auth_url {
            if let Some(session) = existing.as_ref().filter(|s| s.is_fresh()) {
                return Credential::Oidc(session.clone());
            }
            let token = self.platform.identity_token(url, existing.is_some()).await;
            if let Some(token) = token {
                let session = Session::from_jwt(token);
                self.write(SESSION_KEY, &session).await;
                return Credential::Oidc(session);
            }
        }
        // An expired session still identifies the user offline, so it beats signing them out.
        if let Some(session) = existing.filter(|s| !s.is_expired() || !config.allow_dev_auth) {
            return Credential::Oidc(session);
        }
        if config.allow_dev_auth {
            return self.dev_credential(&config.dev_users).await;
        }
        Credential::Unauthenticated
    }

    async fn fetch_me(&self, headers: Headers) -> Result<UserProfile, AppError> {
        let request = api::request("GET", "/v1/me", headers, None::<&()>)?;
        let response = api::send(&*self.platform, request, ME_RETRIES).await?;
        api::decode::<Me>(&response).map(Into::into)
    }

    /// Who the user was last time, for when the server cannot say.
    async fn offline_profile(&self, credential: &Credential, config: &AuthConfig) -> UserProfile {
        let cached = self.read::<UserProfile>(PROFILE_KEY).await;
        let Credential::Dev(dev_id) = credential else {
            return cached.unwrap_or_default();
        };
        cached
            .filter(|p| p.user_id == *dev_id)
            .or_else(|| {
                config
                    .dev_users
                    .iter()
                    .find(|u| u.user_id == *dev_id)
                    .cloned()
            })
            .unwrap_or_else(|| UserProfile {
                user_id: dev_id.clone(),
                display_name: "Dev User".to_owned(),
                email: "dev@local.jgexpenses".to_owned(),
                needs_display_name: None,
            })
    }

    /// Signs in as the last user from what is saved, without asking the server. Returns whether
    /// that worked; `verify` checks it once the server answers.
    pub async fn restore(&self) -> bool {
        let Some(config) = self.read::<AuthConfig>(CONFIG_KEY).await else {
            return false;
        };
        let session = self.read::<Session>(SESSION_KEY).await;
        let credential = match session {
            // An expired session still says who the user is. `headers` renews it before use.
            Some(session)
                if config.neon_auth_url.is_some()
                    || !config.allow_dev_auth
                    || !session.is_expired() =>
            {
                Credential::Oidc(session)
            }
            _ if config.allow_dev_auth && config.neon_auth_url.is_none() => {
                self.dev_credential(&config.dev_users).await
            }
            _ => return false,
        };
        let user = self.offline_profile(&credential, &config).await;
        if user.user_id.is_empty() {
            return false;
        }
        *self.state() = AuthState {
            config: Some(config),
            credential,
            user,
        };
        true
    }

    /// Checks a restored sign-in with the server. Fails, changing nothing, if it cannot be reached.
    pub async fn verify(&self) -> Result<AuthMode, AppError> {
        let config = self.fetch_config().await?;
        self.write(CONFIG_KEY, &config).await;
        Ok(self.sign_in(Some(config)).await)
    }

    /// Works out who is signed in and returns how.
    pub async fn bootstrap(&self) -> AuthMode {
        let known = self.load_config().await;
        self.sign_in(known).await
    }

    async fn sign_in(&self, known: Option<AuthConfig>) -> AuthMode {
        let config = known.clone().unwrap_or_default();
        let credential = self.resolve(&config).await;
        let user = if credential == Credential::Unauthenticated {
            UserProfile::default()
        } else {
            match self.fetch_me(credential.headers()).await {
                Ok(me) => {
                    self.write(PROFILE_KEY, &me).await;
                    me
                }
                Err(_) => self.offline_profile(&credential, &config).await,
            }
        };
        let mode = credential.mode();
        *self.state() = AuthState {
            config: known,
            credential,
            user,
        };
        mode
    }

    /// Headers for an API call, refreshing the token when it is about to expire.
    pub async fn headers(&self) -> Headers {
        let (config, usable) = {
            let state = self.state();
            let usable = match &state.credential {
                Credential::Oidc(session) => session.is_fresh(),
                Credential::Dev(_) => true,
                Credential::Unauthenticated => false,
            };
            let headers = (usable && state.config.is_some()).then(|| state.credential.headers());
            (state.config(), headers)
        };
        if let Some(headers) = usable {
            return headers;
        }
        let credential = self.resolve(&config).await;
        let headers = credential.headers();
        self.state().credential = credential;
        headers
    }

    pub fn user(&self) -> UserProfile {
        self.state().user.clone()
    }

    pub fn view(&self) -> AuthView {
        let state = self.state();
        let config = state.config();
        AuthView {
            mode: state.credential.mode(),
            oidc_enabled: config.oidc_enabled,
            neon_auth_enabled: config.neon_auth_url.is_some(),
            allow_dev_auth: config.allow_dev_auth,
            dev_users: config.dev_users,
        }
    }

    pub async fn switch_dev_user(&self, user_id: String) {
        self.save_dev_user(&user_id).await;
        self.state().credential = Credential::Dev(user_id);
    }

    async fn neon_url(&self) -> Result<String, AppError> {
        let config = self.ensure_config().await.ok_or_else(|| {
            AppError::new(
                ErrorKind::Network,
                "Could not reach the server. Check your connection and try again.",
            )
        })?;
        config.neon_auth_url.ok_or_else(|| {
            AppError::new(
                ErrorKind::AuthNotConfigured,
                "Email sign-in is not configured on this server.",
            )
        })
    }

    pub async fn send_email_otp(&self, email: &str) -> Result<(), AppError> {
        let url = self.neon_url().await?;
        self.platform
            .identity_send_otp(&url, email.trim())
            .await
            .map_err(|e| otp_error(e, "Could not send sign-in code."))
    }

    pub async fn verify_email_otp(&self, email: &str, otp: &str) -> Result<(), AppError> {
        let url = self.neon_url().await?;
        self.platform
            .identity_verify_otp(&url, email.trim(), otp.trim())
            .await
            .map_err(|e| otp_error(e, "Invalid or expired code."))?;
        let token = self
            .platform
            .identity_token(&url, true)
            .await
            .ok_or_else(|| {
                AppError::new(
                    ErrorKind::TokenUnavailable,
                    "Signed in, but could not retrieve an access token. Please try again.",
                )
            })?;
        let session = Session::from_jwt(token);
        self.write(SESSION_KEY, &session).await;
        self.state().credential = Credential::Oidc(session);
        Ok(())
    }

    pub async fn set_profile(&self, profile: UserProfile) {
        self.write(PROFILE_KEY, &profile).await;
        let mut state = self.state();
        if let Some(config) = &mut state.config {
            for user in &mut config.dev_users {
                if user.user_id == profile.user_id {
                    user.clone_from(&profile);
                }
            }
        }
        state.user = profile;
    }

    pub async fn clear_saved_dev_user(&self) {
        self.remove(DEV_USER_KEY).await;
    }

    pub async fn sign_out(&self) {
        self.remove(SESSION_KEY).await;
        let url = self.state().config().neon_auth_url;
        if let Some(url) = url
            && let Err(e) = self.platform.identity_sign_out(&url).await
        {
            self.platform
                .warn(&format!("Failed to sign out from Neon Auth: {e}"));
        }
        self.remove(PROFILE_KEY).await;
        let mut state = self.state();
        state.credential = Credential::Unauthenticated;
        state.user = UserProfile::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jwt_expiry_falls_back_when_the_claim_is_unreadable() {
        let token = |claims: &str| format!("h.{}.sig", URL_SAFE_NO_PAD.encode(claims));
        let fallback = 1_000 + 14 * 60_000;
        assert_eq!(
            jwt_expiry_ms(&token(r#"{"exp":1800000000}"#), 1_000),
            1_800_000_000_000
        );
        assert_eq!(
            jwt_expiry_ms(&token(r#"{"sub":"user-1"}"#), 1_000),
            fallback
        );
        assert_eq!(jwt_expiry_ms("not-a-jwt", 1_000), fallback);
        assert_eq!(jwt_expiry_ms("h.%%%invalid%%%.sig", 1_000), fallback);
    }
}
