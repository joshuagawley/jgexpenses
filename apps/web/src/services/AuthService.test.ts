import { Cause, Effect, Exit, Layer, Option } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { describe, expect, it } from "vitest";
import {
  AuthService,
  clearOidcSession,
  DEV_DEFAULT_USER_ID,
  decodeJwtExpMs,
  getActiveAuthResolution,
  getSavedDevUserId,
  OIDC_SESSION_STORAGE_KEY,
  sendNeonEmailOtp,
  setSavedDevUserId,
  USER_PROFILE_STORAGE_KEY,
  type UserProfile,
} from "#/services/AuthService.ts";

const TEST_DEV_USERS: readonly UserProfile[] = [
  {
    userId: DEV_DEFAULT_USER_ID,
    displayName: "Alice",
    email: "alice@example.com",
  },
  {
    userId: "0193b8a0-0000-7000-8000-000000000020",
    displayName: "Bob",
    email: "bob@example.com",
  },
];

const runWithMemoryKv = <A, E>(eff: Effect.Effect<A, E, KeyValueStore.KeyValueStore>) =>
  Effect.runPromise(eff.pipe(Effect.provide(KeyValueStore.layerMemory)));

describe("AuthService", () => {
  it("defaults dev user id and persists updates", async () => {
    await runWithMemoryKv(
      Effect.gen(function* () {
        expect(yield* getSavedDevUserId).toBe(DEV_DEFAULT_USER_ID);
        yield* setSavedDevUserId("0193b8a0-0000-7000-8000-000000000020");
        expect(yield* getSavedDevUserId).toBe("0193b8a0-0000-7000-8000-000000000020");
      }),
    );
  });

  it("returns valid cached bearer session and clears it on sign-out", async () => {
    await runWithMemoryKv(
      Effect.gen(function* () {
        const kv = yield* KeyValueStore.KeyValueStore;
        yield* kv.set(
          OIDC_SESSION_STORAGE_KEY,
          JSON.stringify({
            accessToken: "jwt-token-value",
            expiresAtMs: Date.now() + 300_000,
          }),
        );

        const config = {
          oidcEnabled: true,
          neonAuthUrl: null,
          allowDevAuth: false,
          devUsers: TEST_DEV_USERS,
        };

        const resolved = yield* getActiveAuthResolution(config);
        expect(resolved).toEqual({
          mode: "oidc",
          headers: { authorization: "Bearer jwt-token-value" },
        });

        yield* clearOidcSession;
        const afterClear = yield* getActiveAuthResolution(config);
        expect(afterClear).toEqual({ mode: "unauthenticated" });
      }),
    );
  });

  it("ignores corrupt session JSON and falls back cleanly", async () => {
    await runWithMemoryKv(
      Effect.gen(function* () {
        const kv = yield* KeyValueStore.KeyValueStore;
        yield* kv.set(OIDC_SESSION_STORAGE_KEY, "{not valid json");

        const devResolved = yield* getActiveAuthResolution({
          oidcEnabled: false,
          neonAuthUrl: null,
          allowDevAuth: true,
          devUsers: TEST_DEV_USERS,
        });
        expect(devResolved).toEqual({
          mode: "dev",
          devUserId: DEV_DEFAULT_USER_ID,
          headers: { "x-dev-user-id": DEV_DEFAULT_USER_ID },
        });

        const prodResolved = yield* getActiveAuthResolution({
          oidcEnabled: true,
          neonAuthUrl: null,
          allowDevAuth: false,
          devUsers: TEST_DEV_USERS,
        });
        expect(prodResolved).toEqual({ mode: "unauthenticated" });
      }),
    );
  });

  it("decodes JWT exp claim via Jwt.decodeUnverified and falls back when malformed", () => {
    const header = globalThis.btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const payload = globalThis
      .btoa(JSON.stringify({ exp: 1_800_000_000 }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(Effect.runSync(decodeJwtExpMs(`${header}.${payload}.sig`, 1_000))).toBe(
      1_800_000_000_000,
    );

    const noExpPayload = globalThis.btoa(JSON.stringify({ sub: "user-1" }));
    expect(Effect.runSync(decodeJwtExpMs(`${header}.${noExpPayload}.sig`, 1_000))).toBe(
      1_000 + 14 * 60_000,
    );
    expect(Effect.runSync(decodeJwtExpMs("not-a-jwt", 1_000))).toBe(1_000 + 14 * 60_000);
    expect(Effect.runSync(decodeJwtExpMs(`${header}.%%%invalid-base64%%%.sig`, 1_000))).toBe(
      1_000 + 14 * 60_000,
    );
  });

  it("fails sendNeonEmailOtp with AuthError when neonAuthUrl is missing", async () => {
    const exit = await Effect.runPromiseExit(
      sendNeonEmailOtp(
        { oidcEnabled: true, neonAuthUrl: null, allowDevAuth: false, devUsers: [] },
        "alice@example.com",
      ),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const errOpt = Cause.findErrorOption(exit.cause);
      expect(Option.isSome(errOpt)).toBe(true);
      if (Option.isSome(errOpt)) {
        expect(errOpt.value._tag).toBe("AuthError");
        expect(errOpt.value.reason._tag).toBe("AuthNotConfiguredError");
        expect(errOpt.value.message).toBe("Email sign-in is not configured on this server.");
      }
    }
  });

  it("falls back to the first remaining dev user when the saved dev user was deleted", async () => {
    await runWithMemoryKv(
      Effect.gen(function* () {
        yield* setSavedDevUserId("0193b8a0-0000-7000-8000-999999999999");

        const resolved = yield* getActiveAuthResolution({
          oidcEnabled: false,
          neonAuthUrl: null,
          allowDevAuth: true,
          devUsers: TEST_DEV_USERS,
        });
        expect(resolved).toEqual({
          mode: "dev",
          devUserId: DEV_DEFAULT_USER_ID,
          headers: { "x-dev-user-id": DEV_DEFAULT_USER_ID },
        });
        expect(yield* getSavedDevUserId).toBe(DEV_DEFAULT_USER_ID);
      }),
    );
  });

  const makeMockAuthHttp = (state: {
    online: boolean;
    config: Record<string, unknown>;
    me: Record<string, unknown>;
  }) =>
    HttpClient.make((req) => {
      if (!state.online) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            req,
            new Response(JSON.stringify({ error: "offline" }), {
              status: 503,
              headers: { "content-type": "application/json" },
            }),
          ),
        );
      }
      if (req.url.endsWith("/v1/auth/config")) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            req,
            new Response(JSON.stringify(state.config), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          ),
        );
      }
      if (req.url.endsWith("/v1/me")) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            req,
            new Response(JSON.stringify(state.me), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          ),
        );
      }
      return Effect.succeed(HttpClientResponse.fromWeb(req, new Response(null, { status: 404 })));
    }).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://localhost")));

  const bootstrapWith = (
    kv: KeyValueStore.KeyValueStore,
    http: HttpClient.HttpClient,
    action?: (auth: typeof AuthService.Service) => Effect.Effect<void>,
  ) =>
    AuthService.pipe(
      Effect.flatMap((auth) =>
        auth.bootstrap.pipe(Effect.tap(() => (action ? action(auth) : Effect.void))),
      ),
      Effect.provide(
        AuthService.layerLive.pipe(
          Layer.provide(
            Layer.merge(
              Layer.succeed(HttpClient.HttpClient, http),
              Layer.succeed(KeyValueStore.KeyValueStore, kv),
            ),
          ),
        ),
      ),
    );

  it("preserves cached prod auth config and profile when cold offline with unexpired or expired JWT", async () => {
    await runWithMemoryKv(
      Effect.gen(function* () {
        const kv = yield* KeyValueStore.KeyValueStore;
        const server = {
          online: true,
          config: { oidc_enabled: true, neon_auth_url: null, allow_dev_auth: false, dev_users: [] },
          me: {
            user_id: "0193b8a0-0000-7000-8000-000000000099",
            display_name: "Alice Prod",
            email: "alice@prod.example",
            needs_display_name: false,
          },
        };
        const http = makeMockAuthHttp(server);

        yield* kv.set(
          OIDC_SESSION_STORAGE_KEY,
          JSON.stringify({ accessToken: "live-jwt", expiresAtMs: Date.now() + 300_000 }),
        );
        const online = yield* bootstrapWith(kv, http);
        expect(online.mode).toBe("oidc");
        expect(online.currentUser.displayName).toBe("Alice Prod");

        server.online = false;
        const offlineUnexpired = yield* bootstrapWith(kv, http);
        expect(offlineUnexpired.mode).toBe("oidc");
        expect(offlineUnexpired.auth.allowDevAuth).toBe(false);
        expect(offlineUnexpired.currentUser).toEqual({
          userId: "0193b8a0-0000-7000-8000-000000000099",
          displayName: "Alice Prod",
          email: "alice@prod.example",
          needsDisplayName: false,
        });

        yield* kv.set(
          OIDC_SESSION_STORAGE_KEY,
          JSON.stringify({ accessToken: "expired-jwt", expiresAtMs: Date.now() - 60_000 }),
        );
        const offlineExpired = yield* bootstrapWith(kv, http);
        expect(offlineExpired.mode).toBe("oidc");
        expect(offlineExpired.auth.allowDevAuth).toBe(false);
        expect(offlineExpired.headers).toEqual({ authorization: "Bearer expired-jwt" });
        expect(offlineExpired.currentUser.displayName).toBe("Alice Prod");
      }),
    );
  });

  it("restores cached dev user profile when cold offline instead of falling back to Dev User", async () => {
    await runWithMemoryKv(
      Effect.gen(function* () {
        const kv = yield* KeyValueStore.KeyValueStore;
        const server = {
          online: true,
          config: { oidc_enabled: false, neon_auth_url: null, allow_dev_auth: true, dev_users: [] },
          me: {
            user_id: DEV_DEFAULT_USER_ID,
            display_name: "Joshua Gawley",
            email: "joshua@example.com",
            needs_display_name: false,
          },
        };
        const http = makeMockAuthHttp(server);

        yield* bootstrapWith(kv, http);

        server.online = false;
        const offline = yield* bootstrapWith(kv, http);
        expect(offline.mode).toBe("dev");
        expect(offline.currentUser).toEqual({
          userId: DEV_DEFAULT_USER_ID,
          displayName: "Joshua Gawley",
          email: "joshua@example.com",
          needsDisplayName: false,
        });
      }),
    );
  });

  it("stays unauthenticated offline when cached prod config forbids dev auth", async () => {
    await runWithMemoryKv(
      Effect.gen(function* () {
        const kv = yield* KeyValueStore.KeyValueStore;
        const server = {
          online: true,
          config: { oidc_enabled: true, neon_auth_url: null, allow_dev_auth: false, dev_users: [] },
          me: { user_id: "unused", display_name: "Unused", email: "u@example.com" },
        };
        const http = makeMockAuthHttp(server);

        const online = yield* bootstrapWith(kv, http);
        expect(online.mode).toBe("unauthenticated");

        server.online = false;
        const offline = yield* bootstrapWith(kv, http);
        expect(offline.mode).toBe("unauthenticated");
        expect(offline.auth.allowDevAuth).toBe(false);
      }),
    );
  });

  it("clears cached user profile on signOut", async () => {
    await runWithMemoryKv(
      Effect.gen(function* () {
        const kv = yield* KeyValueStore.KeyValueStore;
        const server = {
          online: true,
          config: { oidc_enabled: true, neon_auth_url: null, allow_dev_auth: false, dev_users: [] },
          me: {
            user_id: "0193b8a0-0000-7000-8000-000000000099",
            display_name: "Alice Prod",
            email: "alice@prod.example",
            needs_display_name: false,
          },
        };
        const http = makeMockAuthHttp(server);

        yield* kv.set(
          OIDC_SESSION_STORAGE_KEY,
          JSON.stringify({ accessToken: "live-jwt", expiresAtMs: Date.now() + 300_000 }),
        );
        yield* bootstrapWith(kv, http, (auth) => auth.signOut);

        expect(yield* kv.get(USER_PROFILE_STORAGE_KEY)).toBeUndefined();
      }),
    );
  });
});
