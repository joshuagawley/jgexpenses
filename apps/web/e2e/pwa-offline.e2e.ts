import { expect, test } from "@playwright/test";
import { addExpense, createGroup, Persona, sync, uniqueGroupName } from "#e2e/support.ts";

interface ManifestIcon {
  readonly src: string;
  readonly sizes: string;
  readonly type: string;
  readonly purpose?: string;
}

interface WebManifest {
  readonly name: string;
  readonly display: string;
  readonly start_url: string;
  readonly icons: readonly ManifestIcon[];
}

test("manifest and icons are served with valid metadata", async ({ request }) => {
  const manifestResp = await request.get("/manifest.webmanifest");
  expect(manifestResp.status()).toBe(200);
  expect(manifestResp.headers()["content-type"]).toContain("application/manifest+json");

  const manifest = (await manifestResp.json()) as WebManifest;
  expect(manifest.name).toBe("JGExpenses");
  expect(manifest.display).toBe("standalone");
  expect(manifest.start_url).toBe("/");

  const iconPaths = new Set([
    ...manifest.icons.map((icon) => icon.src),
    "/apple-touch-icon.png",
    "/favicon.svg",
  ]);
  for (const iconPath of iconPaths) {
    const resp = await request.get(iconPath);
    expect(resp.status(), `icon ${iconPath}`).toBe(200);
    expect(resp.headers()["content-type"], `content-type for ${iconPath}`).toMatch(/^image\//);
  }
});

test("built wasm is served precompressed and sw.js does not precache the compressed copies", async ({
  request,
}) => {
  const swSource = await (await request.get("/sw.js")).text();
  expect(swSource).not.toMatch(/\.(?:br|gz)"/);

  const wasmPath = swSource.match(/\/assets\/[^"]+\.wasm/)?.[0] ?? "";
  for (const [encoding, extension] of [
    ["br", "br"],
    ["gzip", "gz"],
  ] as const) {
    const [negotiated, copy] = await Promise.all([
      request.head(wasmPath, { headers: { "accept-encoding": encoding } }),
      request.head(`${wasmPath}.${extension}`, { headers: { "accept-encoding": "identity" } }),
    ]);
    expect(negotiated.headers()["content-encoding"]).toBe(encoding);
    expect(negotiated.headers()["content-type"]).toBe("application/wasm");
    expect(copy.status()).toBe(200);
    expect(negotiated.headers()["content-length"]).toBe(copy.headers()["content-length"]);
  }
});

test("launches cold offline from the service worker cache and syncs offline edits on reconnect", async ({
  page,
  context,
  browser,
}) => {
  const group = uniqueGroupName();
  await createGroup(page, group);
  await addExpense(page, { description: "Train ticket", amount: "18.50" });
  await sync(page);

  // Wait for the service worker to take control and populate Cache Storage.
  const cachedUrls = await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), {
          once: true,
        });
      });
    }
    const keys = await caches.keys();
    const urls: string[] = [];
    for (const key of keys) {
      const cache = await caches.open(key);
      const requests = await cache.keys();
      for (const req of requests) {
        urls.push(new URL(req.url).pathname);
      }
    }
    return urls;
  });

  expect(cachedUrls).toContain("/index.html");
  expect(cachedUrls.some((url) => /\/assets\/geist-.*\.woff2$/.test(url))).toBe(true);
  expect(cachedUrls.some((url) => /\/assets\/.*\.wasm$/.test(url))).toBe(true);

  await context.setOffline(true);

  const offlinePage = await context.newPage();
  await offlinePage.goto("/");
  await offlinePage.getByRole("link", { name: group }).click();
  await expect(offlinePage.getByRole("heading", { level: 1, name: group })).toBeVisible();
  await expect(offlinePage.getByRole("button", { name: /Train ticket/ })).toContainText("£18.50");

  // Confirm the cached persona loaded offline rather than falling back to "Dev User".
  await offlinePage.goto("/#/settings");
  await expect(offlinePage.getByText(`${Persona.joshua} ·`)).toBeVisible();
  await offlinePage.getByRole("link", { name: group }).click();
  await expect(offlinePage.getByRole("heading", { level: 1, name: group })).toBeVisible();

  await addExpense(offlinePage, { description: "Offline coffee", amount: "3.75" });
  await expect(offlinePage.getByRole("button", { name: /Offline coffee/ })).toContainText(
    "Unsynced",
  );

  await context.setOffline(false);
  await sync(offlinePage);

  const fresh = await (await browser.newContext()).newPage();
  await fresh.goto("/");
  await fresh.getByRole("link", { name: group }).click();
  await expect(fresh.getByRole("button", { name: /Offline coffee/ })).toContainText("£3.75");
});
