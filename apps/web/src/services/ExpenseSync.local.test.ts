import { Effect, Layer } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { describe, expect, it } from "vitest";
import { AuthService, DEV_DEFAULT_USER_ID } from "#/services/AuthService.ts";
import { ExpenseSync } from "#/services/ExpenseSync.ts";

const ME = DEV_DEFAULT_USER_ID;
const BOB = "00000000-0000-0000-0000-0000000000b0";
const GROUP = "0193b8a0-0000-7000-8000-0000000000aa";
const GROUP_KEY = `jgexpenses:v4:${ME}:group:${GROUP}`;
const UNREADABLE_KEY = `jgexpenses:v4:${ME}:unreadable-group:${GROUP}`;

const member = (user_id: string, display_name: string) => ({
  user_id,
  display_name,
  email: `${display_name.toLowerCase()}@example.com`,
});

/** Serves one two-person group; every other endpoint is missing. */
const server = HttpClient.make((req) => {
  const found = req.url.endsWith("/v1/groups");
  const body = found
    ? {
        groups: [
          {
            group_id: GROUP,
            name: "Flat",
            base_currency: "GBP",
            current_seq: 0,
            members: [member(ME, "Me"), member(BOB, "Bob")],
          },
        ],
      }
    : { code: "not_found", error: "not found" };
  return Effect.succeed(
    HttpClientResponse.fromWeb(
      req,
      new Response(JSON.stringify(body), {
        status: found ? 200 : 404,
        headers: { "content-type": "application/json" },
      }),
    ),
  );
}).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://localhost")));

/** Runs `use` as a freshly opened app on top of whatever `kv` already holds. */
const openApp = <A, E>(
  kv: KeyValueStore.KeyValueStore,
  use: (sync: typeof ExpenseSync.Service) => Effect.Effect<A, E>,
) =>
  ExpenseSync.pipe(
    Effect.flatMap(use),
    Effect.provide(
      ExpenseSync.layerWasm.pipe(
        Layer.provide(AuthService.layerLive),
        Layer.provide(
          Layer.merge(
            Layer.succeed(HttpClient.HttpClient, server),
            Layer.succeed(KeyValueStore.KeyValueStore, kv),
          ),
        ),
      ),
    ),
  );

const run = <A, E>(test: (kv: KeyValueStore.KeyValueStore) => Effect.Effect<A, E>): Promise<A> =>
  Effect.runPromise(
    KeyValueStore.KeyValueStore.pipe(
      Effect.flatMap(test),
      Effect.provide(KeyValueStore.layerMemory),
    ),
  );

const dinner = {
  groupId: GROUP,
  paidBy: ME,
  description: "Dinner",
  amountMinor: 1000,
  currency: "GBP",
};

describe("ExpenseSync local data", () => {
  it("keeps unsynced changes when the app is reopened", () =>
    run((kv) =>
      Effect.gen(function* () {
        yield* openApp(kv, (sync) =>
          sync.recordExpense(dinner).pipe(
            Effect.andThen(
              sync.recordSettlement({
                groupId: GROUP,
                payments: [{ fromUserId: BOB, toUserId: ME, amountMinor: 200 }],
              }),
            ),
          ),
        );
        const reopened = yield* openApp(kv, (sync) => sync.loadWorkspace);
        expect(reopened.totalPendingCount).toBe(2);
        expect(reopened.unreadableGroupIds).toEqual([]);
      }),
    ));

  it("sets an unreadable saved group aside instead of overwriting it", () =>
    run((kv) =>
      Effect.gen(function* () {
        yield* kv.set(GROUP_KEY, '{"outbox": [truncated');
        const after = yield* openApp(kv, (sync) => sync.recordExpense(dinner));

        expect(after.unreadableGroupIds).toEqual([GROUP]);
        expect(after.totalPendingCount).toBe(1);
        expect(yield* kv.get(UNREADABLE_KEY)).toBe('{"outbox": [truncated');
      }),
    ));

  it("leaves a saved group alone when storage cannot be read", () =>
    run((kv) =>
      Effect.gen(function* () {
        yield* openApp(kv, (sync) => sync.recordExpense(dinner));
        const saved = yield* kv.get(GROUP_KEY);
        const failing: KeyValueStore.KeyValueStore = {
          ...kv,
          get: (key) =>
            key === GROUP_KEY
              ? Effect.fail(
                  new KeyValueStore.KeyValueStoreError({
                    method: "get",
                    key,
                    message: "storage unavailable",
                  }),
                )
              : kv.get(key),
        };
        const opened = yield* openApp(failing, (sync) => sync.loadWorkspace);

        expect(opened.unreadableGroupIds).toEqual([GROUP]);
        expect(yield* kv.get(GROUP_KEY)).toBe(saved);
      }),
    ));
});
