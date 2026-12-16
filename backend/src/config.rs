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

    let origin = origin_of(base);
    let issuer = explicit_issuer.or_else(|| origin.clone());
    let audience = explicit_audience.or(origin);
    let jwks_uri = explicit_jwks_uri.or_else(|| Some(format!("{base}/.well-known/jwks.json")));
    (issuer, audience, jwks_uri)
}

impl AppConfig {
    pub fn from_env() -> Self {
        let port = std::env::var("PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(8080);

        let database_url = std::env::var("DATABASE_URL").ok().filter(|v| !v.is_empty());
        let neon_auth_base_url = std::env::var("NEON_AUTH_BASE_URL")
            .ok()
            .map(|v| v.trim_end_matches('/').to_owned())
            .filter(|v| !v.is_empty());

        let (oidc_issuer, oidc_audience, oidc_jwks_uri) = derive_neon_auth_oidc_settings(
            neon_auth_base_url.as_deref(),
            std::env::var("OIDC_ISSUER").ok().filter(|v| !v.is_empty()),
            std::env::var("OIDC_AUDIENCE")
                .ok()
                .filter(|v| !v.is_empty()),
            std::env::var("OIDC_JWKS_URI")
                .ok()
                .filter(|v| !v.is_empty()),
        );
        let oidc_client_id = std::env::var("OIDC_CLIENT_ID")
            .ok()
            .filter(|v| !v.is_empty());
        let cors_origins = std::env::var("CORS_ORIGINS")
            .ok()
            .map(|raw| {
                raw.split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        let static_dir = std::env::var("STATIC_DIR").ok().filter(|v| !v.is_empty());
        let allow_dev_auth = std::env::var("ALLOW_DEV_AUTH")
            .map_or(oidc_issuer.is_none() && neon_auth_base_url.is_none(), |v| {
                v == "1" || v.eq_ignore_ascii_case("true")
            });

        Self {
            port,
            database_url,
            neon_auth_base_url,
            oidc_issuer,
            oidc_audience,
            oidc_jwks_uri,
            oidc_client_id,
            cors_origins,
            static_dir,
            allow_dev_auth,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
