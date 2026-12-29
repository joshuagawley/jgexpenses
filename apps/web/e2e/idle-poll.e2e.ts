import { expect, type Page, test } from "@playwright/test";
import { addExpense, createGroup, returnToTab, sync, uniqueGroupName } from "#e2e/support.ts";

const MINUTE = 60_000;

/** Counts requests for the list of groups, which every refresh starts with. */
const countRefreshes = (page: Page) => {
  const refreshes = { count: 0 };
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/v1/groups") refreshes.count += 1;
  });
  return refreshes;
};

/** Lets the page live through `minutes`, giving each poll the time to finish. */
const pass = async (page: Page, minutes: number, eachPoll?: () => Promise<unknown>) => {
  for (let elapsed = 0; elapsed < minutes * MINUTE; elapsed += MINUTE / 4) {
    await eachPoll?.();
    await page.clock.runFor(MINUTE / 4);
    await page.waitForTimeout(50);
  }
};

const paused = (page: Page) => page.getByRole("complementary").getByText("Updates paused");

const openGroup = async (page: Page) => {
  test.slow();
  await page.clock.install();
  await createGroup(page, uniqueGroupName());
  await page.waitForTimeout(1_000);
};

const moveMouse = (page: Page) =>
  page.evaluate(() => {
    window.dispatchEvent(new PointerEvent("pointermove"));
  });

test("the poll stops when nobody uses the page, and any use refreshes it at once", async ({
  page,
}) => {
  await openGroup(page);
  const refreshes = countRefreshes(page);

  await pass(page, 30);
  // Up to 5 minutes of polling, against 60 polls without a pause.
  expect(refreshes.count).toBeGreaterThanOrEqual(8);
  expect(refreshes.count).toBeLessThanOrEqual(11);
  await expect(paused(page)).toBeVisible();

  const uses: Array<() => Promise<void>> = [
    () => moveMouse(page),
    () => page.evaluate(() => void window.dispatchEvent(new Event("focus"))),
    () => returnToTab(page),
  ];
  for (const use of uses) {
    refreshes.count = 0;
    await use();
    await expect(paused(page)).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(refreshes.count).toBe(1);
    await pass(page, 6);
    await expect(paused(page)).toBeVisible();
  }
});

test("the poll goes on while someone uses the page, without drawing it again", async ({ page }) => {
  await openGroup(page);
  await pass(page, 1);
  await page.evaluate(() => {
    const drawn = { count: 0 };
    Object.assign(window, { drawn });
    new MutationObserver((records) => {
      drawn.count += records.length;
    }).observe(document.body, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
  });
  const refreshes = countRefreshes(page);

  await page.evaluate(() => {
    for (let i = 0; i < 500; i++) window.dispatchEvent(new PointerEvent("pointermove"));
  });
  await page.waitForTimeout(500);
  expect(refreshes.count).toBe(0);
  expect(await page.evaluate(() => Reflect.get(window, "drawn").count)).toBe(0);

  await pass(page, 10, () => moveMouse(page));
  expect(refreshes.count).toBeGreaterThanOrEqual(18);
  expect(refreshes.count).toBeLessThanOrEqual(21);
  await expect(paused(page)).toHaveCount(0);
});

test("the poll does not stop while a change is waiting to be sent", async ({ page }) => {
  await openGroup(page);
  await page.route("**/v1/groups/*/sync", (route) => route.abort());
  await addExpense(page, { description: "Dinner", amount: "30.00" });
  await pass(page, 8);
  await expect(paused(page)).toHaveCount(0);

  // Nobody has used the page since, so only the poll can send it.
  await page.unroute("**/v1/groups/*/sync");
  await pass(page, 1);
  await sync(page);
  await expect(paused(page)).toBeVisible();
});
