import { Context, Data, Effect, Layer, Option, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { make as makeApiClient, type SyncRequest } from "../api/generated.ts";
import initWasm, { WasmGroupClient } from "../wasm/jgexpenses_core_wasm.js";
import {
  type AuthConfig,
  AuthState,
  DEV_DEFAULT_USER_ID,
  FALLBACK_DEV_USERS,
  fetchAuthConfig,
  getActiveAuthResolution,
  sendNeonEmailOtp,
  setSavedDevUserId,
  signOutAuth,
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

const MemberProfileSchema = Schema.Struct({
  userId: Schema.String,
  name: Schema.String,
  fullName: Schema.String,
  email: Schema.String,
  initials: Schema.String,
  isMe: Schema.Boolean,
});
type MemberProfile = typeof MemberProfileSchema.Type;

const GroupConfigSchema = Schema.Struct({
  groupId: Schema.String,
  name: Schema.String,
  baseCurrency: Schema.String,
  serverSeq: Schema.Number,
  members: Schema.Array(MemberProfileSchema),
});
type GroupConfig = typeof GroupConfigSchema.Type;

const GroupListSchema = Schema.Array(GroupConfigSchema);
const BankInboxSchema = Schema.Array(BankTransaction);
const SettlementDatesSchema = Schema.Record(Schema.String, Schema.String);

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

const toSyncError = (err: unknown): ExpenseSyncError => {
  if (err && typeof err === "object" && "cause" in err) {
    const cause = (err as { cause?: unknown }).cause;
    if (cause && typeof cause === "object" && "error" in cause) {
      const apiError = (cause as { error?: unknown }).error;
      if (typeof apiError === "string" && apiError.length > 0) {
        return new ExpenseSyncError({ reason: apiError });
      }
    }
  }
  return new ExpenseSyncError({ reason: err instanceof Error ? err.message : String(err) });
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
      const kv = yield* KeyValueStore.KeyValueStore;
      const groupListStore = KeyValueStore.toSchemaStore(kv, GroupListSchema);
      const bankInboxStore = KeyValueStore.toSchemaStore(kv, BankInboxSchema);
      const settlementDatesStore = KeyValueStore.toSchemaStore(kv, SettlementDatesSchema);
      const provideKv = <A, E>(
        eff: Effect.Effect<A, E, KeyValueStore.KeyValueStore>,
      ): Effect.Effect<A, E> => Effect.provideService(eff, KeyValueStore.KeyValueStore, kv);
      const clients = new Map<string, WasmGroupClient>();
      let wasmReady = false;
      let initialized = false;
      let cachedAuthConfig: AuthConfig = {
        oidcEnabled: false,
        neonAuthUrl: null,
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

      const persistGroupList = (userId: string): Effect.Effect<void> =>
        groupListStore.set(storageKeysFor(userId).groupsList, activeGroups).pipe(Effect.ignore);

      const persistGroupClient = (userId: string, groupId: string): Effect.Effect<void> => {
        const client = clients.get(groupId);
        if (!client) return Effect.void;
        return Effect.try({
          try: () => client.to_snapshot_json(),
          catch: () => undefined,
        }).pipe(
          Effect.flatMap((json) => kv.set(`${storageKeysFor(userId).groupPrefix}${groupId}`, json)),
          Effect.ignore,
        );
      };

      const persistBankInbox = (userId: string): Effect.Effect<void> =>
        bankInboxStore.set(storageKeysFor(userId).bankInbox, bankInbox).pipe(Effect.ignore);

      const persistSettlementDates = (userId: string): Effect.Effect<void> =>
        settlementDatesStore
          .set(storageKeysFor(userId).settlementDates, settlementDates)
          .pipe(Effect.ignore);

      const hydrateLocalForUser = (
        userId: string,
        serverGroups: readonly GroupConfig[] | null,
      ): Effect.Effect<void> =>
        Effect.gen(function* () {
          const keys = storageKeysFor(userId);
          const datesOpt = yield* settlementDatesStore
            .get(keys.settlementDates)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          settlementDates = Option.isSome(datesOpt) ? { ...datesOpt.value } : {};

          const inboxOpt = yield* bankInboxStore
            .get(keys.bankInbox)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          bankInbox = Option.isSome(inboxOpt)
            ? [...inboxOpt.value]
            : userId === DEV_DEFAULT_USER_ID
              ? [...INITIAL_BANK_INBOX]
              : [];

          if (serverGroups !== null) {
            activeGroups = [...serverGroups];
            yield* persistGroupList(userId);
          } else {
            const listOpt = yield* groupListStore
              .get(keys.groupsList)
              .pipe(Effect.orElseSucceed(() => Option.none()));
            activeGroups = Option.isSome(listOpt)
              ? [...listOpt.value]
              : userId === DEV_DEFAULT_USER_ID
                ? [...DEMO_GROUPS]
                : [];
          }

          for (const cfg of activeGroups) {
            if (clients.has(cfg.groupId)) continue;
            const savedClient = yield* kv
              .get(`${keys.groupPrefix}${cfg.groupId}`)
              .pipe(Effect.orElseSucceed(() => undefined));
            let restored: WasmGroupClient | null = null;
            if (savedClient) {
              try {
                restored = WasmGroupClient.from_snapshot_json(savedClient);
              } catch {
                restored = null;
              }
            }
            if (restored) {
              clients.set(cfg.groupId, restored);
            } else if (serverGroups === null && userId === DEV_DEFAULT_USER_ID) {
              const seeded = seedGroupClient(cfg);
              clients.set(cfg.groupId, seeded);
              yield* persistGroupClient(userId, cfg.groupId);
            } else {
              const fresh = new WasmGroupClient(cfg.groupId, cfg.baseCurrency);
              clients.set(cfg.groupId, fresh);
              yield* persistGroupClient(userId, cfg.groupId);
            }
          }
        });

      const ensureFreshAuthHeaders: Effect.Effect<Readonly<Record<string, string>>> = provideKv(
        getActiveAuthResolution(cachedAuthConfig),
      ).pipe(
        Effect.map((resolved) => {
          authMode = resolved.mode;
          authHeaders = resolved.mode === "unauthenticated" ? {} : resolved.headers;
          return authHeaders;
        }),
      );

      const apiWithHeaders = (headers: Readonly<Record<string, string>>) =>
        makeApiClient(
          HttpClient.mapRequest(http, (req) => HttpClientRequest.setHeaders(req, headers)),
        );

      const authedApi = makeApiClient(http, {
        transformClient: (client) =>
          ensureFreshAuthHeaders.pipe(
            Effect.map((headers) =>
              HttpClient.mapRequest(client, (req) => HttpClientRequest.setHeaders(req, headers)),
            ),
          ),
      });

      const syncOneGroup = (groupId: string): Effect.Effect<void, ExpenseSyncError> =>
        Effect.try({
          try: () => {
            const client = clients.get(groupId);
            if (!client) throw new Error(`Unknown group ${groupId}`);
            return {
              client,
              payload: JSON.parse(client.build_sync_request_json()) as SyncRequest,
            };
          },
          catch: (e) => new ExpenseSyncError({ reason: String(e) }),
        }).pipe(
          Effect.flatMap(({ client, payload }) =>
            authedApi.syncGroup(groupId, { payload }).pipe(
              Effect.mapError(toSyncError),
              Effect.flatMap((resp) =>
                Effect.try({
                  try: () => {
                    client.apply_sync_response_json(JSON.stringify(resp));
                  },
                  catch: (e) => new ExpenseSyncError({ reason: String(e) }),
                }).pipe(Effect.tap(() => persistGroupClient(currentUser.userId, groupId))),
              ),
            ),
          ),
        );

      const refreshBankInboxFromServer = authedApi.listBankInbox(undefined).pipe(
        Effect.mapError(toSyncError),
        Effect.flatMap((payload) => {
          bankInbox = payload.transactions.map((t) => ({
            id: t.id,
            isoDate: t.iso_date,
            merchant: t.merchant,
            bank: t.bank,
            amountMinor: t.amount_minor,
          }));
          return persistBankInbox(currentUser.userId);
        }),
        Effect.ignore,
      );

      const fetchServerGroups = authedApi.listGroups(undefined).pipe(
        Effect.mapError(toSyncError),
        Effect.map((payload) => payload.groups.map((g) => toGroupConfig(g, currentUser.userId))),
      );

      const bootstrapWorkspace = Effect.gen(function* () {
        yield* ensureWasmReady;
        cachedAuthConfig = yield* fetchAuthConfig(http);

        const resolved = yield* provideKv(getActiveAuthResolution(cachedAuthConfig));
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
        const meOpt = yield* apiWithHeaders(authHeaders)
          .me(undefined)
          .pipe(
            Effect.mapError(toSyncError),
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

        yield* hydrateLocalForUser(currentUser.userId, serverGroups);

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
              },
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
          Effect.tap(() => persistGroupClient(currentUser.userId, input.groupId)),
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
                  return true;
                }
                return false;
              },
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
          Effect.tap((savedDate) =>
            Effect.all(
              [
                savedDate ? persistSettlementDates(currentUser.userId) : Effect.void,
                persistGroupClient(currentUser.userId, input.groupId),
              ],
              { discard: true },
            ),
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
                const parsed = JSON.parse(evJson) as { kind?: { expense_id?: string } };
                return parsed.kind?.expense_id ?? null;
              },
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
          Effect.tap(() =>
            Effect.all(
              [
                persistGroupClient(currentUser.userId, input.groupId),
                persistBankInbox(currentUser.userId),
              ],
              { discard: true },
            ),
          ),
          Effect.flatMap((expenseId) =>
            expenseId
              ? authedApi
                  .promoteBankTransaction(input.bankId, { payload: { expense_id: expenseId } })
                  .pipe(Effect.ignore)
              : Effect.void,
          ),
          Effect.flatMap(() => buildSnapshotOnly),
        );

      const dismissBankTransaction = (input: { readonly bankId: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() =>
            Effect.sync(() => {
              bankInbox = bankInbox.filter((b) => b.id !== input.bankId);
            }),
          ),
          Effect.tap(() => persistBankInbox(currentUser.userId)),
          Effect.flatMap(() =>
            authedApi.dismissBankTransaction(input.bankId, undefined).pipe(Effect.ignore),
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
        Effect.flatMap((res) => {
          if (Option.isSome(res)) {
            activeGroups = [...res.value];
            return persistGroupList(currentUser.userId);
          }
          return Effect.void;
        }),
        Effect.flatMap(() => refreshBankInboxFromServer),
        Effect.flatMap(() => buildSnapshotOnly),
      );

      const upsertGroupLocally = (cfg: GroupConfig): Effect.Effect<void> => {
        const idx = activeGroups.findIndex((g) => g.groupId === cfg.groupId);
        if (idx >= 0) {
          activeGroups[idx] = cfg;
        } else {
          activeGroups.push(cfg);
        }
        if (!clients.has(cfg.groupId)) {
          clients.set(cfg.groupId, new WasmGroupClient(cfg.groupId, cfg.baseCurrency));
        }
        return Effect.all(
          [
            persistGroupList(currentUser.userId),
            persistGroupClient(currentUser.userId, cfg.groupId),
          ],
          { discard: true },
        );
      };

      const createGroup = (input: { readonly name: string; readonly baseCurrency: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() =>
            authedApi
              .createGroup({
                payload: {
                  name: input.name,
                  base_currency: input.baseCurrency,
                },
              })
              .pipe(Effect.mapError(toSyncError)),
          ),
          Effect.flatMap((created) => {
            const cfg = toGroupConfig(created, currentUser.userId);
            return upsertGroupLocally(cfg).pipe(Effect.as(cfg.groupId));
          }),
          Effect.flatMap((groupId) =>
            buildSnapshotOnly.pipe(Effect.map((workspace) => ({ workspace, groupId }))),
          ),
        );

      const createInvite = (input: { readonly groupId: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() =>
            authedApi
              .createGroupInvite(input.groupId, { payload: { expires_in_hours: 168 } })
              .pipe(Effect.mapError(toSyncError)),
          ),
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
          Effect.flatMap(() =>
            authedApi
              .addGroupMember(input.groupId, { payload: { email: input.email } })
              .pipe(Effect.mapError(toSyncError)),
          ),
          Effect.flatMap((updated) =>
            upsertGroupLocally(toGroupConfig(updated, currentUser.userId)),
          ),
          Effect.flatMap(() => buildSnapshotOnly),
        );

      const joinByInvite = (input: { readonly code: string }) =>
        ensureInitialized.pipe(
          Effect.flatMap(() =>
            authedApi.joinGroupInvite(input.code, undefined).pipe(Effect.mapError(toSyncError)),
          ),
          Effect.flatMap((joined) => {
            const cfg = toGroupConfig(joined, currentUser.userId);
            return upsertGroupLocally(cfg).pipe(
              Effect.flatMap(() => syncOneGroup(cfg.groupId).pipe(Effect.ignore)),
              Effect.as(cfg.groupId),
            );
          }),
          Effect.flatMap((groupId) =>
            buildSnapshotOnly.pipe(Effect.map((workspace) => ({ workspace, groupId }))),
          ),
        );

      const switchDevUser = (input: { readonly userId: string }) =>
        provideKv(setSavedDevUserId(input.userId)).pipe(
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
            provideKv(verifyNeonEmailOtp(cachedAuthConfig, input.email, input.otp)).pipe(
              Effect.mapError(
                (e) =>
                  new ExpenseSyncError({
                    reason: e instanceof Error ? e.message : String(e),
                  }),
              ),
            ),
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

      const signOut = provideKv(signOutAuth(cachedAuthConfig)).pipe(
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
        sendEmailOtp,
        verifyEmailOtp,
        signOut,
      });
    }),
  );
}
