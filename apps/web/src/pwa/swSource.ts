export const SW_CACHE_PREFIX = "jgexpenses-shell-";

export interface ServiceWorkerSourceOptions {
  readonly version: string;
  readonly precacheUrls: readonly string[];
}

export const buildServiceWorkerSource = ({
  version,
  precacheUrls,
}: ServiceWorkerSourceOptions): string => {
  const urls = [...new Set(precacheUrls)].sort();
  return `const CACHE_PREFIX = ${JSON.stringify(SW_CACHE_PREFIX)};
const CACHE_NAME = ${JSON.stringify(`${SW_CACHE_PREFIX}${version}`)};
const SHELL_URL = "/index.html";
const PRECACHE_URLS = ${JSON.stringify(urls, null, 2)};
const PRECACHE_SET = new Set(PRECACHE_URLS);

const isBypassedPath = (pathname) =>
  pathname.startsWith("/v1/") ||
  pathname === "/healthz" ||
  pathname === "/openapi.json" ||
  pathname === "/docs" ||
  pathname.startsWith("/docs/");

const isHashedAsset = (pathname) => pathname.startsWith("/assets/");

const isHtmlResponse = (response) =>
  (response.headers.get("content-type") || "").toLowerCase().includes("text/html");

const precacheAll = async () => {
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(
    PRECACHE_URLS.map(async (url) => {
      const request = isHashedAsset(url)
        ? new Request(url)
        : new Request(url, { cache: "reload" });
      const response = await fetch(request);
      if (!response.ok) {
        throw new Error(\`Failed to precache \${url}: \${response.status}\`);
      }
      await cache.put(url, response);
    }),
  );
};

const cleanupOldCaches = async () => {
  const keys = await caches.keys();
  await Promise.all(
    keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)),
  );
};

const handleNavigation = async (request) => {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(SHELL_URL);
  if (cached) {
    return cached;
  }
  return fetch(request);
};

const handleAsset = async (request, pathname) => {
  const cache = await caches.open(CACHE_NAME);
  const forceReload = request.cache === "reload";
  if (!forceReload) {
    const cached = await cache.match(pathname);
    if (cached) {
      return cached;
    }
  }
  try {
    const response = await fetch(request);
    if (response.ok && (!isHashedAsset(pathname) || !isHtmlResponse(response))) {
      await cache.put(pathname, response.clone());
    }
    return response;
  } catch (err) {
    const cached = await cache.match(pathname);
    if (cached) {
      return cached;
    }
    throw err;
  }
};

self.addEventListener("install", (event) => {
  event.waitUntil(
    precacheAll().then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    cleanupOldCaches().then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || isBypassedPath(url.pathname)) {
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request));
    return;
  }
  if (isHashedAsset(url.pathname) || PRECACHE_SET.has(url.pathname)) {
    event.respondWith(handleAsset(request, url.pathname));
  }
});
`;
};
