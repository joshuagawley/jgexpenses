import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import type { SchemaError } from "effect/Schema"
import * as Schema from "effect/Schema"
import type * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as HttpClientResponse from "effect/http/HttpClientResponse"

export type HealthResponse = { readonly "status": string } & { readonly [x: string]: Schema.Json }

export const HealthResponse = Schema.StructWithRest(Schema.Struct({ "status": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "HealthResponse" })

export type MemberSummary = { readonly "display_name": string, readonly "email": string, readonly "user_id": string } & { readonly [x: string]: Schema.Json }

export const MemberSummary = Schema.StructWithRest(Schema.Struct({ "display_name": Schema.String, "email": Schema.String, "user_id": Schema.String.annotate({ "format": "uuid" }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "MemberSummary" })

export type AuthConfigResponse = { readonly "allow_dev_auth": boolean, readonly "dev_users": globalThis.ReadonlyArray<MemberSummary>, readonly "neon_auth_url"?: string | null, readonly "oidc_client_id"?: string | null, readonly "oidc_enabled": boolean, readonly "oidc_issuer"?: string | null } & { readonly [x: string]: Schema.Json }

export const AuthConfigResponse = Schema.StructWithRest(Schema.Struct({ "allow_dev_auth": Schema.Boolean, "dev_users": Schema.Array(MemberSummary), "neon_auth_url": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "oidc_client_id": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "oidc_enabled": Schema.Boolean, "oidc_issuer": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "AuthConfigResponse" })

export type BankInboxItem = { readonly "amount_minor": number, readonly "bank": string, readonly "currency": string, readonly "id": string, readonly "iso_date": string, readonly "merchant": string } & { readonly [x: string]: Schema.Json }

export const BankInboxItem = Schema.StructWithRest(Schema.Struct({ "amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "bank": Schema.String, "currency": Schema.String.annotate({ "examples": ["GBP"] }), "id": Schema.String.annotate({ "format": "uuid" }), "iso_date": Schema.String.annotate({ "format": "date-time" }), "merchant": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "BankInboxItem" })

export type BankInboxResponse = { readonly "transactions": globalThis.ReadonlyArray<BankInboxItem> } & { readonly [x: string]: Schema.Json }

export const BankInboxResponse = Schema.StructWithRest(Schema.Struct({ "transactions": Schema.Array(BankInboxItem) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "BankInboxResponse" })

export type ErrorBody = { readonly "error": string } & { readonly [x: string]: Schema.Json }

export const ErrorBody = Schema.StructWithRest(Schema.Struct({ "error": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ErrorBody" })

export type PromoteBankTxRequest = { readonly "expense_id": string } & { readonly [x: string]: Schema.Json }

export const PromoteBankTxRequest = Schema.StructWithRest(Schema.Struct({ "expense_id": Schema.String.annotate({ "format": "uuid" }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "PromoteBankTxRequest" })

export type GroupSummary = { readonly "base_currency": string, readonly "current_seq": number, readonly "group_id": string, readonly "members": globalThis.ReadonlyArray<MemberSummary>, readonly "name": string } & { readonly [x: string]: Schema.Json }

export const GroupSummary = Schema.StructWithRest(Schema.Struct({ "base_currency": Schema.String.annotate({ "examples": ["GBP"] }), "current_seq": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "group_id": Schema.String.annotate({ "format": "uuid" }), "members": Schema.Array(MemberSummary), "name": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "GroupSummary" })

export type ListGroupsResponse = { readonly "groups": globalThis.ReadonlyArray<GroupSummary> } & { readonly [x: string]: Schema.Json }

export const ListGroupsResponse = Schema.StructWithRest(Schema.Struct({ "groups": Schema.Array(GroupSummary) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ListGroupsResponse" })

export type CreateGroupRequest = { readonly "base_currency": string, readonly "member_ids"?: globalThis.ReadonlyArray<string>, readonly "name": string } & { readonly [x: string]: Schema.Json }

export const CreateGroupRequest = Schema.StructWithRest(Schema.Struct({ "base_currency": Schema.String.annotate({ "examples": ["GBP"] }), "member_ids": Schema.optionalKey(Schema.Array(Schema.String.annotate({ "format": "uuid" }))), "name": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "CreateGroupRequest" })

export type CreateGroupResponse = { readonly "base_currency": string, readonly "group_id": string, readonly "members": globalThis.ReadonlyArray<MemberSummary>, readonly "name": string } & { readonly [x: string]: Schema.Json }

export const CreateGroupResponse = Schema.StructWithRest(Schema.Struct({ "base_currency": Schema.String.annotate({ "examples": ["GBP"] }), "group_id": Schema.String.annotate({ "format": "uuid" }), "members": Schema.Array(MemberSummary), "name": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "CreateGroupResponse" })

export type CreateInviteRequest = { readonly "expires_in_hours"?: number | null } & { readonly [x: string]: Schema.Json }

export const CreateInviteRequest = Schema.StructWithRest(Schema.Struct({ "expires_in_hours": Schema.optionalKey(Schema.Union([Schema.Int, Schema.Null]).annotate({ "format": "int64" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "CreateInviteRequest" })

export type GroupInvite = { readonly "code": string, readonly "expires_at": string, readonly "group_id": string } & { readonly [x: string]: Schema.Json }

export const GroupInvite = Schema.StructWithRest(Schema.Struct({ "code": Schema.String, "expires_at": Schema.String.annotate({ "format": "date-time" }), "group_id": Schema.String.annotate({ "format": "uuid" }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "GroupInvite" })

export type AddMemberRequest = { readonly "email": string } & { readonly [x: string]: Schema.Json }

export const AddMemberRequest = Schema.StructWithRest(Schema.Struct({ "email": Schema.String }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "AddMemberRequest" })

export type FxSource = "cached_estimate" | "daily_official" | "bank_settled" | "manual"

export const FxSource = Schema.Literals(["cached_estimate", "daily_official", "bank_settled", "manual"]).annotate({ "identifier": "FxSource" })

export type FxSnapshot = { readonly "base_amount_minor": number, readonly "base_currency": string, readonly "rate": string, readonly "rate_date": string, readonly "source": FxSource } & { readonly [x: string]: Schema.Json }

export const FxSnapshot = Schema.StructWithRest(Schema.Struct({ "base_amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "base_currency": Schema.String.annotate({ "examples": ["GBP"] }), "rate": Schema.String.annotate({ "examples": ["0.855"] }), "rate_date": Schema.String.annotate({ "format": "date" }), "source": FxSource }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "FxSnapshot" })

export type Money = { readonly "amount_minor": number, readonly "currency": string } & { readonly [x: string]: Schema.Json }

export const Money = Schema.StructWithRest(Schema.Struct({ "amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "currency": Schema.String.annotate({ "examples": ["GBP"] }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Monetary amount stored in integer minor units (e.g. pence for GBP, cents for EUR/USD).", "identifier": "Money" })

export type SplitShare = { readonly "amount_minor": number, readonly "user_id": string } & { readonly [x: string]: Schema.Json }

export const SplitShare = Schema.StructWithRest(Schema.Struct({ "amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "user_id": Schema.String.annotate({ "format": "uuid" }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "SplitShare" })

export type ExpensePatch = { readonly "description"?: string | null, readonly "fx_snapshot"?: FxSnapshot | null, readonly "original_amount"?: Money | null, readonly "paid_by"?: string | null, readonly "splits"?: globalThis.ReadonlyArray<SplitShare> | null } & { readonly [x: string]: Schema.Json }

export const ExpensePatch = Schema.StructWithRest(Schema.Struct({ "description": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "fx_snapshot": Schema.optionalKey(Schema.Union([FxSnapshot, Schema.Null], { mode: "oneOf" })), "original_amount": Schema.optionalKey(Schema.Union([Money, Schema.Null], { mode: "oneOf" })), "paid_by": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null]).annotate({ "format": "uuid" })), "splits": Schema.optionalKey(Schema.Union([Schema.Array(SplitShare), Schema.Null])) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "ExpensePatch" })

export type LineItem = { readonly "assigned_to": globalThis.ReadonlyArray<string>, readonly "name": string, readonly "total_minor": number } & { readonly [x: string]: Schema.Json }

export const LineItem = Schema.StructWithRest(Schema.Struct({ "assigned_to": Schema.Array(Schema.String.annotate({ "format": "uuid" })), "name": Schema.String, "total_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "LineItem" })

export type EventKind = { readonly "description": string, readonly "expense_id": string, readonly "fx_snapshot": FxSnapshot, readonly "original_amount": Money, readonly "paid_by": string, readonly "splits": globalThis.ReadonlyArray<SplitShare>, readonly "type": "expense_created" } & { readonly [x: string]: Schema.Json } | { readonly "expense_id": string, readonly "patch": ExpensePatch, readonly "type": "expense_patched" } & { readonly [x: string]: Schema.Json } | { readonly "expense_id": string, readonly "type": "expense_deleted" } & { readonly [x: string]: Schema.Json } | { readonly "base_amount_minor": number, readonly "from_user": string, readonly "settlement_id": string, readonly "to_user": string, readonly "type": "settlement_recorded" } & { readonly [x: string]: Schema.Json } | { readonly "discount_minor": number, readonly "expense_id": string, readonly "items": globalThis.ReadonlyArray<LineItem>, readonly "merchant"?: string | null, readonly "needs_review": boolean, readonly "receipt_id": string, readonly "tax_minor": number, readonly "tip_minor": number, readonly "type": "receipt_parsed" } & { readonly [x: string]: Schema.Json }

export const EventKind = Schema.Union([Schema.StructWithRest(Schema.Struct({ "description": Schema.String, "expense_id": Schema.String.annotate({ "format": "uuid" }), "fx_snapshot": FxSnapshot, "original_amount": Money, "paid_by": Schema.String.annotate({ "format": "uuid" }), "splits": Schema.Array(SplitShare), "type": Schema.Literal("expense_created") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]), Schema.StructWithRest(Schema.Struct({ "expense_id": Schema.String.annotate({ "format": "uuid" }), "patch": ExpensePatch, "type": Schema.Literal("expense_patched") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Field-level LWW patch so non-overlapping offline edits merge cleanly." }), Schema.StructWithRest(Schema.Struct({ "expense_id": Schema.String.annotate({ "format": "uuid" }), "type": Schema.Literal("expense_deleted") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]), Schema.StructWithRest(Schema.Struct({ "base_amount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "from_user": Schema.String.annotate({ "format": "uuid" }), "settlement_id": Schema.String.annotate({ "format": "uuid" }), "to_user": Schema.String.annotate({ "format": "uuid" }), "type": Schema.Literal("settlement_recorded") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]), Schema.StructWithRest(Schema.Struct({ "discount_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "expense_id": Schema.String.annotate({ "format": "uuid" }), "items": Schema.Array(LineItem), "merchant": Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])), "needs_review": Schema.Boolean, "receipt_id": Schema.String.annotate({ "format": "uuid" }), "tax_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "tip_minor": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })), "type": Schema.Literal("receipt_parsed") }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))])], { mode: "oneOf" }).annotate({ "identifier": "EventKind" })

export type GroupEvent = { readonly "actor_id": string, readonly "created_at": string, readonly "event_id": string, readonly "group_id": string, readonly "kind": EventKind, readonly "seq"?: number | null } & { readonly [x: string]: Schema.Json }

export const GroupEvent = Schema.StructWithRest(Schema.Struct({ "actor_id": Schema.String.annotate({ "format": "uuid" }), "created_at": Schema.String.annotate({ "format": "date-time" }), "event_id": Schema.String.annotate({ "description": "Client-generated `UUIDv7` used for idempotency across retries.", "format": "uuid" }), "group_id": Schema.String.annotate({ "format": "uuid" }), "kind": EventKind, "seq": Schema.optionalKey(Schema.Union([Schema.Int, Schema.Null]).annotate({ "description": "Server-assigned monotonic per-group sequence number (`None` while unacked in local outbox).", "format": "int64" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Append-only group mutation event shared between offline clients and the server event log.", "identifier": "GroupEvent" })

export type SyncRequest = { readonly "commands": globalThis.ReadonlyArray<GroupEvent>, readonly "group_id": string, readonly "last_seq": number } & { readonly [x: string]: Schema.Json }

export const SyncRequest = Schema.StructWithRest(Schema.Struct({ "commands": Schema.Array(GroupEvent), "group_id": Schema.String.annotate({ "format": "uuid" }), "last_seq": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Wire payload pushed by offline clients to `POST /v1/groups/{group_id}/sync`.", "identifier": "SyncRequest" })

export type FxRate = { readonly "from": string, readonly "rate": string, readonly "rate_date": string, readonly "to": string } & { readonly [x: string]: Schema.Json }

export const FxRate = Schema.StructWithRest(Schema.Struct({ "from": Schema.String.annotate({ "examples": ["EUR"] }), "rate": Schema.String.annotate({ "description": "Exact decimal exchange rate: `1 major unit of from = rate major units of to`.", "examples": ["0.855"] }), "rate_date": Schema.String.annotate({ "format": "date" }), "to": Schema.String.annotate({ "examples": ["GBP"] }) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "identifier": "FxRate" })

export type SyncResponse = { readonly "events": globalThis.ReadonlyArray<GroupEvent>, readonly "fx_rates": globalThis.ReadonlyArray<FxRate>, readonly "group_id": string, readonly "new_seq": number } & { readonly [x: string]: Schema.Json }

export const SyncResponse = Schema.StructWithRest(Schema.Struct({ "events": Schema.Array(GroupEvent), "fx_rates": Schema.Array(FxRate), "group_id": Schema.String.annotate({ "format": "uuid" }), "new_seq": Schema.Number.annotate({ "format": "int64" }).check(Schema.isInt().annotate({ "expected": "an integer" })) }), [Schema.Record(Schema.String, Schema.Json.annotate({ "expected": "JSON value" }))]).annotate({ "description": "Wire payload returned by `POST /v1/groups/{group_id}/sync`.", "identifier": "SyncResponse" })

export type Healthz200 = HealthResponse

export const Healthz200 = HealthResponse

export type AuthConfig200 = AuthConfigResponse

export const AuthConfig200 = AuthConfigResponse

export type ListBankInbox200 = BankInboxResponse

export const ListBankInbox200 = BankInboxResponse

export type ListBankInbox401 = ErrorBody

export const ListBankInbox401 = ErrorBody

export type DismissBankTransactionPathParams = { readonly "tx_id": string }

export const DismissBankTransactionPathParams = Schema.Struct({ "tx_id": Schema.String.annotate({ "format": "uuid" }) })

export type DismissBankTransaction401 = ErrorBody

export const DismissBankTransaction401 = ErrorBody

export type DismissBankTransaction404 = ErrorBody

export const DismissBankTransaction404 = ErrorBody

export type PromoteBankTransactionPathParams = { readonly "tx_id": string }

export const PromoteBankTransactionPathParams = Schema.Struct({ "tx_id": Schema.String.annotate({ "format": "uuid" }) })

export type PromoteBankTransactionRequestJson = PromoteBankTxRequest

export const PromoteBankTransactionRequestJson = PromoteBankTxRequest

export type PromoteBankTransaction401 = ErrorBody

export const PromoteBankTransaction401 = ErrorBody

export type PromoteBankTransaction404 = ErrorBody

export const PromoteBankTransaction404 = ErrorBody

export type ListGroups200 = ListGroupsResponse

export const ListGroups200 = ListGroupsResponse

export type ListGroups401 = ErrorBody

export const ListGroups401 = ErrorBody

export type CreateGroupRequestJson = CreateGroupRequest

export const CreateGroupRequestJson = CreateGroupRequest

export type CreateGroup201 = CreateGroupResponse

export const CreateGroup201 = CreateGroupResponse

export type CreateGroup400 = ErrorBody

export const CreateGroup400 = ErrorBody

export type CreateGroup401 = ErrorBody

export const CreateGroup401 = ErrorBody

export type CreateGroupInvitePathParams = { readonly "group_id": string }

export const CreateGroupInvitePathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type CreateGroupInviteRequestJson = CreateInviteRequest

export const CreateGroupInviteRequestJson = CreateInviteRequest

export type CreateGroupInvite201 = GroupInvite

export const CreateGroupInvite201 = GroupInvite

export type CreateGroupInvite401 = ErrorBody

export const CreateGroupInvite401 = ErrorBody

export type CreateGroupInvite403 = ErrorBody

export const CreateGroupInvite403 = ErrorBody

export type CreateGroupInvite404 = ErrorBody

export const CreateGroupInvite404 = ErrorBody

export type AddGroupMemberPathParams = { readonly "group_id": string }

export const AddGroupMemberPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type AddGroupMemberRequestJson = AddMemberRequest

export const AddGroupMemberRequestJson = AddMemberRequest

export type AddGroupMember200 = GroupSummary

export const AddGroupMember200 = GroupSummary

export type AddGroupMember400 = ErrorBody

export const AddGroupMember400 = ErrorBody

export type AddGroupMember401 = ErrorBody

export const AddGroupMember401 = ErrorBody

export type AddGroupMember403 = ErrorBody

export const AddGroupMember403 = ErrorBody

export type AddGroupMember404 = ErrorBody

export const AddGroupMember404 = ErrorBody

export type SyncGroupPathParams = { readonly "group_id": string }

export const SyncGroupPathParams = Schema.Struct({ "group_id": Schema.String.annotate({ "format": "uuid" }) })

export type SyncGroupRequestJson = SyncRequest

export const SyncGroupRequestJson = SyncRequest

export type SyncGroup200 = SyncResponse

export const SyncGroup200 = SyncResponse

export type SyncGroup400 = ErrorBody

export const SyncGroup400 = ErrorBody

export type SyncGroup401 = ErrorBody

export const SyncGroup401 = ErrorBody

export type SyncGroup403 = ErrorBody

export const SyncGroup403 = ErrorBody

export type SyncGroup404 = ErrorBody

export const SyncGroup404 = ErrorBody

export type JoinGroupInvitePathParams = { readonly "code": string }

export const JoinGroupInvitePathParams = Schema.Struct({ "code": Schema.String })

export type JoinGroupInvite200 = GroupSummary

export const JoinGroupInvite200 = GroupSummary

export type JoinGroupInvite400 = ErrorBody

export const JoinGroupInvite400 = ErrorBody

export type JoinGroupInvite401 = ErrorBody

export const JoinGroupInvite401 = ErrorBody

export type JoinGroupInvite404 = ErrorBody

export const JoinGroupInvite404 = ErrorBody

export type Me200 = MemberSummary

export const Me200 = MemberSummary

export type Me401 = ErrorBody

export const Me401 = ErrorBody

export interface OperationConfig {
  /**
   * Whether or not the response should be included in the value returned from
   * an operation.
   *
   * If set to `true`, a tuple of `[A, HttpClientResponse]` will be returned,
   * where `A` is the success type of the operation.
   *
   * If set to `false`, only the success type of the operation will be returned.
   */
  readonly includeResponse?: boolean | undefined
}

/**
 * A utility type which optionally includes the response in the return result
 * of an operation based upon the value of the `includeResponse` configuration
 * option.
 */
export type WithOptionalResponse<A, Config extends OperationConfig | undefined> = Config extends {
  readonly includeResponse: true
} ? [A, HttpClientResponse.HttpClientResponse]
  : Config extends { readonly includeResponse?: false | undefined } | undefined ? A
  : A | [A, HttpClientResponse.HttpClientResponse]

export const make = <E, R>(
  httpClient: HttpClient.HttpClient.With<E, R>,
  options: {
    readonly transformClient?: ((client: HttpClient.HttpClient.With<E, R>) => Effect.Effect<HttpClient.HttpClient.With<E, R>>) | undefined
  } = {}
): ApiClient<E, R> => {
  const unexpectedStatus = (response: HttpClientResponse.HttpClientResponse) =>
    Effect.flatMap(
      Effect.orElseSucceed(response.json, () => "Unexpected status code"),
      (description) =>
        Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.StatusCodeError({
              request: response.request,
              response,
              description: typeof description === "string" ? description : JSON.stringify(description),
            }),
          }),
        ),
    )
  const withResponse = <Config extends OperationConfig>(config: Config | undefined) => (
    f: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<any, any>,
  ): (request: HttpClientRequest.HttpClientRequest) => Effect.Effect<any, any, R> => {
    const withOptionalResponse = (
      config?.includeResponse
        ? (response: HttpClientResponse.HttpClientResponse) => Effect.map(f(response), (a) => [a, response])
        : (response: HttpClientResponse.HttpClientResponse) => f(response)
    ) as any
    return options?.transformClient
      ? (request) =>
          Effect.flatMap(
            Effect.flatMap(options.transformClient!(httpClient), (client) => client.execute(request)),
            withOptionalResponse
          )
      : (request) => Effect.flatMap(httpClient.execute(request), withOptionalResponse)
  }
  const __encodePathParam = (
    name: string,
    value: unknown,
    style: "simple" | "label" | "matrix",
    explode: boolean,
  ): string => {
    const encode = (value: unknown): string => {
      if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
        throw new TypeError("Path parameters must be scalars or arrays of scalars")
      }
      return encodeURIComponent(String(value)).replace(/[!'()*]/g, (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase())
    }
    const values = Array.isArray(value) ? value.map(encode) : [encode(value)]
    if (values.length === 0) throw new TypeError("Path parameter arrays must be non-empty")
    switch (style) {
      case "simple": {
        const result = values.join(",")
        if (result === "") throw new TypeError("Path parameters must be non-empty")
        return result
      }
      case "label": return "." + values.join(explode ? "." : ",")
      case "matrix": {
        const prefix = ";" + encode(name)
        return explode
          ? values.map((value) => prefix + (value === "" ? "" : "=" + value)).join("")
          : prefix + "=" + values.join(",")
      }
    }
  }
  const __makePathRequest = (
    method: (url: string) => HttpClientRequest.HttpClientRequest,
    parameters: ReadonlyArray<unknown>,
    getPath: () => string,
  ) => Effect.suspend(() => {
    const fail = (description: string, cause?: unknown) => Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.InvalidUrlError({
          request: method(""),
          cause,
          description,
        }),
      }),
    )
    if (parameters.some((value) => typeof value === "string" && (value === "" || /^(?:\.|%2e){1,2}$/i.test(value)))) {
      return fail("Path parameters must be non-empty and cannot be dot segments")
    }
    let path: string
    try {
      path = getPath()
    } catch (cause) {
      return fail("Failed to encode path parameter", cause)
    }
    if (path.split("/").some((segment) => /^(?:\.|%2e){1,2}$/i.test(segment))) {
      return fail("Request paths cannot contain dot segments")
    }
    return Effect.succeed(method(path))
  })
  const decodeSuccess =
    <Schema extends Schema.Constraint>(schema: Schema) =>
    (response: HttpClientResponse.HttpClientResponse) =>
      HttpClientResponse.schemaBodyJson(schema)(response)
  const decodeError =
    <const Tag extends string, Schema extends Schema.Constraint>(tag: Tag, schema: Schema) =>
    (response: HttpClientResponse.HttpClientResponse) =>
      Effect.flatMap(
        HttpClientResponse.schemaBodyJson(schema)(response),
        (cause) => Effect.fail(ApiClientError(tag, cause, response)),
      )
  return {
    httpClient,
    "healthz": (options: Parameters<ApiClient["healthz"]>[0]) => HttpClientRequest.get("/healthz").pipe(
      withResponse(options?.config)(HttpClientResponse.matchStatus({
      "2xx": decodeSuccess(Healthz200),
      orElse: unexpectedStatus
    }))
    ),
    "authConfig": (options: Parameters<ApiClient["authConfig"]>[0]) => HttpClientRequest.get("/v1/auth/config").pipe(
      withResponse(options?.config)(HttpClientResponse.matchStatus({
      "2xx": decodeSuccess(AuthConfig200),
      orElse: unexpectedStatus
    }))
    ),
    "listBankInbox": (options: Parameters<ApiClient["listBankInbox"]>[0]) => HttpClientRequest.get("/v1/bank-inbox").pipe(
      withResponse(options?.config)(HttpClientResponse.matchStatus({
      "2xx": decodeSuccess(ListBankInbox200),
      "401": decodeError("ListBankInbox401", ListBankInbox401),
      orElse: unexpectedStatus
    }))
    ),
    "dismissBankTransaction": (txId, options: Parameters<ApiClient["dismissBankTransaction"]>[1]) => __makePathRequest(HttpClientRequest.post, [txId], () => "/v1/bank-inbox/" + __encodePathParam("tx_id", txId, "simple", false) + "/dismiss").pipe(
    Effect.flatMap((request) => request.pipe(
      withResponse(options?.config)(HttpClientResponse.matchStatus({
      "401": decodeError("DismissBankTransaction401", DismissBankTransaction401),
      "404": decodeError("DismissBankTransaction404", DismissBankTransaction404),
      "204": () => Effect.void,
      orElse: unexpectedStatus
    }))
    ))
  ),
    "promoteBankTransaction": (txId, options: Parameters<ApiClient["promoteBankTransaction"]>[1]) => __makePathRequest(HttpClientRequest.post, [txId], () => "/v1/bank-inbox/" + __encodePathParam("tx_id", txId, "simple", false) + "/promote").pipe(
    Effect.flatMap((request) => request.pipe(
      HttpClientRequest.bodyJsonUnsafe(options.payload),
      withResponse(options.config)(HttpClientResponse.matchStatus({
      "401": decodeError("PromoteBankTransaction401", PromoteBankTransaction401),
      "404": decodeError("PromoteBankTransaction404", PromoteBankTransaction404),
      "204": () => Effect.void,
      orElse: unexpectedStatus
    }))
    ))
  ),
    "listGroups": (options: Parameters<ApiClient["listGroups"]>[0]) => HttpClientRequest.get("/v1/groups").pipe(
      withResponse(options?.config)(HttpClientResponse.matchStatus({
      "2xx": decodeSuccess(ListGroups200),
      "401": decodeError("ListGroups401", ListGroups401),
      orElse: unexpectedStatus
    }))
    ),
    "createGroup": (options: Parameters<ApiClient["createGroup"]>[0]) => HttpClientRequest.post("/v1/groups").pipe(
      HttpClientRequest.bodyJsonUnsafe(options.payload),
      withResponse(options.config)(HttpClientResponse.matchStatus({
      "2xx": decodeSuccess(CreateGroup201),
      "400": decodeError("CreateGroup400", CreateGroup400),
      "401": decodeError("CreateGroup401", CreateGroup401),
      orElse: unexpectedStatus
    }))
    ),
    "createGroupInvite": (groupId, options: Parameters<ApiClient["createGroupInvite"]>[1]) => __makePathRequest(HttpClientRequest.post, [groupId], () => "/v1/groups/" + __encodePathParam("group_id", groupId, "simple", false) + "/invites").pipe(
    Effect.flatMap((request) => request.pipe(
      HttpClientRequest.bodyJsonUnsafe(options.payload),
      withResponse(options.config)(HttpClientResponse.matchStatus({
      "2xx": decodeSuccess(CreateGroupInvite201),
      "401": decodeError("CreateGroupInvite401", CreateGroupInvite401),
      "403": decodeError("CreateGroupInvite403", CreateGroupInvite403),
      "404": decodeError("CreateGroupInvite404", CreateGroupInvite404),
      orElse: unexpectedStatus
    }))
    ))
  ),
    "addGroupMember": (groupId, options: Parameters<ApiClient["addGroupMember"]>[1]) => __makePathRequest(HttpClientRequest.post, [groupId], () => "/v1/groups/" + __encodePathParam("group_id", groupId, "simple", false) + "/members").pipe(
    Effect.flatMap((request) => request.pipe(
      HttpClientRequest.bodyJsonUnsafe(options.payload),
      withResponse(options.config)(HttpClientResponse.matchStatus({
      "2xx": decodeSuccess(AddGroupMember200),
      "400": decodeError("AddGroupMember400", AddGroupMember400),
      "401": decodeError("AddGroupMember401", AddGroupMember401),
      "403": decodeError("AddGroupMember403", AddGroupMember403),
      "404": decodeError("AddGroupMember404", AddGroupMember404),
      orElse: unexpectedStatus
    }))
    ))
  ),
    "syncGroup": (groupId, options: Parameters<ApiClient["syncGroup"]>[1]) => __makePathRequest(HttpClientRequest.post, [groupId], () => "/v1/groups/" + __encodePathParam("group_id", groupId, "simple", false) + "/sync").pipe(
    Effect.flatMap((request) => request.pipe(
      HttpClientRequest.bodyJsonUnsafe(options.payload),
      withResponse(options.config)(HttpClientResponse.matchStatus({
      "2xx": decodeSuccess(SyncGroup200),
      "400": decodeError("SyncGroup400", SyncGroup400),
      "401": decodeError("SyncGroup401", SyncGroup401),
      "403": decodeError("SyncGroup403", SyncGroup403),
      "404": decodeError("SyncGroup404", SyncGroup404),
      orElse: unexpectedStatus
    }))
    ))
  ),
    "joinGroupInvite": (code, options: Parameters<ApiClient["joinGroupInvite"]>[1]) => __makePathRequest(HttpClientRequest.post, [code], () => "/v1/invites/" + __encodePathParam("code", code, "simple", false) + "/join").pipe(
    Effect.flatMap((request) => request.pipe(
      withResponse(options?.config)(HttpClientResponse.matchStatus({
      "2xx": decodeSuccess(JoinGroupInvite200),
      "400": decodeError("JoinGroupInvite400", JoinGroupInvite400),
      "401": decodeError("JoinGroupInvite401", JoinGroupInvite401),
      "404": decodeError("JoinGroupInvite404", JoinGroupInvite404),
      orElse: unexpectedStatus
    }))
    ))
  ),
    "me": (options: Parameters<ApiClient["me"]>[0]) => HttpClientRequest.get("/v1/me").pipe(
      withResponse(options?.config)(HttpClientResponse.matchStatus({
      "2xx": decodeSuccess(Me200),
      "401": decodeError("Me401", Me401),
      orElse: unexpectedStatus
    }))
    )
  }
}

export interface ApiClient<E = HttpClientError.HttpClientError, R = never> {
  readonly httpClient: HttpClient.HttpClient.With<E, R>
  readonly "healthz": {
    <Config extends OperationConfig | undefined = undefined>(options: { readonly config: Config }): Effect.Effect<WithOptionalResponse<Healthz200, Config>, E | HttpClientError.HttpClientError | SchemaError, R>;
    <Config extends OperationConfig | undefined = undefined>(options: { readonly config?: Config | undefined } | undefined): Effect.Effect<WithOptionalResponse<Healthz200, Config | undefined>, E | HttpClientError.HttpClientError | SchemaError, R>;
  }
  readonly "authConfig": {
    <Config extends OperationConfig | undefined = undefined>(options: { readonly config: Config }): Effect.Effect<WithOptionalResponse<AuthConfig200, Config>, E | HttpClientError.HttpClientError | SchemaError, R>;
    <Config extends OperationConfig | undefined = undefined>(options: { readonly config?: Config | undefined } | undefined): Effect.Effect<WithOptionalResponse<AuthConfig200, Config | undefined>, E | HttpClientError.HttpClientError | SchemaError, R>;
  }
  readonly "listBankInbox": {
    <Config extends OperationConfig | undefined = undefined>(options: { readonly config: Config }): Effect.Effect<WithOptionalResponse<ListBankInbox200, Config>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"ListBankInbox401", ListBankInbox401>, R>;
    <Config extends OperationConfig | undefined = undefined>(options: { readonly config?: Config | undefined } | undefined): Effect.Effect<WithOptionalResponse<ListBankInbox200, Config | undefined>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"ListBankInbox401", ListBankInbox401>, R>;
  }
  readonly "dismissBankTransaction": {
    <Config extends OperationConfig | undefined = undefined>(txId: (typeof DismissBankTransactionPathParams.Encoded)["tx_id"], options: { readonly config: Config }): Effect.Effect<WithOptionalResponse<void, Config>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"DismissBankTransaction401", DismissBankTransaction401> | ApiClientError<"DismissBankTransaction404", DismissBankTransaction404>, R>;
    <Config extends OperationConfig | undefined = undefined>(txId: (typeof DismissBankTransactionPathParams.Encoded)["tx_id"], options: { readonly config?: Config | undefined } | undefined): Effect.Effect<WithOptionalResponse<void, Config | undefined>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"DismissBankTransaction401", DismissBankTransaction401> | ApiClientError<"DismissBankTransaction404", DismissBankTransaction404>, R>;
  }
  readonly "promoteBankTransaction": {
    <Config extends OperationConfig | undefined = undefined>(txId: (typeof PromoteBankTransactionPathParams.Encoded)["tx_id"], options: { readonly payload: typeof PromoteBankTransactionRequestJson.Encoded; readonly config: Config }): Effect.Effect<WithOptionalResponse<void, Config>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"PromoteBankTransaction401", PromoteBankTransaction401> | ApiClientError<"PromoteBankTransaction404", PromoteBankTransaction404>, R>;
    <Config extends OperationConfig | undefined = undefined>(txId: (typeof PromoteBankTransactionPathParams.Encoded)["tx_id"], options: { readonly payload: typeof PromoteBankTransactionRequestJson.Encoded; readonly config?: Config | undefined }): Effect.Effect<WithOptionalResponse<void, Config | undefined>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"PromoteBankTransaction401", PromoteBankTransaction401> | ApiClientError<"PromoteBankTransaction404", PromoteBankTransaction404>, R>;
  }
  readonly "listGroups": {
    <Config extends OperationConfig | undefined = undefined>(options: { readonly config: Config }): Effect.Effect<WithOptionalResponse<ListGroups200, Config>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"ListGroups401", ListGroups401>, R>;
    <Config extends OperationConfig | undefined = undefined>(options: { readonly config?: Config | undefined } | undefined): Effect.Effect<WithOptionalResponse<ListGroups200, Config | undefined>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"ListGroups401", ListGroups401>, R>;
  }
  readonly "createGroup": {
    <Config extends OperationConfig | undefined = undefined>(options: { readonly payload: typeof CreateGroupRequestJson.Encoded; readonly config: Config }): Effect.Effect<WithOptionalResponse<CreateGroup201, Config>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"CreateGroup400", CreateGroup400> | ApiClientError<"CreateGroup401", CreateGroup401>, R>;
    <Config extends OperationConfig | undefined = undefined>(options: { readonly payload: typeof CreateGroupRequestJson.Encoded; readonly config?: Config | undefined }): Effect.Effect<WithOptionalResponse<CreateGroup201, Config | undefined>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"CreateGroup400", CreateGroup400> | ApiClientError<"CreateGroup401", CreateGroup401>, R>;
  }
  readonly "createGroupInvite": {
    <Config extends OperationConfig | undefined = undefined>(groupId: (typeof CreateGroupInvitePathParams.Encoded)["group_id"], options: { readonly payload: typeof CreateGroupInviteRequestJson.Encoded; readonly config: Config }): Effect.Effect<WithOptionalResponse<CreateGroupInvite201, Config>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"CreateGroupInvite401", CreateGroupInvite401> | ApiClientError<"CreateGroupInvite403", CreateGroupInvite403> | ApiClientError<"CreateGroupInvite404", CreateGroupInvite404>, R>;
    <Config extends OperationConfig | undefined = undefined>(groupId: (typeof CreateGroupInvitePathParams.Encoded)["group_id"], options: { readonly payload: typeof CreateGroupInviteRequestJson.Encoded; readonly config?: Config | undefined }): Effect.Effect<WithOptionalResponse<CreateGroupInvite201, Config | undefined>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"CreateGroupInvite401", CreateGroupInvite401> | ApiClientError<"CreateGroupInvite403", CreateGroupInvite403> | ApiClientError<"CreateGroupInvite404", CreateGroupInvite404>, R>;
  }
  readonly "addGroupMember": {
    <Config extends OperationConfig | undefined = undefined>(groupId: (typeof AddGroupMemberPathParams.Encoded)["group_id"], options: { readonly payload: typeof AddGroupMemberRequestJson.Encoded; readonly config: Config }): Effect.Effect<WithOptionalResponse<AddGroupMember200, Config>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"AddGroupMember400", AddGroupMember400> | ApiClientError<"AddGroupMember401", AddGroupMember401> | ApiClientError<"AddGroupMember403", AddGroupMember403> | ApiClientError<"AddGroupMember404", AddGroupMember404>, R>;
    <Config extends OperationConfig | undefined = undefined>(groupId: (typeof AddGroupMemberPathParams.Encoded)["group_id"], options: { readonly payload: typeof AddGroupMemberRequestJson.Encoded; readonly config?: Config | undefined }): Effect.Effect<WithOptionalResponse<AddGroupMember200, Config | undefined>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"AddGroupMember400", AddGroupMember400> | ApiClientError<"AddGroupMember401", AddGroupMember401> | ApiClientError<"AddGroupMember403", AddGroupMember403> | ApiClientError<"AddGroupMember404", AddGroupMember404>, R>;
  }
  readonly "syncGroup": {
    <Config extends OperationConfig | undefined = undefined>(groupId: (typeof SyncGroupPathParams.Encoded)["group_id"], options: { readonly payload: typeof SyncGroupRequestJson.Encoded; readonly config: Config }): Effect.Effect<WithOptionalResponse<SyncGroup200, Config>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"SyncGroup400", SyncGroup400> | ApiClientError<"SyncGroup401", SyncGroup401> | ApiClientError<"SyncGroup403", SyncGroup403> | ApiClientError<"SyncGroup404", SyncGroup404>, R>;
    <Config extends OperationConfig | undefined = undefined>(groupId: (typeof SyncGroupPathParams.Encoded)["group_id"], options: { readonly payload: typeof SyncGroupRequestJson.Encoded; readonly config?: Config | undefined }): Effect.Effect<WithOptionalResponse<SyncGroup200, Config | undefined>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"SyncGroup400", SyncGroup400> | ApiClientError<"SyncGroup401", SyncGroup401> | ApiClientError<"SyncGroup403", SyncGroup403> | ApiClientError<"SyncGroup404", SyncGroup404>, R>;
  }
  readonly "joinGroupInvite": {
    <Config extends OperationConfig | undefined = undefined>(code: (typeof JoinGroupInvitePathParams.Encoded)["code"], options: { readonly config: Config }): Effect.Effect<WithOptionalResponse<JoinGroupInvite200, Config>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"JoinGroupInvite400", JoinGroupInvite400> | ApiClientError<"JoinGroupInvite401", JoinGroupInvite401> | ApiClientError<"JoinGroupInvite404", JoinGroupInvite404>, R>;
    <Config extends OperationConfig | undefined = undefined>(code: (typeof JoinGroupInvitePathParams.Encoded)["code"], options: { readonly config?: Config | undefined } | undefined): Effect.Effect<WithOptionalResponse<JoinGroupInvite200, Config | undefined>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"JoinGroupInvite400", JoinGroupInvite400> | ApiClientError<"JoinGroupInvite401", JoinGroupInvite401> | ApiClientError<"JoinGroupInvite404", JoinGroupInvite404>, R>;
  }
  readonly "me": {
    <Config extends OperationConfig | undefined = undefined>(options: { readonly config: Config }): Effect.Effect<WithOptionalResponse<Me200, Config>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"Me401", Me401>, R>;
    <Config extends OperationConfig | undefined = undefined>(options: { readonly config?: Config | undefined } | undefined): Effect.Effect<WithOptionalResponse<Me200, Config | undefined>, E | HttpClientError.HttpClientError | SchemaError | ApiClientError<"Me401", Me401>, R>;
  }
}

export interface ApiClientError<Tag extends string, E> {
  readonly _tag: Tag
  readonly request: HttpClientRequest.HttpClientRequest
  readonly response: HttpClientResponse.HttpClientResponse
  readonly cause: E
}

class ApiClientErrorImpl extends Data.Error<{
  _tag: string
  cause: any
  request: HttpClientRequest.HttpClientRequest
  response: HttpClientResponse.HttpClientResponse
}> {}

export const ApiClientError = <Tag extends string, E>(
  tag: Tag,
  cause: E,
  response: HttpClientResponse.HttpClientResponse,
): ApiClientError<Tag, E> =>
  new ApiClientErrorImpl({
    _tag: tag,
    cause,
    response,
    request: response.request,
  }) as any

