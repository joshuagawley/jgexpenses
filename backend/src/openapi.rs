use jgexpenses_domain::{
    EventKind, ExpensePatch, FxRate, FxSnapshot, FxSource, GroupEvent, LineItem, Money, SplitShare,
    SyncRequest, SyncResponse,
};
use utoipa::openapi::security::{ApiKey, ApiKeyValue, HttpAuthScheme, HttpBuilder, SecurityScheme};
use utoipa::{Modify, OpenApi};

use crate::error::ErrorBody;
use crate::routes::auth::AuthConfigResponse;
use crate::routes::bank_inbox::{BankInboxResponse, PromoteBankTxRequest};
use crate::routes::health::HealthResponse;
use crate::routes::sync::{
    AddMemberRequest, CreateGroupRequest, CreateGroupResponse, CreateInviteRequest,
    ListGroupsResponse,
};
use crate::store::{BankInboxItem, GroupInvite, GroupSummary, MemberSummary};

struct SecurityAddon;

impl Modify for SecurityAddon {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        let components = openapi.components.get_or_insert_with(Default::default);
        components.add_security_scheme(
            "dev_user_id",
            SecurityScheme::ApiKey(ApiKey::Header(ApiKeyValue::with_description(
                "x-dev-user-id",
                "Local development user UUID header (e.g. 0193b8a0-0000-7000-8000-000000000010 for Joshua Gawley) when ALLOW_DEV_AUTH is enabled.",
            ))),
        );
        components.add_security_scheme(
            "bearer_auth",
            SecurityScheme::Http(
                HttpBuilder::new()
                    .scheme(HttpAuthScheme::Bearer)
                    .bearer_format("JWT")
                    .description(Some("OIDC Bearer JWT for production authentication."))
                    .build(),
            ),
        );
    }
}

#[derive(OpenApi)]
#[openapi(
    info(
        title = "JGExpenses API",
        version = "0.1.0",
        description = "Offline-first group expense ledger and owner-private UK bank inbox API. Import `/openapi.json` directly into Bruno or explore interactively at `/docs`."
    ),
    paths(
        crate::routes::health::healthz,
        crate::routes::auth::auth_config,
        crate::routes::auth::me,
        crate::routes::sync::list_groups,
        crate::routes::sync::create_group,
        crate::routes::sync::sync_group,
        crate::routes::sync::add_group_member,
        crate::routes::sync::create_group_invite,
        crate::routes::sync::join_group_invite,
        crate::routes::bank_inbox::list_bank_inbox,
        crate::routes::bank_inbox::dismiss_bank_transaction,
        crate::routes::bank_inbox::promote_bank_transaction,
    ),
    components(schemas(
        HealthResponse,
        ErrorBody,
        AuthConfigResponse,
        MemberSummary,
        GroupSummary,
        GroupInvite,
        ListGroupsResponse,
        CreateGroupRequest,
        CreateGroupResponse,
        AddMemberRequest,
        CreateInviteRequest,
        BankInboxItem,
        BankInboxResponse,
        PromoteBankTxRequest,
        SyncRequest,
        SyncResponse,
        GroupEvent,
        EventKind,
        ExpensePatch,
        Money,
        FxRate,
        FxSnapshot,
        FxSource,
        SplitShare,
        LineItem,
    )),
    modifiers(&SecurityAddon),
    tags(
        (name = "System", description = "Service health endpoints"),
        (name = "Auth", description = "OIDC client discovery and authenticated identity"),
        (name = "Groups", description = "Dynamic group management, invites, and idempotent event sync"),
        (name = "Bank inbox", description = "Strictly owner-private UK Open Banking transaction inbox"),
    )
)]
pub struct ApiDoc;
