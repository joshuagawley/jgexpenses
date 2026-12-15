import { Context, Data, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import initWasm, { WasmGroupClient } from "../wasm/jgexpenses_core_wasm.js";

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
  groups: Schema.Array(GroupSnapshot),
  bankInbox: Schema.Array(BankTransaction),
  totalPendingCount: Schema.Number,
});
export type WorkspaceSnapshot = typeof WorkspaceSnapshot.Type;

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
  readonly members: readonly MemberProfile[];
}

export const CURRENT_USER_ID = "0193b8a0-0000-7000-8000-000000000010";
const USER_NICHOLAS = "0193b8a0-0000-7000-8000-000000000020";
const USER_MEGAN = "0193b8a0-0000-7000-8000-000000000030";
const USER_ROWAN = "0193b8a0-0000-7000-8000-000000000040";
const USER_DOM = "0193b8a0-0000-7000-8000-000000000050";
const USER_SPLODGE = "0193b8a0-0000-7000-8000-000000000060";

const GROUP_TWINS_ID = "0193b8a0-0000-7000-8000-000000000001";
const GROUP_MEGAN_ID = "0193b8a0-0000-7000-8000-000000000002";
const GROUP_COAKHEADS_ID = "0193b8a0-0000-7000-8000-000000000003";

const ME_PROFILE: MemberProfile = {
  userId: CURRENT_USER_ID,
  name: "You",
  fullName: "Joshua Gawley",
  email: "self@joshuagawley.com",
  initials: "JG",
  isMe: true,
};

const DEMO_GROUPS: readonly GroupConfig[] = [
  {
    groupId: GROUP_TWINS_ID,
    name: "Twins",
    baseCurrency: "GBP",
    members: [
      ME_PROFILE,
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
    members: [
      ME_PROFILE,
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
    members: [
      ME_PROFILE,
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

const BankInboxApiResponseFromJson = Schema.fromJsonString(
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
const decodeBankInboxApi = Schema.decodeUnknownEffect(BankInboxApiResponseFromJson);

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

const STORAGE_PREFIX = "jgexpenses:v2:group:";
const BANK_STORAGE_KEY = "jgexpenses:v3:bank-inbox";
const SETTLEMENT_DATES_KEY = "jgexpenses:v2:settlement-dates";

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
              const myShare =
                e.splits.find((s) => s.user_id === CURRENT_USER_ID)?.amount_minor ?? 0;
              const yourNet =
                e.paid_by === CURRENT_USER_ID
                  ? e.fx_snapshot.base_amount_minor - myShare
                  : -myShare;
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
            yourNetMinor: balances[CURRENT_USER_ID] ?? 0,
            yourSyncedNetMinor: committedBalances[CURRENT_USER_ID] ?? 0,
            members,
            entries,
          };
        }),
      ),
    ),
  );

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
  }
>()("app/ExpenseSync") {
  static readonly layerWasm = Layer.effect(
    ExpenseSync,
    Effect.gen(function* () {
      const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
      const clients = new Map<string, WasmGroupClient>();
      let wasmReady = false;
      let bankInbox: BankTransaction[] = [];
      let settlementDates: Record<string, string> = {};

      const loadBankInbox = (): BankTransaction[] => {
        const raw = globalThis.localStorage?.getItem(BANK_STORAGE_KEY);
        if (raw) {
          try {
            return JSON.parse(raw) as BankTransaction[];
          } catch {
            // fall through to seed
          }
        }
        return [...INITIAL_BANK_INBOX];
      };

      const saveBankInbox = () => {
        globalThis.localStorage?.setItem(BANK_STORAGE_KEY, JSON.stringify(bankInbox));
      };

      const loadSettlementDates = (): Record<string, string> => {
        const raw = globalThis.localStorage?.getItem(SETTLEMENT_DATES_KEY);
        if (raw) {
          try {
            return JSON.parse(raw) as Record<string, string>;
          } catch {
            return {};
          }
        }
        return {};
      };

      const saveSettlementDates = () => {
        globalThis.localStorage?.setItem(SETTLEMENT_DATES_KEY, JSON.stringify(settlementDates));
      };

      const ensureWorkspace = Effect.tryPromise({
        try: async () => {
          if (!wasmReady) {
            await initWasm();
            wasmReady = true;
            bankInbox = loadBankInbox();
            settlementDates = loadSettlementDates();
          }
          for (const cfg of DEMO_GROUPS) {
            if (clients.has(cfg.groupId)) continue;
            const saved = globalThis.localStorage?.getItem(`${STORAGE_PREFIX}${cfg.groupId}`);
            if (saved) {
              clients.set(cfg.groupId, WasmGroupClient.from_snapshot_json(saved));
            } else {
              const seeded = seedGroupClient(cfg);
              clients.set(cfg.groupId, seeded);
              globalThis.localStorage?.setItem(
                `${STORAGE_PREFIX}${cfg.groupId}`,
                seeded.to_snapshot_json(),
              );
            }
          }
        },
        catch: (e) => new ExpenseSyncError({ reason: `WASM init failed: ${String(e)}` }),
      });

      const persistGroup = (groupId: string) => {
        const client = clients.get(groupId);
        if (client) {
          globalThis.localStorage?.setItem(
            `${STORAGE_PREFIX}${groupId}`,
            client.to_snapshot_json(),
          );
        }
      };

      const buildWorkspaceSnapshot: Effect.Effect<WorkspaceSnapshot, ExpenseSyncError> =
        ensureWorkspace.pipe(
          Effect.flatMap(() =>
            Effect.all(
              DEMO_GROUPS.map((cfg) => {
                const client = clients.get(cfg.groupId);
                if (!client) {
                  return Effect.fail(
                    new ExpenseSyncError({ reason: `Missing group ${cfg.groupId}` }),
                  );
                }
                return extractGroupSnapshot(cfg, client, settlementDates);
              }),
            ),
          ),
          Effect.map((groups) => ({
            currentUserId: CURRENT_USER_ID,
            groups,
            bankInbox: [...bankInbox],
            totalPendingCount: groups.reduce((acc, g) => acc + g.pendingCount, 0),
          })),
        );

      const recordExpense = (input: {
        readonly groupId: string;
        readonly paidBy: string;
        readonly description: string;
        readonly amountMinor: number;
        readonly currency: string;
      }) =>
        ensureWorkspace.pipe(
          Effect.flatMap(() =>
            Effect.try({
              try: () => {
                const cfg = DEMO_GROUPS.find((g) => g.groupId === input.groupId);
                const client = clients.get(input.groupId);
                if (!cfg || !client) throw new Error(`Unknown group ${input.groupId}`);
                client.record_equal_expense(
                  CURRENT_USER_ID,
                  input.paidBy,
                  input.description,
                  BigInt(input.amountMinor),
                  input.currency,
                  JSON.stringify(cfg.members.map((m) => m.userId)),
                );
                persistGroup(input.groupId);
              },
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
          Effect.flatMap(() => buildWorkspaceSnapshot),
        );

      const recordSettlement = (input: {
        readonly groupId: string;
        readonly fromUserId: string;
        readonly toUserId: string;
        readonly amountMinor: number;
      }) =>
        ensureWorkspace.pipe(
          Effect.flatMap(() =>
            Effect.try({
              try: () => {
                const client = clients.get(input.groupId);
                if (!client) throw new Error(`Unknown group ${input.groupId}`);
                const evJson = client.record_settlement(
                  CURRENT_USER_ID,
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
                  saveSettlementDates();
                }
                persistGroup(input.groupId);
              },
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
          Effect.flatMap(() => buildWorkspaceSnapshot),
        );

      const splitBankTransaction = (input: { readonly bankId: string; readonly groupId: string }) =>
        ensureWorkspace.pipe(
          Effect.flatMap(() =>
            Effect.try({
              try: () => {
                const idx = bankInbox.findIndex((b) => b.id === input.bankId);
                if (idx === -1) throw new Error("Bank transaction not found");
                const [item] = bankInbox.splice(idx, 1);
                if (!item) throw new Error("Bank transaction not found");
                const cfg = DEMO_GROUPS.find((g) => g.groupId === input.groupId);
                const client = clients.get(input.groupId);
                if (!cfg || !client) throw new Error(`Unknown group ${input.groupId}`);
                const evJson = client.record_equal_expense(
                  CURRENT_USER_ID,
                  CURRENT_USER_ID,
                  item.merchant,
                  BigInt(item.amountMinor),
                  "GBP",
                  JSON.stringify(cfg.members.map((m) => m.userId)),
                );
                persistGroup(input.groupId);
                saveBankInbox();
                const parsed = JSON.parse(evJson) as { kind?: { expense_id?: string } };
                return parsed.kind?.expense_id ?? null;
              },
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
          Effect.flatMap((expenseId) =>
            expenseId
              ? HttpClientRequest.post(`/v1/bank-inbox/${input.bankId}/promote`).pipe(
                  HttpClientRequest.setHeader("x-dev-user-id", CURRENT_USER_ID),
                  HttpClientRequest.bodyText(
                    JSON.stringify({ expense_id: expenseId }),
                    "application/json",
                  ),
                  http.execute,
                  Effect.ignore,
                )
              : Effect.void,
          ),
          Effect.flatMap(() => buildWorkspaceSnapshot),
        );

      const dismissBankTransaction = (input: { readonly bankId: string }) =>
        ensureWorkspace.pipe(
          Effect.flatMap(() =>
            Effect.try({
              try: () => {
                bankInbox = bankInbox.filter((b) => b.id !== input.bankId);
                saveBankInbox();
              },
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
          Effect.flatMap(() =>
            HttpClientRequest.post(`/v1/bank-inbox/${input.bankId}/dismiss`).pipe(
              HttpClientRequest.setHeader("x-dev-user-id", CURRENT_USER_ID),
              http.execute,
              Effect.ignore,
            ),
          ),
          Effect.flatMap(() => buildWorkspaceSnapshot),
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
            HttpClientRequest.post(`/v1/groups/${groupId}/sync`).pipe(
              HttpClientRequest.setHeader("x-dev-user-id", CURRENT_USER_ID),
              HttpClientRequest.bodyText(reqBody, "application/json"),
              http.execute,
              Effect.flatMap((res) => res.text),
              Effect.mapError((e) => new ExpenseSyncError({ reason: `Sync failed: ${e.message}` })),
              Effect.flatMap((respText) =>
                Effect.try({
                  try: () => {
                    client.apply_sync_response_json(respText);
                    persistGroup(groupId);
                  },
                  catch: (e) => new ExpenseSyncError({ reason: String(e) }),
                }),
              ),
            ),
          ),
        );

      const refreshBankInboxFromServer = HttpClientRequest.get("/v1/bank-inbox").pipe(
        HttpClientRequest.setHeader("x-dev-user-id", CURRENT_USER_ID),
        http.execute,
        Effect.flatMap((res) => res.text),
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
            saveBankInbox();
          }),
        ),
        Effect.ignore,
      );

      const syncGroup = (input: { readonly groupId: string }) =>
        ensureWorkspace.pipe(
          Effect.flatMap(() => syncOneGroup(input.groupId)),
          Effect.flatMap(() => buildWorkspaceSnapshot),
        );

      const syncAllGroups = ensureWorkspace.pipe(
        Effect.flatMap(() =>
          Effect.forEach(DEMO_GROUPS, (cfg) => syncOneGroup(cfg.groupId), { discard: true }),
        ),
        Effect.flatMap(() => refreshBankInboxFromServer),
        Effect.flatMap(() => buildWorkspaceSnapshot),
      );

      return ExpenseSync.of({
        loadWorkspace: buildWorkspaceSnapshot,
        recordExpense,
        recordSettlement,
        splitBankTransaction,
        dismissBankTransaction,
        syncGroup,
        syncAllGroups,
      });
    }),
  );
}
