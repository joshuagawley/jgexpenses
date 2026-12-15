use std::sync::Arc;

use sqlx::PgPool;

use crate::{
    config::AppConfig,
    pg_store::PgLedgerStore,
    store::{LedgerStore, MemoryEventStore},
};

#[derive(Clone)]
pub struct AppState {
    pub store: LedgerStore,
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

        Ok(Self {
            store,
            allow_dev_auth: config.allow_dev_auth,
        })
    }

    pub fn for_tests() -> Self {
        Self {
            store: LedgerStore::Memory(Arc::new(MemoryEventStore::with_default_uk_fx())),
            allow_dev_auth: true,
        }
    }
}
