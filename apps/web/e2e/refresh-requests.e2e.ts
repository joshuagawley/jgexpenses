import { expect, type Page, test } from "@playwright/test";
import { addExpense, createGroup, returnToTab, sync, uniqueGroupName } from "#e2e/support.ts";

/** Longer than a finished refresh stands in for the next one. */
const SETTLE_MS = 5_000;

/** Counts the requests that `act` causes, leaving out other tests' groups. */
const requestsDuring = async (page: Page, groupId: string, act: () => Promise<void>) => {
  await page.waitForTimeout(SETTLE_MS);

  const counts = { groups: 0, inbox: 0, sync: 0 };
  const count = (request: { url: () => string }) => {
    const { pathname } = new URL(request.url());
    if (pathname === "/v1/groups") counts.groups += 1;
    if (pathname === "/v1/bank-inbox") counts.inbox += 1;
    if (pathname === `/v1/groups/${groupId}/sync`) counts.sync += 1;
  };
  page.on("request", count);
  await act();
  // Nothing on the page marks the end of the last refresh.
  await page.waitForTimeout(1_500);
  page.off("request", count);
  return counts;
};

/** Creates a group and returns its ID. */
const newGroup = async (page: Page) => {
  await createGroup(page, uniqueGroupName());
  const groupId = /groups\/([^/?]+)/.exec(page.url())?.[1];
  if (groupId === undefined) throw new Error(`No group in ${page.url()}`);
  // Fetches the new group's own history, which would otherwise be counted later.
  await returnToTab(page);
  return groupId;
};

const saveExpense = (page: Page) => async () => {
  await addExpense(page, { description: "Dinner", amount: "30.00" });
  await sync(page);
};

test("saving an expense does not repeat the same refresh", async ({ page }) => {
  const groupId = await newGroup(page);
  const counts = await requestsDuring(page, groupId, saveExpense(page));
  expect(counts).toEqual({ groups: 1, inbox: 1, sync: 1 });
});

test("saving an expense from another page refreshes once more for the group it opens", async ({
  page,
}) => {
  const groupId = await newGroup(page);
  await page.goto("/#/");
  const counts = await requestsDuring(page, groupId, saveExpense(page));
  expect(page.url()).toContain(groupId);
  expect(counts).toEqual({ groups: 2, inbox: 2, sync: 1 });
});

test("returning to the tab refreshes once", async ({ page }) => {
  const groupId = await newGroup(page);
  const counts = await requestsDuring(page, groupId, () => returnToTab(page));
  expect(counts).toEqual({ groups: 1, inbox: 1, sync: 0 });
});

test("focusing the window refreshes once the last refresh is no longer fresh", async ({ page }) => {
  const groupId = await newGroup(page);
  const focus = () =>
    page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
    });

  const first = await requestsDuring(page, groupId, focus);
  expect(first).toEqual({ groups: 1, inbox: 1, sync: 0 });

  const repeated = await requestsDuring(page, groupId, async () => {
    await focus();
    await page.waitForTimeout(1_000);
    await focus();
  });
  expect(repeated).toEqual({ groups: 1, inbox: 1, sync: 0 });
});

test("the poll pulls, then sends a change that could not be sent before", async ({ page }) => {
  test.slow();
  await page.clock.install();
  const groupId = await newGroup(page);
  await page.waitForTimeout(SETTLE_MS);
  await page.route("**/v1/groups/*/sync", (route) => route.abort());
  await addExpense(page, { description: "Dinner", amount: "30.00" });
  await expect(page.getByText(/unsynced/i)).not.toHaveCount(0);
  // Outlasts the retries of the sync that saving started.
  await page.waitForTimeout(SETTLE_MS);

  const counts = await requestsDuring(page, groupId, async () => {
    await page.unroute("**/v1/groups/*/sync");
    await page.clock.fastForward(31_000);
    await sync(page);
  });
  expect(counts).toEqual({ groups: 2, inbox: 2, sync: 1 });
});
