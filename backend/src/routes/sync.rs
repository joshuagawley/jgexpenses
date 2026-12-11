use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use jgexpenses_domain::{Currency, FxRate, GroupEvent};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{auth::AuthenticatedUser, error::ApiError, state::AppState};

#[derive(Debug, Deserialize)]
pub struct CreateGroupRequest {
    pub name: String,
    pub base_currency: Currency,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CreateGroupResponse {
    pub group_id: Uuid,
    pub name: String,
    pub base_currency: Currency,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct SyncRequest {
    pub last_seq: i64,
    pub commands: Vec<GroupEvent>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SyncResponse {
    pub group_id: Uuid,
    pub new_seq: i64,
    pub events: Vec<GroupEvent>,
    pub fx_rates: Vec<FxRate>,
}

pub async fn create_group(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Json(req): Json<CreateGroupRequest>,
) -> Result<(StatusCode, Json<CreateGroupResponse>), ApiError> {
    let group_id = Uuid::now_v7();
    let record =
        state
            .memory_store
            .create_group(group_id, req.name, req.base_currency, user.user_id)?;

    Ok((
        StatusCode::CREATED,
        Json(CreateGroupResponse {
            group_id: record.id,
            name: record.name,
            base_currency: record.base_currency,
        }),
    ))
}

pub async fn sync_group(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(group_id): Path<Uuid>,
    Json(req): Json<SyncRequest>,
) -> Result<Json<SyncResponse>, ApiError> {
    let (new_seq, events, fx_rates) =
        state
            .memory_store
            .sync_group(group_id, user.user_id, req.last_seq, req.commands)?;

    Ok(Json(SyncResponse {
        group_id,
        new_seq,
        events,
        fx_rates,
    }))
}

#[cfg(test)]
mod tests {
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use chrono::{NaiveDate, Utc};
    use http_body_util::BodyExt;
    use jgexpenses_domain::{EventKind, FxSnapshot, FxSource, Money, SplitShare};
    use tower::ServiceExt;

    use super::*;
    use crate::routes::build_router;

    #[tokio::test]
    async fn create_group_and_sync_events_idempotently() {
        let app = build_router(AppState::for_tests());
        let user_id = Uuid::now_v7();

        let create_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/v1/groups")
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", user_id.to_string())
                    .body(Body::from(r#"{"name":"Flat 4B","base_currency":"GBP"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(create_resp.status(), StatusCode::CREATED);
        let body = create_resp.into_body().collect().await.unwrap().to_bytes();
        let created: CreateGroupResponse = serde_json::from_slice(&body).unwrap();

        let event = GroupEvent {
            event_id: Uuid::now_v7(),
            group_id: created.group_id,
            seq: None,
            actor_id: user_id,
            created_at: Utc::now(),
            kind: EventKind::ExpenseCreated {
                expense_id: Uuid::now_v7(),
                description: "Sainsburys".into(),
                paid_by: user_id,
                original_amount: Money::new(1500, Currency::GBP),
                fx_snapshot: FxSnapshot {
                    rate_date: NaiveDate::from_ymd_opt(2026, 12, 11).unwrap(),
                    rate_micros: 1_000_000,
                    source: FxSource::DailyOfficial,
                    base_currency: Currency::GBP,
                    base_amount_minor: 1500,
                },
                splits: vec![SplitShare {
                    user_id,
                    amount_minor: 1500,
                }],
            },
        };

        let sync_payload = serde_json::to_vec(&SyncRequest {
            last_seq: 0,
            commands: vec![event.clone(), event], // duplicate tests idempotency
        })
        .unwrap();

        let sync_resp = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/v1/groups/{}/sync", created.group_id))
                    .header("content-type", "application/json")
                    .header("x-dev-user-id", user_id.to_string())
                    .body(Body::from(sync_payload))
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(sync_resp.status(), StatusCode::OK);
        let sync_bytes = sync_resp.into_body().collect().await.unwrap().to_bytes();
        let synced: SyncResponse = serde_json::from_slice(&sync_bytes).unwrap();
        assert_eq!(synced.new_seq, 1);
        assert_eq!(synced.events.len(), 1);
        assert_eq!(synced.fx_rates.len(), 2);
    }
}
