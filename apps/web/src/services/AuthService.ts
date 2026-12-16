import { createAuthClient } from "@neon/auth";
import { BetterAuthVanillaAdapter } from "@neon/auth/vanilla";
import { Context, Data, Effect, Layer, Option, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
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

export class AuthError extends Data.TaggedError("AuthError")<{
  readonly reason: string;
}> {}

export interface AuthSessionSnapshot {
  readonly mode: AuthMode;
  readonly currentUser: UserProfile;
  readonly auth: AuthState;
  readonly headers: Readonly<Record<string, string>>;
}

const emptyUserProfile: UserProfile = {
  userId: "",
  displayName: "",
  email: "",
};

const OidcSessionSchema = Schema.Struct({
  accessToken: Schema.String,
  expiresAtMs: Schema.Number,
});
type OidcSession = typeof OidcSessionSchema.Type;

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

const AUTH_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  TOO_MANY_ATTEMPTS: "Too many attempts. Request a new code.",
  INVALID_OTP: "That code is invalid or expired. Check your email or request a new one.",
};

const nonEmptyString = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

const formatAuthError = (err: unknown, fallback: string): string => {
  const direct = nonEmptyString(err);
  if (direct !== null) return direct;
  if (!err || typeof err !== "object") return fallback;

  const maybe = err as { message?: unknown; code?: unknown; statusText?: unknown };
  if (typeof maybe.code === "string" && maybe.code in AUTH_ERROR_MESSAGES) {
    return AUTH_ERROR_MESSAGES[maybe.code] ?? fallback;
  }
  return nonEmptyString(maybe.message) ?? nonEmptyString(maybe.statusText) ?? fallback;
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
          devUsers: [],
        }),
      ),
    );

const isJwt = (token: string | undefined | null): token is string =>
  typeof token === "string" && token.split(".").length === 3;

const JwtPayloadSchema = Schema.Struct({
  exp: Schema.optional(Schema.Finite),
});
const decodeJwtPayload = Schema.decodeUnknownOption(Schema.fromJsonString(JwtPayloadSchema));

export const decodeJwtExpMs = (token: string, nowMs = Date.now()): number => {
  const fallback = nowMs + 14 * 60_000;
  const payloadPart = token.split(".")[1];
  if (!payloadPart) return fallback;
  try {
    const base64 = payloadPart.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    return decodeJwtPayload(globalThis.atob(padded)).pipe(
      Option.flatMap((payload) =>
        payload.exp !== undefined ? Option.some(payload.exp * 1000) : Option.none(),
      ),
      Option.getOrElse(() => fallback),
    );
  } catch {
    return fallback;
  }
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

const oidcResolution = (accessToken: string): AuthResolution => ({
  mode: "oidc",
  headers: { authorization: `Bearer ${accessToken}` },
});

const canReuseSession = (existing: OidcSession | null, allowDevAuth: boolean): boolean =>
  existing !== null && (existing.expiresAtMs > Date.now() || !allowDevAuth);

const tryRefreshNeonSession = (
  neonAuthUrl: string,
  hasExisting: boolean,
): Effect.Effect<AuthResolution | null, never, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const refreshedJwt = yield* Effect.promise(() => fetchNeonJwt(neonAuthUrl, hasExisting));
    if (!refreshedJwt) return null;
    yield* saveOidcSession({
      accessToken: refreshedJwt,
      expiresAtMs: decodeJwtExpMs(refreshedJwt),
    });
    return oidcResolution(refreshedJwt);
  });

export const getActiveAuthResolution = (
  config: AuthConfig,
): Effect.Effect<AuthResolution, never, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const existing = yield* readOidcSession;
    const neonAuthUrl = config.neonAuthUrl;

    if (neonAuthUrl) {
      if (existing && existing.expiresAtMs - Date.now() > 60_000) {
        return oidcResolution(existing.accessToken);
      }
      const refreshed = yield* tryRefreshNeonSession(neonAuthUrl, existing !== null);
      if (refreshed) return refreshed;
    }

    if (existing && canReuseSession(existing, config.allowDevAuth)) {
      return oidcResolution(existing.accessToken);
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

export class AuthService extends Context.Service<
  AuthService,
  {
    readonly bootstrap: Effect.Effect<AuthSessionSnapshot>;
    readonly getHeaders: Effect.Effect<Readonly<Record<string, string>>>;
    readonly getState: Effect.Effect<{
      readonly currentUser: UserProfile;
      readonly auth: AuthState;
    }>;
    switchDevUser(userId: string): Effect.Effect<void>;
    sendEmailOtp(email: string): Effect.Effect<void, AuthError>;
    verifyEmailOtp(email: string, otp: string): Effect.Effect<void, AuthError>;
    readonly signOut: Effect.Effect<void>;
  }
>()("app/AuthService") {
  static readonly layerLive = Layer.effect(
    AuthService,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;
      const kv = yield* KeyValueStore.KeyValueStore;
      const provideKv = <A, E>(
        eff: Effect.Effect<A, E, KeyValueStore.KeyValueStore>,
      ): Effect.Effect<A, E> => Effect.provideService(eff, KeyValueStore.KeyValueStore, kv);

      let configLoaded = false;
      let cachedAuthConfig: AuthConfig = {
        oidcEnabled: false,
        neonAuthUrl: null,
        allowDevAuth: true,
        devUsers: [],
      };
      let authMode: AuthMode = "dev";
      let authHeaders: Record<string, string> = { "x-dev-user-id": DEV_DEFAULT_USER_ID };
      let currentUser: UserProfile = emptyUserProfile;

      const toAuthState = (): AuthState => ({
        mode: authMode,
        oidcEnabled: cachedAuthConfig.oidcEnabled,
        neonAuthEnabled: Boolean(cachedAuthConfig.neonAuthUrl),
        allowDevAuth: cachedAuthConfig.allowDevAuth,
        devUsers: [...cachedAuthConfig.devUsers],
      });

      const ensureAuthConfig: Effect.Effect<AuthConfig> = Effect.suspend(() =>
        configLoaded
          ? Effect.succeed(cachedAuthConfig)
          : fetchAuthConfig(http).pipe(
              Effect.tap((cfg) =>
                Effect.sync(() => {
                  cachedAuthConfig = cfg;
                  configLoaded = true;
                }),
              ),
            ),
      );

      const bootstrap: Effect.Effect<AuthSessionSnapshot> = Effect.gen(function* () {
        cachedAuthConfig = yield* fetchAuthConfig(http);
        configLoaded = true;

        const resolved = yield* provideKv(getActiveAuthResolution(cachedAuthConfig));
        authMode = resolved.mode;

        if (resolved.mode === "unauthenticated") {
          authHeaders = {};
          currentUser = emptyUserProfile;
          return {
            mode: authMode,
            currentUser,
            auth: toAuthState(),
            headers: authHeaders,
          };
        }

        authHeaders = resolved.headers;
        const meOpt = yield* makeApiClient(
          HttpClient.mapRequest(http, (req) => HttpClientRequest.setHeaders(req, authHeaders)),
        )
          .me(undefined)
          .pipe(
            Effect.map(
              (u): UserProfile => ({
                userId: u.user_id,
                displayName: u.display_name,
                email: u.email,
              }),
            ),
            Effect.option,
          );

        if (Option.isSome(meOpt)) {
          currentUser = meOpt.value;
        } else if (resolved.mode === "dev") {
          currentUser = cachedAuthConfig.devUsers.find((u) => u.userId === resolved.devUserId) ?? {
            userId: resolved.devUserId,
            displayName: "Dev User",
            email: "dev@local.jgexpenses",
          };
        }

        return {
          mode: authMode,
          currentUser,
          auth: toAuthState(),
          headers: authHeaders,
        };
      });

      const getHeaders: Effect.Effect<Readonly<Record<string, string>>> = provideKv(
        getActiveAuthResolution(cachedAuthConfig),
      ).pipe(
        Effect.map((resolved) => {
          authMode = resolved.mode;
          authHeaders = resolved.mode === "unauthenticated" ? {} : resolved.headers;
          return authHeaders;
        }),
      );

      const getState = Effect.sync(() => ({
        currentUser,
        auth: toAuthState(),
      }));

      const switchDevUser = (userId: string): Effect.Effect<void> =>
        provideKv(setSavedDevUserId(userId));

      const sendEmailOtp = (email: string): Effect.Effect<void, AuthError> =>
        ensureAuthConfig.pipe(
          Effect.flatMap((cfg) =>
            Effect.tryPromise({
              try: () => sendNeonEmailOtp(cfg, email),
              catch: (e) =>
                new AuthError({
                  reason: e instanceof Error ? e.message : String(e),
                }),
            }),
          ),
        );

      const verifyEmailOtp = (email: string, otp: string): Effect.Effect<void, AuthError> =>
        ensureAuthConfig.pipe(
          Effect.flatMap((cfg) =>
            provideKv(verifyNeonEmailOtp(cfg, email, otp)).pipe(
              Effect.mapError(
                (e) =>
                  new AuthError({
                    reason: e instanceof Error ? e.message : String(e),
                  }),
              ),
            ),
          ),
        );

      const signOut: Effect.Effect<void> = provideKv(signOutAuth(cachedAuthConfig)).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            authHeaders = {};
            currentUser = emptyUserProfile;
          }),
        ),
      );

      return AuthService.of({
        bootstrap,
        getHeaders,
        getState,
        switchDevUser,
        sendEmailOtp,
        verifyEmailOtp,
        signOut,
      });
    }),
  );
}
