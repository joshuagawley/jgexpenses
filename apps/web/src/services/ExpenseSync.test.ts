import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { isRetryableHttpError, syncRetrySchedule } from "./ExpenseSync.ts";

describe("ExpenseSync retry policy", () => {
  it("retries transient transport and 5xx/429 errors, but not 4xx or schema errors", () => {
    expect(isRetryableHttpError({ _tag: "SyncGroup400", response: { status: 400 } })).toBe(false);
    expect(isRetryableHttpError({ _tag: "SyncGroup401", response: { status: 401 } })).toBe(false);
    expect(isRetryableHttpError({ _tag: "SyncGroup404", response: { status: 404 } })).toBe(false);
    expect(
      isRetryableHttpError({
        _tag: "HttpClientError",
        reason: { _tag: "StatusCodeError", response: { status: 422 } },
      }),
    ).toBe(false);
    expect(isRetryableHttpError({ _tag: "SchemaError" })).toBe(false);
    expect(
      isRetryableHttpError({
        _tag: "HttpClientError",
        reason: { _tag: "DecodeError" },
      }),
    ).toBe(false);

    expect(
      isRetryableHttpError({
        _tag: "HttpClientError",
        reason: { _tag: "StatusCodeError", response: { status: 503 } },
      }),
    ).toBe(true);
    expect(
      isRetryableHttpError({
        _tag: "HttpClientError",
        reason: { _tag: "StatusCodeError", response: { status: 429 } },
      }),
    ).toBe(true);
    expect(
      isRetryableHttpError({
        _tag: "HttpClientError",
        reason: { _tag: "TransportError" },
      }),
    ).toBe(true);
  });

  it("retries transient failures up to the configured cap and stops immediately on 4xx", async () => {
    let transientAttempts = 0;
    const recovered = await Effect.runPromise(
      Effect.suspend(() => {
        transientAttempts += 1;
        return transientAttempts < 3
          ? Effect.fail({ _tag: "HttpClientError", reason: { _tag: "TransportError" } })
          : Effect.succeed("synced");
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
      Effect.suspend(() => {
        clientErrorAttempts += 1;
        return Effect.fail({ _tag: "SyncGroup400", response: { status: 400 } });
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
