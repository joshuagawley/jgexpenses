import { Cause, Effect, Exit, Option, Schema } from "effect";
import { HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http";
import { describe, expect, it } from "vitest";
import { ApiClientError } from "#/api/generated.ts";
import {
  type ApiCallError,
  ApiRejectedError,
  ExpenseSyncError,
  isRetryableHttpError,
  syncRetrySchedule,
  toSyncError,
  UnauthenticatedError,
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

const makeDecodeError = () =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.DecodeError({
      request: testReq,
      response: makeResponse(200),
      cause: new Error("Invalid JSON"),
    }),
  });

const makeSchemaError = () =>
  Effect.runSync(Effect.flip(Schema.decodeUnknownEffect(Schema.String)(123)));

describe("ExpenseSync retry policy", () => {
  it("retries transient transport and 5xx/429 errors, but not 4xx or schema errors", () => {
    expect(
      isRetryableHttpError(
        ApiClientError("SyncGroup400", { error: "bad request" }, makeResponse(400)),
      ),
    ).toBe(false);
    expect(
      isRetryableHttpError(
        ApiClientError("SyncGroup401", { error: "unauthorized" }, makeResponse(401)),
      ),
    ).toBe(false);
    expect(
      isRetryableHttpError(
        ApiClientError("SyncGroup404", { error: "not found" }, makeResponse(404)),
      ),
    ).toBe(false);
    expect(isRetryableHttpError(makeStatusCodeError(422))).toBe(false);
    expect(isRetryableHttpError(makeSchemaError())).toBe(false);
    expect(isRetryableHttpError(makeDecodeError())).toBe(false);

    expect(isRetryableHttpError(makeStatusCodeError(503))).toBe(true);
    expect(isRetryableHttpError(makeStatusCodeError(429))).toBe(true);
    expect(isRetryableHttpError(makeTransportError())).toBe(true);
  });

  it("retries transient failures up to the configured cap and stops immediately on 4xx", async () => {
    let transientAttempts = 0;
    const recovered = await Effect.runPromise(
      Effect.suspend((): Effect.Effect<string, ApiCallError> => {
        transientAttempts += 1;
        return transientAttempts < 3 ? Effect.fail(makeTransportError()) : Effect.succeed("synced");
      }).pipe(
        Effect.retry({
          schedule: syncRetrySchedule,
          times: 3,
          while: isRetryableHttpError,
        }),
      ),
    );
    expect(recovered).toBe("synced");
    expect(transientAttempts).toBe(3);

    let clientErrorAttempts = 0;
    const clientExit = await Effect.runPromiseExit(
      Effect.suspend((): Effect.Effect<string, ApiCallError> => {
        clientErrorAttempts += 1;
        return Effect.fail(
          ApiClientError("SyncGroup400", { error: "bad request" }, makeResponse(400)),
        );
      }).pipe(
        Effect.retry({
          schedule: syncRetrySchedule,
          times: 3,
          while: isRetryableHttpError,
        }),
      ),
    );
    expect(clientExit._tag).toBe("Failure");
    expect(clientErrorAttempts).toBe(1);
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
