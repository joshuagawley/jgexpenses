import { expect, type Page, test } from "@playwright/test";
import { addExpense, createGroup, holdReplies, sync, uniqueGroupName } from "#e2e/support.ts";

/** Runs the 30-second background poll without waiting for it. */
const runPoll = (page: Page) => page.clock.fastForward(31_000);

const groupWithPolledExpense = async (page: Page) => {
  await page.clock.install();
  await createGroup(page, uniqueGroupName());
  await addExpense(page, { description: "Dinner", amount: "30.00" });
  await sync(page);
  // The next poll starts by repeating this one's result.
  const polled = page.waitForResponse("**/v1/groups");
  await runPoll(page);
  await polled;
  await page.waitForTimeout(500);
};

const expectBothExpenses = async (page: Page) => {
  await page.waitForTimeout(500);
  await expect(page.getByRole("button", { name: "Taxi home" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Dinner" }).first()).toBeVisible();
};

test("a new expense stays on screen while its sync is slow", async ({ page }) => {
  await groupWithPolledExpense(page);

  // The poll's earlier results are from before this expense and must not replace it.
  await page.route("**/v1/groups/*/sync", (route) => route.abort());
  const release = await holdReplies(page, "GET", "**/v1/groups");
  await addExpense(page, { description: "Taxi home", amount: "12.00" });
  await expectBothExpenses(page);
  release();
  await expectBothExpenses(page);
});

test("a new expense stays on screen while the next poll runs", async ({ page }) => {
  await groupWithPolledExpense(page);
  await addExpense(page, { description: "Taxi home", amount: "12.00" });
  await sync(page);

  const release = await holdReplies(page, "GET", "**/v1/groups");
  const poll = page.waitForRequest("**/v1/groups");
  await runPoll(page);
  await poll;
  await expectBothExpenses(page);
  release();
  await expectBothExpenses(page);
});

test("a new expense stays on screen when the next poll fails", async ({ page }) => {
  await groupWithPolledExpense(page);
  await addExpense(page, { description: "Taxi home", amount: "12.00" });
  await sync(page);

  await page.route("**/v1/groups", (route) => route.abort());
  await page.route("**/v1/bank-inbox", (route) => route.abort());
  const poll = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/v1/groups"),
  );
  await runPoll(page);
  await poll;
  await expectBothExpenses(page);
});
