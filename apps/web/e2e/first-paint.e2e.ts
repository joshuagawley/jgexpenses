import { expect, test } from "@playwright/test";

test("a loading card shows until the app starts, then gives way to the app's own", async ({
  page,
}) => {
  let start: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  await page.route("**/assets/index-*.js", async (route) => {
    await started;
    await route.continue();
  });

  await page.goto("/", { waitUntil: "commit" });
  const loading = page.getByText("Loading…");
  await expect(loading).toBeVisible();
  const before = await loading.boundingBox();
  const card = page.locator("#app + div");
  await expect(card).toHaveCSS("position", "fixed");

  // Hold the workspace back too, so the app's own card stays up to compare with.
  await page.route("**/v1/**", () => undefined);
  start();
  const own = page.getByRole("status").filter({ hasText: "Loading…" });
  await expect(own).toBeVisible();
  await expect(card).toBeHidden();
  expect(await own.getByText("Loading…").boundingBox()).toEqual(before);
});
