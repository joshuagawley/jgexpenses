import { Cause, Duration, Effect, Schema, Stream } from "effect";
import { HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import {
  identitySendOtp,
  identitySignOut,
  identityToken,
  identityVerifyOtp,
} from "#/services/neonIdentity.ts";
import type { AppHost } from "#/wasm/jgexpenses_core_wasm.js";

const decodeRequest = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      method: Schema.Literals(["GET", "POST", "PATCH", "DELETE"]),
      path: Schema.String,
      headers: Schema.Record(Schema.String, Schema.String),
      body: Schema.NullOr(Schema.String),
    }),
  ),
);

/** The longest silence in the middle of a response. A slow download may take longer in all. */
const SILENCE_LIMIT = Duration.seconds(30);

/**
 * How long to wait for a response to start. The browser sets no limit of its own.
 *
 * The server allows itself 45 s to read a receipt, and 35 s to fetch exchange rates for a new
 * repeating expense. A read waits 15 s for one at most, and a sync never does. Sending the body
 * gets a second for every 10 KB on top.
 */
const answerLimit = (method: string, path: string, body: string | null) =>
  Duration.seconds(
    (method === "GET" || path.endsWith("/sync") ? 30 : 60) + (body?.length ?? 0) / 10_000,
  );

const readText = (response: HttpClientResponse.HttpClientResponse) =>
  response.stream.pipe(
    Stream.timeoutOrElse({
      duration: SILENCE_LIMIT,
      orElse: () => Stream.fail(new Cause.TimeoutError("The response stopped arriving")),
    }),
    Stream.decodeText,
    Stream.mkString,
    Effect.catchReason("HttpClientError", "EmptyBodyError", () => Effect.succeed("")),
  );

/** Lends the page's HTTP client, storage and sign-in SDK to the Rust app. */
export const makeAppHost: Effect.Effect<
  AppHost,
  never,
  HttpClient.HttpClient | KeyValueStore.KeyValueStore
> = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const kv = yield* KeyValueStore.KeyValueStore;
  const run = Effect.runPromiseWith(yield* Effect.context());

  return {
    http: (json) => {
      const { method, path, headers, body } = decodeRequest(json);
      const request = HttpClientRequest.make(method)(path).pipe(
        HttpClientRequest.setHeaders(headers),
        body === null ? (req) => req : HttpClientRequest.bodyText(body, "application/json"),
      );
      return run(
        http.execute(request).pipe(
          Effect.timeout(answerLimit(method, path, body)),
          Effect.flatMap((response) =>
            Effect.map(readText(response), (text) =>
              JSON.stringify({
                status: response.status,
                body: text,
                retryAfter: response.headers["retry-after"],
              }),
            ),
          ),
        ),
      );
    },
    storageGet: (key) => run(kv.get(key)),
    storageSet: (key, value) => run(kv.set(key, value)),
    storageRemove: (key) => run(kv.remove(key)),
    sleep: (milliseconds) => run(Effect.sleep(milliseconds)),
    warn: (message) => void run(Effect.logWarning(message)),
    identityToken,
    identitySendOtp,
    identityVerifyOtp,
    identitySignOut,
  };
});
