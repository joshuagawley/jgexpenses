import { Context, Data, Effect, Layer, Option, Schema } from "effect";
import { HttpClient, HttpClientRequest, type HttpClient as HttpClientService } from "effect/http";
import initWasm, { WasmGroupClient } from "../wasm/jgexpenses_core_wasm.js";
import {
  type AuthConfig,
  AuthState,
  completeOidcCallbackIfPresent,
  DEV_DEFAULT_USER_ID,
  FALLBACK_DEV_USERS,
  fetchAuthConfig,
  getActiveAuthResolution,
  sendNeonEmailOtp,
  setSavedDevUserId,
  signOutAuth,
  startOidcLogin,
  UserProfile,
  verifyNeonEmailOtp,
} from "./AuthService.ts";

export const BreakdownLine = Schema.Struct({
  otherUserId: Schema.String,
  otherName: Schema.String,
  direction: Schema.Literals(["credit", "debt"]),
  amountMinor: Schema.Number,
});
export type BreakdownLine = typeof BreakdownLine.Type;

export const MemberBalance = Schema.Struct({
  userId: Schema.String,
  name: Schema.String,
  fullName: Schema.String,
  email: Schema.String,
  initials: Schema.String,
  isMe: Schema.Boolean,
  netMinor: Schema.Number,
  breakdown: Schema.Array(BreakdownLine),
});
export type MemberBalance = typeof MemberBalance.Type;

export const ShareSummary = Schema.Struct({
  userId: Schema.String,
  name: Schema.String,
  amountMinor: Schema.Number,
});
export type ShareSummary = typeof ShareSummary.Type;

export const LedgerEntry = Schema.Struct({
  id: Schema.String,
  groupId: Schema.String,
  groupName: Schema.String,
  kind: Schema.Literals(["expense", "settlement"]),
  isoDate: Schema.String,
  title: Schema.String,
  payerId: Schema.String,
  payerName: Schema.String,
  amountMinor: Schema.Number,
  currency: Schema.String,
  baseAmountMinor: Schema.Number,
  fxRate: Schema.NullOr(Schema.String),
  fxIsEstimate: Schema.Boolean,
  impactType: Schema.Literals(["credit", "debt", "settled"]),
  impactMinor: Schema.Number,
  unsynced: Schema.Boolean,
  shares: Schema.Array(ShareSummary),
});
export type LedgerEntry = typeof LedgerEntry.Type;

export const GroupSnapshot = Schema.Struct({
  groupId: Schema.String,
  name: Schema.String,
  baseCurrency: Schema.String,
  pendingCount: Schema.Number,
  lastSeq: Schema.Number,
  yourNetMinor: Schema.Number,
  yourSyncedNetMinor: Schema.Number,
  members: Schema.Array(MemberBalance),
  entries: Schema.Array(LedgerEntry),
});
export type GroupSnapshot = typeof GroupSnapshot.Type;

export const BankTransaction = Schema.Struct({
  id: Schema.String,
  isoDate: Schema.String,
  merchant: Schema.String,
  bank: Schema.String,
  amountMinor: Schema.Number,
});
export type BankTransaction = typeof BankTransaction.Type;

export const WorkspaceSnapshot = Schema.Struct({
  currentUserId: Schema.String,
  currentUser: UserProfile,
  auth: AuthState,
  groups: Schema.Array(GroupSnapshot),
  bankInbox: Schema.Array(BankTransaction),
  totalPendingCount: Schema.Number,
});
export type WorkspaceSnapshot = typeof WorkspaceSnapshot.Type;

export const GroupInviteInfo = Schema.Struct({
  code: Schema.String,
  groupId: Schema.String,
  expiresAt: Schema.String,
});
export type GroupInviteInfo = typeof GroupInviteInfo.Type;

export class ExpenseSyncError extends Data.TaggedError("ExpenseSyncError")<{
  readonly reason: string;
}> {}

const WasmSplitSchema = Schema.Struct({
  user_id: Schema.String,
  amount_minor: Schema.Number,
});

const WasmExpenseSchema = Schema.Struct({
  expense_id: Schema.String,
  description: Schema.String,
  paid_by: Schema.String,
  original_amount: Schema.Struct({
    amount_minor: Schema.Number,
    currency: Schema.String,
  }),
  fx_snapshot: Schema.Struct({
    base_amount_minor: Schema.Number,
    base_currency: Schema.String,
    rate: Schema.String,
    source: Schema.String,
  }),
  splits: Schema.Array(WasmSplitSchema),
  deleted: Schema.Boolean,
  updated_at: Schema.String,
});

const WasmSettlementSchema = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  amount_minor: Schema.Number,
});

const WasmGroupStateFromJson = Schema.fromJsonString(
  Schema.Struct({
    last_seq: Schema.Number,
    expenses: Schema.Record(Schema.String, WasmExpenseSchema),
    settlements: Schema.Record(Schema.String, WasmSettlementSchema),
  }),
);

const WasmDebtSchema = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  amount_minor: Schema.Number,
});

const WasmBalancesFromJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Number));
const WasmDebtsFromJson = Schema.fromJsonString(Schema.Array(WasmDebtSchema));
const WasmPendingIdsFromJson = Schema.fromJsonString(Schema.Array(Schema.String));

const decodeWasmGroupState = Schema.decodeUnknownEffect(WasmGroupStateFromJson);
const decodeWasmBalances = Schema.decodeUnknownEffect(WasmBalancesFromJson);
const decodeWasmDebts = Schema.decodeUnknownEffect(WasmDebtsFromJson);
const decodeWasmPendingIds = Schema.decodeUnknownEffect(WasmPendingIdsFromJson);

const ApiMemberSchema = Schema.Struct({
  user_id: Schema.String,
  display_name: Schema.String,
  email: Schema.String,
});

const ApiGroupSummarySchema = Schema.Struct({
  group_id: Schema.String,
  name: Schema.String,
  base_currency: Schema.String,
  current_seq: Schema.Number,
  members: Schema.Array(ApiMemberSchema),
});

const ListGroupsApiFromJson = Schema.fromJsonString(
  Schema.Struct({
    groups: Schema.Array(ApiGroupSummarySchema),
  }),
);
const GroupSummaryApiFromJson = Schema.fromJsonString(ApiGroupSummarySchema);
const CreateGroupApiFromJson = Schema.fromJsonString(
  Schema.Struct({
    group_id: Schema.String,
    name: Schema.String,
    base_currency: Schema.String,
    members: Schema.Array(ApiMemberSchema),
  }),
);
const CreateInviteApiFromJson = Schema.fromJsonString(
  Schema.Struct({
    code: Schema.String,
    group_id: Schema.String,
    expires_at: Schema.String,
  }),
);
const MeApiFromJson = Schema.fromJsonString(ApiMemberSchema);
const BankInboxApiFromJson = Schema.fromJsonString(
  Schema.Struct({
    transactions: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        iso_date: Schema.String,
        merchant: Schema.String,
        bank: Schema.String,
        amount_minor: Schema.Number,
      }),
    ),
  }),
);

const apiDecoder = <T, I>(schema: Schema.Codec<T, I>) => {
  const decode = Schema.decodeUnknownEffect(schema);
  return (raw: unknown): Effect.Effect<T, ExpenseSyncError> =>
    decode(raw).pipe(Effect.mapError((e) => new ExpenseSyncError({ reason: e.message })));
};

const decodeListGroupsApi = apiDecoder(ListGroupsApiFromJson);
const decodeGroupSummaryApi = apiDecoder(GroupSummaryApiFromJson);
const decodeCreateGroupApi = apiDecoder(CreateGroupApiFromJson);
const decodeCreateInviteApi = apiDecoder(CreateInviteApiFromJson);
const decodeMeApi = apiDecoder(MeApiFromJson);
const decodeBankInboxApi = apiDecoder(BankInboxApiFromJson);

interface MemberProfile {
  readonly userId: string;
  readonly name: string;
  readonly fullName: string;
  readonly email: string;
  readonly initials: string;
  readonly isMe: boolean;
}

interface GroupConfig {
  readonly groupId: string;
  readonly name: string;
  readonly baseCurrency: string;
  readonly serverSeq: number;
  readonly members: readonly MemberProfile[];
}

export const CURRENT_USER_ID = DEV_DEFAULT_USER_ID;
const USER_NICHOLAS = "0193b8a0-0000-7000-8000-000000000020";
const USER_MEGAN = "0193b8a0-0000-7000-8000-000000000030";
const USER_ROWAN = "0193b8a0-0000-7000-8000-000000000040";
const USER_DOM = "0193b8a0-0000-7000-8000-000000000050";
const USER_SPLODGE = "0193b8a0-0000-7000-8000-000000000060";

const GROUP_TWINS_ID = "0193b8a0-0000-7000-8000-000000000001";
const GROUP_MEGAN_ID = "0193b8a0-0000-7000-8000-000000000002";
const GROUP_COAKHEADS_ID = "0193b8a0-0000-7000-8000-000000000003";

const computeInitials = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "??";
  if (parts.length === 1) return (parts[0] ?? "").slice(0, 2).toUpperCase();
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
};

const toMemberProfile = (
  member: { readonly user_id: string; readonly display_name: string; readonly email: string },
  currentUserId: string,
): MemberProfile => {
  const isMe = member.user_id === currentUserId;
  return {
    userId: member.user_id,
    name: isMe ? "You" : member.display_name,
    fullName: member.display_name,
    email: member.email,
    initials: computeInitials(member.display_name),
    isMe,
  };
};

const toGroupConfig = (
  api: {
    readonly group_id: string;
    readonly name: string;
    readonly base_currency: string;
    readonly current_seq?: number;
    readonly members: readonly {
      readonly user_id: string;
      readonly display_name: string;
      readonly email: string;
    }[];
  },
  currentUserId: string,
): GroupConfig => ({
  groupId: api.group_id,
  name: api.name,
  baseCurrency: api.base_currency,
  serverSeq: api.current_seq ?? 0,
  members: api.members.map((m) => toMemberProfile(m, currentUserId)),
});

const DEMO_GROUPS: readonly GroupConfig[] = [
  {
    groupId: GROUP_TWINS_ID,
    name: "Twins",
    baseCurrency: "GBP",
    serverSeq: 0,
    members: [
      {
        userId: CURRENT_USER_ID,
        name: "You",
        fullName: "Joshua Gawley",
        email: "self@joshuagawley.com",
        initials: "JG",
        isMe: true,
      },
      {
        userId: USER_NICHOLAS,
        name: "Nicholas Gawley",
        fullName: "Nicholas Gawley",
        email: "nicholas@example.com",
        initials: "NG",
        isMe: false,
      },
    ],
  },
  {
    groupId: GROUP_MEGAN_ID,
    name: "Megan & Josh",
    baseCurrency: "GBP",
    serverSeq: 0,
    members: [
      {
        userId: CURRENT_USER_ID,
        name: "You",
        fullName: "Joshua Gawley",
        email: "self@joshuagawley.com",
        initials: "JG",
        isMe: true,
      },
      {
        userId: USER_MEGAN,
        name: "Megan S",
        fullName: "Megan S",
        email: "megan@example.com",
        initials: "MS",
        isMe: false,
      },
    ],
  },
  {
    groupId: GROUP_COAKHEADS_ID,
    name: "Coakheads",
    baseCurrency: "GBP",
    serverSeq: 0,
    members: [
      {
        userId: CURRENT_USER_ID,
        name: "You",
        fullName: "Joshua Gawley",
        email: "self@joshuagawley.com",
        initials: "JG",
        isMe: true,
      },
      {
        userId: USER_ROWAN,
        name: "Rowan Browning",
        fullName: "Rowan Browning",
        email: "rowan@example.com",
        initials: "RB",
        isMe: false,
      },
      {
        userId: USER_DOM,
        name: "Dom K",
        fullName: "Dom K",
        email: "dom@example.com",
        initials: "DK",
        isMe: false,
      },
      {
        userId: USER_SPLODGE,
        name: "Splodge",
        fullName: "Splodge",
        email: "splodge@example.com",
        initials: "SP",
        isMe: false,
      },
    ],
  },
];

const INITIAL_BANK_INBOX: readonly BankTransaction[] = [
  {
    id: "0193b8a0-0000-7000-8000-00000000b001",
    isoDate: "2026-12-14T11:30:00Z",
    merchant: "Sainsbury's Local",
    bank: "Monzo",
    amountMinor: 1640,
  },
  {
    id: "0193b8a0-0000-7000-8000-00000000b002",
    isoDate: "2026-12-13T09:15:00Z",
    merchant: "TfL Travel Charge",
    bank: "Monzo",
    amountMinor: 560,
  },
  {
    id: "0193b8a0-0000-7000-8000-00000000b003",
    isoDate: "2026-12-11T19:45:00Z",
    merchant: "Dishoom King's Cross",
    bank: "Monzo",
    amountMinor: 6850,
  },
];

const storageKeysFor = (userId: string) => ({
  groupsList: `jgexpenses:v4:${userId}:groups`,
  groupPrefix: `jgexpenses:v4:${userId}:group:`,
  bankInbox: `jgexpenses:v4:${userId}:bank-inbox`,
  settlementDates: `jgexpenses:v4:${userId}:settlement-dates`,
});

const seedGroupClient = (cfg: GroupConfig): WasmGroupClient => {
  const client = new WasmGroupClient(cfg.groupId, cfg.baseCurrency);
  client.upsert_fx_rate_json(
    JSON.stringify({
      rate_date: "2026-12-12",
      from: "EUR",
      to: "GBP",
      rate: "0.855",
    }),
  );

  const memberIds = JSON.stringify(cfg.members.map((m) => m.userId));
  if (cfg.groupId === GROUP_TWINS_ID) {
    client.record_equal_expense(
      CURRENT_USER_ID,
      CURRENT_USER_ID,
      "Milk",
      BigInt(175),
      "GBP",
      memberIds,
    );
    client.record_equal_expense(
      CURRENT_USER_ID,
      CURRENT_USER_ID,
      "Mum's gift from Sephora",
      BigInt(4000),
      "GBP",
      memberIds,
    );
    client.record_equal_expense(
      CURRENT_USER_ID,
      CURRENT_USER_ID,
      "Eurostar coffee",
      BigInt(1000),
      "EUR",
      memberIds,
    );
    client.record_equal_expense(
      USER_NICHOLAS,
      USER_NICHOLAS,
      "Sainos shop",
      BigInt(3896),
      "GBP",
      memberIds,
    );
  } else if (cfg.groupId === GROUP_MEGAN_ID) {
    client.record_equal_expense(
      CURRENT_USER_ID,
      CURRENT_USER_ID,
      "Flat utilities",
      BigInt(2500),
      "GBP",
      memberIds,
    );
    client.record_equal_expense(
      USER_MEGAN,
      USER_MEGAN,
      "Dishoom dinner",
      BigInt(5400),
      "GBP",
      memberIds,
    );
  } else if (cfg.groupId === GROUP_COAKHEADS_ID) {
    client.record_equal_expense(
      USER_ROWAN,
      USER_ROWAN,
      "Curry night",
      BigInt(8560),
      "GBP",
      memberIds,
    );
    client.record_equal_expense(
      CURRENT_USER_ID,
      CURRENT_USER_ID,
      "Airbnb deposit",
      BigInt(17120),
      "GBP",
      memberIds,
    );
  }
  return client;
};

const shortName = (profile: MemberProfile | undefined): string => {
  if (!profile) return "Member";
  if (profile.isMe) return "You";
  return profile.name.split(" ")[0] ?? profile.name;
};

const extractGroupSnapshot = (
  cfg: GroupConfig,
  client: WasmGroupClient,
  currentUserId: string,
  settlementDates: Readonly<Record<string, string>>,
): Effect.Effect<GroupSnapshot, ExpenseSyncError> =>
  Effect.try({
    try: () => ({
      stateJson: client.effective_state_json(),
      balancesJson: client.net_balances_json(),
      committedJson: client.committed_balances_json(),
      debtsJson: client.simplified_debts_json(),
      pendingIdsJson: client.pending_item_ids_json(),
      pendingCount: client.pending_count(),
    }),
    catch: (e) => new ExpenseSyncError({ reason: String(e) }),
  }).pipe(
    Effect.flatMap((raw) =>
      Effect.all({
        state: decodeWasmGroupState(raw.stateJson),
        balances: decodeWasmBalances(raw.balancesJson),
        committedBalances: decodeWasmBalances(raw.committedJson),
        debts: decodeWasmDebts(raw.debtsJson),
        pendingIds: decodeWasmPendingIds(raw.pendingIdsJson),
      }).pipe(
        Effect.mapError(
          (e) => new ExpenseSyncError({ reason: `Invalid WASM state: ${e.message}` }),
        ),
        Effect.map(({ state, balances, committedBalances, debts, pendingIds }) => {
          const pendingSet = new Set(pendingIds);
          const profileById = new Map(cfg.members.map((m) => [m.userId, m]));

          const members: MemberBalance[] = cfg.members.map((m) => {
            const breakdown: BreakdownLine[] = [];
            for (const d of debts) {
              if (d.to === m.userId) {
                const other = profileById.get(d.from);
                breakdown.push({
                  otherUserId: d.from,
                  otherName: other?.name ?? "Member",
                  direction: "credit",
                  amountMinor: d.amount_minor,
                });
              } else if (d.from === m.userId) {
                const other = profileById.get(d.to);
                breakdown.push({
                  otherUserId: d.to,
                  otherName: other?.name ?? "Member",
                  direction: "debt",
                  amountMinor: d.amount_minor,
                });
              }
            }
            return {
              ...m,
              netMinor: balances[m.userId] ?? 0,
              breakdown,
            };
          });

          const expenseEntries: LedgerEntry[] = Object.values(state.expenses)
            .filter((e) => !e.deleted)
            .map((e) => {
              const payerProfile = profileById.get(e.paid_by);
              const myShare = e.splits.find((s) => s.user_id === currentUserId)?.amount_minor ?? 0;
              const yourNet =
                e.paid_by === currentUserId ? e.fx_snapshot.base_amount_minor - myShare : -myShare;
              const impactType = yourNet >= 0 ? "credit" : "debt";
              return {
                id: e.expense_id,
                groupId: cfg.groupId,
                groupName: cfg.name,
                kind: "expense" as const,
                isoDate: e.updated_at,
                title: e.description,
                payerId: e.paid_by,
                payerName: shortName(payerProfile),
                amountMinor: e.original_amount.amount_minor,
                currency: e.original_amount.currency,
                baseAmountMinor: e.fx_snapshot.base_amount_minor,
                fxRate:
                  e.original_amount.currency !== e.fx_snapshot.base_currency
                    ? `1 ${e.original_amount.currency} = £${e.fx_snapshot.rate}`
                    : null,
                fxIsEstimate:
                  e.original_amount.currency !== e.fx_snapshot.base_currency &&
                  e.fx_snapshot.source === "cached_estimate",
                impactType,
                impactMinor: Math.abs(yourNet),
                unsynced: pendingSet.has(e.expense_id),
                shares: e.splits.map((s) => ({
                  userId: s.user_id,
                  name: profileById.get(s.user_id)?.name ?? "Member",
                  amountMinor: s.amount_minor,
                })),
              };
            });

          const settlementEntries: LedgerEntry[] = Object.entries(state.settlements).map(
            ([settlementId, s]) => {
              const fromProfile = profileById.get(s.from);
              const toProfile = profileById.get(s.to);
              const fromLabel = shortName(fromProfile);
              const toLabel = toProfile?.isMe ? "you" : shortName(toProfile);
              return {
                id: settlementId,
                groupId: cfg.groupId,
                groupName: cfg.name,
                kind: "settlement" as const,
                isoDate: settlementDates[settlementId] ?? new Date().toISOString(),
                title: `${fromLabel} paid ${toLabel}`,
                payerId: s.from,
                payerName: fromLabel,
                amountMinor: s.amount_minor,
                currency: cfg.baseCurrency,
                baseAmountMinor: s.amount_minor,
                fxRate: null,
                fxIsEstimate: false,
                impactType: "settled" as const,
                impactMinor: s.amount_minor,
                unsynced: pendingSet.has(settlementId),
                shares: [],
              };
            },
          );

          const entries = [...expenseEntries, ...settlementEntries].sort((a, b) =>
            b.isoDate.localeCompare(a.isoDate),
          );

          return {
            groupId: cfg.groupId,
            name: cfg.name,
            baseCurrency: cfg.baseCurrency,
            pendingCount: raw.pendingCount,
            lastSeq: state.last_seq,
            yourNetMinor: balances[currentUserId] ?? 0,
            yourSyncedNetMinor: committedBalances[currentUserId] ?? 0,
            members,
            entries,
          };
        }),
      ),
    ),
  );

const executeApiText = (
  http: HttpClientService.HttpClient,
  req: HttpClientRequest.HttpClientRequest,
): Effect.Effect<string, ExpenseSyncError> =>
  http.execute(req).pipe(
    Effect.mapError((e) => new ExpenseSyncError({ reason: e.message })),
    Effect.flatMap((res) =>
      res.text.pipe(
        Effect.mapError((e) => new ExpenseSyncError({ reason: String(e) })),
        Effect.flatMap((bodyText) => {
          if (res.status >= 200 && res.status < 300) {
            return Effect.succeed(bodyText);
          }
          try {
            const parsed = JSON.parse(bodyText) as { error?: string };
            if (typeof parsed.error === "string" && parsed.error.length > 0) {
              return Effect.fail(new ExpenseSyncError({ reason: parsed.error }));
            }
          } catch {
            // non-JSON error body
          }
          return Effect.fail(
            new ExpenseSyncError({ reason: `Request failed with HTTP ${res.status}` }),
          );
        }),
      ),
    ),
  );

const withHeaders = (
  req: HttpClientRequest.HttpClientRequest,
  headers: Readonly<Record<string, string>>,
): HttpClientRequest.HttpClientRequest => {
  let next = req;
  for (const [k, v] of Object.entries(headers)) {
    next = HttpClientRequest.setHeader(next, k, v);
  }
  return next;
};

export class ExpenseSync extends Context.Service<
  ExpenseSync,
  {
    readonly loadWorkspace: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    recordExpense(input: {
      readonly groupId: string;
      readonly paidBy: string;
      readonly description: string;
      readonly amountMinor: number;
      readonly currency: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    recordSettlement(input: {
      readonly groupId: string;
      readonly fromUserId: string;
      readonly toUserId: string;
      readonly amountMinor: number;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    splitBankTransaction(input: {
      readonly bankId: string;
      readonly groupId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    dismissBankTransaction(input: {
      readonly bankId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    syncGroup(input: {
      readonly groupId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    readonly syncAllGroups: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    createGroup(input: {
      readonly name: string;
      readonly baseCurrency: string;
    }): Effect.Effect<
      { readonly workspace: WorkspaceSnapshot; readonly groupId: string },
      ExpenseSyncError
    >;
    createInvite(input: {
      readonly groupId: string;
    }): Effect.Effect<GroupInviteInfo, ExpenseSyncError>;
    addMemberByEmail(input: {
      readonly groupId: string;
      readonly email: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    joinByInvite(input: {
      readonly code: string;
    }): Effect.Effect<
      { readonly workspace: WorkspaceSnapshot; readonly groupId: string },
      ExpenseSyncError
    >;
    switchDevUser(input: {
      readonly userId: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    startSignIn(input: { readonly returnHash: string }): Effect.Effect<void, ExpenseSyncError>;
    sendEmailOtp(input: { readonly email: string }): Effect.Effect<void, ExpenseSyncError>;
    verifyEmailOtp(input: {
      readonly email: string;
      readonly otp: string;
    }): Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
    readonly signOut: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError>;
  }
>()("app/ExpenseSync") {
  static readonly layerWasm = Layer.effect(
    ExpenseSync,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;
      const clients = new Map<string, WasmGroupClient>();
      let wasmReady = false;
      let initialized = false;
      let cachedAuthConfig: AuthConfig = {
        oidcEnabled: false,
        neonAuthUrl: null,
        oidcIssuer: null,
        oidcClientId: null,
        allowDevAuth: true,
        devUsers: FALLBACK_DEV_USERS,
      };
      let authMode: "oidc" | "dev" | "unauthenticated" = "dev";
      let authHeaders: Record<string, string> = { "x-dev-user-id": DEV_DEFAULT_USER_ID };
      let currentUser: UserProfile = {
        userId: DEV_DEFAULT_USER_ID,
        displayName: "Joshua Gawley",
        email: "self@joshuagawley.com",
      };
      let activeGroups: GroupConfig[] = [];
      let bankInbox: BankTransaction[] = [];
      let settlementDates: Record<string, string> = {};

      const ensureWasmReady = Effect.tryPromise({
        try: async () => {
          if (!wasmReady) {
            await initWasm();
            wasmReady = true;
          }
        },
        catch: (e) => new ExpenseSyncError({ reason: `WASM init failed: ${String(e)}` }),
      });

      const persistGroupList = (userId: string) => {
        if (typeof globalThis.window === "undefined") return;
        const keys = storageKeysFor(userId);
        globalThis.window.localStorage?.setItem(keys.groupsList, JSON.stringify(activeGroups));
      };

      const persistGroupClient = (userId: string, groupId: string) => {
        if (typeof globalThis.window === "undefined") return;
        const client = clients.get(groupId);
        if (client) {
          const keys = storageKeysFor(userId);
          globalThis.window.localStorage?.setItem(
            `${keys.groupPrefix}${groupId}`,
            client.to_snapshot_json(),
          );
        }
      };

      const persistBankInbox = (userId: string) => {
        if (typeof globalThis.window === "undefined") return;
        const keys = storageKeysFor(userId);
        globalThis.window.localStorage?.setItem(keys.bankInbox, JSON.stringify(bankInbox));
      };

      const persistSettlementDates = (userId: string) => {
        if (typeof globalThis.window === "undefined") return;
        const keys = storageKeysFor(userId);
        globalThis.window.localStorage?.setItem(
          keys.settlementDates,
          JSON.stringify(settlementDates),
        );
      };

      const hydrateLocalForUser = (userId: string, serverGroups: readonly GroupConfig[] | null) => {
        const keys = storageKeysFor(userId);
        const rawDates =
          typeof globalThis.window !== "undefined"
            ? globalThis.window.localStorage?.getItem(keys.settlementDates)
            : null;
        if (rawDates) {
          try {
            settlementDates = JSON.parse(rawDates) as Record<string, string>;
          } catch {
            settlementDates = {};
          }
        } else {
          settlementDates = {};
        }

        const rawInbox =
          typeof globalThis.window !== "undefined"
            ? globalThis.window.localStorage?.getItem(keys.bankInbox)
            : null;
        if (rawInbox) {
          try {
            bankInbox = JSON.parse(rawInbox) as BankTransaction[];
          } catch {
            bankInbox = userId === DEV_DEFAULT_USER_ID ? [...INITIAL_BANK_INBOX] : [];
          }
        } else {
          bankInbox = userId === DEV_DEFAULT_USER_ID ? [...INITIAL_BANK_INBOX] : [];
        }

        if (serverGroups !== null) {
          activeGroups = [...serverGroups];
          persistGroupList(userId);
        } else {
          const savedList =
            typeof globalThis.window !== "undefined"
              ? globalThis.window.localStorage?.getItem(keys.groupsList)
              : null;
          if (savedList) {
            try {
              activeGroups = JSON.parse(savedList) as GroupConfig[];
            } catch {
              activeGroups = userId === DEV_DEFAULT_USER_ID ? [...DEMO_GROUPS] : [];
            }
          } else {
            activeGroups = userId === DEV_DEFAULT_USER_ID ? [...DEMO_GROUPS] : [];
          }
        }

        for (const cfg of activeGroups) {
          if (clients.has(cfg.groupId)) continue;
          const savedClient =
            typeof globalThis.window !== "undefined"
              ? globalThis.window.localStorage?.getItem(`${keys.groupPrefix}${cfg.groupId}`)
              : null;
          if (savedClient) {
            clients.set(cfg.groupId, WasmGroupClient.from_snapshot_json(savedClient));
          } else if (serverGroups === null && userId === DEV_DEFAULT_USER_ID) {
            const seeded = seedGroupClient(cfg);
            clients.set(cfg.groupId, seeded);
            persistGroupClient(userId, cfg.groupId);
          } else {
            const fresh = new WasmGroupClient(cfg.groupId, cfg.baseCurrency);
            clients.set(cfg.groupId, fresh);
            persistGroupClient(userId, cfg.groupId);
          }
        }
      };

      const ensureFreshAuthHeaders: Effect.Effect<Readonly<Record<string, string>>> =
        Effect.promise(() => getActiveAuthResolution(cachedAuthConfig)).pipe(
          Effect.map((resolved) => {
            authMode = resolved.mode;
            authHeaders = resolved.mode === "unauthenticated" ? {} : resolved.headers;
            return authHeaders;
          }),
        );

      const syncOneGroup = (groupId: string): Effect.Effect<void, ExpenseSyncError> =>
        Effect.try({
          try: () => {
            const client = clients.get(groupId);
            if (!client) throw new Error(`Unknown group ${groupId}`);
            return { client, reqBody: client.build_sync_request_json() };
          },
          catch: (e) => new ExpenseSyncError({ reason: String(e) }),
        }).pipe(
          Effect.flatMap(({ client, reqBody }) =>
            ensureFreshAuthHeaders.pipe(
              Effect.flatMap((headers) =>
                executeApiText(
                  http,
                  withHeaders(
                    HttpClientRequest.post(`/v1/groups/${groupId}/sync`).pipe(
                      HttpClientRequest.bodyText(reqBody, "application/json"),
                    ),
                    headers,
                  ),
                ),
              ),
              Effect.flatMap((respText) =>
                Effect.try({
                  try: () => {
                    client.apply_sync_response_json(respText);
                    persistGroupClient(currentUser.userId, groupId);
                  },
                  catch: (e) => new ExpenseSyncError({ reason: String(e) }),
                }),
              ),
            ),
          ),
        );

      const refreshBankInboxFromServer = ensureFreshAuthHeaders.pipe(
        Effect.flatMap((headers) =>
          executeApiText(http, withHeaders(HttpClientRequest.get("/v1/bank-inbox"), headers)),
        ),
        Effect.flatMap(decodeBankInboxApi),
        Effect.tap((payload) =>
          Effect.sync(() => {
            bankInbox = payload.transactions.map((t) => ({
              id: t.id,
              isoDate: t.iso_date,
              merchant: t.merchant,
              bank: t.bank,
              amountMinor: t.amount_minor,
            }));
            persistBankInbox(currentUser.userId);
          }),
        ),
        Effect.ignore,
      );

      const fetchServerGroups = ensureFreshAuthHeaders.pipe(
        Effect.flatMap((headers) =>
          executeApiText(http, withHeaders(HttpClientRequest.get("/v1/groups"), headers)),
        ),
        Effect.flatMap(decodeListGroupsApi),
        Effect.map((payload) => payload.groups.map((g) => toGroupConfig(g, currentUser.userId))),
      );

      const bootstrapWorkspace = Effect.gen(function* () {
        yield* ensureWasmReady;
        cachedAuthConfig = yield* fetchAuthConfig(http);

        yield* Effect.tryPromise({
          try: () => completeOidcCallbackIfPresent(cachedAuthConfig),
          catch: (e) => new ExpenseSyncError({ reason: String(e) }),
        });

        const resolved = yield* Effect.promise(() => getActiveAuthResolution(cachedAuthConfig));
        authMode = resolved.mode;

        if (resolved.mode === "unauthenticated") {
          authHeaders = {};
          activeGroups = [];
          bankInbox = [];
          clients.clear();
          initialized = true;
          return;
        }

        authHeaders = resolved.headers;
        const meOpt = yield* executeApiText(
          http,
          withHeaders(HttpClientRequest.get("/v1/me"), authHeaders),
        ).pipe(
          Effect.flatMap(decodeMeApi),
          Effect.map(
            (u): UserProfile => ({
              userId: u.user_id,
              displayName: u.display_name,
              email: u.email,
            }),
          ),
          Effect.option,
        );

        if (Option.isSome(meOpt)) {
          currentUser = meOpt.value;
        } else if (resolved.mode === "dev") {
          currentUser = cachedAuthConfig.devUsers.find((u) => u.userId === resolved.devUserId) ??
            FALLBACK_DEV_USERS[0] ?? {
              userId: resolved.devUserId,
              displayName: "Dev User",
              email: "dev@local.jgexpenses",
            };
        }

        const serverGroupsOpt = yield* fetchServerGroups.pipe(Effect.option);
        const serverGroups = Option.isSome(serverGroupsOpt) ? serverGroupsOpt.value : null;

        hydrateLocalForUser(currentUser.userId, serverGroups);

        if (serverGroups !== null) {
          for (const cfg of activeGroups) {
            const client = clients.get(cfg.groupId);
            if (client && cfg.serverSeq > 0) {
              const rawState = JSON.parse(client.effective_state_json()) as { last_seq?: number };
              if ((rawState.last_seq ?? 0) < cfg.serverSeq) {
                yield* syncOneGroup(cfg.groupId).pipe(Effect.ignore);
              }
            }
          }
          yield* refreshBankInboxFromServer;
        }

        initialized = true;
      });

      const ensureInitialized = Effect.suspend(() =>
        initialized ? ensureWasmReady : bootstrapWorkspace,
      );

      const buildSnapshotOnly: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError> = Effect.gen(
        function* () {
          const groups = yield* Effect.all(
            activeGroups.map((cfg) => {
              const client = clients.get(cfg.groupId);
              if (!client) {
                return Effect.fail(
                  new ExpenseSyncError({ reason: `Missing group ${cfg.groupId}` }),
                );
              }
              return extractGroupSnapshot(cfg, client, currentUser.userId, settlementDates);
            }),
          );
          return {
            currentUserId: currentUser.userId,
            currentUser,
            auth: {
              mode: authMode,
              oidcEnabled: cachedAuthConfig.oidcEnabled,
              neonAuthEnabled: Boolean(cachedAuthConfig.neonAuthUrl),
              allowDevAuth: cachedAuthConfig.allowDevAuth,
              devUsers: [...cachedAuthConfig.devUsers],
            },
            groups,
            bankInbox: [...bankInbox],
            totalPendingCount: groups.reduce((acc, g) => acc + g.pendingCount, 0),
          };
        },
      );

      const loadWorkspace = bootstrapWorkspace.pipe(Effect.flatMap(() => buildSnapshotOnly));

      const recordExpense = (input: {
        readonly groupId: string;
        readonly paidBy: string;
        readonly description: string;
        readonly amountMinor: number;
        readonly currency: string;
      }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() =>
            Effect.try({
              try: () => {
                const cfg = activeGroups.find((g) => g.groupId === input.groupId);
                const client = clients.get(input.groupId);
                if (!cfg || !client) throw new Error(`Unknown group ${input.groupId}`);
                client.record_equal_expense(
                  currentUser.userId,
                  input.paidBy,
                  input.description,
                  BigInt(input.amountMinor),
                  input.currency,
                  JSON.stringify(cfg.members.map((m) => m.userId)),
                );
                persistGroupClient(currentUser.userId, input.groupId);
              },
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
          Effect.flatMap(() => buildSnapshotOnly),
        );

      const recordSettlement = (input: {
        readonly groupId: string;
        readonly fromUserId: string;
        readonly toUserId: string;
        readonly amountMinor: number;
      }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() =>
            Effect.try({
              try: () => {
                const client = clients.get(input.groupId);
                if (!client) throw new Error(`Unknown group ${input.groupId}`);
                const evJson = client.record_settlement(
                  currentUser.userId,
                  input.fromUserId,
                  input.toUserId,
                  BigInt(input.amountMinor),
                );
                const parsed = JSON.parse(evJson) as {
                  created_at?: string;
                  kind?: { settlement_id?: string };
                };
                if (parsed.kind?.settlement_id && parsed.created_at) {
                  settlementDates[parsed.kind.settlement_id] = parsed.created_at;
                  persistSettlementDates(currentUser.userId);
                }
                persistGroupClient(currentUser.userId, input.groupId);
              },
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
          Effect.flatMap(() => buildSnapshotOnly),
        );

      const splitBankTransaction = (input: { readonly bankId: string; readonly groupId: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() =>
            Effect.try({
              try: () => {
                const idx = bankInbox.findIndex((b) => b.id === input.bankId);
                if (idx === -1) throw new Error("Bank transaction not found");
                const [item] = bankInbox.splice(idx, 1);
                if (!item) throw new Error("Bank transaction not found");
                const cfg = activeGroups.find((g) => g.groupId === input.groupId);
                const client = clients.get(input.groupId);
                if (!cfg || !client) throw new Error(`Unknown group ${input.groupId}`);
                const evJson = client.record_equal_expense(
                  currentUser.userId,
                  currentUser.userId,
                  item.merchant,
                  BigInt(item.amountMinor),
                  "GBP",
                  JSON.stringify(cfg.members.map((m) => m.userId)),
                );
                persistGroupClient(currentUser.userId, input.groupId);
                persistBankInbox(currentUser.userId);
                const parsed = JSON.parse(evJson) as { kind?: { expense_id?: string } };
                return parsed.kind?.expense_id ?? null;
              },
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
          Effect.flatMap((expenseId) =>
            expenseId
              ? executeApiText(
                  http,
                  withHeaders(
                    HttpClientRequest.post(`/v1/bank-inbox/${input.bankId}/promote`).pipe(
                      HttpClientRequest.bodyText(
                        JSON.stringify({ expense_id: expenseId }),
                        "application/json",
                      ),
                    ),
                    authHeaders,
                  ),
                ).pipe(Effect.ignore)
              : Effect.void,
          ),
          Effect.flatMap(() => buildSnapshotOnly),
        );

      const dismissBankTransaction = (input: { readonly bankId: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() =>
            Effect.try({
              try: () => {
                bankInbox = bankInbox.filter((b) => b.id !== input.bankId);
                persistBankInbox(currentUser.userId);
              },
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
          Effect.flatMap(() =>
            executeApiText(
              http,
              withHeaders(
                HttpClientRequest.post(`/v1/bank-inbox/${input.bankId}/dismiss`),
                authHeaders,
              ),
            ).pipe(Effect.ignore),
          ),
          Effect.flatMap(() => buildSnapshotOnly),
        );

      const syncGroup = (input: { readonly groupId: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() => syncOneGroup(input.groupId)),
          Effect.flatMap(() => buildSnapshotOnly),
        );

      const syncAllGroups = ensureInitialized.pipe(
        Effect.flatMap(() =>
          Effect.forEach(activeGroups, (cfg) => syncOneGroup(cfg.groupId), { discard: true }),
        ),
        Effect.flatMap(() => fetchServerGroups.pipe(Effect.option)),
        Effect.tap((res) =>
          Effect.sync(() => {
            if (Option.isSome(res)) {
              activeGroups = [...res.value];
              persistGroupList(currentUser.userId);
            }
          }),
        ),
        Effect.flatMap(() => refreshBankInboxFromServer),
        Effect.flatMap(() => buildSnapshotOnly),
      );

      const upsertGroupLocally = (cfg: GroupConfig) => {
        const idx = activeGroups.findIndex((g) => g.groupId === cfg.groupId);
        if (idx >= 0) {
          activeGroups[idx] = cfg;
        } else {
          activeGroups.push(cfg);
        }
        if (!clients.has(cfg.groupId)) {
          clients.set(cfg.groupId, new WasmGroupClient(cfg.groupId, cfg.baseCurrency));
        }
        persistGroupList(currentUser.userId);
        persistGroupClient(currentUser.userId, cfg.groupId);
      };

      const createGroup = (input: { readonly name: string; readonly baseCurrency: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() => ensureFreshAuthHeaders),
          Effect.flatMap((headers) =>
            executeApiText(
              http,
              withHeaders(
                HttpClientRequest.post("/v1/groups").pipe(
                  HttpClientRequest.bodyText(
                    JSON.stringify({
                      name: input.name,
                      base_currency: input.baseCurrency,
                    }),
                    "application/json",
                  ),
                ),
                headers,
              ),
            ),
          ),
          Effect.flatMap(decodeCreateGroupApi),
          Effect.flatMap((created) =>
            Effect.sync(() => {
              const cfg = toGroupConfig(created, currentUser.userId);
              upsertGroupLocally(cfg);
              return cfg.groupId;
            }),
          ),
          Effect.flatMap((groupId) =>
            buildSnapshotOnly.pipe(Effect.map((workspace) => ({ workspace, groupId }))),
          ),
        );

      const createInvite = (input: { readonly groupId: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() => ensureFreshAuthHeaders),
          Effect.flatMap((headers) =>
            executeApiText(
              http,
              withHeaders(
                HttpClientRequest.post(`/v1/groups/${input.groupId}/invites`).pipe(
                  HttpClientRequest.bodyText(
                    JSON.stringify({ expires_in_hours: 168 }),
                    "application/json",
                  ),
                ),
                headers,
              ),
            ),
          ),
          Effect.flatMap(decodeCreateInviteApi),
          Effect.map(
            (inv): GroupInviteInfo => ({
              code: inv.code,
              groupId: inv.group_id,
              expiresAt: inv.expires_at,
            }),
          ),
        );

      const addMemberByEmail = (input: { readonly groupId: string; readonly email: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() => ensureFreshAuthHeaders),
          Effect.flatMap((headers) =>
            executeApiText(
              http,
              withHeaders(
                HttpClientRequest.post(`/v1/groups/${input.groupId}/members`).pipe(
                  HttpClientRequest.bodyText(
                    JSON.stringify({ email: input.email }),
                    "application/json",
                  ),
                ),
                headers,
              ),
            ),
          ),
          Effect.flatMap(decodeGroupSummaryApi),
          Effect.tap((updated) =>
            Effect.sync(() => {
              upsertGroupLocally(toGroupConfig(updated, currentUser.userId));
            }),
          ),
          Effect.flatMap(() => buildSnapshotOnly),
        );

      const joinByInvite = (input: { readonly code: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() => ensureFreshAuthHeaders),
          Effect.flatMap((headers) =>
            executeApiText(
              http,
              withHeaders(
                HttpClientRequest.post(`/v1/invites/${encodeURIComponent(input.code)}/join`),
                headers,
              ),
            ),
          ),
          Effect.flatMap(decodeGroupSummaryApi),
          Effect.flatMap((joined) => {
            const cfg = toGroupConfig(joined, currentUser.userId);
            upsertGroupLocally(cfg);
            return syncOneGroup(cfg.groupId).pipe(
              Effect.ignore,
              Effect.map(() => cfg.groupId),
            );
          }),
          Effect.flatMap((groupId) =>
            buildSnapshotOnly.pipe(Effect.map((workspace) => ({ workspace, groupId }))),
          ),
        );

      const switchDevUser = (input: { readonly userId: string }) =>
        Effect.sync(() => {
          setSavedDevUserId(input.userId);
          clients.clear();
          activeGroups = [];
          bankInbox = [];
          settlementDates = {};
          initialized = false;
        }).pipe(Effect.flatMap(() => loadWorkspace));

      const startSignIn = (input: { readonly returnHash: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() =>
            Effect.tryPromise({
              try: () => startOidcLogin(cachedAuthConfig, input.returnHash),
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
        );

      const sendEmailOtp = (input: { readonly email: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() =>
            Effect.tryPromise({
              try: () => sendNeonEmailOtp(cachedAuthConfig, input.email),
              catch: (e) =>
                new ExpenseSyncError({
                  reason: e instanceof Error ? e.message : String(e),
                }),
            }),
          ),
        );

      const verifyEmailOtp = (input: { readonly email: string; readonly otp: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() =>
            Effect.tryPromise({
              try: () => verifyNeonEmailOtp(cachedAuthConfig, input.email, input.otp),
              catch: (e) =>
                new ExpenseSyncError({
                  reason: e instanceof Error ? e.message : String(e),
                }),
            }),
          ),
          Effect.tap(() =>
            Effect.sync(() => {
              clients.clear();
              activeGroups = [];
              bankInbox = [];
              settlementDates = {};
              initialized = false;
            }),
          ),
          Effect.flatMap(() => loadWorkspace),
        );

      const signOut = Effect.promise(() => signOutAuth(cachedAuthConfig)).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            clients.clear();
            activeGroups = [];
            bankInbox = [];
            settlementDates = {};
            initialized = false;
          }),
        ),
        Effect.flatMap(() => loadWorkspace),
      );

      return ExpenseSync.of({
        loadWorkspace,
        recordExpense,
        recordSettlement,
        splitBankTransaction,
        dismissBankTransaction,
        syncGroup,
        syncAllGroups,
        createGroup,
        createInvite,
        addMemberByEmail,
        joinByInvite,
        switchDevUser,
        startSignIn,
        sendEmailOtp,
        verifyEmailOtp,
        signOut,
      });
    }),
  );
}
