mod app_store;
mod bank_inbox;
pub(crate) mod fx;
mod groups;
mod invites;
mod receipts;
mod seed;
mod sync;
mod users;

use jgexpenses_domain::Problem;
use std::{
    collections::HashMap,
    sync::{Arc, RwLock},
    time::{Duration as StdDuration, Instant},
};

use chrono::{DateTime, Utc};
use sqlx::{PgPool, Row, postgres::PgRow};
use uuid::Uuid;

use crate::{error::ApiError, store::MemberSummary};

pub use receipts::ReceiptRecord;
pub use users::{AccountExportData, UserAccount, UserLookup};

const OIDC_USER_CACHE_TTL: StdDuration = StdDuration::from_secs(60);
const OIDC_USER_CACHE_MAX_ENTRIES: usize = 1024;

#[derive(Clone)]
struct CachedOidcUser {
    cached_at: Instant,
    summary: MemberSummary,
    custom_display_name: bool,
    needs_display_name: bool,
}

#[derive(Clone)]
pub struct PgLedgerStore {
    pool: PgPool,
    oidc_cache: Arc<RwLock<HashMap<String, CachedOidcUser>>>,
}

impl PgLedgerStore {
    pub fn new(pool: PgPool) -> Self {
        Self {
            pool,
            oidc_cache: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub(crate) const fn pool(&self) -> &PgPool {
        &self.pool
    }

    pub(super) async fn ensure_user_exists(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        user_id: Uuid,
    ) -> Result<(), ApiError> {
        let mut buf = Uuid::encode_buffer();
        let prefix = &user_id.hyphenated().encode_lower(&mut buf)[..8];
        sqlx::query(
            "INSERT INTO users (id, oidc_subject, display_name, email)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (id) DO NOTHING",
        )
        .bind(user_id)
        .bind(format!("auto:{user_id}"))
        .bind(format!("Member {prefix}"))
        .bind(format!("{user_id}@local.jgexpenses"))
        .execute(&mut **tx)
        .await?;
        Ok(())
    }

    pub(super) async fn ensure_active_user_in_tx(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        user_id: Uuid,
    ) -> Result<(), ApiError> {
        let existing: Option<(Option<DateTime<Utc>>,)> =
            sqlx::query_as("SELECT deleted_at FROM users WHERE id = $1 FOR UPDATE")
                .bind(user_id)
                .fetch_optional(&mut **tx)
                .await?;
        match existing {
            Some((Some(_),)) => Err(ApiError::Unauthorized(Problem::AccountDeleted.into())),
            Some((None,)) => Ok(()),
            None => Self::ensure_user_exists(tx, user_id).await,
        }
    }
}

pub(super) fn member_from_row(row: &PgRow) -> Result<MemberSummary, sqlx::Error> {
    Ok(MemberSummary {
        user_id: row.try_get("id")?,
        display_name: row.try_get("display_name")?,
        email: row.try_get("email")?,
    })
}
