import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { registerServiceWorker, type ServiceWorkerRegistrationLike } from "#/pwa/registerSw.ts";
import { buildServiceWorkerSource, SW_CACHE_PREFIX } from "#/pwa/swSource.ts";
import { startupPreloadTags } from "#/pwa/vitePreloadPlugin.ts";
import {
  collectPublicFiles,
  computeCacheVersion,
  writeServiceWorkerForOutDir,
} from "#/pwa/vitePwaPlugin.ts";

interface MockCache {
  readonly store: Map<string, Response>;
  match(key: string | Request): Promise<Response | undefined>;
  put(key: string | Request, value: Response): Promise<void>;
}

const keyOf = (key: string | Request): string =>
  typeof key === "string" ? key : new URL(key.url).pathname;

const createMockSwEnv = (
  source: string,
  fetchImpl: (request: Request) => Promise<Response>,
  initialCaches: Record<string, Record<string, Response>> = {},
) => {
  const buckets = new Map<string, MockCache>();
  const ensureBucket = (name: string): MockCache => {
    const existing = buckets.get(name);
    if (existing) return existing;
    const store = new Map<string, Response>();
    const cache: MockCache = {
      store,
      match: (key) => Promise.resolve(store.get(keyOf(key))?.clone()),
      put: (key, value) => {
        store.set(keyOf(key), value.clone());
        return Promise.resolve();
      },
    };
    buckets.set(name, cache);
    return cache;
  };

  for (const [name, entries] of Object.entries(initialCaches)) {
    const bucket = ensureBucket(name);
    for (const [url, res] of Object.entries(entries)) {
      bucket.store.set(url, res);
    }
  }

  const caches = {
    open: async (name: string) => ensureBucket(name),
    keys: async () => [...buckets.keys()],
    delete: async (name: string) => buckets.delete(name),
  };

  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const skipWaiting = vi.fn(() => Promise.resolve());
  const claim = vi.fn(() => Promise.resolve());
  const fetchSpy = vi.fn((input: string | Request) =>
    fetchImpl(typeof input === "string" ? new Request(input) : input),
  );

  const selfObj = {
    location: new URL("https://jgexpenses.example/sw.js"),
    skipWaiting,
    clients: { claim },
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
  };

  const runner = new Function("self", "caches", "fetch", "Request", "URL", source);
  runner(
    selfObj,
    caches,
    fetchSpy,
    class MockRequest {
      readonly url: string;
      readonly method: string;
      readonly cache: RequestCache;
      readonly mode: RequestMode;

      constructor(input: string | URL, init?: RequestInit) {
        const raw = typeof input === "string" ? input : input.toString();
        this.url = raw.startsWith("http") ? raw : `https://jgexpenses.example${raw}`;
        this.method = init?.method ?? "GET";
        this.cache = init?.cache ?? "default";
        this.mode = init?.mode ?? "cors";
      }
    },
    URL,
  );

  const dispatchInstall = async () => {
    const pending: Array<Promise<unknown>> = [];
    for (const fn of listeners.get("install") ?? []) {
      fn({ waitUntil: (p: Promise<unknown>) => pending.push(p) });
    }
    await Promise.all(pending);
  };

  const dispatchActivate = async () => {
    const pending: Array<Promise<unknown>> = [];
    for (const fn of listeners.get("activate") ?? []) {
      fn({ waitUntil: (p: Promise<unknown>) => pending.push(p) });
    }
    await Promise.all(pending);
  };

  const dispatchFetch = (request: {
    readonly url: string;
    readonly method?: string;
    readonly cache?: RequestCache;
    readonly mode?: RequestMode;
  }): { readonly responded: boolean; readonly response?: Promise<Response> } => {
    let response: Promise<Response> | undefined;
    for (const fn of listeners.get("fetch") ?? []) {
      fn({
        request: {
          method: request.method ?? "GET",
          url: request.url,
          cache: request.cache ?? "default",
          mode: request.mode ?? "cors",
        },
        respondWith: (p: Promise<Response>) => {
          response = p;
        },
      });
    }
    return response !== undefined ? { responded: true, response } : { responded: false };
  };

  return {
    buckets,
    fetchSpy,
    skipWaiting,
    claim,
    dispatchInstall,
    dispatchActivate,
    dispatchFetch,
  };
};

const PRECACHE_URLS = [
  "/index.html",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/apple-touch-icon.png",
  "/icons/icon-192.png",
  "/assets/geist-latin-wght-normal-abc123.woff2",
  "/assets/jgexpenses_core_wasm_bg-def456.wasm",
  "/assets/index-123.js",
];

describe("buildServiceWorkerSource", () => {
  it("precaches shell and hashed assets with appropriate cache modes and calls skipWaiting", async () => {
    const source = buildServiceWorkerSource({ version: "v1abc", precacheUrls: PRECACHE_URLS });
    const env = createMockSwEnv(source, (req) =>
      Promise.resolve(new Response(`body:${req.url}`, { status: 200 })),
    );

    await env.dispatchInstall();

    expect(env.skipWaiting).toHaveBeenCalledTimes(1);
    const cache = env.buckets.get(`${SW_CACHE_PREFIX}v1abc`);
    expect(cache).toBeDefined();
    for (const url of PRECACHE_URLS) {
      expect(cache?.store.has(url)).toBe(true);
    }

    const indexCall = env.fetchSpy.mock.calls.find(([req]) =>
      (typeof req === "string" ? req : req.url).endsWith("/index.html"),
    );
    const wasmCall = env.fetchSpy.mock.calls.find(([req]) =>
      (typeof req === "string" ? req : req.url).endsWith(".wasm"),
    );
    const indexReq = indexCall?.[0] as Request | undefined;
    const wasmReq = wasmCall?.[0] as Request | undefined;
    expect(indexReq?.cache).toBe("reload");
    expect(wasmReq?.cache).toBe("default");
  });

  it("fails install when any precache request returns a non-OK response", async () => {
    const source = buildServiceWorkerSource({ version: "vfail", precacheUrls: PRECACHE_URLS });
    const env = createMockSwEnv(source, (req) => {
      const status = req.url.endsWith(".wasm") ? 500 : 200;
      return Promise.resolve(new Response("err", { status }));
    });

    await expect(env.dispatchInstall()).rejects.toThrow("Failed to precache");
    expect(env.skipWaiting).not.toHaveBeenCalled();
  });

  it("cleans up old shell caches on activate without deleting unrelated caches", async () => {
    const source = buildServiceWorkerSource({ version: "vnew", precacheUrls: PRECACHE_URLS });
    const env = createMockSwEnv(
      source,
      () => Promise.resolve(new Response("ok", { status: 200 })),
      {
        [`${SW_CACHE_PREFIX}vold`]: { "/index.html": new Response("old") },
        [`${SW_CACHE_PREFIX}vnew`]: { "/index.html": new Response("new") },
        "unrelated-cache": { "/other": new Response("keep") },
      },
    );

    await env.dispatchActivate();

    expect(env.claim).toHaveBeenCalledTimes(1);
    expect(env.buckets.has(`${SW_CACHE_PREFIX}vold`)).toBe(false);
    expect(env.buckets.has(`${SW_CACHE_PREFIX}vnew`)).toBe(true);
    expect(env.buckets.has("unrelated-cache")).toBe(true);
  });

  it("serves precached app shell for offline navigations and precached assets offline", async () => {
    const source = buildServiceWorkerSource({ version: "voffline", precacheUrls: PRECACHE_URLS });
    const envReady = createMockSwEnv(source, () => Promise.reject(new TypeError("offline")), {
      [`${SW_CACHE_PREFIX}voffline`]: {
        "/index.html": new Response("<!doctype html>shell", { status: 200 }),
        "/assets/geist-latin-wght-normal-abc123.woff2": new Response("font-bytes", {
          status: 200,
        }),
        "/assets/jgexpenses_core_wasm_bg-def456.wasm": new Response("wasm-bytes", {
          status: 200,
        }),
      },
    });

    const rootNav = envReady.dispatchFetch({
      url: "https://jgexpenses.example/",
      mode: "navigate",
    });
    expect(rootNav.responded).toBe(true);
    expect(await (await rootNav.response)?.text()).toBe("<!doctype html>shell");

    const deepNav = envReady.dispatchFetch({
      url: "https://jgexpenses.example/groups/abc",
      mode: "navigate",
    });
    expect(deepNav.responded).toBe(true);
    expect(await (await deepNav.response)?.text()).toBe("<!doctype html>shell");

    const wasmFetch = envReady.dispatchFetch({
      url: "https://jgexpenses.example/assets/jgexpenses_core_wasm_bg-def456.wasm",
    });
    expect(wasmFetch.responded).toBe(true);
    expect(await (await wasmFetch.response)?.text()).toBe("wasm-bytes");

    const fontFetch = envReady.dispatchFetch({
      url: "https://jgexpenses.example/assets/geist-latin-wght-normal-abc123.woff2",
    });
    expect(fontFetch.responded).toBe(true);
    expect(await (await fontFetch.response)?.text()).toBe("font-bytes");
  });

  it("ignores API, health, docs, OpenAPI, sw.js, POST, and cross-origin requests", () => {
    const source = buildServiceWorkerSource({ version: "vbypass", precacheUrls: PRECACHE_URLS });
    const env = createMockSwEnv(source, () => Promise.resolve(new Response("ok", { status: 200 })));

    const ignored = [
      { url: "https://jgexpenses.example/v1/groups" },
      { url: "https://jgexpenses.example/healthz" },
      { url: "https://jgexpenses.example/openapi.json" },
      { url: "https://jgexpenses.example/docs" },
      { url: "https://jgexpenses.example/docs/" },
      { url: "https://jgexpenses.example/sw.js" },
      { url: "https://jgexpenses.example/index.html", method: "POST" },
      { url: "https://other.example/assets/index-123.js" },
    ];
    for (const req of ignored) {
      expect(env.dispatchFetch(req).responded).toBe(false);
    }
  });

  it("refetches reload requests, avoids caching HTML or 404 hashed assets, and falls back to cache offline", async () => {
    const source = buildServiceWorkerSource({ version: "vreload", precacheUrls: PRECACHE_URLS });
    const wasmUrl = "https://jgexpenses.example/assets/jgexpenses_core_wasm_bg-def456.wasm";
    const wasmPath = "/assets/jgexpenses_core_wasm_bg-def456.wasm";

    const envHtml = createMockSwEnv(
      source,
      () =>
        Promise.resolve(
          new Response("<!doctype html>stale", {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
        ),
      {
        [`${SW_CACHE_PREFIX}vreload`]: {
          [wasmPath]: new Response("good-wasm", { status: 200 }),
        },
      },
    );
    const htmlResp = await envHtml.dispatchFetch({ url: wasmUrl, cache: "reload" }).response;
    expect(await htmlResp?.text()).toBe("<!doctype html>stale");
    expect(
      await envHtml.buckets.get(`${SW_CACHE_PREFIX}vreload`)?.store.get(wasmPath)?.text(),
    ).toBe("good-wasm");

    const envOffline = createMockSwEnv(source, () => Promise.reject(new TypeError("offline")), {
      [`${SW_CACHE_PREFIX}vreload`]: {
        [wasmPath]: new Response("cached-wasm", { status: 200 }),
      },
    });
    const fallbackResp = await envOffline.dispatchFetch({ url: wasmUrl, cache: "reload" }).response;
    expect(await fallbackResp?.text()).toBe("cached-wasm");
  });
});

describe("vitePwaPlugin helpers", () => {
  it("computes deterministic order-independent versions that change with content", () => {
    const v1 = computeCacheVersion([
      { url: "/b.js", content: "two" },
      { url: "/a.js", content: "one" },
    ]);
    const v2 = computeCacheVersion([
      { url: "/a.js", content: "one" },
      { url: "/b.js", content: "two" },
    ]);
    const v3 = computeCacheVersion([
      { url: "/a.js", content: "one!" },
      { url: "/b.js", content: "two" },
    ]);
    expect(v1).toMatch(/^[0-9a-f]{12}$/);
    expect(v1).toBe(v2);
    expect(v1).not.toBe(v3);
  });

  it("collects all manifest and icon files from apps/web/public", () => {
    const publicDir = path.resolve(process.cwd(), "public");
    const urls = collectPublicFiles(publicDir)
      .map((entry) => entry.url)
      .sort();
    expect(urls).toEqual([
      "/apple-touch-icon.png",
      "/favicon.svg",
      "/icons/icon-192.png",
      "/icons/icon-512.png",
      "/icons/icon-maskable-512.png",
      "/manifest.webmanifest",
    ]);
  });

  it("writes sw.js for a built outDir excluding maps and sw.js, and skips dirs without index.html", () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "jgexpenses-sw-"));
    try {
      expect(writeServiceWorkerForOutDir(tmpDir)).toBeNull();

      mkdirSync(path.join(tmpDir, "assets"), { recursive: true });
      writeFileSync(path.join(tmpDir, "index.html"), "<!doctype html>");
      writeFileSync(path.join(tmpDir, "manifest.webmanifest"), "{}");
      writeFileSync(path.join(tmpDir, "assets", "core-abc.wasm"), "wasm");
      writeFileSync(path.join(tmpDir, "assets", "geist-latin.woff2"), "font");
      writeFileSync(path.join(tmpDir, "assets", "app.js.map"), "{}");
      writeFileSync(path.join(tmpDir, "assets", "core-abc.wasm.br"), "br");
      writeFileSync(path.join(tmpDir, "assets", "core-abc.wasm.gz"), "gz");
      writeFileSync(path.join(tmpDir, "sw.js"), "old-sw");

      const source = writeServiceWorkerForOutDir(tmpDir);
      expect(source).not.toBeNull();
      const written = readFileSync(path.join(tmpDir, "sw.js"), "utf8");
      expect(written).toBe(source);
      expect(written).toContain('"/index.html"');
      expect(written).toContain('"/manifest.webmanifest"');
      expect(written).toContain('"/assets/core-abc.wasm"');
      expect(written).toContain('"/assets/geist-latin.woff2"');
      expect(written).not.toContain("app.js.map");
      expect(written).not.toMatch(/\.(?:br|gz)"/);
      expect(written).not.toContain('"/sw.js"');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("registerServiceWorker", () => {
  it("does nothing when disabled", async () => {
    const register = vi.fn();
    const result = await registerServiceWorker({
      enabled: false,
      serviceWorker: { register },
    });
    expect(result).toBeNull();
    expect(register).not.toHaveBeenCalled();
  });

  it("registers /sw.js with updateViaCache none and updates on visible online transitions", async () => {
    const update = vi.fn(() => Promise.resolve());
    const registration: ServiceWorkerRegistrationLike = { update };
    const register = vi.fn(() => Promise.resolve(registration));
    let onVisibility: (() => void) | undefined;
    const state = { visibilityState: "hidden" as DocumentVisibilityState, onLine: true };

    const result = await registerServiceWorker({
      enabled: true,
      serviceWorker: { register },
      doc: {
        get visibilityState() {
          return state.visibilityState;
        },
        addEventListener: (_type, listener) => {
          onVisibility = listener;
        },
      },
      nav: {
        get onLine() {
          return state.onLine;
        },
      },
    });

    expect(result).toBe(registration);
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/", updateViaCache: "none" });

    state.visibilityState = "visible";
    state.onLine = false;
    onVisibility?.();
    expect(update).not.toHaveBeenCalled();

    state.onLine = true;
    onVisibility?.();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("swallows registration failures and returns null", async () => {
    const register = vi.fn(() => Promise.reject(new Error("blocked")));
    const result = await registerServiceWorker({
      enabled: true,
      serviceWorker: { register },
    });
    expect(result).toBeNull();
  });
});

describe("startup preloads", () => {
  const core = "assets/jgexpenses_core_wasm_bg-abc.wasm";
  const font = "assets/geist-latin-wght-normal-abc.woff2";

  it("starts the core and the Latin font, and nothing else", () => {
    const tags = startupPreloadTags([
      "assets/index-abc.js",
      "assets/geist-latin-ext-wght-normal-abc.woff2",
      font,
      core,
    ]);
    expect(tags).toHaveLength(2);
    expect(tags[0]?.children).toContain(`fetch("/${core}")`);
    expect(tags[1]?.attrs?.href).toBe(`/${font}`);
  });

  it("fails the build when a file to preload is missing", () => {
    expect(() => startupPreloadTags([font])).toThrow("No built file matches");
  });
});
