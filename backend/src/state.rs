use std::sync::Arc;

use sqlx::PgPool;

use crate::{config::AppConfig, store::MemoryEventStore};

#[derive(Clone)]
pub struct AppState {
    pub db: Option<PgPool>,
    pub memory_store: Arc<MemoryEventStore>,
    pub allow_dev_auth: bool,
}

impl AppState {
    pub async fn from_config(config: &AppConfig) -> Result<Self, sqlx::Error> {
        let db = if let Some(url) = &config.database_url {
            let pool = PgPool::connect(url).await?;
            sqlx::migrate!("./migrations").run(&pool).await?;
            tracing::info!("connected to PostgreSQL and applied migrations");
            Some(pool)
        } else {
            tracing::warn!("DATABASE_URL not set; running with in-memory event store");
            None
        };

        Ok(Self {
            db,
            memory_store: Arc::new(MemoryEventStore::with_default_uk_fx()),
            allow_dev_auth: config.allow_dev_auth,
        })
    }

    pub fn for_tests() -> Self {
        Self {
            db: None,
            memory_store: Arc::new(MemoryEventStore::with_default_uk_fx()),
            allow_dev_auth: true,
        }
    }
}
