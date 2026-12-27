import * as Schema from "effect/Schema"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSchema, HttpApiSecurity, OpenApi } from "effect/http-api"

export type HealthResponse = { readonly "status": string } & { readonly [x: string]: Schema.Json }

export const HealthResponse = Schema.StructWithRest(Schema.Struct({ "status": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "HealthResponse" })

export type AuthConfigResponse = { readonly "neon_auth_url"?: string | null, readonly "oidc_client_id"?: string | null, readonly "oidc_enabled": boolean, readonly "oidc_issuer"?: string | null } & { readonly [x: string]: Schema.Json }

export const AuthConfigResponse = Schema.StructWithRest(Schema.Struct({ "neon_auth_url": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "oidc_client_id": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "oidc_enabled": Schema.Boolean, "oidc_issuer": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "AuthConfigResponse" })

export type BankInboxItem = { readonly "amount_minor": number, readonly "bank": string, readonly "currency": string, readonly "id": string, readonly "iso_date": string, readonly "merchant": string } & { readonly [x: string]: Schema.Json }

export const BankInboxItem = Schema.StructWithRest(Schema.Struct({ "amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "bank": Schema.String, "currency": Schema.String.annotate({ "examples": ["GBP"] }), "id": Schema.String.annotate({ "format": "uuid" }), "iso_date": Schema.String.annotate({ "format": "date-time" }), "merchant": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "BankInboxItem" })

export type BankInboxResponse = { readonly "transactions": globalThis.ReadonlyArray<BankInboxItem> } & { readonly [x: string]: Schema.Json }

export const BankInboxResponse = Schema.StructWithRest(Schema.Struct({ "transactions": Schema.Array(BankInboxItem) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "BankInboxResponse" })

export type UnauthorizedCode = "unauthorized"

export const UnauthorizedCode = Schema.Literal("unauthorized").annotate({ "identifier": "UnauthorizedCode" })

export type UnauthorizedBody = { readonly "code": UnauthorizedCode, readonly "error": string } & { readonly [x: string]: Schema.Json }

export const UnauthorizedBody = Schema.StructWithRest(Schema.Struct({ "code": UnauthorizedCode, "error": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "UnauthorizedBody" })

export type ImportBankStatementRequest = { readonly "bank_name"?: string | null, readonly "content": string, readonly "filename": string } & { readonly [x: string]: Schema.Json }

export const ImportBankStatementRequest = Schema.StructWithRest(Schema.Struct({ "bank_name": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "content": Schema.String, "filename": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ImportBankStatementRequest" })

export type ImportBankStatementResponse = { readonly "bank_name": string, readonly "detected_format": string, readonly "duplicate_count": number, readonly "imported_count": number, readonly "skipped_count": number, readonly "transactions": globalThis.ReadonlyArray<BankInboxItem> } & { readonly [x: string]: Schema.Json }

export const ImportBankStatementResponse = Schema.StructWithRest(Schema.Struct({ "bank_name": Schema.String, "detected_format": Schema.String, "duplicate_count": Schema.Int.check(Schema.isGreaterThanOrEqualTo(0).annotate({ "expected": "a value greater than or equal to 0" })), "imported_count": Schema.Int.check(Schema.isGreaterThanOrEqualTo(0).annotate({ "expected": "a value greater than or equal to 0" })), "skipped_count": Schema.Int.check(Schema.isGreaterThanOrEqualTo(0).annotate({ "expected": "a value greater than or equal to 0" })), "transactions": Schema.Array(BankInboxItem) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ImportBankStatementResponse" })

export type BadRequestCode = "bad_request"

export const BadRequestCode = Schema.Literal("bad_request").annotate({ "identifier": "BadRequestCode" })

export type BadRequestBody = { readonly "code": BadRequestCode, readonly "error": string } & { readonly [x: string]: Schema.Json }

export const BadRequestBody = Schema.StructWithRest(Schema.Struct({ "code": BadRequestCode, "error": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "BadRequestBody" })

export type NotFoundCode = "not_found"

export const NotFoundCode = Schema.Literal("not_found").annotate({ "identifier": "NotFoundCode" })

export type NotFoundBody = { readonly "code": NotFoundCode, readonly "error": string } & { readonly [x: string]: Schema.Json }

export const NotFoundBody = Schema.StructWithRest(Schema.Struct({ "code": NotFoundCode, "error": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "NotFoundBody" })

export type ClientErrorReport = { readonly "kind": string, readonly "message": string, readonly "operation": string, readonly "status"?: number | null } & { readonly [x: string]: Schema.Json }

export const ClientErrorReport = Schema.StructWithRest(Schema.Struct({ "kind": Schema.String.annotate({ "description": "Client-side error classification, e.g. `LocalStateError`." }), "message": Schema.String, "operation": Schema.String.annotate({ "description": "Client operation that failed, e.g. `syncGroup`." }), "status": Schema.optionalKey(Schema.Union([Schema.Int.check(Schema.isGreaterThanOrEqualTo(0).annotate({ "expected": "a value greater than or equal to 0" })), Schema.Null]).annotate({ "description": "HTTP status the API answered with, when the failure was an API rejection.", "format": "int32" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ClientErrorReport" })

export type FxRate = { readonly "from": string, readonly "rate": string, readonly "rate_date": string, readonly "to": string } & { readonly [x: string]: Schema.Json }

export const FxRate = Schema.StructWithRest(Schema.Struct({ "from": Schema.String.annotate({ "examples": ["EUR"] }), "rate": Schema.String.annotate({ "description": "Exact decimal exchange rate: `1 major unit of from = rate major units of to`.", "examples": ["0.855"] }), "rate_date": Schema.String.annotate({ "format": "date" }), "to": Schema.String.annotate({ "examples": ["GBP"] }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "FxRate" })

export type MemberSummary = { readonly "display_name": string, readonly "email": string, readonly "user_id": string } & { readonly [x: string]: Schema.Json }

export const MemberSummary = Schema.StructWithRest(Schema.Struct({ "display_name": Schema.String, "email": Schema.String, "user_id": Schema.String.annotate({ "format": "uuid" }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "MemberSummary" })

export type GroupSummary = { readonly "active_recurring_expense_count"?: number, readonly "active_scheduled_settlement_count"?: number, readonly "base_currency": string, readonly "current_seq": number, readonly "group_id": string, readonly "members": globalThis.ReadonlyArray<MemberSummary>, readonly "name": string } & { readonly [x: string]: Schema.Json }

export const GroupSummary = Schema.StructWithRest(Schema.Struct({ "active_recurring_expense_count": Schema.optionalKey(Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" }))), "active_scheduled_settlement_count": Schema.optionalKey(Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" }))), "base_currency": Schema.String.annotate({ "examples": ["GBP"] }), "current_seq": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "group_id": Schema.String.annotate({ "format": "uuid" }), "members": Schema.Array(MemberSummary), "name": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "GroupSummary" })

export type ListGroupsResponse = { readonly "groups": globalThis.ReadonlyArray<GroupSummary> } & { readonly [x: string]: Schema.Json }

export const ListGroupsResponse = Schema.StructWithRest(Schema.Struct({ "groups": Schema.Array(GroupSummary) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ListGroupsResponse" })

export type CreateGroupRequest = { readonly "base_currency": string, readonly "member_ids"?: globalThis.ReadonlyArray<string>, readonly "name": string } & { readonly [x: string]: Schema.Json }

export const CreateGroupRequest = Schema.StructWithRest(Schema.Struct({ "base_currency": Schema.String.annotate({ "examples": ["GBP"] }), "member_ids": Schema.optionalKey(Schema.Array(Schema.String.annotate({ "format": "uuid" }))), "name": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "CreateGroupRequest" })

export type CreateGroupResponse = { readonly "base_currency": string, readonly "group_id": string, readonly "members": globalThis.ReadonlyArray<MemberSummary>, readonly "name": string } & { readonly [x: string]: Schema.Json }

export const CreateGroupResponse = Schema.StructWithRest(Schema.Struct({ "base_currency": Schema.String.annotate({ "examples": ["GBP"] }), "group_id": Schema.String.annotate({ "format": "uuid" }), "members": Schema.Array(MemberSummary), "name": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "CreateGroupResponse" })

export type ForbiddenCode = "forbidden"

export const ForbiddenCode = Schema.Literal("forbidden").annotate({ "identifier": "ForbiddenCode" })

export type ForbiddenBody = { readonly "code": ForbiddenCode, readonly "error": string } & { readonly [x: string]: Schema.Json }

export const ForbiddenBody = Schema.StructWithRest(Schema.Struct({ "code": ForbiddenCode, "error": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ForbiddenBody" })

export type ConflictCode = "conflict"

export const ConflictCode = Schema.Literal("conflict").annotate({ "identifier": "ConflictCode" })

export type ConflictBody = { readonly "code": ConflictCode, readonly "error": string } & { readonly [x: string]: Schema.Json }

export const ConflictBody = Schema.StructWithRest(Schema.Struct({ "code": ConflictCode, "error": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ConflictBody" })

export type UpdateGroupRequest = { readonly "name": string } & { readonly [x: string]: Schema.Json }

export const UpdateGroupRequest = Schema.StructWithRest(Schema.Struct({ "name": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "UpdateGroupRequest" })

export type UploadReceiptRequest = { readonly "content_type": string, readonly "data_base64": string } & { readonly [x: string]: Schema.Json }

export const UploadReceiptRequest = Schema.StructWithRest(Schema.Struct({ "content_type": Schema.String, "data_base64": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "UploadReceiptRequest" })

export type LineItem = { readonly "assigned_to": globalThis.ReadonlyArray<string>, readonly "name": string, readonly "total_minor": number } & { readonly [x: string]: Schema.Json }

export const LineItem = Schema.StructWithRest(Schema.Struct({ "assigned_to": Schema.Array(Schema.String.annotate({ "format": "uuid" })), "name": Schema.String, "total_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "LineItem" })

export type ReceiptResponse = { readonly "created_at": string, readonly "currency": string, readonly "discount_minor": number, readonly "expense_id"?: string | null, readonly "group_id": string, readonly "items": globalThis.ReadonlyArray<LineItem>, readonly "merchant"?: string | null, readonly "parse_status": string, readonly "receipt_id": string, readonly "tax_minor": number, readonly "tip_minor": number, readonly "total_minor": number } & { readonly [x: string]: Schema.Json }

export const ReceiptResponse = Schema.StructWithRest(Schema.Struct({ "created_at": Schema.String.annotate({ "format": "date-time" }), "currency": Schema.String, "discount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "expense_id": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "uuid" })), "group_id": Schema.String.annotate({ "format": "uuid" }), "items": Schema.Array(LineItem), "merchant": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "parse_status": Schema.String, "receipt_id": Schema.String.annotate({ "format": "uuid" }), "tax_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "tip_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "total_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ReceiptResponse" })

export type GroupInvite = { readonly "code": string, readonly "expires_at": string, readonly "group_id": string, readonly "use_count"?: number } & { readonly [x: string]: Schema.Json }

export const GroupInvite = Schema.StructWithRest(Schema.Struct({ "code": Schema.String, "expires_at": Schema.String.annotate({ "format": "date-time" }), "group_id": Schema.String.annotate({ "format": "uuid" }), "use_count": Schema.optionalKey(Schema.Number.annotate({ "format": "int32" }).check(Schema.isInt().annotate({ "expected": "an integer" }))) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "GroupInvite" })

export type ListInvitesResponse = { readonly "invites": globalThis.ReadonlyArray<GroupInvite> } & { readonly [x: string]: Schema.Json }

export const ListInvitesResponse = Schema.StructWithRest(Schema.Struct({ "invites": Schema.Array(GroupInvite) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ListInvitesResponse" })

export type CreateInviteRequest = { readonly "expires_in_hours"?: number | null } & { readonly [x: string]: Schema.Json }

export const CreateInviteRequest = Schema.StructWithRest(Schema.Struct({ "expires_in_hours": Schema.optionalKey(Schema.Union([Schema.Int, Schema.Null]).annotate({ "format": "int64" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "CreateInviteRequest" })

export type AddMemberRequest = { readonly "email": string } & { readonly [x: string]: Schema.Json }

export const AddMemberRequest = Schema.StructWithRest(Schema.Struct({ "email": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "AddMemberRequest" })

export type RemoveMemberResponse = { readonly "group"?: GroupSummary | null, readonly "group_deleted": boolean } & { readonly [x: string]: Schema.Json }

export const RemoveMemberResponse = Schema.StructWithRest(Schema.Struct({ "group": Schema.optionalKey(Schema.Union([GroupSummary, Schema.Null], { mode: "oneOf" })), "group_deleted": Schema.Boolean }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "RemoveMemberResponse" })

export type ReceiptImageResponse = { readonly "content_type": string, readonly "data_base64": string } & { readonly [x: string]: Schema.Json }

export const ReceiptImageResponse = Schema.StructWithRest(Schema.Struct({ "content_type": Schema.String, "data_base64": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ReceiptImageResponse" })

export type RecurrenceFrequency = "weekly" | "fortnightly" | "monthly"

export const RecurrenceFrequency = Schema.Literals(["weekly", "fortnightly", "monthly"]).annotate({ "description": "Recurrence cadence for a scheduled settlement.", "identifier": "RecurrenceFrequency" })

export type Money = { readonly "amount_minor": number, readonly "currency": string } & { readonly [x: string]: Schema.Json }

export const Money = Schema.StructWithRest(Schema.Struct({ "amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "currency": Schema.String.annotate({ "examples": ["GBP"] }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Monetary amount stored in integer minor units (e.g. pence for GBP, cents for EUR/USD).", "identifier": "Money" })

export type WeightedShare = { readonly "user_id": string, readonly "weight": number } & { readonly [x: string]: Schema.Json }

export const WeightedShare = Schema.StructWithRest(Schema.Struct({ "user_id": Schema.String.annotate({ "format": "uuid" }), "weight": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })).check(Schema.isGreaterThanOrEqualTo(0).annotate({ "expected": "a value greater than or equal to 0" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "WeightedShare" })

export type SplitShare = { readonly "amount_minor": number, readonly "user_id": string } & { readonly [x: string]: Schema.Json }

export const SplitShare = Schema.StructWithRest(Schema.Struct({ "amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "user_id": Schema.String.annotate({ "format": "uuid" }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "SplitShare" })

export type SplitSpec = { readonly "mode": "equal", readonly "participants": globalThis.ReadonlyArray<string> } & { readonly [x: string]: Schema.Json } | { readonly "mode": "weighted", readonly "weights": globalThis.ReadonlyArray<WeightedShare> } & { readonly [x: string]: Schema.Json } | { readonly "mode": "exact", readonly "splits": globalThis.ReadonlyArray<SplitShare> } & { readonly [x: string]: Schema.Json }

export const SplitSpec = Schema.Union([Schema.StructWithRest(Schema.Struct({ "mode": Schema.Literal("equal"), "participants": Schema.Array(Schema.String.annotate({ "format": "uuid" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]), Schema.StructWithRest(Schema.Struct({ "mode": Schema.Literal("weighted"), "weights": Schema.Array(WeightedShare) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]), Schema.StructWithRest(Schema.Struct({ "mode": Schema.Literal("exact"), "splits": Schema.Array(SplitShare) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))])], { mode: "oneOf" }).annotate({ "description": "How to split an expense, before its amount is known in the group's base currency.", "identifier": "SplitSpec" })

export type ScheduledSettlementStatus = "active" | "paused" | "completed"

export const ScheduledSettlementStatus = Schema.Literals(["active", "paused", "completed"]).annotate({ "description": "Lifecycle status of a scheduled settlement.", "identifier": "ScheduledSettlementStatus" })

export type RecurringExpense = { readonly "created_at": string, readonly "created_by": string, readonly "description": string, readonly "end_date"?: string | null, readonly "frequency": RecurrenceFrequency, readonly "group_id": string, readonly "id": string, readonly "next_run_date"?: string | null, readonly "original_amount": Money, readonly "paid_by": string, readonly "split": SplitSpec, readonly "start_date": string, readonly "status": ScheduledSettlementStatus, readonly "updated_at": string } & { readonly [x: string]: Schema.Json }

export const RecurringExpense = Schema.StructWithRest(Schema.Struct({ "created_at": Schema.String.annotate({ "format": "date-time" }), "created_by": Schema.String.annotate({ "format": "uuid" }), "description": Schema.String, "end_date": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "date" })), "frequency": RecurrenceFrequency, "group_id": Schema.String.annotate({ "format": "uuid" }), "id": Schema.String.annotate({ "format": "uuid" }), "next_run_date": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "description": "In the past while the expense waits for an exchange rate.", "format": "date" })), "original_amount": Money, "paid_by": Schema.String.annotate({ "format": "uuid" }), "split": SplitSpec, "start_date": Schema.String.annotate({ "format": "date" }), "status": ScheduledSettlementStatus, "updated_at": Schema.String.annotate({ "format": "date-time" }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Adds an expense to its group on each due date.", "identifier": "RecurringExpense" })

export type ListRecurringExpensesResponse = { readonly "recurring_expenses": globalThis.ReadonlyArray<RecurringExpense> } & { readonly [x: string]: Schema.Json }

export const ListRecurringExpensesResponse = Schema.StructWithRest(Schema.Struct({ "recurring_expenses": Schema.Array(RecurringExpense) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ListRecurringExpensesResponse" })

export type CreateRecurringExpenseRequest = { readonly "description": string, readonly "end_date"?: string | null, readonly "frequency": RecurrenceFrequency, readonly "original_amount": Money, readonly "paid_by": string, readonly "split": SplitSpec, readonly "start_date"?: string | null } & { readonly [x: string]: Schema.Json }

export const CreateRecurringExpenseRequest = Schema.StructWithRest(Schema.Struct({ "description": Schema.String, "end_date": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "date" })), "frequency": RecurrenceFrequency, "original_amount": Money, "paid_by": Schema.String.annotate({ "format": "uuid" }), "split": SplitSpec, "start_date": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "description": "Day of the first expense; today if absent.", "format": "date" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "CreateRecurringExpenseRequest" })

export type SavedRecurringExpenseResponse = { readonly "materialized_count": number, readonly "recurring_expense": RecurringExpense } & { readonly [x: string]: Schema.Json }

export const SavedRecurringExpenseResponse = Schema.StructWithRest(Schema.Struct({ "materialized_count": Schema.Number.annotate({ "description": "How many expenses the group gained, so that the client knows to sync." }).check(Schema.isInt().annotate({ "expected": "an integer" })).check(Schema.isGreaterThanOrEqualTo(0).annotate({ "expected": "a value greater than or equal to 0" })), "recurring_expense": RecurringExpense }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "SavedRecurringExpenseResponse" })

export type UpdateRecurringExpenseRequest = { readonly "clear_end_date"?: boolean, readonly "description"?: string | null, readonly "end_date"?: string | null, readonly "frequency"?: RecurrenceFrequency | null, readonly "original_amount"?: Money | null, readonly "paid_by"?: string | null, readonly "split"?: SplitSpec | null, readonly "start_date"?: string | null, readonly "status"?: ScheduledSettlementStatus | null } & { readonly [x: string]: Schema.Json }

export const UpdateRecurringExpenseRequest = Schema.StructWithRest(Schema.Struct({ "clear_end_date": Schema.optionalKey(Schema.Boolean), "description": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "end_date": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "date" })), "frequency": Schema.optionalKey(Schema.Union([RecurrenceFrequency, Schema.Null], { mode: "oneOf" })), "original_amount": Schema.optionalKey(Schema.Union([Money, Schema.Null], { mode: "oneOf" })), "paid_by": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "uuid" })), "split": Schema.optionalKey(Schema.Union([SplitSpec, Schema.Null], { mode: "oneOf" })), "start_date": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "date" })), "status": Schema.optionalKey(Schema.Union([ScheduledSettlementStatus, Schema.Null], { mode: "oneOf" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Absent fields are left alone. Changes apply to expenses not yet recorded.", "identifier": "UpdateRecurringExpenseRequest" })

export type ScheduledSettlement = { readonly "base_amount_minor": number, readonly "created_at": string, readonly "created_by": string, readonly "end_date"?: string | null, readonly "frequency": RecurrenceFrequency, readonly "from_user": string, readonly "group_id": string, readonly "id": string, readonly "next_run_date"?: string | null, readonly "note"?: string | null, readonly "start_date": string, readonly "status": ScheduledSettlementStatus, readonly "to_user": string, readonly "updated_at": string } & { readonly [x: string]: Schema.Json }

export const ScheduledSettlement = Schema.StructWithRest(Schema.Struct({ "base_amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "created_at": Schema.String.annotate({ "format": "date-time" }), "created_by": Schema.String.annotate({ "format": "uuid" }), "end_date": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "date" })), "frequency": RecurrenceFrequency, "from_user": Schema.String.annotate({ "format": "uuid" }), "group_id": Schema.String.annotate({ "format": "uuid" }), "id": Schema.String.annotate({ "format": "uuid" }), "next_run_date": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "date" })), "note": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "start_date": Schema.String.annotate({ "format": "date" }), "status": ScheduledSettlementStatus, "to_user": Schema.String.annotate({ "format": "uuid" }), "updated_at": Schema.String.annotate({ "format": "date-time" }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ScheduledSettlement" })

export type ListScheduledSettlementsResponse = { readonly "scheduled_settlements": globalThis.ReadonlyArray<ScheduledSettlement> } & { readonly [x: string]: Schema.Json }

export const ListScheduledSettlementsResponse = Schema.StructWithRest(Schema.Struct({ "scheduled_settlements": Schema.Array(ScheduledSettlement) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ListScheduledSettlementsResponse" })

export type CreateScheduledSettlementRequest = { readonly "base_amount_minor": number, readonly "end_date"?: string | null, readonly "frequency": RecurrenceFrequency, readonly "from_user": string, readonly "note"?: string | null, readonly "start_date"?: string | null, readonly "to_user": string } & { readonly [x: string]: Schema.Json }

export const CreateScheduledSettlementRequest = Schema.StructWithRest(Schema.Struct({ "base_amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "end_date": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "date" })), "frequency": RecurrenceFrequency, "from_user": Schema.String.annotate({ "format": "uuid" }), "note": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "start_date": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "date" })), "to_user": Schema.String.annotate({ "format": "uuid" }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "CreateScheduledSettlementRequest" })

export type CreateScheduledSettlementResponse = { readonly "materialized_count": number, readonly "scheduled_settlement": ScheduledSettlement } & { readonly [x: string]: Schema.Json }

export const CreateScheduledSettlementResponse = Schema.StructWithRest(Schema.Struct({ "materialized_count": Schema.Int.check(Schema.isGreaterThanOrEqualTo(0).annotate({ "expected": "a value greater than or equal to 0" })), "scheduled_settlement": ScheduledSettlement }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "CreateScheduledSettlementResponse" })

export type UpdateScheduledSettlementRequest = { readonly "base_amount_minor"?: number | null, readonly "clear_end_date"?: boolean, readonly "end_date"?: string | null, readonly "frequency"?: RecurrenceFrequency | null, readonly "from_user"?: string | null, readonly "note"?: string | null, readonly "start_date"?: string | null, readonly "status"?: ScheduledSettlementStatus | null, readonly "to_user"?: string | null } & { readonly [x: string]: Schema.Json }

export const UpdateScheduledSettlementRequest = Schema.StructWithRest(Schema.Struct({ "base_amount_minor": Schema.optionalKey(Schema.Union([Schema.Int, Schema.Null]).annotate({ "format": "int64" })), "clear_end_date": Schema.optionalKey(Schema.Boolean), "end_date": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "date" })), "frequency": Schema.optionalKey(Schema.Union([RecurrenceFrequency, Schema.Null], { mode: "oneOf" })), "from_user": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "uuid" })), "note": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "start_date": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "date" })), "status": Schema.optionalKey(Schema.Union([ScheduledSettlementStatus, Schema.Null], { mode: "oneOf" })), "to_user": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "uuid" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "UpdateScheduledSettlementRequest" })

export type UpdateScheduledSettlementResponse = { readonly "materialized_count": number, readonly "scheduled_settlement": ScheduledSettlement } & { readonly [x: string]: Schema.Json }

export const UpdateScheduledSettlementResponse = Schema.StructWithRest(Schema.Struct({ "materialized_count": Schema.Int.check(Schema.isGreaterThanOrEqualTo(0).annotate({ "expected": "a value greater than or equal to 0" })), "scheduled_settlement": ScheduledSettlement }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "UpdateScheduledSettlementResponse" })

export type FxSource = "cached_estimate" | "daily_official" | "bank_settled" | "manual"

export const FxSource = Schema.Literals(["cached_estimate", "daily_official", "bank_settled", "manual"]).annotate({ "identifier": "FxSource" })

export type FxSnapshot = { readonly "base_amount_minor": number, readonly "base_currency": string, readonly "rate": string, readonly "rate_date": string, readonly "source": FxSource } & { readonly [x: string]: Schema.Json }

export const FxSnapshot = Schema.StructWithRest(Schema.Struct({ "base_amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "base_currency": Schema.String.annotate({ "examples": ["GBP"] }), "rate": Schema.String.annotate({ "examples": ["0.855"] }), "rate_date": Schema.String.annotate({ "format": "date" }), "source": FxSource }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "FxSnapshot" })

export type ExpenseAmountPatch = { readonly "fx_snapshot": FxSnapshot, readonly "original_amount": Money, readonly "splits": globalThis.ReadonlyArray<SplitShare> }

export const ExpenseAmountPatch = Schema.Struct({ "fx_snapshot": FxSnapshot, "original_amount": Money, "splits": Schema.Array(SplitShare) }).annotate({ "description": "Atomic financial update for an expense so amount, FX, and splits can never drift apart.", "identifier": "ExpenseAmountPatch" })

export type ExpensePatch = { readonly "description"?: string | null, readonly "financial"?: ExpenseAmountPatch | null, readonly "occurred_on"?: string | null, readonly "paid_by"?: string | null }

export const ExpensePatch = Schema.Struct({ "description": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "financial": Schema.optionalKey(Schema.Union([ExpenseAmountPatch, Schema.Null], { mode: "oneOf" })), "occurred_on": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "date" })), "paid_by": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "uuid" })) }).annotate({ "identifier": "ExpensePatch" })

export type EventKind = { readonly "description": string, readonly "expense_id": string, readonly "fx_snapshot": FxSnapshot, readonly "occurred_on"?: string | null, readonly "original_amount": Money, readonly "paid_by": string, readonly "recurring_expense_id"?: string | null, readonly "splits": globalThis.ReadonlyArray<SplitShare>, readonly "type": "expense_created" } & { readonly [x: string]: Schema.Json } | { readonly "expense_id": string, readonly "patch": ExpensePatch, readonly "type": "expense_patched" } & { readonly [x: string]: Schema.Json } | { readonly "expense_id": string, readonly "type": "expense_deleted" } & { readonly [x: string]: Schema.Json } | { readonly "base_amount_minor": number, readonly "from_user": string, readonly "note"?: string | null, readonly "scheduled_settlement_id"?: string | null, readonly "settlement_id": string, readonly "to_user": string, readonly "type": "settlement_recorded" } & { readonly [x: string]: Schema.Json } | { readonly "base_amount_minor": number, readonly "settlement_id": string, readonly "type": "settlement_patched" } & { readonly [x: string]: Schema.Json } | { readonly "settlement_id": string, readonly "type": "settlement_deleted" } & { readonly [x: string]: Schema.Json } | { readonly "discount_minor": number, readonly "expense_id": string, readonly "items": globalThis.ReadonlyArray<LineItem>, readonly "merchant"?: string | null, readonly "needs_review": boolean, readonly "receipt_id": string, readonly "tax_minor": number, readonly "tip_minor": number, readonly "type": "receipt_parsed" } & { readonly [x: string]: Schema.Json } | { readonly "type": "member_joined", readonly "user_id": string } & { readonly [x: string]: Schema.Json } | { readonly "type": "member_left", readonly "user_id": string } & { readonly [x: string]: Schema.Json }

export const EventKind = Schema.Union([Schema.StructWithRest(Schema.Struct({ "description": Schema.String, "expense_id": Schema.String.annotate({ "format": "uuid" }), "fx_snapshot": FxSnapshot, "occurred_on": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "description": "Day the expense happened; absent on older events, which fall back to `created_at`.", "format": "date" })), "original_amount": Money, "paid_by": Schema.String.annotate({ "format": "uuid" }), "recurring_expense_id": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "description": "The recurring expense that produced this one.", "format": "uuid" })), "splits": Schema.Array(SplitShare), "type": Schema.Literal("expense_created") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]), Schema.StructWithRest(Schema.Struct({ "expense_id": Schema.String.annotate({ "format": "uuid" }), "patch": ExpensePatch, "type": Schema.Literal("expense_patched") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Field-level LWW patch so non-overlapping offline edits merge cleanly." }), Schema.StructWithRest(Schema.Struct({ "expense_id": Schema.String.annotate({ "format": "uuid" }), "type": Schema.Literal("expense_deleted") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]), Schema.StructWithRest(Schema.Struct({ "base_amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "from_user": Schema.String.annotate({ "format": "uuid" }), "note": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "scheduled_settlement_id": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "uuid" })), "settlement_id": Schema.String.annotate({ "format": "uuid" }), "to_user": Schema.String.annotate({ "format": "uuid" }), "type": Schema.Literal("settlement_recorded") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]), Schema.StructWithRest(Schema.Struct({ "base_amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "settlement_id": Schema.String.annotate({ "format": "uuid" }), "type": Schema.Literal("settlement_patched") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Corrects the amount of a recorded settlement." }), Schema.StructWithRest(Schema.Struct({ "settlement_id": Schema.String.annotate({ "format": "uuid" }), "type": Schema.Literal("settlement_deleted") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]), Schema.StructWithRest(Schema.Struct({ "discount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "expense_id": Schema.String.annotate({ "format": "uuid" }), "items": Schema.Array(LineItem), "merchant": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "needs_review": Schema.Boolean, "receipt_id": Schema.String.annotate({ "format": "uuid" }), "tax_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "tip_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "type": Schema.Literal("receipt_parsed") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]), Schema.StructWithRest(Schema.Struct({ "type": Schema.Literal("member_joined"), "user_id": Schema.String.annotate({ "format": "uuid" }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Server-authored event recording that a user joined the group." }), Schema.StructWithRest(Schema.Struct({ "type": Schema.Literal("member_left"), "user_id": Schema.String.annotate({ "format": "uuid" }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Server-authored event recording that a user left or was removed from the group." })], { mode: "oneOf" }).annotate({ "identifier": "EventKind" })

export type GroupEvent = { readonly "actor_id": string, readonly "created_at": string, readonly "event_id": string, readonly "group_id": string, readonly "kind": EventKind, readonly "seq"?: number | null } & { readonly [x: string]: Schema.Json }

export const GroupEvent = Schema.StructWithRest(Schema.Struct({ "actor_id": Schema.String.annotate({ "format": "uuid" }), "created_at": Schema.String.annotate({ "format": "date-time" }), "event_id": Schema.String.annotate({ "description": "Client-generated `UUIDv7` used for idempotency across retries.", "format": "uuid" }), "group_id": Schema.String.annotate({ "format": "uuid" }), "kind": EventKind, "seq": Schema.optionalKey(Schema.Union([Schema.Int, Schema.Null]).annotate({ "description": "Server-assigned monotonic per-group sequence number (`None` while unacked in local outbox).", "format": "int64" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Append-only group mutation event shared between offline clients and the server event log.", "identifier": "GroupEvent" })

export type SyncRequest = { readonly "bank_links"?: { readonly [x: string]: string }, readonly "commands": globalThis.ReadonlyArray<GroupEvent>, readonly "fx_since"?: string | null, readonly "group_id": string, readonly "last_seq": number, readonly "limit"?: number | null } & { readonly [x: string]: Schema.Json }

export const SyncRequest = Schema.StructWithRest(Schema.Struct({ "bank_links": Schema.optionalKey(Schema.Record(Schema.String, Schema.String.annotate({ "format": "uuid" })).annotate({ "description": "Bank transaction that each command splits, keyed by `event_id`. Bank rows are private\nto their owner, so the link travels beside the event and never enters the group log." }).check(Schema.isPropertyNames(Schema.String.annotate({ "format": "uuid" })).annotate({ "expected": "an object with property names matching the schema" }))), "commands": Schema.Array(GroupEvent), "fx_since": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "description": "Optional FX watermark: only return rates strictly newer than this date.", "format": "date" })), "group_id": Schema.String.annotate({ "format": "uuid" }), "last_seq": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "limit": Schema.optionalKey(Schema.Union([Schema.Int.check(Schema.isGreaterThanOrEqualTo(0).annotate({ "expected": "a value greater than or equal to 0" })), Schema.Null]).annotate({ "description": "Optional maximum number of delta events to return per page (clamped to `1..=MAX_SYNC_PAGE_LIMIT`).", "format": "int32" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Wire payload pushed by offline clients to `POST /v1/groups/{group_id}/sync`.", "identifier": "SyncRequest" })

export type CommandResult = { readonly "event_id": string, readonly "seq": number, readonly "status": "accepted" } & { readonly [x: string]: Schema.Json } | { readonly "event_id": string, readonly "reason": string, readonly "status": "rejected" } & { readonly [x: string]: Schema.Json }

export const CommandResult = Schema.Union([Schema.StructWithRest(Schema.Struct({ "event_id": Schema.String.annotate({ "format": "uuid" }), "seq": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "status": Schema.Literal("accepted") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]), Schema.StructWithRest(Schema.Struct({ "event_id": Schema.String.annotate({ "format": "uuid" }), "reason": Schema.String, "status": Schema.Literal("rejected") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))])], { mode: "oneOf" }).annotate({ "description": "Outcome for a single pushed command in `SyncResponse.results`.", "identifier": "CommandResult" })

export type SyncResponse = { readonly "events": globalThis.ReadonlyArray<GroupEvent>, readonly "fx_rates": globalThis.ReadonlyArray<FxRate>, readonly "group_id": string, readonly "has_more": boolean, readonly "new_seq": number, readonly "results": globalThis.ReadonlyArray<CommandResult> } & { readonly [x: string]: Schema.Json }

export const SyncResponse = Schema.StructWithRest(Schema.Struct({ "events": Schema.Array(GroupEvent), "fx_rates": Schema.Array(FxRate), "group_id": Schema.String.annotate({ "format": "uuid" }), "has_more": Schema.Boolean, "new_seq": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "results": Schema.Array(CommandResult) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Wire payload returned by `POST /v1/groups/{group_id}/sync`.", "identifier": "SyncResponse" })

export type UserProfileResponse = { readonly "display_name": string, readonly "email": string, readonly "needs_display_name": boolean, readonly "user_id": string } & { readonly [x: string]: Schema.Json }

export const UserProfileResponse = Schema.StructWithRest(Schema.Struct({ "display_name": Schema.String, "email": Schema.String, "needs_display_name": Schema.Boolean, "user_id": Schema.String.annotate({ "format": "uuid" }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "UserProfileResponse" })

export type UpdateProfileRequest = { readonly "display_name": string } & { readonly [x: string]: Schema.Json }

export const UpdateProfileRequest = Schema.StructWithRest(Schema.Struct({ "display_name": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "UpdateProfileRequest" })

export type ExportedGroup = { readonly "events": globalThis.ReadonlyArray<GroupEvent>, readonly "group": GroupSummary } & { readonly [x: string]: Schema.Json }

export const ExportedGroup = Schema.StructWithRest(Schema.Struct({ "events": Schema.Array(GroupEvent), "group": GroupSummary }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ExportedGroup" })

export type AccountExportResponse = { readonly "bank_inbox": globalThis.ReadonlyArray<BankInboxItem>, readonly "exported_at": string, readonly "groups": globalThis.ReadonlyArray<ExportedGroup>, readonly "profile": MemberSummary } & { readonly [x: string]: Schema.Json }

export const AccountExportResponse = Schema.StructWithRest(Schema.Struct({ "bank_inbox": Schema.Array(BankInboxItem), "exported_at": Schema.String.annotate({ "format": "date-time" }), "groups": Schema.Array(ExportedGroup), "profile": MemberSummary }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "AccountExportResponse" })

export type Healthz200 = HealthResponse

export const Healthz200 = HealthResponse

export type AuthConfig200 = AuthConfigResponse

export const AuthConfig200 = AuthConfigResponse

export type ListBankInbox200 = BankInboxResponse

export const ListBankInbox200 = BankInboxResponse

export type ListBankInbox401 = UnauthorizedBody

export const ListBankInbox401 = UnauthorizedBody

export type ImportBankStatementRequestJson = ImportBankStatementRequest

export const ImportBankStatementRequestJson = ImportBankStatementRequest

export type ImportBankStatement200 = ImportBankStatementResponse

export const ImportBankStatement200 = ImportBankStatementResponse

export type ImportBankStatement400 = BadRequestBody

export const ImportBankStatement400 = BadRequestBody

export type ImportBankStatement401 = UnauthorizedBody

export const ImportBankStatement401 = UnauthorizedBody

export type DismissBankTransactionPathParams = { readonly "tx_id": string }

export const DismissBankTransactionPathParams = Schema.Struct({ "tx_id": Schema.String.annotate({ "format": "uuid" }) })

export type DismissBankTransaction401 = UnauthorizedBody

export const DismissBankTransaction401 = UnauthorizedBody

export type DismissBankTransaction404 = NotFoundBody

export const DismissBankTransaction404 = NotFoundBody

export type RestoreBankTransactionPathParams = { readonly "tx_id": string }

export const RestoreBankTransactionPathParams = Schema.Struct({ "tx_id": Schema.String.annotate({ "format": "uuid" }) })

export type RestoreBankTransaction401 = UnauthorizedBody

export const RestoreBankTransaction401 = UnauthorizedBody

export type RestoreBankTransaction404 = NotFoundBody

export const RestoreBankTransaction404 = NotFoundBody

export type ReportClientErrorRequestJson = ClientErrorReport

export const ReportClientErrorRequestJson = ClientErrorReport

export type ReportClientError401 = UnauthorizedBody

export const ReportClientError401 = UnauthorizedBody

export type GetFxRatePathParams = { readonly "from": string, readonly "to": string, readonly "date": string }

export const GetFxRatePathParams = Schema.Struct({ "from": Schema.String, "to": Schema.String, "date": Schema.String.annotate({ "format": "date" }) })

export type GetFxRate200 = FxRate

export const GetFxRate200 = FxRate

export type GetFxRate400 = BadRequestBody

export const GetFxRate400 = BadRequestBody

export type GetFxRate401 = UnauthorizedBody

export const GetFxRate401 = UnauthorizedBody

export type GetFxRate404 = NotFoundBody

export const GetFxRate404 = NotFoundBody

export type ListGroups200 = ListGroupsResponse

export const ListGroups200 = ListGroupsResponse

export type ListGroups401 = UnauthorizedBody

export const ListGroups401 = UnauthorizedBody

export type CreateGroupRequestJson = CreateGroupRequest

export const CreateGroupRequestJson = CreateGroupRequest

export type CreateGroup201 = CreateGroupResponse

export const CreateGroup201 = CreateGroupResponse

export type CreateGroup400 = BadRequestBody

export const CreateGroup400 = BadRequestBody

export type CreateGroup401 = UnauthorizedBody

export const CreateGroup401 = UnauthorizedBody

export type DeleteGroupPathParams = { readonly "group_id": string }

export const DeleteGroupPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type DeleteGroup401 = UnauthorizedBody

export const DeleteGroup401 = UnauthorizedBody

export type DeleteGroup403 = ForbiddenBody

export const DeleteGroup403 = ForbiddenBody

export type DeleteGroup404 = NotFoundBody

export const DeleteGroup404 = NotFoundBody

export type DeleteGroup409 = ConflictBody

export const DeleteGroup409 = ConflictBody

export type UpdateGroupPathParams = { readonly "group_id": string }

export const UpdateGroupPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type UpdateGroupRequestJson = UpdateGroupRequest

export const UpdateGroupRequestJson = UpdateGroupRequest

export type UpdateGroup200 = GroupSummary

export const UpdateGroup200 = GroupSummary

export type UpdateGroup400 = BadRequestBody

export const UpdateGroup400 = BadRequestBody

export type UpdateGroup401 = UnauthorizedBody

export const UpdateGroup401 = UnauthorizedBody

export type UpdateGroup403 = ForbiddenBody

export const UpdateGroup403 = ForbiddenBody

export type UpdateGroup404 = NotFoundBody

export const UpdateGroup404 = NotFoundBody

export type UploadReceiptPathParams = { readonly "group_id": string, readonly "expense_id": string }

export const UploadReceiptPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }), "expense_id": Schema.String.annotate({ "format": "uuid" }) })

export type UploadReceiptRequestJson = UploadReceiptRequest

export const UploadReceiptRequestJson = UploadReceiptRequest

export type UploadReceipt201 = ReceiptResponse

export const UploadReceipt201 = ReceiptResponse

export type UploadReceipt400 = BadRequestBody

export const UploadReceipt400 = BadRequestBody

export type UploadReceipt401 = UnauthorizedBody

export const UploadReceipt401 = UnauthorizedBody

export type UploadReceipt403 = ForbiddenBody

export const UploadReceipt403 = ForbiddenBody

export type UploadReceipt404 = NotFoundBody

export const UploadReceipt404 = NotFoundBody

export type ListGroupInvitesPathParams = { readonly "group_id": string }

export const ListGroupInvitesPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type ListGroupInvites200 = ListInvitesResponse

export const ListGroupInvites200 = ListInvitesResponse

export type ListGroupInvites401 = UnauthorizedBody

export const ListGroupInvites401 = UnauthorizedBody

export type ListGroupInvites403 = ForbiddenBody

export const ListGroupInvites403 = ForbiddenBody

export type ListGroupInvites404 = NotFoundBody

export const ListGroupInvites404 = NotFoundBody

export type CreateGroupInvitePathParams = { readonly "group_id": string }

export const CreateGroupInvitePathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type CreateGroupInviteRequestJson = CreateInviteRequest

export const CreateGroupInviteRequestJson = CreateInviteRequest

export type CreateGroupInvite201 = GroupInvite

export const CreateGroupInvite201 = GroupInvite

export type CreateGroupInvite401 = UnauthorizedBody

export const CreateGroupInvite401 = UnauthorizedBody

export type CreateGroupInvite403 = ForbiddenBody

export const CreateGroupInvite403 = ForbiddenBody

export type CreateGroupInvite404 = NotFoundBody

export const CreateGroupInvite404 = NotFoundBody

export type RevokeGroupInvitePathParams = { readonly "group_id": string, readonly "code": string }

export const RevokeGroupInvitePathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }), "code": Schema.String })

export type RevokeGroupInvite401 = UnauthorizedBody

export const RevokeGroupInvite401 = UnauthorizedBody

export type RevokeGroupInvite403 = ForbiddenBody

export const RevokeGroupInvite403 = ForbiddenBody

export type RevokeGroupInvite404 = NotFoundBody

export const RevokeGroupInvite404 = NotFoundBody

export type AddGroupMemberPathParams = { readonly "group_id": string }

export const AddGroupMemberPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type AddGroupMemberRequestJson = AddMemberRequest

export const AddGroupMemberRequestJson = AddMemberRequest

export type AddGroupMember200 = GroupSummary

export const AddGroupMember200 = GroupSummary

export type AddGroupMember400 = BadRequestBody

export const AddGroupMember400 = BadRequestBody

export type AddGroupMember401 = UnauthorizedBody

export const AddGroupMember401 = UnauthorizedBody

export type AddGroupMember403 = ForbiddenBody

export const AddGroupMember403 = ForbiddenBody

export type AddGroupMember404 = NotFoundBody

export const AddGroupMember404 = NotFoundBody

export type RemoveGroupMemberPathParams = { readonly "group_id": string, readonly "user_id": string }

export const RemoveGroupMemberPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }), "user_id": Schema.String.annotate({ "format": "uuid" }) })

export type RemoveGroupMember200 = RemoveMemberResponse

export const RemoveGroupMember200 = RemoveMemberResponse

export type RemoveGroupMember401 = UnauthorizedBody

export const RemoveGroupMember401 = UnauthorizedBody

export type RemoveGroupMember403 = ForbiddenBody

export const RemoveGroupMember403 = ForbiddenBody

export type RemoveGroupMember404 = NotFoundBody

export const RemoveGroupMember404 = NotFoundBody

export type RemoveGroupMember409 = ConflictBody

export const RemoveGroupMember409 = ConflictBody

export type GetReceiptPathParams = { readonly "group_id": string, readonly "receipt_id": string }

export const GetReceiptPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }), "receipt_id": Schema.String.annotate({ "format": "uuid" }) })

export type GetReceipt200 = ReceiptResponse

export const GetReceipt200 = ReceiptResponse

export type GetReceipt401 = UnauthorizedBody

export const GetReceipt401 = UnauthorizedBody

export type GetReceipt403 = ForbiddenBody

export const GetReceipt403 = ForbiddenBody

export type GetReceipt404 = NotFoundBody

export const GetReceipt404 = NotFoundBody

export type GetReceiptImagePathParams = { readonly "group_id": string, readonly "receipt_id": string }

export const GetReceiptImagePathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }), "receipt_id": Schema.String.annotate({ "format": "uuid" }) })

export type GetReceiptImage200 = ReceiptImageResponse

export const GetReceiptImage200 = ReceiptImageResponse

export type GetReceiptImage401 = UnauthorizedBody

export const GetReceiptImage401 = UnauthorizedBody

export type GetReceiptImage403 = ForbiddenBody

export const GetReceiptImage403 = ForbiddenBody

export type GetReceiptImage404 = NotFoundBody

export const GetReceiptImage404 = NotFoundBody

export type ReparseReceiptPathParams = { readonly "group_id": string, readonly "receipt_id": string }

export const ReparseReceiptPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }), "receipt_id": Schema.String.annotate({ "format": "uuid" }) })

export type ReparseReceipt200 = ReceiptResponse

export const ReparseReceipt200 = ReceiptResponse

export type ReparseReceipt401 = UnauthorizedBody

export const ReparseReceipt401 = UnauthorizedBody

export type ReparseReceipt403 = ForbiddenBody

export const ReparseReceipt403 = ForbiddenBody

export type ReparseReceipt404 = NotFoundBody

export const ReparseReceipt404 = NotFoundBody

export type ListRecurringExpensesPathParams = { readonly "group_id": string }

export const ListRecurringExpensesPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type ListRecurringExpenses200 = ListRecurringExpensesResponse

export const ListRecurringExpenses200 = ListRecurringExpensesResponse

export type ListRecurringExpenses401 = UnauthorizedBody

export const ListRecurringExpenses401 = UnauthorizedBody

export type ListRecurringExpenses403 = ForbiddenBody

export const ListRecurringExpenses403 = ForbiddenBody

export type ListRecurringExpenses404 = NotFoundBody

export const ListRecurringExpenses404 = NotFoundBody

export type CreateRecurringExpensePathParams = { readonly "group_id": string }

export const CreateRecurringExpensePathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type CreateRecurringExpenseRequestJson = CreateRecurringExpenseRequest

export const CreateRecurringExpenseRequestJson = CreateRecurringExpenseRequest

export type CreateRecurringExpense201 = SavedRecurringExpenseResponse

export const CreateRecurringExpense201 = SavedRecurringExpenseResponse

export type CreateRecurringExpense400 = BadRequestBody

export const CreateRecurringExpense400 = BadRequestBody

export type CreateRecurringExpense401 = UnauthorizedBody

export const CreateRecurringExpense401 = UnauthorizedBody

export type CreateRecurringExpense403 = ForbiddenBody

export const CreateRecurringExpense403 = ForbiddenBody

export type CreateRecurringExpense404 = NotFoundBody

export const CreateRecurringExpense404 = NotFoundBody

export type DeleteRecurringExpensePathParams = { readonly "group_id": string, readonly "recurring_expense_id": string }

export const DeleteRecurringExpensePathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }), "recurring_expense_id": Schema.String.annotate({ "format": "uuid" }) })

export type DeleteRecurringExpense401 = UnauthorizedBody

export const DeleteRecurringExpense401 = UnauthorizedBody

export type DeleteRecurringExpense403 = ForbiddenBody

export const DeleteRecurringExpense403 = ForbiddenBody

export type DeleteRecurringExpense404 = NotFoundBody

export const DeleteRecurringExpense404 = NotFoundBody

export type UpdateRecurringExpensePathParams = { readonly "group_id": string, readonly "recurring_expense_id": string }

export const UpdateRecurringExpensePathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }), "recurring_expense_id": Schema.String.annotate({ "format": "uuid" }) })

export type UpdateRecurringExpenseRequestJson = UpdateRecurringExpenseRequest

export const UpdateRecurringExpenseRequestJson = UpdateRecurringExpenseRequest

export type UpdateRecurringExpense200 = SavedRecurringExpenseResponse

export const UpdateRecurringExpense200 = SavedRecurringExpenseResponse

export type UpdateRecurringExpense400 = BadRequestBody

export const UpdateRecurringExpense400 = BadRequestBody

export type UpdateRecurringExpense401 = UnauthorizedBody

export const UpdateRecurringExpense401 = UnauthorizedBody

export type UpdateRecurringExpense403 = ForbiddenBody

export const UpdateRecurringExpense403 = ForbiddenBody

export type UpdateRecurringExpense404 = NotFoundBody

export const UpdateRecurringExpense404 = NotFoundBody

export type ListScheduledSettlementsPathParams = { readonly "group_id": string }

export const ListScheduledSettlementsPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type ListScheduledSettlements200 = ListScheduledSettlementsResponse

export const ListScheduledSettlements200 = ListScheduledSettlementsResponse

export type ListScheduledSettlements401 = UnauthorizedBody

export const ListScheduledSettlements401 = UnauthorizedBody

export type ListScheduledSettlements403 = ForbiddenBody

export const ListScheduledSettlements403 = ForbiddenBody

export type ListScheduledSettlements404 = NotFoundBody

export const ListScheduledSettlements404 = NotFoundBody

export type CreateScheduledSettlementPathParams = { readonly "group_id": string }

export const CreateScheduledSettlementPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type CreateScheduledSettlementRequestJson = CreateScheduledSettlementRequest

export const CreateScheduledSettlementRequestJson = CreateScheduledSettlementRequest

export type CreateScheduledSettlement201 = CreateScheduledSettlementResponse

export const CreateScheduledSettlement201 = CreateScheduledSettlementResponse

export type CreateScheduledSettlement400 = BadRequestBody

export const CreateScheduledSettlement400 = BadRequestBody

export type CreateScheduledSettlement401 = UnauthorizedBody

export const CreateScheduledSettlement401 = UnauthorizedBody

export type CreateScheduledSettlement403 = ForbiddenBody

export const CreateScheduledSettlement403 = ForbiddenBody

export type CreateScheduledSettlement404 = NotFoundBody

export const CreateScheduledSettlement404 = NotFoundBody

export type DeleteScheduledSettlementPathParams = { readonly "group_id": string, readonly "schedule_id": string }

export const DeleteScheduledSettlementPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }), "schedule_id": Schema.String.annotate({ "format": "uuid" }) })

export type DeleteScheduledSettlement401 = UnauthorizedBody

export const DeleteScheduledSettlement401 = UnauthorizedBody

export type DeleteScheduledSettlement403 = ForbiddenBody

export const DeleteScheduledSettlement403 = ForbiddenBody

export type DeleteScheduledSettlement404 = NotFoundBody

export const DeleteScheduledSettlement404 = NotFoundBody

export type UpdateScheduledSettlementPathParams = { readonly "group_id": string, readonly "schedule_id": string }

export const UpdateScheduledSettlementPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }), "schedule_id": Schema.String.annotate({ "format": "uuid" }) })

export type UpdateScheduledSettlementRequestJson = UpdateScheduledSettlementRequest

export const UpdateScheduledSettlementRequestJson = UpdateScheduledSettlementRequest

export type UpdateScheduledSettlement200 = UpdateScheduledSettlementResponse

export const UpdateScheduledSettlement200 = UpdateScheduledSettlementResponse

export type UpdateScheduledSettlement400 = BadRequestBody

export const UpdateScheduledSettlement400 = BadRequestBody

export type UpdateScheduledSettlement401 = UnauthorizedBody

export const UpdateScheduledSettlement401 = UnauthorizedBody

export type UpdateScheduledSettlement403 = ForbiddenBody

export const UpdateScheduledSettlement403 = ForbiddenBody

export type UpdateScheduledSettlement404 = NotFoundBody

export const UpdateScheduledSettlement404 = NotFoundBody

export type SyncGroupPathParams = { readonly "group_id": string }

export const SyncGroupPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type SyncGroupRequestJson = SyncRequest

export const SyncGroupRequestJson = SyncRequest

export type SyncGroup200 = SyncResponse

export const SyncGroup200 = SyncResponse

export type SyncGroup400 = BadRequestBody

export const SyncGroup400 = BadRequestBody

export type SyncGroup401 = UnauthorizedBody

export const SyncGroup401 = UnauthorizedBody

export type SyncGroup403 = ForbiddenBody

export const SyncGroup403 = ForbiddenBody

export type SyncGroup404 = NotFoundBody

export const SyncGroup404 = NotFoundBody

export type JoinGroupInvitePathParams = { readonly "code": string }

export const JoinGroupInvitePathParams = Schema.Struct({ "code": Schema.String })

export type JoinGroupInvite200 = GroupSummary

export const JoinGroupInvite200 = GroupSummary

export type JoinGroupInvite400 = BadRequestBody

export const JoinGroupInvite400 = BadRequestBody

export type JoinGroupInvite401 = UnauthorizedBody

export const JoinGroupInvite401 = UnauthorizedBody

export type JoinGroupInvite404 = NotFoundBody

export const JoinGroupInvite404 = NotFoundBody

export type Me200 = UserProfileResponse

export const Me200 = UserProfileResponse

export type Me401 = UnauthorizedBody

export const Me401 = UnauthorizedBody

export type DeleteMe401 = UnauthorizedBody

export const DeleteMe401 = UnauthorizedBody

export type DeleteMe409 = ConflictBody

export const DeleteMe409 = ConflictBody

export type UpdateMeRequestJson = UpdateProfileRequest

export const UpdateMeRequestJson = UpdateProfileRequest

export type UpdateMe200 = UserProfileResponse

export const UpdateMe200 = UserProfileResponse

export type UpdateMe400 = BadRequestBody

export const UpdateMe400 = BadRequestBody

export type UpdateMe401 = UnauthorizedBody

export const UpdateMe401 = UnauthorizedBody

export type ExportMe200 = AccountExportResponse

export const ExportMe200 = AccountExportResponse

export type ExportMe401 = UnauthorizedBody

export const ExportMe401 = UnauthorizedBody

export const BearerAuthSecurity = HttpApiSecurity.bearer.pipe(HttpApiSecurity.annotate(OpenApi.Description, "OIDC Bearer JWT authentication.")).pipe(HttpApiSecurity.annotate(OpenApi.Format, "JWT"))

export class BearerAuthSecurityMiddleware extends HttpApiMiddleware.Service<BearerAuthSecurityMiddleware>()("bearer_auth security", { security: { "bearer_auth": BearerAuthSecurity } }) {}

class SystemGroup extends HttpApiGroup.make("System")
  .add(HttpApiEndpoint.get("healthz", "/healthz", { success: Healthz200 })
      .annotate(OpenApi.Identifier, "healthz"))
  .annotate(OpenApi.Description, "Service health endpoints") {}

class AuthGroup extends HttpApiGroup.make("Auth")
  .add(HttpApiEndpoint.get("authConfig", "/v1/auth/config", { success: AuthConfig200 })
      .annotate(OpenApi.Identifier, "auth_config"), 
    HttpApiEndpoint.get("me", "/v1/me", { success: Me200, error: Me401.pipe(HttpApiSchema.status(401)) })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "me"), 
    HttpApiEndpoint.delete("deleteMe", "/v1/me", { success: HttpApiSchema.Empty(204).annotate({ description: "Account deleted and anonymized in shared ledgers" }), error: [DeleteMe401.pipe(HttpApiSchema.status(401)), DeleteMe409.pipe(HttpApiSchema.status(409))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "delete_me"), 
    HttpApiEndpoint.patch("updateMe", "/v1/me", { payload: UpdateMeRequestJson, success: UpdateMe200, error: [UpdateMe400.pipe(HttpApiSchema.status(400)), UpdateMe401.pipe(HttpApiSchema.status(401))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "update_me"), 
    HttpApiEndpoint.get("exportMe", "/v1/me/export", { success: ExportMe200, error: ExportMe401.pipe(HttpApiSchema.status(401)) })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "export_me"))
  .annotate(OpenApi.Description, "OIDC client discovery and authenticated identity") {}

class BankInboxGroup extends HttpApiGroup.make("Bank inbox")
  .add(HttpApiEndpoint.get("listBankInbox", "/v1/bank-inbox", { success: ListBankInbox200, error: ListBankInbox401.pipe(HttpApiSchema.status(401)) })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "list_bank_inbox"), 
    HttpApiEndpoint.post("importBankStatement", "/v1/bank-inbox/import", { payload: ImportBankStatementRequestJson, success: ImportBankStatement200, error: [ImportBankStatement400.pipe(HttpApiSchema.status(400)), ImportBankStatement401.pipe(HttpApiSchema.status(401))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "import_bank_statement"), 
    HttpApiEndpoint.post("dismissBankTransaction", "/v1/bank-inbox/:tx_id/dismiss", { params: DismissBankTransactionPathParams, success: HttpApiSchema.Empty(204).annotate({ description: "Bank transaction dismissed" }), error: [DismissBankTransaction401.pipe(HttpApiSchema.status(401)), DismissBankTransaction404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "dismiss_bank_transaction"), 
    HttpApiEndpoint.post("restoreBankTransaction", "/v1/bank-inbox/:tx_id/restore", { params: RestoreBankTransactionPathParams, success: HttpApiSchema.Empty(204).annotate({ description: "Dismissed bank transaction returned to the inbox" }), error: [RestoreBankTransaction401.pipe(HttpApiSchema.status(401)), RestoreBankTransaction404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "restore_bank_transaction"))
  .annotate(OpenApi.Description, "Strictly owner-private UK Open Banking transaction inbox") {}

class DiagnosticsGroup extends HttpApiGroup.make("Diagnostics")
  .add(HttpApiEndpoint.post("reportClientError", "/v1/client-errors", { payload: ReportClientErrorRequestJson, success: HttpApiSchema.Empty(204).annotate({ description: "Report logged" }), error: ReportClientError401.pipe(HttpApiSchema.status(401)) })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "report_client_error"))
  .annotate(OpenApi.Description, "Client-side error reports, written to the server log") {}

class ExchangeRatesGroup extends HttpApiGroup.make("Exchange rates")
  .add(HttpApiEndpoint.get("getFxRate", "/v1/fx/:from/:to/:date", { params: GetFxRatePathParams, success: GetFxRate200, error: [GetFxRate400.pipe(HttpApiSchema.status(400)), GetFxRate401.pipe(HttpApiSchema.status(401)), GetFxRate404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "get_fx_rate"))
  .annotate(OpenApi.Description, "Official daily currency conversion rates") {}

class GroupsGroup extends HttpApiGroup.make("Groups")
  .add(HttpApiEndpoint.get("listGroups", "/v1/groups", { success: ListGroups200, error: ListGroups401.pipe(HttpApiSchema.status(401)) })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "list_groups"), 
    HttpApiEndpoint.post("createGroup", "/v1/groups", { payload: CreateGroupRequestJson, success: CreateGroup201.pipe(HttpApiSchema.status(201)), error: [CreateGroup400.pipe(HttpApiSchema.status(400)), CreateGroup401.pipe(HttpApiSchema.status(401))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "create_group"), 
    HttpApiEndpoint.delete("deleteGroup", "/v1/groups/:group_id", { params: DeleteGroupPathParams, success: HttpApiSchema.Empty(204).annotate({ description: "Group deleted" }), error: [DeleteGroup401.pipe(HttpApiSchema.status(401)), DeleteGroup403.pipe(HttpApiSchema.status(403)), DeleteGroup404.pipe(HttpApiSchema.status(404)), DeleteGroup409.pipe(HttpApiSchema.status(409))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "delete_group"), 
    HttpApiEndpoint.patch("updateGroup", "/v1/groups/:group_id", { params: UpdateGroupPathParams, payload: UpdateGroupRequestJson, success: UpdateGroup200, error: [UpdateGroup400.pipe(HttpApiSchema.status(400)), UpdateGroup401.pipe(HttpApiSchema.status(401)), UpdateGroup403.pipe(HttpApiSchema.status(403)), UpdateGroup404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "update_group"), 
    HttpApiEndpoint.get("listGroupInvites", "/v1/groups/:group_id/invites", { params: ListGroupInvitesPathParams, success: ListGroupInvites200, error: [ListGroupInvites401.pipe(HttpApiSchema.status(401)), ListGroupInvites403.pipe(HttpApiSchema.status(403)), ListGroupInvites404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "list_group_invites"), 
    HttpApiEndpoint.post("createGroupInvite", "/v1/groups/:group_id/invites", { params: CreateGroupInvitePathParams, payload: CreateGroupInviteRequestJson, success: CreateGroupInvite201.pipe(HttpApiSchema.status(201)), error: [CreateGroupInvite401.pipe(HttpApiSchema.status(401)), CreateGroupInvite403.pipe(HttpApiSchema.status(403)), CreateGroupInvite404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "create_group_invite"), 
    HttpApiEndpoint.delete("revokeGroupInvite", "/v1/groups/:group_id/invites/:code", { params: RevokeGroupInvitePathParams, success: HttpApiSchema.Empty(204).annotate({ description: "Invite link revoked" }), error: [RevokeGroupInvite401.pipe(HttpApiSchema.status(401)), RevokeGroupInvite403.pipe(HttpApiSchema.status(403)), RevokeGroupInvite404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "revoke_group_invite"), 
    HttpApiEndpoint.post("addGroupMember", "/v1/groups/:group_id/members", { params: AddGroupMemberPathParams, payload: AddGroupMemberRequestJson, success: AddGroupMember200, error: [AddGroupMember400.pipe(HttpApiSchema.status(400)), AddGroupMember401.pipe(HttpApiSchema.status(401)), AddGroupMember403.pipe(HttpApiSchema.status(403)), AddGroupMember404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "add_group_member"), 
    HttpApiEndpoint.delete("removeGroupMember", "/v1/groups/:group_id/members/:user_id", { params: RemoveGroupMemberPathParams, success: RemoveGroupMember200, error: [RemoveGroupMember401.pipe(HttpApiSchema.status(401)), RemoveGroupMember403.pipe(HttpApiSchema.status(403)), RemoveGroupMember404.pipe(HttpApiSchema.status(404)), RemoveGroupMember409.pipe(HttpApiSchema.status(409))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "remove_group_member"), 
    HttpApiEndpoint.get("listRecurringExpenses", "/v1/groups/:group_id/recurring-expenses", { params: ListRecurringExpensesPathParams, success: ListRecurringExpenses200, error: [ListRecurringExpenses401.pipe(HttpApiSchema.status(401)), ListRecurringExpenses403.pipe(HttpApiSchema.status(403)), ListRecurringExpenses404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "list_recurring_expenses"), 
    HttpApiEndpoint.post("createRecurringExpense", "/v1/groups/:group_id/recurring-expenses", { params: CreateRecurringExpensePathParams, payload: CreateRecurringExpenseRequestJson, success: CreateRecurringExpense201.pipe(HttpApiSchema.status(201)), error: [CreateRecurringExpense400.pipe(HttpApiSchema.status(400)), CreateRecurringExpense401.pipe(HttpApiSchema.status(401)), CreateRecurringExpense403.pipe(HttpApiSchema.status(403)), CreateRecurringExpense404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "create_recurring_expense"), 
    HttpApiEndpoint.delete("deleteRecurringExpense", "/v1/groups/:group_id/recurring-expenses/:recurring_expense_id", { params: DeleteRecurringExpensePathParams, success: HttpApiSchema.Empty(204).annotate({ description: "Recurring expense deleted; expenses it recorded are kept" }), error: [DeleteRecurringExpense401.pipe(HttpApiSchema.status(401)), DeleteRecurringExpense403.pipe(HttpApiSchema.status(403)), DeleteRecurringExpense404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "delete_recurring_expense"), 
    HttpApiEndpoint.patch("updateRecurringExpense", "/v1/groups/:group_id/recurring-expenses/:recurring_expense_id", { params: UpdateRecurringExpensePathParams, payload: UpdateRecurringExpenseRequestJson, success: UpdateRecurringExpense200, error: [UpdateRecurringExpense400.pipe(HttpApiSchema.status(400)), UpdateRecurringExpense401.pipe(HttpApiSchema.status(401)), UpdateRecurringExpense403.pipe(HttpApiSchema.status(403)), UpdateRecurringExpense404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "update_recurring_expense"), 
    HttpApiEndpoint.get("listScheduledSettlements", "/v1/groups/:group_id/scheduled-settlements", { params: ListScheduledSettlementsPathParams, success: ListScheduledSettlements200, error: [ListScheduledSettlements401.pipe(HttpApiSchema.status(401)), ListScheduledSettlements403.pipe(HttpApiSchema.status(403)), ListScheduledSettlements404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "list_scheduled_settlements"), 
    HttpApiEndpoint.post("createScheduledSettlement", "/v1/groups/:group_id/scheduled-settlements", { params: CreateScheduledSettlementPathParams, payload: CreateScheduledSettlementRequestJson, success: CreateScheduledSettlement201.pipe(HttpApiSchema.status(201)), error: [CreateScheduledSettlement400.pipe(HttpApiSchema.status(400)), CreateScheduledSettlement401.pipe(HttpApiSchema.status(401)), CreateScheduledSettlement403.pipe(HttpApiSchema.status(403)), CreateScheduledSettlement404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "create_scheduled_settlement"), 
    HttpApiEndpoint.delete("deleteScheduledSettlement", "/v1/groups/:group_id/scheduled-settlements/:schedule_id", { params: DeleteScheduledSettlementPathParams, success: HttpApiSchema.Empty(204).annotate({ description: "Scheduled settlement deleted" }), error: [DeleteScheduledSettlement401.pipe(HttpApiSchema.status(401)), DeleteScheduledSettlement403.pipe(HttpApiSchema.status(403)), DeleteScheduledSettlement404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "delete_scheduled_settlement"), 
    HttpApiEndpoint.patch("updateScheduledSettlement", "/v1/groups/:group_id/scheduled-settlements/:schedule_id", { params: UpdateScheduledSettlementPathParams, payload: UpdateScheduledSettlementRequestJson, success: UpdateScheduledSettlement200, error: [UpdateScheduledSettlement400.pipe(HttpApiSchema.status(400)), UpdateScheduledSettlement401.pipe(HttpApiSchema.status(401)), UpdateScheduledSettlement403.pipe(HttpApiSchema.status(403)), UpdateScheduledSettlement404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "update_scheduled_settlement"), 
    HttpApiEndpoint.post("syncGroup", "/v1/groups/:group_id/sync", { params: SyncGroupPathParams, payload: SyncGroupRequestJson, success: SyncGroup200, error: [SyncGroup400.pipe(HttpApiSchema.status(400)), SyncGroup401.pipe(HttpApiSchema.status(401)), SyncGroup403.pipe(HttpApiSchema.status(403)), SyncGroup404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "sync_group"), 
    HttpApiEndpoint.post("joinGroupInvite", "/v1/invites/:code/join", { params: JoinGroupInvitePathParams, success: JoinGroupInvite200, error: [JoinGroupInvite400.pipe(HttpApiSchema.status(400)), JoinGroupInvite401.pipe(HttpApiSchema.status(401)), JoinGroupInvite404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "join_group_invite"))
  .annotate(OpenApi.Description, "Dynamic group management, invites, and idempotent event sync") {}

class ReceiptsGroup extends HttpApiGroup.make("Receipts")
  .add(HttpApiEndpoint.post("uploadReceipt", "/v1/groups/:group_id/expenses/:expense_id/receipt", { params: UploadReceiptPathParams, payload: UploadReceiptRequestJson, success: UploadReceipt201.pipe(HttpApiSchema.status(201)), error: [UploadReceipt400.pipe(HttpApiSchema.status(400)), UploadReceipt401.pipe(HttpApiSchema.status(401)), UploadReceipt403.pipe(HttpApiSchema.status(403)), UploadReceipt404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "upload_receipt"), 
    HttpApiEndpoint.get("getReceipt", "/v1/groups/:group_id/receipts/:receipt_id", { params: GetReceiptPathParams, success: GetReceipt200, error: [GetReceipt401.pipe(HttpApiSchema.status(401)), GetReceipt403.pipe(HttpApiSchema.status(403)), GetReceipt404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "get_receipt"), 
    HttpApiEndpoint.get("getReceiptImage", "/v1/groups/:group_id/receipts/:receipt_id/image", { params: GetReceiptImagePathParams, success: GetReceiptImage200, error: [GetReceiptImage401.pipe(HttpApiSchema.status(401)), GetReceiptImage403.pipe(HttpApiSchema.status(403)), GetReceiptImage404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "get_receipt_image"), 
    HttpApiEndpoint.post("reparseReceipt", "/v1/groups/:group_id/receipts/:receipt_id/reparse", { params: ReparseReceiptPathParams, success: ReparseReceipt200, error: [ReparseReceipt401.pipe(HttpApiSchema.status(401)), ReparseReceipt403.pipe(HttpApiSchema.status(403)), ReparseReceipt404.pipe(HttpApiSchema.status(404))] })
      .middleware(BearerAuthSecurityMiddleware)
      .annotate(OpenApi.Identifier, "reparse_receipt"))
  .annotate(OpenApi.Description, "Receipt image/text upload, parsing, and retrieval") {}

export class Api extends HttpApi.make("Api")
  .annotate(OpenApi.Title, "JGExpenses API")
  .annotate(OpenApi.Version, "0.1.0")
  .annotate(OpenApi.Description, "Offline-first group expense ledger and owner-private UK bank inbox API.")
  .annotate(OpenApi.License, {"name":"MIT","identifier":"MIT"})
  .add(SystemGroup, AuthGroup, BankInboxGroup, DiagnosticsGroup, ExchangeRatesGroup, GroupsGroup, ReceiptsGroup) {}

