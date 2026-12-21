import { expect, test } from "@playwright/test";
import { addExpense, createGroup, sync, uniqueGroupName } from "#e2e/support.ts";

test("a new group's expense syncs to the server and survives a fresh device", async ({
  page,
  browser,
}) => {
  const group = uniqueGroupName();
  await createGroup(page, group);

  await addExpense(page, { description: "Dinner", amount: "30.00" });
  const row = page.getByRole("button", { name: /Dinner/ });
  await expect(row).toContainText("£30.00");
  await expect(row).toContainText("Unsynced");

  await sync(page);
  await expect(row).not.toContainText("Unsynced");

  // A fresh context has no local state, so anything it shows came from the server.
  const fresh = await (await browser.newContext()).newPage();
  await fresh.goto("/");
  await fresh.getByRole("link", { name: group }).click();
  await expect(fresh.getByRole("button", { name: /Dinner/ })).toContainText("£30.00");
});

test("a backdated expense keeps its date after syncing and editing", async ({ page, browser }) => {
  const group = uniqueGroupName();
  await createGroup(page, group);

  await addExpense(page, { description: "Wine bar", amount: "74.00", date: "2026-06-05" });
  await sync(page);
  const row = page.getByRole("button", { name: /Wine bar/ });
  await expect(row).toContainText("05Jun");

  await row.click();
  const rail = page.getByRole("complementary", { name: "Balances and details" });
  await rail.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit expense" });
  await expect(dialog.getByLabel("Date")).toHaveValue("2026-06-05");
  await dialog.getByRole("textbox", { name: "Description" }).fill("Plume wine bar");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await rail.getByRole("button", { name: "← Balances" }).click();
  await sync(page);

  const fresh = await (await browser.newContext()).newPage();
  await fresh.goto("/");
  await fresh.getByRole("link", { name: group }).click();
  await expect(fresh.getByRole("button", { name: /Plume wine bar/ })).toContainText("05Jun");
});
