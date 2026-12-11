import { Context, Data, Effect, Layer, Schema } from "effect";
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

interface RawExpense {
  expense_id: string;
  description: string;
  original_amount: { amount_minor: number; currency: string };
  fx_snapshot: { base_amount_minor: number };
  deleted: boolean;
}

interface RawGroupState {
  last_seq: number;
  expenses: Record<string, RawExpense>;
}

const STORAGE_KEY = "jgexpenses:demo-group:snapshot";
const DEMO_GROUP_ID = "0193b8a0-0000-7000-8000-000000000001";
const DEMO_USER_ALICE = "0193b8a0-0000-7000-8000-000000000010";
const DEMO_USER_BOB = "0193b8a0-0000-7000-8000-000000000020";

const extractSnapshot = (client: WasmGroupClient): SyncSnapshot => {
  const raw = JSON.parse(client.effective_state_json()) as RawGroupState;
  const expenses: Array<ExpenseSummary> = Object.values(raw.expenses)
    .filter((e) => !e.deleted)
    .map((e) => ({
      expenseId: e.expense_id,
      description: e.description,
      amountMinor: e.original_amount.amount_minor,
      currency: e.original_amount.currency,
      baseAmountMinor: e.fx_snapshot.base_amount_minor,
    }));

  return {
    pendingCount: client.pending_count(),
    lastSeq: raw.last_seq,
    expenses,
  };
};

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
  static readonly layerWasm = Layer.sync(ExpenseSync, () => {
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

    const loadSnapshot = ensureClient.pipe(
      Effect.flatMap((client) =>
        Effect.try({
          try: () => extractSnapshot(client),
          catch: (e) => new ExpenseSyncError({ reason: String(e) }),
        }),
      ),
    );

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
              return extractSnapshot(client);
            },
            catch: (e) => new ExpenseSyncError({ reason: String(e) }),
          }),
        ),
      );

    const syncNow = ensureClient.pipe(
      Effect.flatMap((client) =>
        Effect.tryPromise({
          try: async () => {
            const reqBody = client.build_sync_request_json();
            const res = await fetch(`/v1/groups/${DEMO_GROUP_ID}/sync`, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-dev-user-id": DEMO_USER_ALICE,
              },
              body: reqBody,
            });
            if (!res.ok) {
              throw new Error(`Sync failed (${res.status}): ${await res.text()}`);
            }
            const respText = await res.text();
            client.apply_sync_response_json(respText);
            persist(client);
            return extractSnapshot(client);
          },
          catch: (e) => new ExpenseSyncError({ reason: String(e) }),
        }),
      ),
    );

    return ExpenseSync.of({ loadSnapshot, recordExpense, syncNow });
  });
}
