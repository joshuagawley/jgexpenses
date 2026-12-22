use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use chrono::{NaiveDate, Utc};
use jgexpenses_domain::{RecurrenceFrequency, ScheduledSettlementStatus};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthenticatedUser,
    error::{ApiError, BadRequestBody, ForbiddenBody, NotFoundBody, UnauthorizedBody},
    routes::fx::authorize_internal_scheduler,
    scheduled_settlements::{CreateScheduledSettlementInput, UpdateScheduledSettlementInput},
    state::AppState,
    store::ScheduledSettlement,
};

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct ListScheduledSettlementsResponse {
    pub scheduled_settlements: Vec<ScheduledSettlement>,
}

#[derive(Debug, Deserialize, utoipa::ToSchema)]
pub struct CreateScheduledSettlementRequest {
    pub from_user: Uuid,
    pub to_user: Uuid,
    pub base_amount_minor: i64,
    #[serde(default)]
    pub note: Option<String>,
    pub frequency: RecurrenceFrequency,
    #[serde(default)]
    pub start_date: Option<NaiveDate>,
    #[serde(default)]
    pub end_date: Option<NaiveDate>,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct CreateScheduledSettlementResponse {
    pub scheduled_settlement: ScheduledSettlement,
    pub materialized_count: usize,
}

#[derive(Debug, Default, Deserialize, utoipa::ToSchema)]
pub struct UpdateScheduledSettlementRequest {
    #[serde(default)]
    pub from_user: Option<Uuid>,
    #[serde(default)]
    pub to_user: Option<Uuid>,
    #[serde(default)]
    pub base_amount_minor: Option<i64>,
    #[serde(default)]
    pub note: Option<String>,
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
pub struct UpdateScheduledSettlementResponse {
    pub scheduled_settlement: ScheduledSettlement,
    pub materialized_count: usize,
}

#[derive(Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub struct RunScheduledSettlementsResponse {
    pub groups_processed: usize,
    pub settlements_recorded: usize,
}

#[utoipa::path(
    get,
    path = "/v1/groups/{group_id}/scheduled-settlements",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier")
    ),
    responses(
        (status = 200, description = "Scheduled settlements configured for this group", body = ListScheduledSettlementsResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group not found", body = NotFoundBody)
    )
)]
pub async fn list_scheduled_settlements(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
) -> Result<Json<ListScheduledSettlementsResponse>, ApiError> {
    let scheduled_settlements = state
        .store
        .list_scheduled_settlements(group_id, user.user_id, Utc::now())
        .await?;
    Ok(Json(ListScheduledSettlementsResponse {
        scheduled_settlements,
    }))
}

#[utoipa::path(
    post,
    path = "/v1/groups/{group_id}/scheduled-settlements",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier")
    ),
    request_body = CreateScheduledSettlementRequest,
    responses(
        (status = 201, description = "Scheduled settlement created", body = CreateScheduledSettlementResponse),
        (status = 400, description = "Invalid scheduled settlement", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group not found", body = NotFoundBody)
    )
)]
pub async fn create_scheduled_settlement(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
    Json(req): Json<CreateScheduledSettlementRequest>,
) -> Result<(StatusCode, Json<CreateScheduledSettlementResponse>), ApiError> {
    let now = Utc::now();
    let input = CreateScheduledSettlementInput {
        from_user: req.from_user,
        to_user: req.to_user,
        base_amount_minor: req.base_amount_minor,
        note: req.note,
        frequency: req.frequency,
        start_date: req.start_date.unwrap_or_else(|| now.date_naive()),
        end_date: req.end_date,
    };
    let (scheduled_settlement, materialized_count) = state
        .store
        .create_scheduled_settlement(group_id, user.user_id, input, now)
        .await?;
    Ok((
        StatusCode::CREATED,
        Json(CreateScheduledSettlementResponse {
            scheduled_settlement,
            materialized_count,
        }),
    ))
}

#[utoipa::path(
    patch,
    path = "/v1/groups/{group_id}/scheduled-settlements/{schedule_id}",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier"),
        ("schedule_id" = Uuid, Path, description = "Scheduled settlement identifier")
    ),
    request_body = UpdateScheduledSettlementRequest,
    responses(
        (status = 200, description = "Scheduled settlement updated", body = UpdateScheduledSettlementResponse),
        (status = 400, description = "Invalid scheduled settlement update", body = BadRequestBody),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group or scheduled settlement not found", body = NotFoundBody)
    )
)]
pub async fn update_scheduled_settlement(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path((group_id, schedule_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateScheduledSettlementRequest>,
) -> Result<Json<UpdateScheduledSettlementResponse>, ApiError> {
    let input = UpdateScheduledSettlementInput {
        from_user: req.from_user,
        to_user: req.to_user,
        base_amount_minor: req.base_amount_minor,
        note: req.note,
        frequency: req.frequency,
        start_date: req.start_date,
        end_date: req.end_date,
        clear_end_date: req.clear_end_date,
        status: req.status,
    };
    let (scheduled_settlement, materialized_count) = state
        .store
        .update_scheduled_settlement(group_id, schedule_id, user.user_id, input, Utc::now())
        .await?;
    Ok(Json(UpdateScheduledSettlementResponse {
        scheduled_settlement,
        materialized_count,
    }))
}

#[utoipa::path(
    delete,
    path = "/v1/groups/{group_id}/scheduled-settlements/{schedule_id}",
    tag = "Groups",
    security(("dev_user_id" = []), ("bearer_auth" = [])),
    params(
        ("group_id" = Uuid, Path, description = "Group identifier"),
        ("schedule_id" = Uuid, Path, description = "Scheduled settlement identifier")
    ),
    responses(
        (status = 204, description = "Scheduled settlement deleted"),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody),
        (status = 403, description = "Caller is not a member of this group", body = ForbiddenBody),
        (status = 404, description = "Group or scheduled settlement not found", body = NotFoundBody)
    )
)]
pub async fn delete_scheduled_settlement(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path((group_id, schedule_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    state
        .store
        .delete_scheduled_settlement(group_id, schedule_id, user.user_id)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/v1/internal/scheduled-settlements/run",
    tag = "System",
    security(("bearer_auth" = [])),
    responses(
        (status = 200, description = "Materialized due scheduled settlements into group logs", body = RunScheduledSettlementsResponse),
        (status = 401, description = "Unauthorized", body = UnauthorizedBody)
    )
)]
pub async fn run_scheduled_settlements(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<RunScheduledSettlementsResponse>, ApiError> {
    authorize_internal_scheduler(&headers, &state).await?;
    let (groups_processed, settlements_recorded) = state
        .store
        .materialize_all_due_scheduled_settlements(Utc::now())
        .await?;
    Ok(Json(RunScheduledSettlementsResponse {
        groups_processed,
        settlements_recorded,
    }))
}

#[cfg(test)]
mod tests;
