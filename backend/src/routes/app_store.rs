use axum::{Json, extract::State, http::StatusCode};
use serde::{Deserialize, Serialize};

use crate::{
    app_store::{AppStoreEnvironment, NotificationRequest},
    error::ApiError,
    state::AppState,
};

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AppStoreNotificationAck {
    pub received: bool,
    pub duplicate: bool,
}

async fn handle_notification(
    state: &AppState,
    req: NotificationRequest,
    expected_env: AppStoreEnvironment,
) -> Result<(StatusCode, Json<AppStoreNotificationAck>), ApiError> {
    let verified = state
        .app_store_verifier
        .verify_notification(&req.signed_payload, expected_env)?;
    let outcome = state.store.record_app_store_notification(&verified).await?;
    let tx_info = verified.transaction.as_ref();

    tracing::info!(
        target: "app_store_notification",
        environment = verified.environment.as_str(),
        notification_uuid = %verified.payload.notification_uuid,
        notification_type = %verified.payload.notification_type,
        subtype = verified.payload.subtype.as_deref(),
        bundle_id = %verified.bundle_id,
        original_transaction_id = tx_info.map(|t| t.original_transaction_id.as_str()),
        product_id = tx_info.map(|t| t.product_id.as_str()),
        duplicate = outcome.duplicate,
        "processed App Store server notification"
    );

    Ok((
        StatusCode::OK,
        Json(AppStoreNotificationAck {
            received: true,
            duplicate: outcome.duplicate,
        }),
    ))
}

pub async fn handle_production_notification(
    State(state): State<AppState>,
    Json(req): Json<NotificationRequest>,
) -> Result<(StatusCode, Json<AppStoreNotificationAck>), ApiError> {
    handle_notification(&state, req, AppStoreEnvironment::Production).await
}

pub async fn handle_sandbox_notification(
    State(state): State<AppState>,
    Json(req): Json<NotificationRequest>,
) -> Result<(StatusCode, Json<AppStoreNotificationAck>), ApiError> {
    handle_notification(&state, req, AppStoreEnvironment::Sandbox).await
}

#[cfg(test)]
mod tests {
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use sqlx::PgPool;
    use tower::ServiceExt;
    use uuid::Uuid;

    use super::AppStoreNotificationAck;
    use crate::{
        app_store::{
            AppStoreEnvironment, AppStoreVerifier, MAX_NOTIFICATION_BODY_BYTES,
            test_pki::der_builder::{ChainOptions, TestChain},
        },
        routes::{build_router, test_support::json},
        state::AppState,
        store::dev_seed,
    };

    const PROD_URL: &str = "/v1/webhooks/app-store/production";
    const SANDBOX_URL: &str = "/v1/webhooks/app-store/sandbox";
    const BUNDLE_ID: &str = "com.jgexpenses";
    const APPLE_ID: i64 = 123_456_789;

    fn test_state_and_chain(pool: PgPool, app_apple_id: Option<i64>) -> (AppState, TestChain) {
        let chain = TestChain::generate(&ChainOptions::default());
        let mut state = AppState::for_tests_with_pool(pool);
        state.inner_mut().app_store_verifier = AppStoreVerifier::with_root_certs(
            vec![chain.root_der.clone()],
            BUNDLE_ID.into(),
            app_apple_id,
        );
        (state, chain)
    }

    async fn post_signed(
        app: axum::Router,
        path: &str,
        signed_payload: &str,
    ) -> axum::response::Response {
        let body = serde_json::json!({ "signedPayload": signed_payload }).to_string();
        app.oneshot(
            Request::builder()
                .method("POST")
                .uri(path)
                .header("content-type", "application/json")
                .body(Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap()
    }

    #[allow(clippy::too_many_arguments)]
    fn build_subscription_jws(
        chain: &TestChain,
        env: &str,
        notification_uuid: Uuid,
        notification_type: &str,
        subtype: Option<&str>,
        status: i32,
        signed_date_ms: i64,
        original_tx_id: &str,
        tx_id: &str,
        account_token: Option<Uuid>,
        auto_renew: i32,
        revocation_date: Option<i64>,
    ) -> String {
        let mut tx_payload = serde_json::json!({
            "transactionId": tx_id,
            "originalTransactionId": original_tx_id,
            "bundleId": BUNDLE_ID,
            "productId": "com.jgexpenses.pro.monthly",
            "subscriptionGroupIdentifier": "20001",
            "purchaseDate": signed_date_ms - 1_000,
            "originalPurchaseDate": 1_766_000_000_000_i64,
            "expiresDate": signed_date_ms + 2_592_000_000_i64,
            "inAppOwnershipType": "PURCHASED",
            "signedDate": signed_date_ms,
            "environment": env,
            "type": "Auto-Renewable Subscription",
        });
        if let Some(token) = account_token {
            tx_payload["appAccountToken"] = serde_json::json!(token);
        }
        if let Some(revoked_at) = revocation_date {
            tx_payload["revocationDate"] = serde_json::json!(revoked_at);
            tx_payload["revocationReason"] = serde_json::json!(1);
        }
        let renewal_payload = serde_json::json!({
            "originalTransactionId": original_tx_id,
            "autoRenewProductId": "com.jgexpenses.pro.monthly",
            "productId": "com.jgexpenses.pro.monthly",
            "autoRenewStatus": auto_renew,
            "signedDate": signed_date_ms,
            "environment": env,
        });
        let signed_tx = chain.sign_jws(&tx_payload);
        let signed_renewal = chain.sign_jws(&renewal_payload);

        let mut payload = serde_json::json!({
            "notificationType": notification_type,
            "notificationUUID": notification_uuid,
            "version": "2.0",
            "signedDate": signed_date_ms,
            "data": {
                "bundleId": BUNDLE_ID,
                "bundleVersion": "1",
                "environment": env,
                "status": status,
                "signedTransactionInfo": signed_tx,
                "signedRenewalInfo": signed_renewal,
            }
        });
        if let Some(sub) = subtype {
            payload["subtype"] = serde_json::json!(sub);
        }
        chain.sign_jws(&payload)
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn production_test_notification_is_recorded_without_subscription(pool: PgPool) {
        let (state, chain) = test_state_and_chain(pool.clone(), Some(APPLE_ID));
        let app = build_router(state);
        let uuid = Uuid::new_v4();
        let jws = chain.sign_jws(&serde_json::json!({
            "notificationType": "TEST",
            "notificationUUID": uuid,
            "version": "2.0",
            "signedDate": 1_766_580_000_000_i64,
            "data": {
                "appAppleId": APPLE_ID,
                "bundleId": BUNDLE_ID,
                "bundleVersion": "1",
                "environment": "Production"
            }
        }));

        let resp = post_signed(app, PROD_URL, &jws).await;
        assert_eq!(resp.status(), StatusCode::OK);
        let ack: AppStoreNotificationAck = json(resp).await;
        assert_eq!(
            ack,
            AppStoreNotificationAck {
                received: true,
                duplicate: false
            }
        );

        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM app_store_notifications WHERE notification_uuid = $1",
        )
        .bind(uuid)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(count, 1);

        let sub_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_store_subscriptions")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(sub_count, 0);
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn sandbox_subscription_lifecycle_dedupes_and_ignores_stale_events(pool: PgPool) {
        let (state, chain) = test_state_and_chain(pool.clone(), Some(APPLE_ID));
        state.store.seed_dev_fixtures_if_empty().await.unwrap();
        let user_id = Uuid::parse_str(dev_seed::USER_JOSHUA).unwrap();
        let app = build_router(state.clone());

        let uuid1 = Uuid::new_v4();
        let jws1 = build_subscription_jws(
            &chain,
            "Sandbox",
            uuid1,
            "SUBSCRIBED",
            Some("INITIAL_BUY"),
            1,
            1_766_580_000_000,
            "1000001",
            "1000001",
            Some(user_id),
            1,
            None,
        );
        let resp = post_signed(app.clone(), SANDBOX_URL, &jws1).await;
        assert_eq!(resp.status(), StatusCode::OK);
        let ack: AppStoreNotificationAck = json(resp).await;
        assert!(!ack.duplicate);

        let sub = state
            .store
            .get_app_store_subscription(AppStoreEnvironment::Sandbox, "1000001")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(sub.user_id, Some(user_id));
        assert_eq!(sub.app_account_token, Some(user_id));
        assert_eq!(sub.status, "active");
        assert_eq!(sub.auto_renew_status, Some(true));

        // Duplicate delivery
        let dup_resp = post_signed(app.clone(), SANDBOX_URL, &jws1).await;
        assert_eq!(dup_resp.status(), StatusCode::OK);
        let dup_ack: AppStoreNotificationAck = json(dup_resp).await;
        assert!(dup_ack.duplicate);

        // Newer DID_RENEW updates status/tx
        let jws_renew = build_subscription_jws(
            &chain,
            "Sandbox",
            Uuid::new_v4(),
            "DID_RENEW",
            None,
            1,
            1_766_580_010_000,
            "1000001",
            "1000002",
            None,
            1,
            None,
        );
        assert_eq!(
            post_signed(app.clone(), SANDBOX_URL, &jws_renew)
                .await
                .status(),
            StatusCode::OK
        );
        let sub_renew = state
            .store
            .get_app_store_subscription(AppStoreEnvironment::Sandbox, "1000001")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(sub_renew.latest_transaction_id, "1000002");
        assert_eq!(sub_renew.user_id, Some(user_id)); // preserved across missing token

        // Stale EXPIRED event is recorded in notifications but does not regress subscription
        let stale_uuid = Uuid::new_v4();
        let jws_stale = build_subscription_jws(
            &chain,
            "Sandbox",
            stale_uuid,
            "EXPIRED",
            Some("VOLUNTARY"),
            2,
            1_766_580_005_000,
            "1000001",
            "1000001",
            None,
            0,
            None,
        );
        assert_eq!(
            post_signed(app.clone(), SANDBOX_URL, &jws_stale)
                .await
                .status(),
            StatusCode::OK
        );
        let sub_after_stale = state
            .store
            .get_app_store_subscription(AppStoreEnvironment::Sandbox, "1000001")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(sub_after_stale.status, "active");
        assert_eq!(sub_after_stale.latest_transaction_id, "1000002");
        let stale_logged: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM app_store_notifications WHERE notification_uuid = $1",
        )
        .bind(stale_uuid)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(stale_logged, 1);

        // Newer REFUND revokes subscription
        let jws_refund = build_subscription_jws(
            &chain,
            "Sandbox",
            Uuid::new_v4(),
            "REFUND",
            None,
            5,
            1_766_580_020_000,
            "1000001",
            "1000002",
            None,
            0,
            Some(1_766_580_019_000),
        );
        assert_eq!(
            post_signed(app, SANDBOX_URL, &jws_refund).await.status(),
            StatusCode::OK
        );
        let sub_revoked = state
            .store
            .get_app_store_subscription(AppStoreEnvironment::Sandbox, "1000001")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(sub_revoked.status, "revoked");
        assert!(sub_revoked.revoked_at.is_some());
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn unknown_app_account_token_persists_with_null_user_id(pool: PgPool) {
        let (state, chain) = test_state_and_chain(pool, None);
        let app = build_router(state.clone());
        let unknown_token = Uuid::new_v4();
        let jws = build_subscription_jws(
            &chain,
            "Sandbox",
            Uuid::new_v4(),
            "SUBSCRIBED",
            None,
            1,
            1_766_580_000_000,
            "2000001",
            "2000001",
            Some(unknown_token),
            1,
            None,
        );
        let resp = post_signed(app, SANDBOX_URL, &jws).await;
        assert_eq!(resp.status(), StatusCode::OK);
        let sub = state
            .store
            .get_app_store_subscription(AppStoreEnvironment::Sandbox, "2000001")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(sub.user_id, None);
        assert_eq!(sub.app_account_token, Some(unknown_token));
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn rejects_env_bundle_apple_id_mismatches_untrusted_and_oversized(pool: PgPool) {
        let (state, chain) = test_state_and_chain(pool, Some(APPLE_ID));
        let app = build_router(state);

        let sandbox_jws = chain.sign_jws(&serde_json::json!({
            "notificationType": "TEST",
            "notificationUUID": Uuid::new_v4(),
            "version": "2.0",
            "signedDate": 1_766_580_000_000_i64,
            "data": { "bundleId": BUNDLE_ID, "environment": "Sandbox" }
        }));
        assert_eq!(
            post_signed(app.clone(), PROD_URL, &sandbox_jws)
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );

        let prod_jws = chain.sign_jws(&serde_json::json!({
            "notificationType": "TEST",
            "notificationUUID": Uuid::new_v4(),
            "version": "2.0",
            "signedDate": 1_766_580_000_000_i64,
            "data": { "appAppleId": APPLE_ID, "bundleId": BUNDLE_ID, "environment": "Production" }
        }));
        assert_eq!(
            post_signed(app.clone(), SANDBOX_URL, &prod_jws)
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );

        let wrong_bundle = chain.sign_jws(&serde_json::json!({
            "notificationType": "TEST",
            "notificationUUID": Uuid::new_v4(),
            "version": "2.0",
            "signedDate": 1_766_580_000_000_i64,
            "data": { "bundleId": "com.other.app", "environment": "Sandbox" }
        }));
        assert_eq!(
            post_signed(app.clone(), SANDBOX_URL, &wrong_bundle)
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );

        let wrong_apple_id = chain.sign_jws(&serde_json::json!({
            "notificationType": "TEST",
            "notificationUUID": Uuid::new_v4(),
            "version": "2.0",
            "signedDate": 1_766_580_000_000_i64,
            "data": { "appAppleId": 999, "bundleId": BUNDLE_ID, "environment": "Production" }
        }));
        assert_eq!(
            post_signed(app.clone(), PROD_URL, &wrong_apple_id)
                .await
                .status(),
            StatusCode::BAD_REQUEST
        );

        let untrusted =
            TestChain::generate(&ChainOptions::default()).sign_jws(&serde_json::json!({
                "notificationType": "TEST",
                "notificationUUID": Uuid::new_v4(),
                "version": "2.0",
                "signedDate": 1_766_580_000_000_i64,
                "data": { "bundleId": BUNDLE_ID, "environment": "Sandbox" }
            }));
        assert_eq!(
            post_signed(app.clone(), SANDBOX_URL, &untrusted)
                .await
                .status(),
            StatusCode::UNAUTHORIZED
        );

        let huge = "a".repeat(MAX_NOTIFICATION_BODY_BYTES + 100);
        let resp = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(SANDBOX_URL)
                    .header("content-type", "application/json")
                    .body(Body::from(format!(r#"{{"signedPayload":"{huge}"}}"#)))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::PAYLOAD_TOO_LARGE);
    }
}
