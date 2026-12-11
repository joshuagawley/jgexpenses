#[derive(Debug, Clone)]
pub struct AppConfig {
    pub port: u16,
    pub database_url: Option<String>,
    pub oidc_issuer: Option<String>,
    pub oidc_audience: Option<String>,
    /// Allows `X-Dev-User-Id: <uuid>` header during local development when OIDC is not configured.
    pub allow_dev_auth: bool,
}

impl AppConfig {
    pub fn from_env() -> Self {
        let port = std::env::var("PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(8080);

        let database_url = std::env::var("DATABASE_URL").ok().filter(|v| !v.is_empty());
        let oidc_issuer = std::env::var("OIDC_ISSUER").ok().filter(|v| !v.is_empty());
        let oidc_audience = std::env::var("OIDC_AUDIENCE")
            .ok()
            .filter(|v| !v.is_empty());
        let allow_dev_auth = std::env::var("ALLOW_DEV_AUTH").map_or(oidc_issuer.is_none(), |v| {
            v == "1" || v.eq_ignore_ascii_case("true")
        });

        Self {
            port,
            database_url,
            oidc_issuer,
            oidc_audience,
            allow_dev_auth,
        }
    }
}
