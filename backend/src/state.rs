use std::{
    collections::{BTreeMap, BTreeSet},
    ops::Deref,
    sync::Arc,
    time::Duration,
};

use chrono::{DateTime, Utc};
use sqlx::{
    PgPool, SqlSafeStr,
    migrate::{Migration, MigrationType, Migrator},
};
use tokio::task::JoinSet;

use uuid::Uuid;

use crate::{
    app_store::AppStoreVerifier,
    config::AppConfig,
    due_items::DueCounts,
    error::ApiError,
    fx::{FrankfurterFxProvider, FxIngestor, rate_day},
    oidc::OidcVerifier,
    pg_store::PgLedgerStore,
    receipts::{ConfiguredReceiptParser, ReceiptObjectStore},
};

/// Embedded by hand instead of `sqlx::migrate!`, which needs sqlx's `macros` feature.
/// Versions and descriptions follow the file names as `migrate!` derived them, and the
/// checksum covers the SQL alone, so already-applied `_sqlx_migrations` rows still match.
/// Add new files here too: the test below fails until the list matches `migrations/`.
fn migrator() -> Migrator {
    macro_rules! migrations {
        ($($version:literal => $file:literal),* $(,)?) => {
            vec![$(Migration::new(
                $version,
                $file[5..].replace('_', " ").into(),
                MigrationType::Simple,
                include_str!(concat!("../migrations/", $file, ".sql")).into_sql_str(),
                false,
            )),*]
        };
    }
    Migrator::with_migrations(migrations![
        1 => "0001_initial",
        2 => "0002_group_invites",
        3 => "0003_backfill_member_joined",
        4 => "0004_perf_indexes",
        5 => "0005_account_management",
        6 => "0006_bank_inbox_source",
        7 => "0007_display_name_onboarding",
        8 => "0008_scheduled_settlements",
        9 => "0009_app_store_notifications",
        10 => "0010_recurring_expenses",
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
    pub app_store_verifier: AppStoreVerifier,
    pub oidc: Option<OidcVerifier>,
    pub neon_auth_url: Option<String>,
    pub oidc_issuer: Option<String>,
    pub oidc_client_id: Option<String>,
    pub cors_origins: Vec<String>,
    pub static_dir: Option<String>,
    pub allow_dev_auth: bool,
}

/// How long a request waits for exchange rates. What it misses stays due for the daily run.
const RATE_FETCH_LIMIT: Duration = Duration::from_secs(20);

/// How many days' exchange rates are downloaded at once.
const MAX_RATE_FETCHES: usize = 4;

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

    /// Stores the exchange rates that due expenses need, so none are fetched while a group is
    /// locked.
    async fn fetch_due_rates(
        &self,
        group_ids: Option<&[Uuid]>,
        now: DateTime<Utc>,
    ) -> Result<(), ApiError> {
        // One download covers every currency for a day, and a weekend uses Friday's, so only
        // dates with rates of their own run at once.
        let mut days: BTreeMap<_, BTreeSet<_>> = BTreeMap::new();
        for (from, to, date) in self.store.rates_for_due_expenses(group_ids, now).await? {
            if let Some(day) = rate_day(date, now) {
                days.entry((to, day)).or_default().insert(from);
            }
        }
        let mut days = days.into_iter();
        let mut running = JoinSet::new();
        loop {
            while running.len() < MAX_RATE_FETCHES
                && let Some(((to, day), currencies)) = days.next()
            {
                let ingestor = self.fx_ingestor.clone();
                running.spawn(async move {
                    for from in currencies {
                        ingestor.rate_on(from, to, day).await?;
                    }
                    Ok::<_, ApiError>(())
                });
            }
            let Some(finished) = running.join_next().await else {
                return Ok(());
            };
            finished.map_err(|e| ApiError::Internal(format!("rate fetch: {e}").into()))??;
        }
    }

    /// As [`Self::fetch_due_rates`], for a request that someone is waiting on.
    pub async fn fetch_due_rates_for_groups(
        &self,
        group_ids: &[Uuid],
        now: DateTime<Utc>,
    ) -> Result<(), ApiError> {
        let fetch = self.fetch_due_rates(Some(group_ids), now);
        tokio::time::timeout(RATE_FETCH_LIMIT, fetch)
            .await
            .unwrap_or_else(|_| {
                tracing::warn!("gave up waiting for exchange rates");
                Ok(())
            })
    }

    /// Records what is due in one group.
    pub async fn record_due_for_group(
        &self,
        group_id: Uuid,
        now: DateTime<Utc>,
    ) -> Result<DueCounts, ApiError> {
        self.fetch_due_rates_for_groups(&[group_id], now).await?;
        self.store.record_due_for_group(group_id, now).await
    }

    /// Records what is due in every group, returning how many groups had something due.
    pub async fn record_all_due(&self, now: DateTime<Utc>) -> Result<(usize, DueCounts), ApiError> {
        self.fetch_due_rates(None, now).await?;
        self.store.record_all_due(now).await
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
                &bucket,
                &config.receipt_gcs_api_base,
                config.receipt_gcs_token,
            )
        } else {
            ReceiptObjectStore::local(config.receipt_storage_dir)
        }
        .map_err(|e| sqlx::Error::Configuration(e.into()))?;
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
            app_store_verifier: AppStoreVerifier::new(
                config.app_store_bundle_id,
                config.app_store_apple_id,
            ),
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
            app_store_verifier: AppStoreVerifier::new("com.jgexpenses".to_owned(), None),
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
