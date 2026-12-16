use std::sync::Arc;

use sqlx::PgPool;

use crate::{
    config::AppConfig,
    oidc::OidcVerifier,
    pg_store::PgLedgerStore,
    store::{LedgerStore, MemoryEventStore},
};

#[derive(Clone)]
pub struct AppState {
    pub store: LedgerStore,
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
        let store = if let Some(url) = &config.database_url {
            let pool = PgPool::connect(url).await?;
            sqlx::migrate!("./migrations").run(&pool).await?;
            tracing::info!("connected to PostgreSQL and applied migrations");
            let pg = PgLedgerStore::new(pool);
            if config.allow_dev_auth {
                pg.seed_dev_fixtures_if_empty().await?;
            }
            LedgerStore::Postgres(pg)
        } else {
            tracing::warn!("DATABASE_URL not set; running with in-memory event store");
            LedgerStore::Memory(Arc::new(MemoryEventStore::with_default_uk_fx()))
        };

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

    pub fn for_tests() -> Self {
        Self {
            store: LedgerStore::Memory(Arc::new(MemoryEventStore::with_default_uk_fx())),
            oidc: None,
            neon_auth_url: None,
            oidc_issuer: None,
            oidc_client_id: None,
            cors_origins: Vec::new(),
            static_dir: None,
            allow_dev_auth: true,
        }
    }
}
