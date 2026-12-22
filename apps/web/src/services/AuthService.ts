import { Cache, Clock, Context, Data, Effect, Layer, Option, Ref, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { Jwt } from "effect/jose";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { Api, MemberSummary } from "#/api/generated.ts";

export const DEV_DEFAULT_USER_ID = "0193b8a0-0000-7000-8000-000000000010";
export const DEV_USER_STORAGE_KEY = "jgexpenses:auth:dev-user-id";
export const OIDC_SESSION_STORAGE_KEY = "jgexpenses:auth:oidc-session";
export const AUTH_CONFIG_STORAGE_KEY = "jgexpenses:auth:config";
export const USER_PROFILE_STORAGE_KEY = "jgexpenses:auth:user-profile";

export const UserProfile = Schema.Struct({
  userId: Schema.String,
  displayName: Schema.String,
  email: Schema.String,
  needsDisplayName: Schema.optional(Schema.Boolean),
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

const DEFAULT_AUTH_CONFIG: AuthConfig = {
  oidcEnabled: false,
  neonAuthUrl: null,
  allowDevAuth: true,
  devUsers: [],
};

export class AuthNotConfiguredError extends Data.TaggedError("AuthNotConfiguredError")<{
  readonly message: string;
}> {}

export class OtpRejectedError extends Data.TaggedError("OtpRejectedError")<{
  readonly code?: string | undefined;
  readonly message: string;
}> {}

export class TokenUnavailableError extends Data.TaggedError("TokenUnavailableError")<{
  readonly message: string;
}> {}

export class AuthRequestError extends Data.TaggedError("AuthRequestError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export type AuthErrorReason =
  AuthNotConfiguredError | OtpRejectedError | TokenUnavailableError | AuthRequestError;

export class AuthError extends Data.TaggedError("AuthError")<{
  readonly reason: AuthErrorReason;
}> {
  get message(): string {
    return this.reason.message;
  }
}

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

type NeonClientCache = Cache.Cache<string, NeonManagedClient>;

const loadNeonClient = async (normalizedUrl: string): Promise<NeonManagedClient> => {
  const [{ createAuthClient }, { BetterAuthVanillaAdapter }] = await Promise.all([
    import("@neon/auth"),
    import("@neon/auth/vanilla"),
  ]);
  return createAuthClient(normalizedUrl, {
    adapter: BetterAuthVanillaAdapter({
      fetchOptions: {
        credentials: "include",
      },
    }),
  }) as unknown as NeonManagedClient;
};

const makeNeonClientCache: Effect.Effect<NeonClientCache> = Cache.make({
  capacity: 8,
  lookup: (normalizedUrl: string) => Effect.promise(() => loadNeonClient(normalizedUrl)),
});

const getNeonClient = (
  neonAuthUrl: string,
  clientCache?: NeonClientCache,
): Effect.Effect<NeonManagedClient> => {
  const normalized = neonAuthUrl.replace(/\/+$/, "");
  return clientCache
    ? Cache.get(clientCache, normalized)
    : Effect.promise(() => loadNeonClient(normalized));
};

const AUTH_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  TOO_MANY_ATTEMPTS: "Too many attempts. Request a new code.",
  INVALID_OTP: "That code is invalid or expired. Check your email or request a new one.",
};

const nonEmptyString = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

const extractAuthErrorCode = (err: unknown): string | undefined => {
  if (!err || typeof err !== "object") return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" && code.length > 0 ? code : undefined;
};

const ignoreWithWarning =
  (context: string) =>
  <A, E, R>(eff: Effect.Effect<A, E, R>): Effect.Effect<void, never, R> =>
    eff.pipe(
      Effect.tapError((err) => Effect.logWarning(`${context}: ${String(err)}`)),
      Effect.ignore,
    );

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
    Effect.tapError((err) => Effect.logWarning(`Failed to read saved dev user ID: ${String(err)}`)),
    Effect.orElseSucceed(() => DEV_DEFAULT_USER_ID),
  );

export const setSavedDevUserId = (
  userId: string,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  KeyValueStore.KeyValueStore.use((kv) => kv.set(DEV_USER_STORAGE_KEY, userId)).pipe(
    ignoreWithWarning("Failed to persist dev user ID"),
  );

const readOidcSession: Effect.Effect<OidcSession | null, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) =>
    KeyValueStore.toSchemaStore(kv, OidcSessionSchema).get(OIDC_SESSION_STORAGE_KEY),
  ).pipe(
    Effect.map(Option.getOrNull),
    Effect.tapError((err) => Effect.logWarning(`Failed to read OIDC session: ${String(err)}`)),
    Effect.orElseSucceed(() => null),
  );

const saveOidcSession = (
  session: OidcSession,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  KeyValueStore.KeyValueStore.use((kv) =>
    KeyValueStore.toSchemaStore(kv, OidcSessionSchema).set(OIDC_SESSION_STORAGE_KEY, session),
  ).pipe(ignoreWithWarning("Failed to persist OIDC session"));

export const clearOidcSession: Effect.Effect<void, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) => kv.remove(OIDC_SESSION_STORAGE_KEY)).pipe(
    ignoreWithWarning("Failed to clear OIDC session"),
  );

const AuthConfigSchema = Schema.Struct({
  oidcEnabled: Schema.Boolean,
  neonAuthUrl: Schema.NullOr(Schema.String),
  allowDevAuth: Schema.Boolean,
  devUsers: Schema.Array(UserProfile),
});

const readCachedAuthConfig: Effect.Effect<AuthConfig | null, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) =>
    KeyValueStore.toSchemaStore(kv, AuthConfigSchema).get(AUTH_CONFIG_STORAGE_KEY),
  ).pipe(
    Effect.map(Option.getOrNull),
    Effect.tapError((err) =>
      Effect.logWarning(`Failed to read cached auth config: ${String(err)}`),
    ),
    Effect.orElseSucceed(() => null),
  );

const saveCachedAuthConfig = (
  config: AuthConfig,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  KeyValueStore.KeyValueStore.use((kv) =>
    KeyValueStore.toSchemaStore(kv, AuthConfigSchema).set(AUTH_CONFIG_STORAGE_KEY, config),
  ).pipe(ignoreWithWarning("Failed to persist auth config"));

const readCachedUserProfile: Effect.Effect<UserProfile | null, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) =>
    KeyValueStore.toSchemaStore(kv, UserProfile).get(USER_PROFILE_STORAGE_KEY),
  ).pipe(
    Effect.map(Option.getOrNull),
    Effect.tapError((err) =>
      Effect.logWarning(`Failed to read cached user profile: ${String(err)}`),
    ),
    Effect.orElseSucceed(() => null),
  );

const saveCachedUserProfile = (
  profile: UserProfile,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  KeyValueStore.KeyValueStore.use((kv) =>
    KeyValueStore.toSchemaStore(kv, UserProfile).set(USER_PROFILE_STORAGE_KEY, profile),
  ).pipe(ignoreWithWarning("Failed to persist user profile"));

const clearCachedUserProfile: Effect.Effect<void, never, KeyValueStore.KeyValueStore> =
  KeyValueStore.KeyValueStore.use((kv) => kv.remove(USER_PROFILE_STORAGE_KEY)).pipe(
    ignoreWithWarning("Failed to clear cached user profile"),
  );

const DevAuthConfigExtras = Schema.Struct({
  allow_dev_auth: Schema.optionalKey(Schema.Boolean),
  dev_users: Schema.optionalKey(Schema.Array(MemberSummary)),
});
const decodeDevAuthConfigExtras = Schema.decodeUnknownOption(DevAuthConfigExtras);

const fetchAuthConfigFromServer = (http: HttpClient.HttpClient) =>
  HttpApiClient.makeWith(Api, { httpClient: http }).pipe(
    Effect.flatMap((api) => api.Auth.authConfig()),
    Effect.map((api): AuthConfig => {
      const dev = Option.getOrUndefined(decodeDevAuthConfigExtras(api));
      return {
        oidcEnabled: api.oidc_enabled,
        neonAuthUrl: api.neon_auth_url ?? null,
        allowDevAuth: dev?.allow_dev_auth ?? false,
        devUsers: (dev?.dev_users ?? []).map((u) => ({
          userId: u.user_id,
          displayName: u.display_name,
          email: u.email,
        })),
      };
    }),
  );

export const fetchAuthConfig = (http: HttpClient.HttpClient): Effect.Effect<AuthConfig> =>
  fetchAuthConfigFromServer(http).pipe(
    Effect.tapError((err) =>
      Effect.logWarning(
        `Failed to fetch auth config, falling back to dev defaults: ${String(err)}`,
      ),
    ),
    Effect.orElseSucceed(() => DEFAULT_AUTH_CONFIG),
  );

const loadAuthConfig = (
  http: HttpClient.HttpClient,
): Effect.Effect<AuthConfig, never, KeyValueStore.KeyValueStore> =>
  fetchAuthConfigFromServer(http).pipe(
    Effect.tap((cfg) => saveCachedAuthConfig(cfg)),
    Effect.catch((err) =>
      readCachedAuthConfig.pipe(
        Effect.flatMap((cached) => {
          if (cached !== null) {
            return Effect.logWarning(
              `Failed to fetch auth config, using cached config: ${String(err)}`,
            ).pipe(Effect.as(cached));
          }
          return Effect.logWarning(
            `Failed to fetch auth config, falling back to dev defaults: ${String(err)}`,
          ).pipe(Effect.as(DEFAULT_AUTH_CONFIG));
        }),
      ),
    ),
  );

const isJwt = (token: string | undefined | null): token is string =>
  typeof token === "string" && token.split(".").length === 3;

const decodeExpClaim = Schema.decodeUnknownOption(Schema.Finite);

export const decodeJwtExpMs = (token: string, nowMs?: number): Effect.Effect<number> =>
  Effect.gen(function* () {
    const now = nowMs ?? (yield* Clock.currentTimeMillis);
    const fallback = now + 14 * 60_000;
    return yield* Jwt.decodeUnverified(token).pipe(
      Effect.map(({ claims }) =>
        decodeExpClaim(claims.exp).pipe(
          Option.map((exp) => exp * 1000),
          Option.getOrElse(() => fallback),
        ),
      ),
      Effect.orElseSucceed(() => fallback),
    );
  });

const fetchNeonJwt = (
  client: NeonManagedClient,
  forceRefresh = false,
): Effect.Effect<string | null> =>
  Effect.gen(function* () {
    const reqOpts = forceRefresh
      ? { fetchOptions: { headers: { "X-Force-Fetch": "1" } } }
      : undefined;
    const tokenRes = yield* Effect.tryPromise({
      try: () => client.token(reqOpts),
      catch: () => undefined,
    }).pipe(Effect.option);
    if (Option.isSome(tokenRes) && isJwt(tokenRes.value.data?.token)) {
      return tokenRes.value.data.token;
    }
    const sessionRes = yield* Effect.tryPromise({
      try: () => client.getSession(reqOpts),
      catch: () => undefined,
    }).pipe(Effect.option);
    const sessionToken = Option.isSome(sessionRes) ? sessionRes.value.data?.session?.token : null;
    return isJwt(sessionToken) ? sessionToken : null;
  });

/** Runs one OTP call, turning thrown and returned failures into `AuthError`s. */
const callNeonOtp = (
  config: AuthConfig,
  clientCache: NeonClientCache | undefined,
  fallback: string,
  call: (client: NeonManagedClient) => Promise<{ readonly error: unknown }>,
): Effect.Effect<NeonManagedClient, AuthError> =>
  Effect.gen(function* () {
    if (!config.neonAuthUrl) {
      return yield* new AuthError({
        reason: new AuthNotConfiguredError({
          message: "Email sign-in is not configured on this server.",
        }),
      });
    }
    const client = yield* getNeonClient(config.neonAuthUrl, clientCache);
    const { error } = yield* Effect.tryPromise({
      try: () => call(client),
      catch: (cause) =>
        new AuthError({
          reason: new AuthRequestError({ message: formatAuthError(cause, fallback), cause }),
        }),
    });
    if (error) {
      return yield* new AuthError({
        reason: new OtpRejectedError({
          code: extractAuthErrorCode(error),
          message: formatAuthError(error, fallback),
        }),
      });
    }
    return client;
  });

export const sendNeonEmailOtp = (
  config: AuthConfig,
  email: string,
  clientCache?: NeonClientCache,
): Effect.Effect<void, AuthError> =>
  callNeonOtp(config, clientCache, "Could not send sign-in code.", (client) =>
    client.emailOtp.sendVerificationOtp({ email: email.trim(), type: "sign-in" }),
  ).pipe(Effect.asVoid);

export const verifyNeonEmailOtp = (
  config: AuthConfig,
  email: string,
  otp: string,
  clientCache?: NeonClientCache,
): Effect.Effect<void, AuthError, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const client = yield* callNeonOtp(config, clientCache, "Invalid or expired code.", (neon) =>
      neon.signIn.emailOtp({ email: email.trim(), otp: otp.trim() }),
    );
    const jwt = yield* fetchNeonJwt(client, true);
    if (!jwt) {
      return yield* new AuthError({
        reason: new TokenUnavailableError({
          message: "Signed in, but could not retrieve an access token. Please try again.",
        }),
      });
    }
    yield* saveOidcSession({
      accessToken: jwt,
      expiresAtMs: yield* decodeJwtExpMs(jwt),
    });
  });

export const signOutAuth = (
  config: AuthConfig,
  clientCache?: NeonClientCache,
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> => {
  const neonAuthUrl = config.neonAuthUrl;
  return clearOidcSession.pipe(
    Effect.andThen(
      neonAuthUrl
        ? getNeonClient(neonAuthUrl, clientCache).pipe(
            Effect.flatMap((client) =>
              Effect.tryPromise({
                try: () => client.signOut(),
                catch: (err) => err,
              }),
            ),
            ignoreWithWarning("Failed to sign out from Neon Auth"),
          )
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

interface ResolvedAuthWithSession {
  readonly resolution: AuthResolution;
  readonly oidcSession: OidcSession | null;
}

const tryRefreshNeonSession = (
  neonAuthUrl: string,
  hasExisting: boolean,
  clientCache?: NeonClientCache,
): Effect.Effect<ResolvedAuthWithSession | null, never, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const client = yield* getNeonClient(neonAuthUrl, clientCache);
    const refreshedJwt = yield* fetchNeonJwt(client, hasExisting);
    if (!refreshedJwt) return null;
    const oidcSession: OidcSession = {
      accessToken: refreshedJwt,
      expiresAtMs: yield* decodeJwtExpMs(refreshedJwt),
    };
    yield* saveOidcSession(oidcSession);
    return { resolution: oidcResolution(refreshedJwt), oidcSession };
  });

const resolveDevSession = (
  devUsers: readonly UserProfile[],
): Effect.Effect<ResolvedAuthWithSession, never, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const saved = yield* getSavedDevUserId;
    const isKnown = devUsers.length === 0 || devUsers.some((u) => u.userId === saved);
    const devUserId = isKnown ? saved : (devUsers[0]?.userId ?? saved);
    if (!isKnown) {
      yield* setSavedDevUserId(devUserId);
    }
    return {
      resolution: { mode: "dev", devUserId, headers: { "x-dev-user-id": devUserId } },
      oidcSession: null,
    };
  });

const resolveAuthWithSession = (
  config: AuthConfig,
  clientCache?: NeonClientCache,
): Effect.Effect<ResolvedAuthWithSession, never, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const existing = yield* readOidcSession;
    const neonAuthUrl = config.neonAuthUrl;

    if (neonAuthUrl) {
      if (existing && existing.expiresAtMs - Date.now() > 60_000) {
        return { resolution: oidcResolution(existing.accessToken), oidcSession: existing };
      }
      const refreshed = yield* tryRefreshNeonSession(neonAuthUrl, existing !== null, clientCache);
      if (refreshed) return refreshed;
    }

    if (existing && canReuseSession(existing, config.allowDevAuth)) {
      return { resolution: oidcResolution(existing.accessToken), oidcSession: existing };
    }

    if (config.allowDevAuth) {
      return yield* resolveDevSession(config.devUsers);
    }

    return { resolution: { mode: "unauthenticated" }, oidcSession: null };
  });

export const getActiveAuthResolution = (
  config: AuthConfig,
  clientCache?: NeonClientCache,
): Effect.Effect<AuthResolution, never, KeyValueStore.KeyValueStore> =>
  resolveAuthWithSession(config, clientCache).pipe(Effect.map((r) => r.resolution));

const fallbackUserProfile = (
  resolved: Exclude<AuthResolution, { readonly mode: "unauthenticated" }>,
  authConfig: AuthConfig,
  cachedProfile: UserProfile | null,
): UserProfile => {
  if (resolved.mode === "oidc") {
    return cachedProfile !== null && cachedProfile.userId.length > 0
      ? cachedProfile
      : emptyUserProfile;
  }
  if (cachedProfile !== null && cachedProfile.userId === resolved.devUserId) {
    return cachedProfile;
  }
  return (
    authConfig.devUsers.find((u) => u.userId === resolved.devUserId) ?? {
      userId: resolved.devUserId,
      displayName: "Dev User",
      email: "dev@local.jgexpenses",
    }
  );
};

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
    setProfile(profile: UserProfile): Effect.Effect<void>;
    readonly clearSavedDevUser: Effect.Effect<void>;
    readonly signOut: Effect.Effect<void>;
  }
>()("app/AuthService") {
  static readonly layerLive = Layer.effect(
    AuthService,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;
      const kv = yield* KeyValueStore.KeyValueStore;
      const clientCache = yield* makeNeonClientCache;
      const provideKv = <A, E>(
        eff: Effect.Effect<A, E, KeyValueStore.KeyValueStore>,
      ): Effect.Effect<A, E> => Effect.provideService(eff, KeyValueStore.KeyValueStore, kv);

      const stateRef = yield* Ref.make<{
        readonly configLoaded: boolean;
        readonly authConfig: AuthConfig;
        readonly authMode: AuthMode;
        readonly authHeaders: Readonly<Record<string, string>>;
        readonly oidcSession: OidcSession | null;
        readonly currentUser: UserProfile;
      }>({
        configLoaded: false,
        authConfig: DEFAULT_AUTH_CONFIG,
        authMode: "dev",
        authHeaders: { "x-dev-user-id": DEV_DEFAULT_USER_ID },
        oidcSession: null,
        currentUser: emptyUserProfile,
      });

      const toAuthState = (authMode: AuthMode, authConfig: AuthConfig): AuthState => ({
        mode: authMode,
        oidcEnabled: authConfig.oidcEnabled,
        neonAuthEnabled: Boolean(authConfig.neonAuthUrl),
        allowDevAuth: authConfig.allowDevAuth,
        devUsers: [...authConfig.devUsers],
      });

      const ensureAuthConfig: Effect.Effect<AuthConfig> = Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        if (state.configLoaded) return state.authConfig;
        const cfg = yield* provideKv(loadAuthConfig(http));
        yield* Ref.update(stateRef, (s) => ({ ...s, authConfig: cfg, configLoaded: true }));
        return cfg;
      });

      const bootstrap: Effect.Effect<AuthSessionSnapshot> = Effect.gen(function* () {
        const authConfig = yield* provideKv(loadAuthConfig(http));
        const { resolution: resolved, oidcSession } = yield* provideKv(
          resolveAuthWithSession(authConfig, clientCache),
        );

        if (resolved.mode === "unauthenticated") {
          yield* Ref.set(stateRef, {
            configLoaded: true,
            authConfig,
            authMode: resolved.mode,
            authHeaders: {},
            oidcSession: null,
            currentUser: emptyUserProfile,
          });
          return {
            mode: resolved.mode,
            currentUser: emptyUserProfile,
            auth: toAuthState(resolved.mode, authConfig),
            headers: {},
          };
        }

        const headers = resolved.headers;
        const meHttpClient = HttpClient.retryTransient(
          HttpClient.mapRequest(http, (req) => HttpClientRequest.setHeaders(req, headers)),
          {
            schedule: Schedule.exponential("250 millis").pipe(Schedule.jittered),
            times: 2,
          },
        );
        const meOpt = yield* HttpApiClient.makeWith(Api, {
          httpClient: meHttpClient,
        }).pipe(
          Effect.flatMap((api) => api.Auth.me()),
          Effect.map(
            (u): UserProfile => ({
              userId: u.user_id,
              displayName: u.display_name,
              email: u.email,
              needsDisplayName: u.needs_display_name,
            }),
          ),
          Effect.option,
        );

        let currentUser: UserProfile;
        if (Option.isSome(meOpt)) {
          currentUser = meOpt.value;
          yield* provideKv(saveCachedUserProfile(currentUser));
        } else {
          currentUser = fallbackUserProfile(
            resolved,
            authConfig,
            yield* provideKv(readCachedUserProfile),
          );
        }

        yield* Ref.set(stateRef, {
          configLoaded: true,
          authConfig,
          authMode: resolved.mode,
          authHeaders: headers,
          oidcSession,
          currentUser,
        });

        return {
          mode: resolved.mode,
          currentUser,
          auth: toAuthState(resolved.mode, authConfig),
          headers,
        };
      });

      const getHeaders: Effect.Effect<Readonly<Record<string, string>>> = Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        if (state.configLoaded) {
          if (
            state.authMode === "oidc" &&
            state.oidcSession !== null &&
            state.oidcSession.expiresAtMs - Date.now() > 60_000
          ) {
            return state.authHeaders;
          }
          if (state.authMode === "dev") {
            return state.authHeaders;
          }
        }
        const { resolution: resolved, oidcSession } = yield* provideKv(
          resolveAuthWithSession(state.authConfig, clientCache),
        );
        const headers = resolved.mode === "unauthenticated" ? {} : resolved.headers;
        yield* Ref.update(stateRef, (s) => ({
          ...s,
          authMode: resolved.mode,
          authHeaders: headers,
          oidcSession,
        }));
        return headers;
      });

      const getState = Ref.get(stateRef).pipe(
        Effect.map((s) => ({
          currentUser: s.currentUser,
          auth: toAuthState(s.authMode, s.authConfig),
        })),
      );

      const switchDevUser = (userId: string): Effect.Effect<void> =>
        provideKv(setSavedDevUserId(userId)).pipe(
          Effect.andThen(
            Ref.update(stateRef, (s) => ({
              ...s,
              authMode: "dev" as const,
              authHeaders: { "x-dev-user-id": userId },
              oidcSession: null,
            })),
          ),
        );

      const sendEmailOtp = (email: string): Effect.Effect<void, AuthError> =>
        ensureAuthConfig.pipe(Effect.flatMap((cfg) => sendNeonEmailOtp(cfg, email, clientCache)));

      const verifyEmailOtp = (email: string, otp: string): Effect.Effect<void, AuthError> =>
        ensureAuthConfig.pipe(
          Effect.flatMap((cfg) => provideKv(verifyNeonEmailOtp(cfg, email, otp, clientCache))),
          Effect.tap(() =>
            provideKv(readOidcSession).pipe(
              Effect.flatMap((oidcSession) =>
                oidcSession
                  ? Ref.update(stateRef, (s) => ({
                      ...s,
                      authMode: "oidc" as const,
                      authHeaders: { authorization: `Bearer ${oidcSession.accessToken}` },
                      oidcSession,
                    }))
                  : Effect.void,
              ),
            ),
          ),
        );

      const setProfile = (profile: UserProfile): Effect.Effect<void> =>
        provideKv(saveCachedUserProfile(profile)).pipe(
          Effect.andThen(
            Ref.update(stateRef, (s) => ({
              ...s,
              currentUser: profile,
              authConfig: {
                ...s.authConfig,
                devUsers: s.authConfig.devUsers.map((u) =>
                  u.userId === profile.userId ? profile : u,
                ),
              },
            })),
          ),
        );

      const clearSavedDevUser: Effect.Effect<void> = provideKv(
        KeyValueStore.KeyValueStore.use((kvStore) => kvStore.remove(DEV_USER_STORAGE_KEY)).pipe(
          ignoreWithWarning("Failed to clear saved dev user ID"),
        ),
      );

      const signOut: Effect.Effect<void> = Effect.gen(function* () {
        const state = yield* Ref.get(stateRef);
        yield* provideKv(signOutAuth(state.authConfig, clientCache));
        yield* provideKv(clearCachedUserProfile);
        yield* Ref.update(stateRef, (s) => ({
          ...s,
          authHeaders: {},
          oidcSession: null,
          currentUser: emptyUserProfile,
        }));
      });

      return AuthService.of({
        bootstrap,
        getHeaders,
        getState,
        switchDevUser,
        sendEmailOtp,
        verifyEmailOtp,
        setProfile,
        clearSavedDevUser,
        signOut,
      });
    }),
  );
}
