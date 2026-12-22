/** Email sign-in through the Neon Auth SDK, which only exists for JavaScript. */

interface NeonAuthFetchOptions {
  readonly headers?: Record<string, string>;
}

interface NeonResult<A> {
  readonly data: A | null;
  readonly error: unknown;
}

interface NeonManagedClient {
  token(opts?: {
    readonly fetchOptions?: NeonAuthFetchOptions;
  }): Promise<NeonResult<{ readonly token?: string | null }>>;
  getSession(opts?: {
    readonly fetchOptions?: NeonAuthFetchOptions;
  }): Promise<NeonResult<{ readonly session?: { readonly token?: string | null } | null }>>;
  signOut(): Promise<unknown>;
  readonly emailOtp: {
    sendVerificationOtp(input: {
      readonly email: string;
      readonly type: "sign-in";
    }): Promise<NeonResult<unknown>>;
  };
  readonly signIn: {
    emailOtp(input: { readonly email: string; readonly otp: string }): Promise<NeonResult<unknown>>;
  };
}

const loadNeonClient = async (authUrl: string): Promise<NeonManagedClient> => {
  const [{ createAuthClient }, { BetterAuthVanillaAdapter }] = await Promise.all([
    import("@neon/auth"),
    import("@neon/auth/vanilla"),
  ]);
  return createAuthClient(authUrl, {
    adapter: BetterAuthVanillaAdapter({ fetchOptions: { credentials: "include" } }),
  }) as unknown as NeonManagedClient;
};

const clients = new Map<string, Promise<NeonManagedClient>>();

const clientFor = (authUrl: string): Promise<NeonManagedClient> => {
  const url = authUrl.replace(/\/+$/, "");
  const existing = clients.get(url);
  if (existing) return existing;
  const loading = loadNeonClient(url);
  clients.set(url, loading);
  // The SDK is a lazy chunk, so let a failed download be tried again.
  loading.catch(() => clients.delete(url));
  return loading;
};

const isJwt = (token: string | undefined | null): token is string =>
  typeof token === "string" && token.split(".").length === 3;

export const identityToken = async (
  authUrl: string,
  forceRefresh: boolean,
): Promise<string | undefined> => {
  const client = await clientFor(authUrl);
  const options = forceRefresh
    ? { fetchOptions: { headers: { "X-Force-Fetch": "1" } } }
    : undefined;
  const token = await client.token(options).catch(() => null);
  if (isJwt(token?.data?.token)) return token.data.token;
  const session = await client.getSession(options).catch(() => null);
  const sessionToken = session?.data?.session?.token;
  return isJwt(sessionToken) ? sessionToken : undefined;
};

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

/** Describes a failed sign-in step to the core, as JSON. */
export const describeFailure = (rejected: boolean, error: unknown): string => {
  const fields: { code?: unknown; message?: unknown; statusText?: unknown } =
    typeof error === "object" && error !== null ? error : { message: error };
  return JSON.stringify({
    rejected,
    code: nonEmptyString(fields.code),
    message: nonEmptyString(fields.message) ?? nonEmptyString(fields.statusText),
  });
};

const signInStep = async (
  authUrl: string,
  step: (client: NeonManagedClient) => Promise<{ readonly error: unknown }>,
): Promise<string | undefined> => {
  try {
    const { error } = await step(await clientFor(authUrl));
    return error ? describeFailure(true, error) : undefined;
  } catch (error) {
    return describeFailure(false, error);
  }
};

export const identitySendOtp = (authUrl: string, email: string) =>
  signInStep(authUrl, (neon) => neon.emailOtp.sendVerificationOtp({ email, type: "sign-in" }));

export const identityVerifyOtp = (authUrl: string, email: string, otp: string) =>
  signInStep(authUrl, (neon) => neon.signIn.emailOtp({ email, otp }));

export const identitySignOut = async (authUrl: string): Promise<void> => {
  await (await clientFor(authUrl)).signOut();
};
