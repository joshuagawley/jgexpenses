import { Effect, Layer } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { beforeEach, describe, expect, it } from "vitest";
import { ExpenseSync } from "#/services/ExpenseSync.ts";
import { CURRENT_USER_ID } from "#/state/session.ts";

const ME = CURRENT_USER_ID;
const BOB = "00000000-0000-0000-0000-0000000000b0";
const GROUP = "0193b8a0-0000-7000-8000-0000000000aa";
const GROUP_KEY = `jgexpenses:v4:${ME}:group:${GROUP}`;
const UNREADABLE_KEY = `jgexpenses:v4:${ME}:unreadable-group:${GROUP}`;

const member = (user_id: string, display_name: string) => ({
  user_id,
  display_name,
  email: `${display_name.toLowerCase()}@example.com`,
});

/** One two-person group and an inbox row; `online: false` fails every write. */
const server = { online: true, dismissed: false };

const ROW = "0193b8a0-0000-7000-8000-0000000000cc";
const ROW_DATE = "2026-12-18";

const respond = (url: string): readonly [status: number, body: unknown] => {
  if (url.endsWith("/v1/auth/config")) {
    return [200, { oidc_enabled: false, neon_auth_url: null, allow_dev_auth: true, dev_users: [] }];
  }
  if (url.endsWith("/v1/groups")) {
    return [
      200,
      {
        groups: [
          {
            group_id: GROUP,
            name: "Flat",
            base_currency: "GBP",
            current_seq: 0,
            members: [member(ME, "Me"), member(BOB, "Bob")],
          },
        ],
      },
    ];
  }
  if (url.endsWith("/v1/bank-inbox")) {
    const row = {
      id: ROW,
      iso_date: "2026-12-18T12:00:00Z",
      merchant: "Waitrose",
      bank: "Monzo",
      amount_minor: 2450,
      currency: "GBP",
    };
    return [200, { transactions: server.dismissed ? [] : [row] }];
  }
  if (server.online && url.endsWith(`/v1/bank-inbox/${ROW}/dismiss`)) {
    server.dismissed = true;
    return [204, null];
  }
  return [503, { error: "unavailable" }];
};

const http = HttpClient.make((req) => {
  const [status, body] = respond(req.url);
  return Effect.succeed(
    HttpClientResponse.fromWeb(
      req,
      new Response(body === null ? null : JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    ),
  );
}).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://localhost")));

beforeEach(() => {
  server.online = true;
  server.dismissed = false;
});

/** Runs `use` as a freshly opened app on top of whatever `kv` already holds. */
const openApp = <A, E>(
  kv: KeyValueStore.KeyValueStore,
  use: (sync: typeof ExpenseSync.Service) => Effect.Effect<A, E>,
) =>
  ExpenseSync.pipe(
    Effect.flatMap(use),
    Effect.provide(
      ExpenseSync.layerWasm.pipe(
        Layer.provide(
          Layer.merge(
            Layer.succeed(HttpClient.HttpClient, http),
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

const remoteSyncPayload = {
  group_id: GROUP,
  new_seq: 1,
  has_more: false,
  results: [],
  fx_rates: [],
  events: [
    {
      event_id: "0193b8a0-0000-7000-8000-00000000e001",
      group_id: GROUP,
      seq: 1,
      actor_id: BOB,
      created_at: "2026-12-21T12:00:00Z",
      kind: {
        type: "expense_created",
        expense_id: "0193b8a0-0000-7000-8000-00000000e002",
        description: "Remote brunch",
        paid_by: BOB,
        original_amount: { amount_minor: 2400, currency: "GBP" },
        fx_snapshot: {
          rate_date: "2026-12-21",
          rate: "1",
          source: "manual",
          base_currency: "GBP",
          base_amount_minor: 2400,
        },
        splits: [
          { user_id: ME, amount_minor: 1200 },
          { user_id: BOB, amount_minor: 1200 },
        ],
      },
    },
  ],
};

const makeRemoteRefreshHttp = (opts: {
  readonly getServerSeq: () => number;
  readonly getBobName: () => string;
  readonly onSyncCommands: (cmds: readonly unknown[]) => void;
}) =>
  HttpClient.make((req) => {
    let statusBody: readonly [number, unknown];
    if (req.url.endsWith("/v1/groups")) {
      statusBody = [
        200,
        {
          groups: [
            {
              group_id: GROUP,
              name: "Flat",
              base_currency: "GBP",
              current_seq: opts.getServerSeq(),
              members: [member(ME, "Me"), member(BOB, opts.getBobName())],
            },
          ],
        },
      ];
    } else if (req.url.endsWith(`/v1/groups/${GROUP}/sync`)) {
      if (req.body._tag === "Uint8Array") {
        const reqBody = JSON.parse(new TextDecoder().decode(req.body.body)) as {
          readonly commands?: readonly unknown[];
        };
        opts.onSyncCommands(reqBody.commands ?? []);
      }
      statusBody = [200, remoteSyncPayload];
    } else {
      statusBody = respond(req.url);
    }
    const [status, body] = statusBody;
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        req,
        new Response(body === null ? null : JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  }).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://localhost")));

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

  it("gives back the same entries until they change", () =>
    run((kv) =>
      openApp(kv, (sync) =>
        Effect.gen(function* () {
          const first = yield* sync.recordExpense(dinner);
          expect(yield* sync.loadWorkspace).toBe(first);

          const second = yield* sync.recordExpense({ ...dinner, description: "Taxi" });
          const kept = first.groups[0]?.entries[0];
          expect(kept?.title).toBe(dinner.description);
          expect(second.groups[0]?.entries).toHaveLength(2);
          expect(second.groups[0]?.entries).toContain(kept);
        }),
      ),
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

  it("keeps a split bank row out of the inbox until the split has synced", () =>
    run((kv) =>
      Effect.gen(function* () {
        server.online = false;
        const split = yield* openApp(kv, (sync) =>
          sync.recordExpense({ ...dinner, occurredOn: ROW_DATE, bankId: ROW }),
        );
        expect(split.totalPendingCount).toBe(1);
        expect(split.bankInbox).toEqual([]);
        expect(split.groups[0]?.entries[0]?.isoDate.slice(0, 10)).toBe(ROW_DATE);

        const reopened = yield* openApp(kv, (sync) => sync.loadWorkspace);
        expect(reopened.bankInbox).toEqual([]);
      }),
    ));

  it("sends a dismissal made offline once the server is reachable", () =>
    run((kv) =>
      Effect.gen(function* () {
        server.online = false;
        yield* openApp(kv, (sync) => sync.dismissBankTransaction({ bankId: ROW }));
        const offline = yield* openApp(kv, (sync) => sync.loadWorkspace);
        expect(offline.bankInbox).toEqual([]);
        expect(server.dismissed).toBe(false);

        server.online = true;
        const online = yield* openApp(kv, (sync) => sync.refreshWorkspace);
        expect(online.bankInbox).toEqual([]);
        expect(server.dismissed).toBe(true);
      }),
    ));

  it("falls back to the email prefix when a group member has an empty display_name", () =>
    run((kv) =>
      Effect.gen(function* () {
        const blankMemberHttp = HttpClient.make((req) => {
          if (req.url.endsWith("/v1/groups")) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                req,
                new Response(
                  JSON.stringify({
                    groups: [
                      {
                        group_id: GROUP,
                        name: "Flat",
                        base_currency: "GBP",
                        current_seq: 0,
                        members: [
                          member(ME, "Me"),
                          { user_id: BOB, display_name: "   ", email: "megan.s@example.com" },
                        ],
                      },
                    ],
                  }),
                  { status: 200, headers: { "content-type": "application/json" } },
                ),
              ),
            );
          }
          const [status, body] = respond(req.url);
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(body === null ? null : JSON.stringify(body), {
                status,
                headers: { "content-type": "application/json" },
              }),
            ),
          );
        }).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://localhost")));

        const workspace = yield* ExpenseSync.pipe(
          Effect.flatMap((sync) => sync.loadWorkspace),
          Effect.provide(
            ExpenseSync.layerWasm.pipe(
              Layer.provide(
                Layer.merge(
                  Layer.succeed(HttpClient.HttpClient, blankMemberHttp),
                  Layer.succeed(KeyValueStore.KeyValueStore, kv),
                ),
              ),
            ),
          ),
        );

        const bob = workspace.groups[0]?.members.find((m) => m.userId === BOB);
        expect(bob?.name).toBe("megan.s");
        expect(bob?.fullName).toBe("megan.s");
        expect(bob?.initials).toBe("ME");
      }),
    ));

  it("refreshWorkspace pulls remote expenses and member names without pushing local outbox items", () =>
    run((kv) =>
      Effect.gen(function* () {
        let serverSeq = 0;
        let bobName = "Bob";
        const pushedCommands: unknown[] = [];

        const syncHttp = makeRemoteRefreshHttp({
          getServerSeq: () => serverSeq,
          getBobName: () => bobName,
          onSyncCommands: (cmds) => pushedCommands.push(...cmds),
        });

        const refreshed = yield* ExpenseSync.pipe(
          Effect.flatMap((sync) =>
            sync.recordExpense(dinner).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  serverSeq = 1;
                  bobName = "Bobby";
                }),
              ),
              Effect.andThen(sync.refreshWorkspace),
            ),
          ),
          Effect.provide(
            ExpenseSync.layerWasm.pipe(
              Layer.provide(
                Layer.merge(
                  Layer.succeed(HttpClient.HttpClient, syncHttp),
                  Layer.succeed(KeyValueStore.KeyValueStore, kv),
                ),
              ),
            ),
          ),
        );

        expect(pushedCommands).toEqual([]);
        const group = refreshed.groups[0];
        expect(group?.pendingCount).toBe(1);
        expect(group?.lastSeq).toBe(1);
        expect(group?.entries.map((e) => e.title)).toEqual(["Dinner", "Remote brunch"]);
        expect(group?.members.find((m) => m.userId === BOB)?.name).toBe("Bobby");
      }),
    ));
});
