use sqlx::{
    PgPool, SqlSafeStr,
    migrate::{Migration, MigrationType, Migrator},
};

use crate::{
    config::AppConfig,
    oidc::OidcVerifier,
    pg_store::PgLedgerStore,
    receipts::{ConfiguredReceiptParser, ReceiptObjectStore},
};

/// Embedded by hand instead of `sqlx::migrate!`, which needs sqlx's `macros` feature.
/// Versions and descriptions follow the file names as `migrate!` derived them, and the
/// checksum covers the SQL alone, so already-applied `_sqlx_migrations` rows still match.
/// Add new files here too: the test below fails until the list matches `migrations/`.
fn migrator() -> Migrator {
    let migration = |version, description: &'static str, sql: &'static str| {
        Migration::new(
            version,
            description.into(),
            MigrationType::Simple,
            sql.into_sql_str(),
            false,
        )
    };
    Migrator::with_migrations(vec![
        migration(1, "initial", include_str!("../migrations/0001_initial.sql")),
        migration(
            2,
            "group invites",
            include_str!("../migrations/0002_group_invites.sql"),
        ),
        migration(
            3,
            "backfill member joined",
            include_str!("../migrations/0003_backfill_member_joined.sql"),
        ),
    ])
}

#[derive(Clone)]
pub struct AppState {
    pub store: PgLedgerStore,
    pub object_store: ReceiptObjectStore,
    pub receipt_parser: ConfiguredReceiptParser,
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
        migrator().run(&pool).await?;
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

        let object_store = ReceiptObjectStore::local(&config.receipt_storage_dir);
        let receipt_parser = ConfiguredReceiptParser::from_optional_config(
            config.receipt_parser_api_key.clone(),
            config.receipt_parser_api_url.clone(),
            config.receipt_parser_model.clone(),
        );

        Ok(Self {
            store,
            object_store,
            receipt_parser,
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
            object_store: ReceiptObjectStore::memory(),
            receipt_parser: ConfiguredReceiptParser::Fallback,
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

#[cfg(test)]
mod tests {
    use std::path::Path;

    use sqlx::migrate::Migrator;

    #[tokio::test]
    async fn embedded_migrations_match_the_migrations_directory() {
        let from_dir = Migrator::new(Path::new("./migrations")).await.unwrap();
        let summary = |m: &Migrator| {
            m.iter()
                .map(|m| {
                    (
                        m.version,
                        m.description.to_string(),
                        m.migration_type,
                        m.no_tx,
                        m.checksum.to_vec(),
                    )
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(summary(&super::migrator()), summary(&from_dir));
    }
}
