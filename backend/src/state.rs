use std::{ops::Deref, sync::Arc};

use sqlx::{
    PgPool, SqlSafeStr,
    migrate::{Migration, MigrationType, Migrator},
};

use crate::{
    config::AppConfig,
    fx::{FrankfurterFxProvider, FxIngestor},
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
        migration(
            4,
            "perf indexes",
            include_str!("../migrations/0004_perf_indexes.sql"),
        ),
        migration(
            5,
            "account management",
            include_str!("../migrations/0005_account_management.sql"),
        ),
        migration(
            6,
            "bank inbox source",
            include_str!("../migrations/0006_bank_inbox_source.sql"),
        ),
        migration(
            7,
            "display name onboarding",
            include_str!("../migrations/0007_display_name_onboarding.sql"),
        ),
        migration(
            8,
            "scheduled settlements",
            include_str!("../migrations/0008_scheduled_settlements.sql"),
        ),
    ])
}

#[cfg_attr(test, derive(Clone))]
pub struct AppStateInner {
    pub store: PgLedgerStore,
    pub object_store: ReceiptObjectStore,
    pub receipt_parser: ConfiguredReceiptParser,
    pub fx_ingestor: FxIngestor,
    pub fx_refresh_token: Option<String>,
    pub fx_scheduler_oidc: Option<OidcVerifier>,
    pub fx_scheduler_service_account: Option<String>,
    pub oidc: Option<OidcVerifier>,
    pub neon_auth_url: Option<String>,
    pub oidc_issuer: Option<String>,
    pub oidc_client_id: Option<String>,
    pub cors_origins: Vec<String>,
    pub static_dir: Option<String>,
    pub allow_dev_auth: bool,
}

#[derive(Clone)]
pub struct AppState(Arc<AppStateInner>);

impl Deref for AppState {
    type Target = AppStateInner;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl AppState {
    pub fn new(inner: AppStateInner) -> Self {
        Self(Arc::new(inner))
    }

    #[cfg(test)]
    pub fn inner_mut(&mut self) -> &mut AppStateInner {
        Arc::make_mut(&mut self.0)
    }

    pub async fn from_config(config: AppConfig) -> Result<Self, sqlx::Error> {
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
            OidcVerifier::new(issuer.clone(), config.oidc_audience, config.oidc_jwks_uri)
        });

        let object_store = if let Some(bucket) = config.receipt_gcs_bucket {
            ReceiptObjectStore::gcs(
                bucket,
                &config.receipt_gcs_api_base,
                config.receipt_gcs_token,
                config.receipt_gcs_metadata_url,
            )
        } else {
            ReceiptObjectStore::local(config.receipt_storage_dir)
        };
        let receipt_parser = ConfiguredReceiptParser::from_optional_config(
            config.receipt_parser_api_key,
            config.receipt_parser_api_url,
            config.receipt_parser_model,
        );
        let fx_ingestor = FxIngestor::new(
            FrankfurterFxProvider::new(&config.fx_api_base_url),
            store.clone(),
            config.fx_ingest_enabled,
        );
        let fx_scheduler_oidc = config.fx_scheduler_service_account.as_ref().map(|_| {
            OidcVerifier::new(
                "https://accounts.google.com".to_owned(),
                config.fx_scheduler_audience,
                config.fx_scheduler_jwks_uri,
            )
        });

        Ok(Self::new(AppStateInner {
            store,
            object_store,
            receipt_parser,
            fx_ingestor,
            fx_refresh_token: config.fx_refresh_token,
            fx_scheduler_oidc,
            fx_scheduler_service_account: config.fx_scheduler_service_account,
            oidc,
            neon_auth_url: config.neon_auth_base_url,
            oidc_issuer: config.oidc_issuer,
            oidc_client_id: config.oidc_client_id,
            cors_origins: config.cors_origins,
            static_dir: config.static_dir,
            allow_dev_auth: config.allow_dev_auth,
        }))
    }

    #[cfg(test)]
    pub fn for_tests_with_pool(pool: PgPool) -> Self {
        let store = PgLedgerStore::new(pool);
        let fx_ingestor = FxIngestor::disabled(store.clone());
        Self::new(AppStateInner {
            store,
            object_store: ReceiptObjectStore::memory(),
            receipt_parser: ConfiguredReceiptParser::Fallback,
            fx_ingestor,
            fx_refresh_token: None,
            fx_scheduler_oidc: None,
            fx_scheduler_service_account: None,
            oidc: None,
            neon_auth_url: None,
            oidc_issuer: None,
            oidc_client_id: None,
            cors_origins: Vec::new(),
            static_dir: None,
            allow_dev_auth: true,
        })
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
