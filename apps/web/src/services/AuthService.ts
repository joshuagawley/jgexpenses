import { createAuthClient } from "@neon/auth";
import { BetterAuthVanillaAdapter } from "@neon/auth/vanilla";
import { Effect, Schema } from "effect";
import { type HttpClient, HttpClientRequest } from "effect/http";

export const DEV_DEFAULT_USER_ID = "0193b8a0-0000-7000-8000-000000000010";
export const DEV_USER_STORAGE_KEY = "jgexpenses:auth:dev-user-id";
export const OIDC_SESSION_STORAGE_KEY = "jgexpenses:auth:oidc-session";
export const PKCE_STATE_STORAGE_KEY = "jgexpenses:auth:pkce-state";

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
  readonly oidcIssuer: string | null;
  readonly oidcClientId: string | null;
  readonly allowDevAuth: boolean;
  readonly devUsers: readonly UserProfile[];
}

interface OidcSession {
  readonly accessToken: string;
  readonly refreshToken?: string | undefined;
  readonly expiresAtMs: number;
  readonly tokenEndpoint?: string | undefined;
}

interface PkcePendingState {
  readonly state: string;
  readonly codeVerifier: string;
  readonly tokenEndpoint: string;
  readonly redirectUri: string;
  readonly returnHash: string;
}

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

const AuthConfigApiFromJson = Schema.fromJsonString(
  Schema.Struct({
    oidc_enabled: Schema.Boolean,
    neon_auth_url: Schema.optional(Schema.NullOr(Schema.String)),
    oidc_issuer: Schema.NullOr(Schema.String),
    oidc_client_id: Schema.NullOr(Schema.String),
    allow_dev_auth: Schema.Boolean,
    dev_users: Schema.Array(
      Schema.Struct({
        user_id: Schema.String,
        display_name: Schema.String,
        email: Schema.String,
      }),
    ),
  }),
);
const decodeAuthConfigApi = Schema.decodeUnknownEffect(AuthConfigApiFromJson);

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

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return globalThis.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};

const randomVerifier = (byteLength = 32): string => {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
};

const sha256Base64Url = async (input: string): Promise<string> => {
  const encoded = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoded);
  return toBase64Url(new Uint8Array(digest));
};

export const getSavedDevUserId = (): string => {
  if (typeof globalThis.window === "undefined") return DEV_DEFAULT_USER_ID;
  return globalThis.window.localStorage?.getItem(DEV_USER_STORAGE_KEY) || DEV_DEFAULT_USER_ID;
};

export const setSavedDevUserId = (userId: string): void => {
  if (typeof globalThis.window === "undefined") return;
  globalThis.window.localStorage?.setItem(DEV_USER_STORAGE_KEY, userId);
};

const readOidcSession = (): OidcSession | null => {
  if (typeof globalThis.window === "undefined") return null;
  const raw = globalThis.window.localStorage?.getItem(OIDC_SESSION_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<OidcSession>;
    if (typeof parsed.accessToken === "string" && typeof parsed.expiresAtMs === "number") {
      return {
        accessToken: parsed.accessToken,
        refreshToken: typeof parsed.refreshToken === "string" ? parsed.refreshToken : undefined,
        expiresAtMs: parsed.expiresAtMs,
        tokenEndpoint: typeof parsed.tokenEndpoint === "string" ? parsed.tokenEndpoint : undefined,
      };
    }
  } catch {
    // ignore malformed session
  }
  return null;
};

const saveOidcSession = (session: OidcSession): void => {
  if (typeof globalThis.window === "undefined") return;
  globalThis.window.localStorage?.setItem(OIDC_SESSION_STORAGE_KEY, JSON.stringify(session));
};

export const clearOidcSession = (): void => {
  if (typeof globalThis.window === "undefined") return;
  globalThis.window.localStorage?.removeItem(OIDC_SESSION_STORAGE_KEY);
};

export const fetchAuthConfig = (http: HttpClient.HttpClient): Effect.Effect<AuthConfig> =>
  HttpClientRequest.get("/v1/auth/config").pipe(
    http.execute,
    Effect.flatMap((res) => res.text),
    Effect.flatMap(decodeAuthConfigApi),
    Effect.map((api) => ({
      oidcEnabled: api.oidc_enabled,
      neonAuthUrl: api.neon_auth_url ?? null,
      oidcIssuer: api.oidc_issuer,
      oidcClientId: api.oidc_client_id,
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
        oidcIssuer: null,
        oidcClientId: null,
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

export const verifyNeonEmailOtp = async (
  config: AuthConfig,
  email: string,
  otp: string,
): Promise<void> => {
  if (!config.neonAuthUrl) {
    throw new Error("Email sign-in is not configured on this server.");
  }
  const client = getNeonAuthClient(config.neonAuthUrl);
  try {
    const res = await client.signIn.emailOtp({
      email: email.trim(),
      otp: otp.trim(),
    });
    if (res.error) {
      throw new Error(formatAuthError(res.error, "Invalid or expired code."));
    }
  } catch (err) {
    throw new Error(formatAuthError(err, "Invalid or expired code."));
  }

  const jwt = await fetchNeonJwt(config.neonAuthUrl, true);
  if (!jwt) {
    throw new Error("Signed in, but could not retrieve an access token. Please try again.");
  }
  saveOidcSession({
    accessToken: jwt,
    expiresAtMs: decodeJwtExpMs(jwt),
  });
};

export const signOutAuth = async (config: AuthConfig): Promise<void> => {
  clearOidcSession();
  if (config.neonAuthUrl) {
    try {
      await getNeonAuthClient(config.neonAuthUrl).signOut();
    } catch {
      // ignore network failure on offline sign-out
    }
  }
};

const selectBearerToken = (payload: {
  readonly access_token?: string;
  readonly id_token?: string;
}): string | undefined => {
  if (isJwt(payload.id_token)) return payload.id_token;
  if (isJwt(payload.access_token)) return payload.access_token;
  return payload.id_token || payload.access_token;
};

export const completeOidcCallbackIfPresent = async (config: AuthConfig): Promise<void> => {
  if (typeof globalThis.window === "undefined") return;
  const url = new URL(globalThis.window.location.href);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) return;

  const pendingRaw = globalThis.window.sessionStorage?.getItem(PKCE_STATE_STORAGE_KEY);
  if (!pendingRaw) return;
  globalThis.window.sessionStorage?.removeItem(PKCE_STATE_STORAGE_KEY);

  let pending: PkcePendingState;
  try {
    pending = JSON.parse(pendingRaw) as PkcePendingState;
  } catch {
    return;
  }
  if (pending.state !== state || !config.oidcClientId) return;

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: config.oidcClientId,
    code,
    redirect_uri: pending.redirectUri,
    code_verifier: pending.codeVerifier,
  });

  const resp = await globalThis.fetch(pending.tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!resp.ok) {
    throw new Error(`OIDC token exchange failed (${resp.status})`);
  }

  const tokenPayload = (await resp.json()) as {
    access_token?: string;
    id_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  const bearer = selectBearerToken(tokenPayload);
  if (!bearer) throw new Error("OIDC provider returned no token");

  const expiresInMs = (tokenPayload.expires_in ?? 3600) * 1000;
  saveOidcSession({
    accessToken: bearer,
    refreshToken: tokenPayload.refresh_token,
    expiresAtMs: Date.now() + expiresInMs,
    tokenEndpoint: pending.tokenEndpoint,
  });

  const cleanHash = pending.returnHash || "#/";
  globalThis.window.history.replaceState({}, "", `${url.pathname}${cleanHash}`);
};

export const startOidcLogin = async (config: AuthConfig, returnHash: string): Promise<void> => {
  if (typeof globalThis.window === "undefined") return;
  if (!config.oidcIssuer || !config.oidcClientId) {
    throw new Error("OIDC is not configured on this server.");
  }

  const discoveryUrl = `${config.oidcIssuer.replace(/\/+$/, "")}/.well-known/openid-configuration`;
  const resp = await globalThis.fetch(discoveryUrl);
  if (!resp.ok) throw new Error(`OIDC discovery failed (${resp.status})`);
  const discovery = (await resp.json()) as {
    authorization_endpoint?: string;
    token_endpoint?: string;
  };
  if (!discovery.authorization_endpoint || !discovery.token_endpoint) {
    throw new Error("OIDC discovery missing authorization or token endpoint");
  }

  const state = randomVerifier(16);
  const codeVerifier = randomVerifier(32);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const redirectUri = `${globalThis.window.location.origin}${globalThis.window.location.pathname}`;

  const pending: PkcePendingState = {
    state,
    codeVerifier,
    tokenEndpoint: discovery.token_endpoint,
    redirectUri,
    returnHash,
  };
  globalThis.window.sessionStorage?.setItem(PKCE_STATE_STORAGE_KEY, JSON.stringify(pending));

  const authUrl = new URL(discovery.authorization_endpoint);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", config.oidcClientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", "openid profile email offline_access");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  globalThis.window.location.assign(authUrl.toString());
};

export const getActiveAuthResolution = async (
  config: AuthConfig,
): Promise<
  | { readonly mode: "oidc"; readonly headers: Record<string, string> }
  | { readonly mode: "dev"; readonly devUserId: string; readonly headers: Record<string, string> }
  | { readonly mode: "unauthenticated" }
> => {
  const existing = readOidcSession();

  if (config.neonAuthUrl) {
    if (existing && existing.expiresAtMs - Date.now() > 60_000) {
      return {
        mode: "oidc",
        headers: { authorization: `Bearer ${existing.accessToken}` },
      };
    }

    const refreshedJwt = await fetchNeonJwt(config.neonAuthUrl, existing !== null);
    if (refreshedJwt) {
      saveOidcSession({
        accessToken: refreshedJwt,
        expiresAtMs: decodeJwtExpMs(refreshedJwt),
      });
      return {
        mode: "oidc",
        headers: { authorization: `Bearer ${refreshedJwt}` },
      };
    }

    if (existing && (existing.expiresAtMs > Date.now() || !config.allowDevAuth)) {
      return {
        mode: "oidc",
        headers: { authorization: `Bearer ${existing.accessToken}` },
      };
    }

    if (config.allowDevAuth) {
      const devUserId = getSavedDevUserId();
      return {
        mode: "dev",
        devUserId,
        headers: { "x-dev-user-id": devUserId },
      };
    }

    return { mode: "unauthenticated" };
  }

  if (existing) {
    if (
      existing.expiresAtMs - Date.now() < 60_000 &&
      existing.refreshToken &&
      existing.tokenEndpoint &&
      config.oidcClientId
    ) {
      try {
        const body = new URLSearchParams({
          grant_type: "refresh_token",
          client_id: config.oidcClientId,
          refresh_token: existing.refreshToken,
        });
        const resp = await globalThis.fetch(existing.tokenEndpoint, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: body.toString(),
        });
        if (resp.ok) {
          const payload = (await resp.json()) as {
            access_token?: string;
            id_token?: string;
            refresh_token?: string;
            expires_in?: number;
          };
          const bearer = selectBearerToken(payload);
          if (bearer) {
            const updated: OidcSession = {
              accessToken: bearer,
              refreshToken: payload.refresh_token ?? existing.refreshToken,
              expiresAtMs: Date.now() + (payload.expires_in ?? 3600) * 1000,
              tokenEndpoint: existing.tokenEndpoint,
            };
            saveOidcSession(updated);
            return {
              mode: "oidc",
              headers: { authorization: `Bearer ${updated.accessToken}` },
            };
          }
        }
      } catch {
        // offline or refresh failed; keep existing token until expired
      }
    }

    if (existing.expiresAtMs > Date.now() || !config.allowDevAuth) {
      return {
        mode: "oidc",
        headers: { authorization: `Bearer ${existing.accessToken}` },
      };
    }
  }

  if (config.allowDevAuth) {
    const devUserId = getSavedDevUserId();
    return {
      mode: "dev",
      devUserId,
      headers: { "x-dev-user-id": devUserId },
    };
  }

  return { mode: "unauthenticated" };
};
