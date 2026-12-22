use jgexpenses_domain::{
    CommandResult, EventKind, ExpenseAmountPatch, ExpensePatch, FxRate, FxSnapshot, FxSource,
    GroupEvent, LineItem, Money, RecurrenceFrequency, ScheduledSettlementStatus, SplitShare,
    SyncRequest, SyncResponse,
};
use utoipa::openapi::security::{ApiKey, ApiKeyValue, HttpAuthScheme, HttpBuilder, SecurityScheme};
use utoipa::{Modify, OpenApi};

use crate::error::{
    BadRequestBody, ConflictBody, ForbiddenBody, InternalBody, NotFoundBody, UnauthorizedBody,
};
use crate::routes::auth::{
    AccountExportResponse, AuthConfigResponse, ExportedGroup, UpdateProfileRequest,
    UserProfileResponse,
};
use crate::routes::bank_inbox::{
    BankInboxResponse, ImportBankStatementRequest, ImportBankStatementResponse,
};
use crate::routes::fx::FxRefreshResponse;
use crate::routes::health::HealthResponse;
use crate::routes::receipts::{ReceiptImageResponse, ReceiptResponse, UploadReceiptRequest};
use crate::routes::scheduled_settlements::{
    CreateScheduledSettlementRequest, CreateScheduledSettlementResponse,
    ListScheduledSettlementsResponse, RunScheduledSettlementsResponse,
    UpdateScheduledSettlementRequest, UpdateScheduledSettlementResponse,
};
use crate::routes::sync::{
    AddMemberRequest, CreateGroupRequest, CreateGroupResponse, CreateInviteRequest,
    ListGroupsResponse, ListInvitesResponse, RemoveMemberResponse, UpdateGroupRequest,
};
use crate::store::{BankInboxItem, GroupInvite, GroupSummary, MemberSummary, ScheduledSettlement};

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
    components(schemas(
        HealthResponse,
        FxRefreshResponse,
        BadRequestBody,
        UnauthorizedBody,
        ForbiddenBody,
        NotFoundBody,
        ConflictBody,
        InternalBody,
        AuthConfigResponse,
        UserProfileResponse,
        UpdateProfileRequest,
        ExportedGroup,
        AccountExportResponse,
        MemberSummary,
        GroupSummary,
        GroupInvite,
        ListGroupsResponse,
        UpdateGroupRequest,
        CreateGroupRequest,
        CreateGroupResponse,
        AddMemberRequest,
        RemoveMemberResponse,
        CreateInviteRequest,
        ListInvitesResponse,
        RecurrenceFrequency,
        ScheduledSettlementStatus,
        ScheduledSettlement,
        ListScheduledSettlementsResponse,
        CreateScheduledSettlementRequest,
        CreateScheduledSettlementResponse,
        UpdateScheduledSettlementRequest,
        UpdateScheduledSettlementResponse,
        RunScheduledSettlementsResponse,
        BankInboxItem,
        BankInboxResponse,
        ImportBankStatementRequest,
        ImportBankStatementResponse,
        UploadReceiptRequest,
        ReceiptResponse,
        ReceiptImageResponse,
        SyncRequest,
        SyncResponse,
        CommandResult,
        GroupEvent,
        EventKind,
        ExpensePatch,
        ExpenseAmountPatch,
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
        (name = "Receipts", description = "Receipt image/text upload, parsing, and retrieval"),
        (name = "Bank inbox", description = "Strictly owner-private UK Open Banking transaction inbox"),
        (name = "Exchange rates", description = "Official daily currency conversion rates"),
        (name = "Diagnostics", description = "Client-side error reports, written to the server log"),
    )
)]
pub struct ApiDoc;
