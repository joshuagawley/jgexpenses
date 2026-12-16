import { createAuthClient } from "@neon/auth";
import { BetterAuthVanillaAdapter } from "@neon/auth/vanilla";
import { Effect, Option, Schema } from "effect";
import type { HttpClient } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { make as makeApiClient } from "../api/generated.ts";

export const DEV_DEFAULT_USER_ID = "0193b8a0-0000-7000-8000-000000000010";
export const DEV_USER_STORAGE_KEY = "jgexpenses:auth:dev-user-id";
export const OIDC_SESSION_STORAGE_KEY = "jgexpenses:auth:oidc-session";

export const UserProfile = Schema.Struct({
  userId: Schema.String,
  displayName: Schema.String,
  email: Schema.String,
});
export type UserProfile = typeof UserProfile.Type;

export const AuthMode = Schema.Literals(["oidc", "dev", "unauthenticated"]);
export type AuthMode = typeof AuthMode.Type;

export const AuthState = Schema.Struct({
  mode: AuthMode,
  oidcEnabled: Schema.Boolean,
  neonAuthEnabled: Schema.Boolean,
  allowDevAuth: Schema.Boolean,
  devUsers: Schema.Array(UserProfile),
});
export type AuthState = typeof AuthState.Type;

export interface AuthConfig {
  readonly oidcEnabled: boolean;
  readonly neonAuthUrl: string | null;
  readonly allowDevAuth: boolean;
  readonly devUsers: readonly UserProfile[];
}

const OidcSessionSchema = Schema.Struct({
  accessToken: Schema.String,
  expiresAtMs: Schema.Number,
});
type OidcSession = typeof OidcSessionSchema.Type;

export const FALLBACK_DEV_USERS: readonly UserProfile[] = [
  {
    userId: DEV_DEFAULT_USER_ID,
    displayName: "Joshua Gawley",
    email: "self@joshuagawley.com",
  },
  {
    userId: "0193b8a0-0000-7000-8000-000000000020",
    displayName: "Nicholas Gawley",
    email: "nicholas@example.com",
  },
  {
    userId: "0193b8a0-0000-7000-8000-000000000030",
    displayName: "Megan S",
    email: "megan@example.com",
  },
  {
    userId: "0193b8a0-0000-7000-8000-000000000040",
    displayName: "Rowan Browning",
    email: "rowan@example.com",
  },
  {
    userId: "0193b8a0-0000-7000-8000-000000000050",
    displayName: "Dom K",
    email: "dom@example.com",
  },
  {
    userId: "0193b8a0-0000-7000-8000-000000000060",
    displayName: "Splodge",
    email: "splodge@example.com",
  },
];

interface NeonAuthFetchOptions {
  readonly headers?: Record<string, string>;
}

interface NeonManagedClient {
  token(opts?: { readonly fetchOptions?: NeonAuthFetchOptions }): Promise<{
    readonly data: { readonly token?: string | null } | null;
    readonly error: unknown;
  }>;
  getSession(opts?: { readonly fetchOptions?: NeonAuthFetchOptions }): Promise<{
    readonly data: { readonly session?: { readonly token?: string | null } | null } | null;
    readonly error: unknown;
  }>;
  signOut(): Promise<unknown>;
  readonly emailOtp: {
    sendVerificationOtp(input: {
      readonly email: string;
      readonly type: "sign-in" | "email-verification" | "forget-password";
    }): Promise<{ readonly data: unknown; readonly error: unknown }>;
  };
  readonly signIn: {
    emailOtp(input: {
      readonly email: string;
      readonly otp: string;
    }): Promise<{ readonly data: unknown; readonly error: unknown }>;
  };
}

const neonClientCache = new Map<string, NeonManagedClient>();

const getNeonAuthClient = (neonAuthUrl: string): NeonManagedClient => {
  const normalized = neonAuthUrl.replace(/\/+$/, "");
  const existing = neonClientCache.get(normalized);
  if (existing) return existing;
  const created = createAuthClient(normalized, {
    adapter: BetterAuthVanillaAdapter({
      fetchOptions: {
        credentials: "include",
      },
    }),
  }) as unknown as NeonManagedClient;
  neonClientCache.set(normalized, created);
  return created;
};

const formatAuthError = (err: unknown, fallback: string): string => {
  if (typeof err === "string" && err.length > 0) return err;
  if (err && typeof err === "object") {
    const maybe = err as { message?: unknown; code?: unknown; statusText?: unknown };
    if (maybe.code === "TOO_MANY_ATTEMPTS") {
      return "Too many attempts. Request a new code.";
    }
    if (maybe.code === "INVALID_OTP") {
      return "That code is invalid or expired. Check your email or request a new one.";
    }
    if (typeof maybe.message === "string" && maybe.message.length > 0) {
      return maybe.message;
    }
    if (typeof maybe.statusText === "string" && maybe.statusText.length > 0) {
      return maybe.statusText;
    }
  }
  return fallback;
};

export const getSavedDevUserId: Effect.Effect<string, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) => kv.get(DEV_USER_STORAGE_KEY)).pipe(
    Effect.map((saved) => (saved && saved.length > 0 ? saved : DEV_DEFAULT_USER_ID)),
    Effect.orElseSucceed(() => DEV_DEFAULT_USER_ID),
  );

export const setSavedDevUserId = (
  userId: string,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  KeyValueStore.KeyValueStore.use((kv) => kv.set(DEV_USER_STORAGE_KEY, userId)).pipe(Effect.ignore);

const readOidcSession: Effect.Effect<OidcSession | null, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) =>
    KeyValueStore.toSchemaStore(kv, OidcSessionSchema).get(OIDC_SESSION_STORAGE_KEY),
  ).pipe(
    Effect.map(Option.getOrNull),
    Effect.orElseSucceed(() => null),
  );

const saveOidcSession = (
  session: OidcSession,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  KeyValueStore.KeyValueStore.use((kv) =>
    KeyValueStore.toSchemaStore(kv, OidcSessionSchema).set(OIDC_SESSION_STORAGE_KEY, session),
  ).pipe(Effect.ignore);

export const clearOidcSession: Effect.Effect<void, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) => kv.remove(OIDC_SESSION_STORAGE_KEY)).pipe(Effect.ignore);

export const fetchAuthConfig = (http: HttpClient.HttpClient): Effect.Effect<AuthConfig> =>
  makeApiClient(http)
    .authConfig(undefined)
    .pipe(
      Effect.map((api) => ({
        oidcEnabled: api.oidc_enabled,
        neonAuthUrl: api.neon_auth_url ?? null,
        allowDevAuth: api.allow_dev_auth,
        devUsers: api.dev_users.map((u) => ({
          userId: u.user_id,
          displayName: u.display_name,
          email: u.email,
        })),
      })),
      Effect.orElseSucceed(
        (): AuthConfig => ({
          oidcEnabled: false,
          neonAuthUrl: null,
          allowDevAuth: true,
          devUsers: FALLBACK_DEV_USERS,
        }),
      ),
    );

const isJwt = (token: string | undefined | null): token is string =>
  typeof token === "string" && token.split(".").length === 3;

const decodeJwtExpMs = (token: string): number => {
  const fallback = Date.now() + 14 * 60_000;
  try {
    const payloadPart = token.split(".")[1];
    if (!payloadPart) return fallback;
    const base64 = payloadPart.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const payload = JSON.parse(globalThis.atob(padded)) as { exp?: unknown };
    if (typeof payload.exp === "number" && Number.isFinite(payload.exp)) {
      return payload.exp * 1000;
    }
  } catch {
    // ignore malformed JWT payload
  }
  return fallback;
};

const fetchNeonJwt = async (neonAuthUrl: string, forceRefresh = false): Promise<string | null> => {
  const client = getNeonAuthClient(neonAuthUrl);
  const reqOpts = forceRefresh
    ? { fetchOptions: { headers: { "X-Force-Fetch": "1" } } }
    : undefined;
  try {
    const tokenRes = await client.token(reqOpts);
    const direct = tokenRes.data?.token;
    if (isJwt(direct)) return direct;
  } catch {
    // fallback to getSession below
  }
  try {
    const sessionRes = await client.getSession(reqOpts);
    const sessionToken = sessionRes.data?.session?.token;
    if (isJwt(sessionToken)) return sessionToken;
  } catch {
    // no active session or offline
  }
  return null;
};

export const sendNeonEmailOtp = async (config: AuthConfig, email: string): Promise<void> => {
  if (!config.neonAuthUrl) {
    throw new Error("Email sign-in is not configured on this server.");
  }
  const client = getNeonAuthClient(config.neonAuthUrl);
  try {
    const res = await client.emailOtp.sendVerificationOtp({
      email: email.trim(),
      type: "sign-in",
    });
    if (res.error) {
      throw new Error(formatAuthError(res.error, "Could not send sign-in code."));
    }
  } catch (err) {
    throw new Error(formatAuthError(err, "Could not send sign-in code."));
  }
};

export const verifyNeonEmailOtp = (
  config: AuthConfig,
  email: string,
  otp: string,
): Effect.Effect<void, Error, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const neonAuthUrl = config.neonAuthUrl;
    if (!neonAuthUrl) {
      return yield* Effect.fail(new Error("Email sign-in is not configured on this server."));
    }
    yield* Effect.tryPromise({
      try: async () => {
        const client = getNeonAuthClient(neonAuthUrl);
        const res = await client.signIn.emailOtp({
          email: email.trim(),
          otp: otp.trim(),
        });
        if (res.error) {
          throw new Error(formatAuthError(res.error, "Invalid or expired code."));
        }
      },
      catch: (err) => new Error(formatAuthError(err, "Invalid or expired code.")),
    });

    const jwt = yield* Effect.tryPromise({
      try: () => fetchNeonJwt(neonAuthUrl, true),
      catch: (err) => new Error(formatAuthError(err, "Could not retrieve an access token.")),
    });
    if (!jwt) {
      return yield* Effect.fail(
        new Error("Signed in, but could not retrieve an access token. Please try again."),
      );
    }
    yield* saveOidcSession({
      accessToken: jwt,
      expiresAtMs: decodeJwtExpMs(jwt),
    });
  });

export const signOutAuth = (
  config: AuthConfig,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> => {
  const neonAuthUrl = config.neonAuthUrl;
  return clearOidcSession.pipe(
    Effect.andThen(
      neonAuthUrl
        ? Effect.tryPromise({
            try: () => getNeonAuthClient(neonAuthUrl).signOut(),
            catch: () => undefined,
          }).pipe(Effect.ignore)
        : Effect.void,
    ),
  );
};

export type AuthResolution =
  | { readonly mode: "oidc"; readonly headers: Record<string, string> }
  | { readonly mode: "dev"; readonly devUserId: string; readonly headers: Record<string, string> }
  | { readonly mode: "unauthenticated" };

export const getActiveAuthResolution = (
  config: AuthConfig,
): Effect.Effect<AuthResolution, never, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const existing = yield* readOidcSession;
    const neonAuthUrl = config.neonAuthUrl;

    if (neonAuthUrl) {
      if (existing && existing.expiresAtMs - Date.now() > 60_000) {
        return {
          mode: "oidc",
          headers: { authorization: `Bearer ${existing.accessToken}` },
        } satisfies AuthResolution;
      }

      const refreshedJwt = yield* Effect.promise(() =>
        fetchNeonJwt(neonAuthUrl, existing !== null),
      );
      if (refreshedJwt) {
        yield* saveOidcSession({
          accessToken: refreshedJwt,
          expiresAtMs: decodeJwtExpMs(refreshedJwt),
        });
        return {
          mode: "oidc",
          headers: { authorization: `Bearer ${refreshedJwt}` },
        } satisfies AuthResolution;
      }

      if (existing && (existing.expiresAtMs > Date.now() || !config.allowDevAuth)) {
        return {
          mode: "oidc",
          headers: { authorization: `Bearer ${existing.accessToken}` },
        } satisfies AuthResolution;
      }
    } else if (existing && (existing.expiresAtMs > Date.now() || !config.allowDevAuth)) {
      return {
        mode: "oidc",
        headers: { authorization: `Bearer ${existing.accessToken}` },
      } satisfies AuthResolution;
    }

    if (config.allowDevAuth) {
      const devUserId = yield* getSavedDevUserId;
      return {
        mode: "dev",
        devUserId,
        headers: { "x-dev-user-id": devUserId },
      } satisfies AuthResolution;
    }

    return { mode: "unauthenticated" } satisfies AuthResolution;
  });
