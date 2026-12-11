import { Context, Data, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import initWasm, { WasmGroupClient } from "../wasm/jgexpenses_core_wasm.js";

export const ExpenseSummary = Schema.Struct({
  expenseId: Schema.String,
  description: Schema.String,
  amountMinor: Schema.Number,
  currency: Schema.String,
  baseAmountMinor: Schema.Number,
});
export type ExpenseSummary = typeof ExpenseSummary.Type;

export const SyncSnapshot = Schema.Struct({
  pendingCount: Schema.Number,
  lastSeq: Schema.Number,
  expenses: Schema.Array(ExpenseSummary),
});
export type SyncSnapshot = typeof SyncSnapshot.Type;

export class ExpenseSyncError extends Data.TaggedError("ExpenseSyncError")<{
  readonly reason: string;
}> {}

const WasmExpenseSchema = Schema.Struct({
  expense_id: Schema.String,
  description: Schema.String,
  original_amount: Schema.Struct({
    amount_minor: Schema.Number,
    currency: Schema.String,
  }),
  fx_snapshot: Schema.Struct({
    base_amount_minor: Schema.Number,
  }),
  deleted: Schema.Boolean,
});

const WasmGroupStateFromJson = Schema.fromJsonString(
  Schema.Struct({
    last_seq: Schema.Number,
    expenses: Schema.Record(Schema.String, WasmExpenseSchema),
  }),
);

const decodeWasmGroupState = Schema.decodeUnknownEffect(WasmGroupStateFromJson);

const STORAGE_KEY = "jgexpenses:demo-group:snapshot";
const DEMO_GROUP_ID = "0193b8a0-0000-7000-8000-000000000001";
const DEMO_USER_ALICE = "0193b8a0-0000-7000-8000-000000000010";
const DEMO_USER_BOB = "0193b8a0-0000-7000-8000-000000000020";

const extractSnapshot = (client: WasmGroupClient): Effect.Effect<SyncSnapshot, ExpenseSyncError> =>
  Effect.try({
    try: () => client.effective_state_json(),
    catch: (e) => new ExpenseSyncError({ reason: String(e) }),
  }).pipe(
    Effect.flatMap((rawJson) =>
      decodeWasmGroupState(rawJson).pipe(
        Effect.mapError(
          (e) =>
            new ExpenseSyncError({
              reason: `Invalid WASM state: ${e.message}`,
            }),
        ),
      ),
    ),
    Effect.map((raw) => ({
      pendingCount: client.pending_count(),
      lastSeq: raw.last_seq,
      expenses: Object.values(raw.expenses)
        .filter((e) => !e.deleted)
        .map((e) => ({
          expenseId: e.expense_id,
          description: e.description,
          amountMinor: e.original_amount.amount_minor,
          currency: e.original_amount.currency,
          baseAmountMinor: e.fx_snapshot.base_amount_minor,
        })),
    })),
  );

export class ExpenseSync extends Context.Service<
  ExpenseSync,
  {
    readonly loadSnapshot: Effect.Effect<SyncSnapshot, ExpenseSyncError>;
    recordExpense(input: {
      readonly description: string;
      readonly amountMinor: number;
      readonly currency: string;
    }): Effect.Effect<SyncSnapshot, ExpenseSyncError>;
    readonly syncNow: Effect.Effect<SyncSnapshot, ExpenseSyncError>;
  }
>()("app/ExpenseSync") {
  static readonly layerWasm = Layer.effect(
    ExpenseSync,
    Effect.gen(function* () {
      const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
      let cachedClient: WasmGroupClient | undefined;

      const ensureClient = Effect.tryPromise({
        try: async () => {
          if (cachedClient) {
            return cachedClient;
          }
          await initWasm();
          const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
          if (saved) {
            cachedClient = WasmGroupClient.from_snapshot_json(saved);
            return cachedClient;
          }
          const client = new WasmGroupClient(DEMO_GROUP_ID, "GBP");
          client.upsert_fx_rate_json(
            JSON.stringify({
              rate_date: "2026-12-11",
              from: "EUR",
              to: "GBP",
              rate_micros: 855_000,
            }),
          );
          cachedClient = client;
          return client;
        },
        catch: (e) => new ExpenseSyncError({ reason: `WASM init failed: ${String(e)}` }),
      });

      const persist = (client: WasmGroupClient) => {
        globalThis.localStorage?.setItem(STORAGE_KEY, client.to_snapshot_json());
      };

      const loadSnapshot = ensureClient.pipe(Effect.flatMap(extractSnapshot));

      const recordExpense = (input: {
        readonly description: string;
        readonly amountMinor: number;
        readonly currency: string;
      }) =>
        ensureClient.pipe(
          Effect.flatMap((client) =>
            Effect.try({
              try: () => {
                client.record_equal_expense(
                  DEMO_USER_ALICE,
                  DEMO_USER_ALICE,
                  input.description,
                  BigInt(input.amountMinor),
                  input.currency,
                  JSON.stringify([DEMO_USER_ALICE, DEMO_USER_BOB]),
                );
                persist(client);
                return client;
              },
              catch: (e) => new ExpenseSyncError({ reason: String(e) }),
            }),
          ),
          Effect.flatMap(extractSnapshot),
        );

      const syncNow = ensureClient.pipe(
        Effect.flatMap((client) =>
          Effect.try({
            try: () => client.build_sync_request_json(),
            catch: (e) => new ExpenseSyncError({ reason: String(e) }),
          }).pipe(
            Effect.flatMap((reqBody) =>
              HttpClientRequest.post(`/v1/groups/${DEMO_GROUP_ID}/sync`).pipe(
                HttpClientRequest.setHeader("x-dev-user-id", DEMO_USER_ALICE),
                HttpClientRequest.bodyText(reqBody, "application/json"),
                http.execute,
                Effect.flatMap((res) => res.text),
                Effect.mapError(
                  (e) =>
                    new ExpenseSyncError({
                      reason: `Sync failed: ${e.message}`,
                    }),
                ),
              ),
            ),
            Effect.flatMap((respText) =>
              Effect.try({
                try: () => {
                  client.apply_sync_response_json(respText);
                  persist(client);
                  return client;
                },
                catch: (e) => new ExpenseSyncError({ reason: String(e) }),
              }),
            ),
            Effect.flatMap(extractSnapshot),
          ),
        ),
      );

      return ExpenseSync.of({ loadSnapshot, recordExpense, syncNow });
    }),
  );
}
