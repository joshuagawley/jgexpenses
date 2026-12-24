use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub port: u16,
    pub database_url: Option<String>,
    pub neon_auth_base_url: Option<String>,
    pub oidc_issuer: Option<String>,
    pub oidc_audience: Option<String>,
    pub oidc_jwks_uri: Option<String>,
    pub oidc_client_id: Option<String>,
    /// Optional comma-separated allowed CORS origins; empty allows permissive CORS in dev.
    pub cors_origins: Vec<String>,
    /// Optional directory containing built Web SPA assets (`index.html`, JS/WASM/CSS).
    pub static_dir: Option<String>,
    /// Allows `X-Dev-User-Id: <uuid>` header during local development when OIDC is not configured.
    pub allow_dev_auth: bool,
    pub receipt_storage_dir: PathBuf,
    pub receipt_gcs_bucket: Option<String>,
    pub receipt_gcs_api_base: String,
    pub receipt_gcs_token: Option<String>,
    pub receipt_parser_api_key: Option<String>,
    pub receipt_parser_api_url: String,
    pub receipt_parser_model: String,
    pub fx_ingest_enabled: bool,
    pub fx_api_base_url: String,
    pub fx_refresh_token: Option<String>,
    pub fx_scheduler_service_account: Option<String>,
    pub fx_scheduler_audience: Option<String>,
    pub fx_scheduler_jwks_uri: Option<String>,
    pub app_store_bundle_id: String,
    pub app_store_apple_id: Option<i64>,
}

pub(crate) fn origin_of(url: &str) -> Option<String> {
    reqwest::Url::parse(url)
        .ok()
        .map(|u| u.origin().ascii_serialization())
}

pub(crate) fn derive_neon_auth_oidc_settings(
    neon_auth_base_url: Option<&str>,
    explicit_issuer: Option<String>,
    explicit_audience: Option<String>,
    explicit_jwks_uri: Option<String>,
) -> (Option<String>, Option<String>, Option<String>) {
    let Some(base) = neon_auth_base_url
        .map(|b| b.trim_end_matches('/'))
        .filter(|b| !b.is_empty())
    else {
        return (explicit_issuer, explicit_audience, explicit_jwks_uri);
    };

    let mut origin = (explicit_issuer.is_none() || explicit_audience.is_none())
        .then(|| origin_of(base))
        .flatten();
    let issuer = explicit_issuer.or_else(|| {
        if explicit_audience.is_none() {
            origin.clone()
        } else {
            origin.take()
        }
    });
    let audience = explicit_audience.or(origin);
    let jwks_uri = explicit_jwks_uri.or_else(|| Some(format!("{base}/.well-known/jwks.json")));
    (issuer, audience, jwks_uri)
}

/// Dev auth trusts a bare `x-dev-user-id` header, so Cloud Run never defaults to it and
/// refuses to start if it is opted into explicitly.
pub(crate) fn resolve_allow_dev_auth(
    explicit: Option<&str>,
    oidc_configured: bool,
    on_cloud_run: bool,
) -> Result<bool, String> {
    let allow = explicit.map_or(!oidc_configured && !on_cloud_run, |v| {
        v == "1" || v.eq_ignore_ascii_case("true")
    });
    if allow && on_cloud_run {
        return Err("ALLOW_DEV_AUTH must not be enabled on Cloud Run".into());
    }
    Ok(allow)
}

pub(crate) fn env_trimmed(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
}

pub(crate) fn env_trimmed_or(name: &str, default: &str) -> String {
    env_trimmed(name).unwrap_or_else(|| default.to_owned())
}

pub(crate) fn env_bool_or(name: &str, default: bool) -> bool {
    env_trimmed(name).map_or(default, |v| {
        v == "1" || v.eq_ignore_ascii_case("true") || v.eq_ignore_ascii_case("yes")
    })
}

pub(crate) fn parse_app_store_apple_id(raw: Option<&str>) -> Result<Option<i64>, String> {
    let Some(raw) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    raw.parse::<i64>()
        .map(Some)
        .map_err(|_| format!("APP_STORE_APPLE_ID must be a valid integer, got {raw:?}"))
}

impl AppConfig {
    pub fn from_env() -> Result<Self, String> {
        let port = env_trimmed("PORT")
            .and_then(|v| v.parse().ok())
            .unwrap_or(8080);

        let neon_auth_base_url =
            env_trimmed("NEON_AUTH_BASE_URL").map(|v| v.trim_end_matches('/').to_owned());

        let (oidc_issuer, oidc_audience, oidc_jwks_uri) = derive_neon_auth_oidc_settings(
            neon_auth_base_url.as_deref(),
            env_trimmed("OIDC_ISSUER"),
            env_trimmed("OIDC_AUDIENCE"),
            env_trimmed("OIDC_JWKS_URI"),
        );
        let cors_origins = env_trimmed("CORS_ORIGINS").map_or_default(|raw| {
            raw.split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .collect()
        });
        let allow_dev_auth = resolve_allow_dev_auth(
            env_trimmed("ALLOW_DEV_AUTH").as_deref(),
            oidc_issuer.is_some() || neon_auth_base_url.is_some(),
            std::env::var_os("K_SERVICE").is_some(),
        )?;
        let receipt_storage_dir = env_trimmed("RECEIPT_STORAGE_DIR")
            .map_or_else(|| PathBuf::from(".data/receipts"), PathBuf::from);
        let receipt_gcs_api_base =
            env_trimmed_or("RECEIPT_GCS_API_BASE", "https://storage.googleapis.com")
                .trim_end_matches('/')
                .to_owned();
        let fx_api_base_url = env_trimmed_or("FX_API_BASE_URL", "https://api.frankfurter.dev/v1")
            .trim_end_matches('/')
            .to_owned();
        let fx_scheduler_service_account = env_trimmed("FX_SCHEDULER_SERVICE_ACCOUNT");
        let fx_scheduler_jwks_uri = env_trimmed("FX_SCHEDULER_JWKS_URI").or_else(|| {
            fx_scheduler_service_account
                .as_ref()
                .map(|_| "https://www.googleapis.com/oauth2/v3/certs".to_owned())
        });

        Ok(Self {
            port,
            database_url: env_trimmed("DATABASE_URL"),
            neon_auth_base_url,
            oidc_issuer,
            oidc_audience,
            oidc_jwks_uri,
            oidc_client_id: env_trimmed("OIDC_CLIENT_ID"),
            cors_origins,
            static_dir: env_trimmed("STATIC_DIR"),
            allow_dev_auth,
            receipt_storage_dir,
            receipt_gcs_bucket: env_trimmed("RECEIPT_GCS_BUCKET"),
            receipt_gcs_api_base,
            receipt_gcs_token: env_trimmed("RECEIPT_GCS_TOKEN"),
            receipt_parser_api_key: env_trimmed("RECEIPT_PARSER_API_KEY"),
            receipt_parser_api_url: env_trimmed_or(
                "RECEIPT_PARSER_API_URL",
                "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
            ),
            receipt_parser_model: env_trimmed_or("RECEIPT_PARSER_MODEL", "gemini-2.5-flash"),
            fx_ingest_enabled: env_bool_or("FX_INGEST_ENABLED", true),
            fx_api_base_url,
            fx_refresh_token: env_trimmed("FX_REFRESH_TOKEN"),
            fx_scheduler_service_account,
            fx_scheduler_audience: env_trimmed("FX_SCHEDULER_AUDIENCE"),
            fx_scheduler_jwks_uri,
            app_store_bundle_id: env_trimmed_or("APP_STORE_BUNDLE_ID", "com.jgexpenses"),
            app_store_apple_id: parse_app_store_apple_id(
                env_trimmed("APP_STORE_APPLE_ID").as_deref(),
            )?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dev_auth_is_never_enabled_on_cloud_run() {
        // Locally, dev auth defaults on only when no OIDC is configured.
        assert_eq!(resolve_allow_dev_auth(None, false, false), Ok(true));
        assert_eq!(resolve_allow_dev_auth(None, true, false), Ok(false));
        assert_eq!(resolve_allow_dev_auth(Some("true"), true, false), Ok(true));
        // On Cloud Run a missing OIDC config fails closed, and an explicit opt-in refuses to boot.
        assert_eq!(resolve_allow_dev_auth(None, false, true), Ok(false));
        assert_eq!(
            resolve_allow_dev_auth(Some("false"), false, true),
            Ok(false)
        );
        assert!(resolve_allow_dev_auth(Some("1"), false, true).is_err());
        assert!(resolve_allow_dev_auth(Some("TRUE"), true, true).is_err());
    }

    #[test]
    fn derives_origin_issuer_audience_and_full_path_jwks_from_neon_auth_url() {
        let base =
            "https://ep-noisy-art-bj3nyb39.neonauth.c-3.eu-west-2.aws.neon.tech/neondb/auth/";
        let (issuer, audience, jwks_uri) =
            derive_neon_auth_oidc_settings(Some(base), None, None, None);

        assert_eq!(
            issuer.as_deref(),
            Some("https://ep-noisy-art-bj3nyb39.neonauth.c-3.eu-west-2.aws.neon.tech")
        );
        assert_eq!(
            audience.as_deref(),
            Some("https://ep-noisy-art-bj3nyb39.neonauth.c-3.eu-west-2.aws.neon.tech")
        );
        assert_eq!(
            jwks_uri.as_deref(),
            Some(
                "https://ep-noisy-art-bj3nyb39.neonauth.c-3.eu-west-2.aws.neon.tech/neondb/auth/.well-known/jwks.json"
            )
        );

        let (explicit_iss, explicit_aud, explicit_jwks) = derive_neon_auth_oidc_settings(
            Some(base),
            Some("https://custom.issuer".into()),
            Some("custom-aud".into()),
            Some("https://custom.jwks".into()),
        );
        assert_eq!(explicit_iss.as_deref(), Some("https://custom.issuer"));
        assert_eq!(explicit_aud.as_deref(), Some("custom-aud"));
        assert_eq!(explicit_jwks.as_deref(), Some("https://custom.jwks"));
    }

    #[test]
    fn parses_optional_app_store_apple_id() {
        assert_eq!(parse_app_store_apple_id(None), Ok(None));
        assert_eq!(parse_app_store_apple_id(Some("  ")), Ok(None));
        assert_eq!(
            parse_app_store_apple_id(Some("123456789")),
            Ok(Some(123_456_789))
        );
        assert!(parse_app_store_apple_id(Some("not-an-id")).is_err());
    }
}
