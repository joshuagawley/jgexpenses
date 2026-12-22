import { Effect, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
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
          Effect.flatMap((response) =>
            Effect.map(response.text, (text) =>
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
