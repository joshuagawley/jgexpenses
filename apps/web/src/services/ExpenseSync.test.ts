import { Cause, Effect, Exit, Option, Schema } from "effect";
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { describe, expect, it } from "vitest";
import { Api } from "#/api/generated.ts";
import {
  ApiRejectedError,
  decodeLocalSyncRequest,
  drainSyncPages,
  ExpenseSyncError,
  LocalStateError,
  makeErrorReporter,
  NetworkError,
  toSyncError,
  UnauthenticatedError,
  validatePositiveMinorAmount,
  withSyncRetry,
} from "#/services/expenseSync/errors.ts";

const testReq = HttpClientRequest.get("/v1/groups/g1/sync");
const makeResponse = (status: number) =>
  HttpClientResponse.fromWeb(testReq, new Response(null, { status }));

const makeStatusCodeError = (status: number) =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.StatusCodeError({
      request: testReq,
      response: makeResponse(status),
    }),
  });

const makeTransportError = () =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.TransportError({
      request: testReq,
      cause: new Error("ECONNREFUSED"),
    }),
  });

const makeSchemaError = () =>
  Effect.runSync(Effect.flip(Schema.decodeUnknownEffect(Schema.String)(123)));

const errorBodyByStatus: Record<number, { readonly code: string; readonly error: string }> = {
  400: { code: "bad_request", error: "bad request: invalid splits" },
  401: { code: "unauthorized", error: "unauthorized: expired" },
};

const statusSequenceClient = (statuses: readonly number[]) => {
  let calls = 0;
  const client = HttpClient.make((req) => {
    const status = statuses[Math.min(calls, statuses.length - 1)] ?? 200;
    calls += 1;
    const body =
      status === 200
        ? { groups: [] }
        : (errorBodyByStatus[status] ?? { error: `status ${status}` });
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        req,
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  });
  return {
    client: HttpClient.mapRequest(client, HttpClientRequest.prependUrl("http://test")),
    calls: () => calls,
  };
};

const listGroups = (httpClient: HttpClient.HttpClient) =>
  HttpApiClient.makeWith(Api, { httpClient }).pipe(
    Effect.flatMap((api) => api.Groups.listGroups()),
  );

describe("ExpenseSync retry policy", () => {
  it("retries transient 5xx responses up to the configured cap and stops immediately on 4xx", async () => {
    const transient = statusSequenceClient([503, 503, 200]);
    const recovered = await Effect.runPromise(listGroups(withSyncRetry(transient.client)));
    expect(recovered.groups).toEqual([]);
    expect(transient.calls()).toBe(3);

    const rejected = statusSequenceClient([400]);
    const clientExit = await Effect.runPromiseExit(listGroups(withSyncRetry(rejected.client)));
    expect(clientExit._tag).toBe("Failure");
    expect(rejected.calls()).toBe(1);
  });
});

describe("ExpenseSync error mapping", () => {
  it("maps typed error bodies decoded by the HttpApi client into ExpenseSyncError reasons", async () => {
    const decodeFailure = async (status: number) => {
      const exit = await Effect.runPromiseExit(
        listGroups(statusSequenceClient([status]).client).pipe(Effect.mapError(toSyncError)),
      );
      if (!Exit.isFailure(exit)) throw new Error(`expected ${status} to fail`);
      return Option.getOrThrow(Cause.findErrorOption(exit.cause));
    };

    const unauthorized = await decodeFailure(401);
    expect(unauthorized.reason._tag).toBe("UnauthenticatedError");
    expect(unauthorized.message).toBe("unauthorized: expired");

    const rejected = toSyncError({ code: "bad_request", error: "bad request: invalid splits" });
    expect(rejected.reason._tag).toBe("ApiRejectedError");
    if (rejected.reason._tag === "ApiRejectedError") {
      expect(rejected.reason.status).toBe(400);
    }
    expect(rejected.message).toBe("bad request: invalid splits");

    const conflict = toSyncError({ code: "conflict", error: "conflict: balance not settled" });
    expect(conflict.reason._tag).toBe("ApiRejectedError");
    if (conflict.reason._tag === "ApiRejectedError") {
      expect(conflict.reason.status).toBe(409);
    }
    expect(conflict.message).toBe("conflict: balance not settled");

    const serviceUnavailable = toSyncError(makeStatusCodeError(503));
    expect(serviceUnavailable.reason._tag).toBe("NetworkError");
    if (serviceUnavailable.reason._tag === "NetworkError") {
      expect(serviceUnavailable.reason.status).toBe(503);
    }

    const offline = toSyncError(makeTransportError());
    expect(offline.reason._tag).toBe("NetworkError");

    const schemaErr = toSyncError(makeSchemaError());
    expect(schemaErr.reason._tag).toBe("LocalStateError");
  });

  it("supports Effect.catchReason on UnauthenticatedError while leaving other reasons intact", async () => {
    const recovered = await Effect.runPromise(
      Effect.fail(
        new ExpenseSyncError({
          reason: new UnauthenticatedError({ message: "Session expired" }),
        }),
      ).pipe(
        Effect.catchReason("ExpenseSyncError", "UnauthenticatedError", (reason) =>
          Effect.succeed(`reauth:${reason.message}`),
        ),
      ),
    );
    expect(recovered).toBe("reauth:Session expired");

    const unhandledExit = await Effect.runPromiseExit(
      Effect.fail(
        new ExpenseSyncError({
          reason: new ApiRejectedError({ status: 400, message: "Bad payload" }),
        }),
      ).pipe(
        Effect.catchReason("ExpenseSyncError", "UnauthenticatedError", (reason) =>
          Effect.succeed(`reauth:${reason.message}`),
        ),
      ),
    );
    expect(Exit.isFailure(unhandledExit)).toBe(true);
    if (Exit.isFailure(unhandledExit)) {
      const errOpt = Cause.findErrorOption(unhandledExit.cause);
      expect(Option.isSome(errOpt)).toBe(true);
      if (Option.isSome(errOpt)) {
        expect(errOpt.value.reason._tag).toBe("ApiRejectedError");
      }
    }
  });
});

describe("ExpenseSync client error reporting", () => {
  it("reports local-state and API-rejection failures once, and skips offline or expired sessions", async () => {
    const sent: Array<{ readonly url: string; readonly body: unknown }> = [];
    const recordingClient = HttpClient.make((req) =>
      Effect.sync(() => {
        const body =
          req.body._tag === "Uint8Array"
            ? JSON.parse(new TextDecoder().decode(req.body.body))
            : null;
        sent.push({ url: req.url, body });
        return HttpClientResponse.fromWeb(req, new Response(null, { status: 204 }));
      }),
    ).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://test")));

    const fail = (reason: ExpenseSyncError["reason"]) => new ExpenseSyncError({ reason });
    await Effect.runPromise(
      Effect.gen(function* () {
        const api = yield* HttpApiClient.makeWith(Api, { httpClient: recordingClient });
        const report = yield* makeErrorReporter((payload) =>
          api.Diagnostics.reportClientError({ payload }),
        );
        const wasmFailure = fail(new LocalStateError({ message: "snapshot decode failed" }));
        yield* report("syncGroup")(wasmFailure);
        yield* report("syncGroup")(wasmFailure);
        yield* report("createGroup")(fail(new ApiRejectedError({ status: 400, message: "bad" })));
        yield* report("syncAllGroups")(fail(new NetworkError({ message: "offline" })));
        yield* report("loadWorkspace")(fail(new UnauthenticatedError({ message: "expired" })));
      }),
    );

    expect(sent).toEqual([
      {
        url: "http://test/v1/client-errors",
        body: {
          operation: "syncGroup",
          kind: "LocalStateError",
          message: "snapshot decode failed",
          status: null,
        },
      },
      {
        url: "http://test/v1/client-errors",
        body: { operation: "createGroup", kind: "ApiRejectedError", message: "bad", status: 400 },
      },
    ]);
  });
});

describe("ExpenseSync amount and payload guards", () => {
  it("validates positive safe minor amounts and rejects unsafe or non-positive amounts", async () => {
    const valid = await Effect.runPromise(validatePositiveMinorAmount(1640));
    expect(valid).toBe(1640n);

    for (const invalid of [0, -100, 12.5, 50_000_000_000_000_000]) {
      const exit = await Effect.runPromiseExit(validatePositiveMinorAmount(invalid));
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        const errOpt = Cause.findErrorOption(exit.cause);
        expect(Option.isSome(errOpt)).toBe(true);
        if (Option.isSome(errOpt)) {
          expect(errOpt.value.reason._tag).toBe("LocalStateError");
        }
      }
    }
  });

  it("maps out-of-range sync request payloads to a typed LocalStateError instead of dying", async () => {
    const hugePayload = JSON.stringify({
      group_id: "0193b8a0-0000-7000-8000-000000000001",
      last_seq: 0,
      commands: [
        {
          event_id: "0193b8a0-0000-7000-8000-000000000002",
          group_id: "0193b8a0-0000-7000-8000-000000000001",
          seq: null,
          actor_id: "0193b8a0-0000-7000-8000-000000000010",
          created_at: "2026-12-18T16:00:00Z",
          kind: {
            type: "expense_created",
            expense_id: "0193b8a0-0000-7000-8000-000000000003",
            description: "Huge expense",
            paid_by: "0193b8a0-0000-7000-8000-000000000010",
            original_amount: { amount_minor: 50_000_000_000_000_000, currency: "GBP" },
            fx_snapshot: {
              rate_date: "2026-12-18",
              rate: "1",
              source: "manual",
              base_currency: "GBP",
              base_amount_minor: 50_000_000_000_000_000,
            },
            splits: [
              {
                user_id: "0193b8a0-0000-7000-8000-000000000010",
                amount_minor: 50_000_000_000_000_000,
              },
            ],
          },
        },
      ],
    });

    const exit = await Effect.runPromiseExit(decodeLocalSyncRequest(hugePayload));
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      expect(Cause.hasDies(exit.cause)).toBe(false);
      const errOpt = Cause.findErrorOption(exit.cause);
      expect(Option.isSome(errOpt)).toBe(true);
      if (Option.isSome(errOpt)) {
        expect(errOpt.value.reason._tag).toBe("LocalStateError");
        expect(errOpt.value.message).toContain("out-of-range amount");
      }
    }
  });

  it("drains multi-page sync responses until hasMore is false and stops if seq stalls", async () => {
    let idx = 0;
    const multiPage = [
      { hasMore: true, advanced: true },
      { hasMore: true, advanced: true },
      { hasMore: false, advanced: true },
    ];
    const pages = await Effect.runPromise(
      drainSyncPages(() =>
        Effect.sync(() => multiPage[idx++] ?? { hasMore: false, advanced: false }),
      ),
    );
    expect(pages).toBe(3);

    let stalledCalls = 0;
    const stalledPages = await Effect.runPromise(
      drainSyncPages(() =>
        Effect.sync(() => {
          stalledCalls += 1;
          return { hasMore: true, advanced: false };
        }),
      ),
    );
    expect(stalledPages).toBe(1);
    expect(stalledCalls).toBe(1);
  });
});
