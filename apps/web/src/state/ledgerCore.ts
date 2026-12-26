import initWasm from "#/wasm/jgexpenses_core_wasm.js";

const wasmUrl = new URL("../wasm/jgexpenses_core_wasm_bg.wasm", import.meta.url).href;

declare global {
  /** Set in the page's head by `startupPreloadPlugin`. */
  var ledgerCoreResponse: Promise<Response> | undefined;
}

const RETRY_DELAYS_MS = [250, 750] as const;
const STALE_RELOAD_STORAGE_KEY = "jgexpenses:wasm-stale-reload";

let ready = false;
let inFlight: Promise<void> | null = null;

export interface LedgerCoreLoadDeps {
  readonly wasmUrl: string;
  readonly init: (opts?: {
    readonly module_or_path?: string | BufferSource | Promise<Response>;
  }) => Promise<unknown>;
  /** The request the page started before this script loaded, if it did. */
  readonly earlyResponse?: Promise<Response> | undefined;
  readonly fetchWasm: (url: string) => Promise<Response>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly getStaleReloadUrl: () => string | null;
  readonly setStaleReloadUrl: (url: string) => void;
  readonly clearStaleReloadUrl: () => void;
  readonly reloadPage: () => void;
  readonly hasWindow: boolean;
}

const isStaleAssetResponse = (res: Response): boolean => {
  if (res.status === 404) return true;
  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  return contentType.includes("text/html");
};

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const safeGetSessionItem = (key: string): string | null => {
  try {
    return typeof globalThis.sessionStorage !== "undefined"
      ? globalThis.sessionStorage.getItem(key)
      : null;
  } catch {
    return null;
  }
};

const safeSetSessionItem = (key: string, value: string): void => {
  try {
    if (typeof globalThis.sessionStorage !== "undefined") {
      globalThis.sessionStorage.setItem(key, value);
    }
  } catch {
    // Ignore private-browsing storage errors.
  }
};

const safeRemoveSessionItem = (key: string): void => {
  try {
    if (typeof globalThis.sessionStorage !== "undefined") {
      globalThis.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore private-browsing storage errors.
  }
};

const browserDeps = (): LedgerCoreLoadDeps => ({
  wasmUrl,
  init: (opts) => initWasm(opts),
  earlyResponse: globalThis.ledgerCoreResponse,
  fetchWasm: (url) => fetch(url, { cache: "reload" }),
  sleep: defaultSleep,
  getStaleReloadUrl: () => safeGetSessionItem(STALE_RELOAD_STORAGE_KEY),
  setStaleReloadUrl: (url) => safeSetSessionItem(STALE_RELOAD_STORAGE_KEY, url),
  clearStaleReloadUrl: () => safeRemoveSessionItem(STALE_RELOAD_STORAGE_KEY),
  reloadPage: () => {
    globalThis.window.location.reload();
  },
  hasWindow: typeof globalThis.window !== "undefined",
});

class StaleWasmAssetError extends Error {}

const fetchAndInitWasmBytes = async (deps: LedgerCoreLoadDeps): Promise<void> => {
  const res = await deps.fetchWasm(deps.wasmUrl);
  if (isStaleAssetResponse(res)) {
    if (deps.hasWindow && deps.getStaleReloadUrl() !== deps.wasmUrl) {
      deps.setStaleReloadUrl(deps.wasmUrl);
      deps.reloadPage();
    }
    throw new StaleWasmAssetError("App updated; reloading…");
  }
  if (!res.ok) {
    throw new Error(`failed to fetch Wasm: ${res.status} ${res.statusText}`);
  }
  const bytes = await res.arrayBuffer();
  await deps.init({ module_or_path: bytes });
};

export const loadLedgerCoreWith = async (
  deps: LedgerCoreLoadDeps,
  wasm?: BufferSource,
): Promise<void> => {
  if (wasm !== undefined) {
    await deps.init({ module_or_path: wasm });
    ready = true;
    return;
  }

  let lastError: unknown;
  try {
    await deps.init({ module_or_path: deps.earlyResponse ?? deps.wasmUrl });
    deps.clearStaleReloadUrl();
    ready = true;
    return;
  } catch (err) {
    lastError = err;
  }

  for (const delayMs of RETRY_DELAYS_MS) {
    await deps.sleep(delayMs);
    try {
      await fetchAndInitWasmBytes(deps);
      deps.clearStaleReloadUrl();
      ready = true;
      return;
    } catch (err) {
      if (err instanceof StaleWasmAssetError) {
        throw err;
      }
      lastError = err;
    }
  }

  throw lastError;
};

/** Loads the Rust ledger core. Its exports throw until this resolves. */
export const loadLedgerCore = (wasm?: BufferSource): Promise<void> => {
  if (ready) return Promise.resolve();
  if (wasm !== undefined) {
    return loadLedgerCoreWith(browserDeps(), wasm);
  }
  if (inFlight !== null) return inFlight;
  inFlight = loadLedgerCoreWith(browserDeps()).finally(() => {
    if (!ready) {
      inFlight = null;
    }
  });
  return inFlight;
};

export const ledgerCoreReady = (): boolean => ready;
