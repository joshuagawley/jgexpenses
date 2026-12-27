use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use chrono::{DateTime, NaiveDate, Utc};
use jgexpenses_domain::{
    Currency, Money, Problem, RecurrenceFrequency, ScheduledSettlementStatus, SplitSpec,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedUser,
    error::{ApiError, BadRequestBody, ForbiddenBody, NotFoundBody, UnauthorizedBody},
    recurring_expenses::{CreateRecurringExpenseInput, UpdateRecurringExpenseInput},
    state::AppState,
    store::RecurringExpense,
};

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct ListRecurringExpensesResponse {
    pub recurring_expenses: Vec<RecurringExpense>,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct CreateRecurringExpenseRequest {
    pub description: String,
    pub paid_by: Uuid,
    pub original_amount: Money,
    pub split: SplitSpec,
    pub frequency: RecurrenceFrequency,
    /// Day of the first expense; today if absent.
    #[serde(default)]
    pub start_date: Option<NaiveDate>,
    #[serde(default)]
    pub end_date: Option<NaiveDate>,
}

/// Absent fields are left alone. Changes apply to expenses not yet recorded.
#[derive(Debug, Default, Deserialize, utoipa::ToSchema)]
pub struct UpdateRecurringExpenseRequest {
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub paid_by: Option<Uuid>,
    #[serde(default)]
    pub original_amount: Option<Money>,
    #[serde(default)]
    pub split: Option<SplitSpec>,
    #[serde(default)]
    pub frequency: Option<RecurrenceFrequency>,
    #[serde(default)]
    pub start_date: Option<NaiveDate>,
    #[serde(default)]
    pub end_date: Option<NaiveDate>,
    #[serde(default)]
    pub clear_end_date: bool,
    #[serde(default)]
    pub status: Option<ScheduledSettlementStatus>,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct SavedRecurringExpenseResponse {
    pub recurring_expense: RecurringExpense,
    /// How many expenses the group gained, so that the client knows to sync.
    pub materialized_count: usize,
}

/// Refuses a currency that could never be converted into the group's.
async fn require_rate(
    state: &AppState,
    group_id: Uuid,
    from: Currency,
    now: DateTime<Utc>,
) -> Result<(), ApiError> {
    let base = state.store.group_base_currency(group_id).await?;
    if from == base {
        return Ok(());
    }
    let rate = state
        .fx_ingestor
        .rate_on(from, base, now.date_naive())
        .await?;
    rate.map(|_| ()).ok_or_else(|| {
        ApiError::BadRequest(
            Problem::NoExchangeRate {
                from: from.code().to_owned(),
                to: base.code().to_owned(),
            }
            .into(),
        )
    })
}

/// Records what a saved schedule already owes, returning how many repeating expenses the group
/// has gained since `seq`. Another member's sync may have recorded them first, and they count too.
/// The schedule is kept if recording fails, and the daily run tries again.
async fn record_after_saving(
    state: &AppState,
    group_id: Uuid,
    seq: i64,
    now: DateTime<Utc>,
) -> Result<usize, ApiError> {
    if let Err(err) = state.record_due_for_group(group_id, now).await {
        tracing::warn!(error = %err, %group_id, "recording due items after saving failed");
    }
    state.store.recurring_expenses_since(group_id, seq).await
}

#[utoipa::path(
    get,
    path = "/v1/groups/{group_id}/recurring-expenses",
    tag = "Groups",
    security(("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier")
    ),
    responses(
        (status = 200, description = "Recurring expenses configured for this group", body = ListRecurringExpensesResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group not found", body = NotFoundBody)
    )
)]
pub async fn list_recurring_expenses(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
) -> Result<Json<ListRecurringExpensesResponse>, ApiError> {
    let store = &state.store;
    store.verify_group_member(group_id, user.user_id).await?;
    store.record_due_for_group(group_id, Utc::now()).await?;
    Ok(Json(ListRecurringExpensesResponse {
        recurring_expenses: store.list_recurring_expenses(group_id).await?,
    }))
}

#[utoipa::path(
    post,
    path = "/v1/groups/{group_id}/recurring-expenses",
    tag = "Groups",
    security(("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier")
    ),
    request_body = CreateRecurringExpenseRequest,
    responses(
        (status = 201, description = "Recurring expense created", body = SavedRecurringExpenseResponse),
        (status = 400, description = "Invalid recurring expense", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group not found", body = NotFoundBody)
    )
)]
pub async fn create_recurring_expense(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
    Json(req): Json<CreateRecurringExpenseRequest>,
) -> Result<(StatusCode, Json<SavedRecurringExpenseResponse>), ApiError> {
    let now = Utc::now();
    let store = &state.store;
    store.verify_group_member(group_id, user.user_id).await?;
    require_rate(&state, group_id, req.original_amount.currency, now).await?;

    let input = CreateRecurringExpenseInput {
        description: req.description,
        paid_by: req.paid_by,
        original_amount: req.original_amount,
        split: req.split,
        frequency: req.frequency,
        start_date: req.start_date.unwrap_or_else(|| now.date_naive()),
        end_date: req.end_date,
    };
    let seq = store.group_seq(group_id).await?;
    let id = store
        .create_recurring_expense(group_id, user.user_id, input, now)
        .await?;
    let materialized_count = record_after_saving(&state, group_id, seq, now).await?;
    Ok((
        StatusCode::CREATED,
        Json(SavedRecurringExpenseResponse {
            recurring_expense: store.get_recurring_expense(group_id, id).await?,
            materialized_count,
        }),
    ))
}

#[utoipa::path(
    patch,
    path = "/v1/groups/{group_id}/recurring-expenses/{recurring_expense_id}",
    tag = "Groups",
    security(("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier"),
        ("recurring_expense_id" = Uuid, Path, description = "Recurring expense identifier")
    ),
    request_body = UpdateRecurringExpenseRequest,
    responses(
        (status = 200, description = "Recurring expense updated", body = SavedRecurringExpenseResponse),
        (status = 400, description = "Invalid recurring expense update", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group or recurring expense not found", body = NotFoundBody)
    )
)]
pub async fn update_recurring_expense(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path((group_id, id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateRecurringExpenseRequest>,
) -> Result<Json<SavedRecurringExpenseResponse>, ApiError> {
    let now = Utc::now();
    let store = &state.store;
    store.verify_group_member(group_id, user.user_id).await?;
    if let Some(amount) = req.original_amount {
        require_rate(&state, group_id, amount.currency, now).await?;
    }
    // Dates that have passed keep the old terms.
    let seq = store.group_seq(group_id).await?;
    state.record_due_for_group(group_id, now).await?;

    let input = UpdateRecurringExpenseInput {
        description: req.description,
        paid_by: req.paid_by,
        original_amount: req.original_amount,
        split: req.split,
        frequency: req.frequency,
        start_date: req.start_date,
        end_date: req.end_date,
        clear_end_date: req.clear_end_date,
        status: req.status,
    };
    store
        .update_recurring_expense(group_id, id, user.user_id, input, now)
        .await?;
    let materialized_count = record_after_saving(&state, group_id, seq, now).await?;
    Ok(Json(SavedRecurringExpenseResponse {
        recurring_expense: store.get_recurring_expense(group_id, id).await?,
        materialized_count,
    }))
}

#[utoipa::path(
    delete,
    path = "/v1/groups/{group_id}/recurring-expenses/{recurring_expense_id}",
    tag = "Groups",
    security(("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier"),
        ("recurring_expense_id" = Uuid, Path, description = "Recurring expense identifier")
    ),
    responses(
        (status = 204, description = "Recurring expense deleted; expenses it recorded are kept"),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group or recurring expense not found", body = NotFoundBody)
    )
)]
pub async fn delete_recurring_expense(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path((group_id, id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    let store = &state.store;
    store.verify_group_member(group_id, user.user_id).await?;
    state.record_due_for_group(group_id, Utc::now()).await?;
    store.delete_recurring_expense(group_id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests;
