import { BrowserKeyValueStore } from "@effect/platform-browser";
import { Duration, Effect, Exit, Layer, Schedule } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import initWasm from "#/wasm/jgexpenses_core_wasm.js";

const wasmUrl = new URL("../wasm/jgexpenses_core_wasm_bg.wasm", import.meta.url).href;

declare global {
  /** Set in the page's head by `startupPreloadPlugin`. */
  var ledgerCoreResponse: Promise<Response> | undefined;
}

const STALE_RELOAD_STORAGE_KEY = "jgexpenses:wasm-stale-reload";

let ready = false;

export interface LedgerCoreRuntime {
  readonly wasmUrl: string;
  readonly init: (opts?: {
    readonly module_or_path?: string | BufferSource | Promise<Response>;
  }) => Promise<unknown>;
  /** The request the page started before this script loaded, if it did. */
  readonly earlyResponse?: Promise<Response> | undefined;
  readonly fetchWasm: (url: string) => Promise<Response>;
  readonly reloadPage: () => void;
  readonly hasWindow: boolean;
}

const isStaleAssetResponse = (res: Response): boolean => {
  if (res.status === 404) return true;
  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  return contentType.includes("text/html");
};

const browserRuntime = (): LedgerCoreRuntime => ({
  wasmUrl,
  init: (opts) => initWasm(opts),
  earlyResponse: globalThis.ledgerCoreResponse,
  fetchWasm: (url) => fetch(url, { cache: "reload" }),
  reloadPage: () => {
    globalThis.window.location.reload();
  },
  hasWindow: typeof globalThis.window !== "undefined",
});

const sessionStorageLayer = BrowserKeyValueStore.layerSessionStorage.pipe(
  Layer.catchCause(() => KeyValueStore.layerMemory),
);

class StaleWasmAssetError extends Error {}

const fetchAndInitWasmBytes = (
  runtime: LedgerCoreRuntime,
): Effect.Effect<void, unknown, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const kv = yield* KeyValueStore.KeyValueStore;
    const res = yield* Effect.tryPromise(() => runtime.fetchWasm(runtime.wasmUrl));
    if (isStaleAssetResponse(res)) {
      const seen = yield* kv
        .get(STALE_RELOAD_STORAGE_KEY)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (runtime.hasWindow && seen !== runtime.wasmUrl) {
        yield* kv.set(STALE_RELOAD_STORAGE_KEY, runtime.wasmUrl).pipe(Effect.ignore);
        runtime.reloadPage();
      }
      return yield* Effect.fail(new StaleWasmAssetError("App updated; reloading…"));
    }
    if (!res.ok) {
      return yield* Effect.fail(new Error(`failed to fetch Wasm: ${res.status} ${res.statusText}`));
    }
    const bytes = yield* Effect.tryPromise(() => res.arrayBuffer());
    yield* Effect.tryPromise(() => runtime.init({ module_or_path: bytes }));
  });

const finishLoad = Effect.gen(function* () {
  const kv = yield* KeyValueStore.KeyValueStore;
  yield* kv.remove(STALE_RELOAD_STORAGE_KEY).pipe(Effect.ignore);
  ready = true;
});

export const loadLedgerCoreWith = (
  runtime: LedgerCoreRuntime,
  wasm?: BufferSource,
): Effect.Effect<void, unknown, KeyValueStore.KeyValueStore> => {
  if (wasm !== undefined) {
    return Effect.tryPromise(() => runtime.init({ module_or_path: wasm })).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          ready = true;
        }),
      ),
    );
  }

  return Effect.tryPromise(() =>
    runtime.init({ module_or_path: runtime.earlyResponse ?? runtime.wasmUrl }),
  ).pipe(
    Effect.catch(() =>
      Effect.sleep("250 millis").pipe(
        Effect.andThen(
          fetchAndInitWasmBytes(runtime).pipe(
            Effect.retry({
              schedule: Schedule.duration("750 millis"),
              while: (err) => !(err instanceof StaleWasmAssetError),
            }),
          ),
        ),
      ),
    ),
    Effect.andThen(finishLoad),
  );
};

const cachedBrowserLoad = Effect.runSync(
  Effect.cachedWithTTL(
    Effect.suspend(() => loadLedgerCoreWith(browserRuntime())).pipe(
      Effect.provide(sessionStorageLayer),
    ),
    (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
  ),
);

/** Loads the Rust ledger core. Its exports throw until this resolves. */
export const loadLedgerCore = (wasm?: BufferSource): Effect.Effect<void, unknown> =>
  Effect.suspend(() => {
    if (ready) return Effect.void;
    if (wasm !== undefined) {
      return loadLedgerCoreWith(browserRuntime(), wasm).pipe(Effect.provide(sessionStorageLayer));
    }
    return cachedBrowserLoad;
  });

export const ledgerCoreReady = (): boolean => ready;
