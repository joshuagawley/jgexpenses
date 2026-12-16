import { Cause, Effect, Exit, Option, Schema } from "effect";
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http";
import { describe, expect, it } from "vitest";
import { ApiClientError, make as makeApiClient } from "#/api/generated.ts";
import {
  ApiRejectedError,
  ExpenseSyncError,
  toSyncError,
  UnauthenticatedError,
  withSyncRetry,
} from "#/services/ExpenseSync.ts";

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

const statusSequenceClient = (statuses: readonly number[]) => {
  let calls = 0;
  const client = HttpClient.make((req) => {
    const status = statuses[Math.min(calls, statuses.length - 1)] ?? 200;
    calls += 1;
    const body = status === 200 ? { groups: [] } : { error: `status ${status}` };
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

describe("ExpenseSync retry policy", () => {
  it("retries transient 5xx responses up to the configured cap and stops immediately on 4xx", async () => {
    const transient = statusSequenceClient([503, 503, 200]);
    const recovered = await Effect.runPromise(
      makeApiClient(withSyncRetry(transient.client)).listGroups(undefined),
    );
    expect(recovered.groups).toEqual([]);
    expect(transient.calls()).toBe(3);

    const rejected = statusSequenceClient([400]);
    const clientExit = await Effect.runPromiseExit(
      makeApiClient(withSyncRetry(rejected.client)).listGroups(undefined),
    );
    expect(clientExit._tag).toBe("Failure");
    expect(rejected.calls()).toBe(1);
  });
});

describe("ExpenseSync error mapping", () => {
  it("maps typed API, HTTP, and schema errors into ExpenseSyncError reasons", () => {
    const unauthorized = toSyncError(
      ApiClientError("SyncGroup401", { error: "unauthorized: expired" }, makeResponse(401)),
    );
    expect(unauthorized.reason._tag).toBe("UnauthenticatedError");
    expect(unauthorized.message).toBe("unauthorized: expired");

    const rejected = toSyncError(
      ApiClientError("SyncGroup400", { error: "invalid splits" }, makeResponse(400)),
    );
    expect(rejected.reason._tag).toBe("ApiRejectedError");
    if (rejected.reason._tag === "ApiRejectedError") {
      expect(rejected.reason.status).toBe(400);
    }
    expect(rejected.message).toBe("invalid splits");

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
