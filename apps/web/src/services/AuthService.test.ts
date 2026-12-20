import { Cause, Effect, Exit, Option } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { describe, expect, it } from "vitest";
import {
  clearOidcSession,
  DEV_DEFAULT_USER_ID,
  decodeJwtExpMs,
  getActiveAuthResolution,
  getSavedDevUserId,
  OIDC_SESSION_STORAGE_KEY,
  sendNeonEmailOtp,
  setSavedDevUserId,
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
});
