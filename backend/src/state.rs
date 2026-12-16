use sqlx::PgPool;

use crate::{config::AppConfig, oidc::OidcVerifier, pg_store::PgLedgerStore};

#[derive(Clone)]
pub struct AppState {
    pub store: PgLedgerStore,
    pub oidc: Option<OidcVerifier>,
    pub neon_auth_url: Option<String>,
    pub oidc_issuer: Option<String>,
    pub oidc_client_id: Option<String>,
    pub cors_origins: Vec<String>,
    pub static_dir: Option<String>,
    pub allow_dev_auth: bool,
}

impl AppState {
    pub async fn from_config(config: &AppConfig) -> Result<Self, sqlx::Error> {
        let url = config.database_url.as_deref().ok_or_else(|| {
            sqlx::Error::Configuration("DATABASE_URL environment variable is required".into())
        })?;
        let pool = PgPool::connect(url).await?;
        sqlx::migrate!("./migrations").run(&pool).await?;
        tracing::info!("connected to PostgreSQL and applied migrations");

        let store = PgLedgerStore::new(pool);
        if config.allow_dev_auth {
            store.seed_dev_fixtures_if_empty().await?;
        }

        let oidc = config.oidc_issuer.as_ref().map(|issuer| {
            OidcVerifier::new(
                issuer.clone(),
                config.oidc_audience.clone(),
                config.oidc_jwks_uri.clone(),
            )
        });

        Ok(Self {
            store,
            oidc,
            neon_auth_url: config.neon_auth_base_url.clone(),
            oidc_issuer: config.oidc_issuer.clone(),
            oidc_client_id: config.oidc_client_id.clone(),
            cors_origins: config.cors_origins.clone(),
            static_dir: config.static_dir.clone(),
            allow_dev_auth: config.allow_dev_auth,
        })
    }

    #[cfg(test)]
    pub fn for_tests_with_pool(pool: PgPool) -> Self {
        Self {
            store: PgLedgerStore::new(pool),
            oidc: None,
            neon_auth_url: None,
            oidc_issuer: None,
            oidc_client_id: None,
            cors_origins: Vec::new(),
            static_dir: None,
            allow_dev_auth: true,
        }
    }

    #[cfg(test)]
    pub async fn for_seeded_tests(pool: PgPool) -> Self {
        let state = Self::for_tests_with_pool(pool);
        state
            .store
            .seed_dev_fixtures_if_empty()
            .await
            .expect("seed dev fixtures");
        state
    }
}
