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
  // Online, it reaches the server without pressing Sync.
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
  await expect(rail).toContainText("Plume wine bar");
  await rail.getByRole("button", { name: "← Balances" }).click();
  await sync(page);

  const fresh = await (await browser.newContext()).newPage();
  await fresh.goto("/");
  await fresh.getByRole("link", { name: group }).click();
  await expect(fresh.getByRole("button", { name: /Plume wine bar/ })).toContainText("05Jun");
});

test("a foreign expense uses the rate of its day, and moving it to another day converts it again", async ({
  page,
}) => {
  const rates: Record<string, string> = { "2026-06-05": "0.8", "2026-07-03": "0.9" };
  await page.route("**/v1/fx/EUR/GBP/*", async (route) => {
    const date = route.request().url().slice(-10);
    const rate = rates[date];
    await (rate
      ? route.fulfill({ json: { rate_date: date, from: "EUR", to: "GBP", rate } })
      : route.fulfill({ status: 404, json: { code: "not_found", error: "no rate" } }));
  });
  await createGroup(page, uniqueGroupName());

  await page.getByRole("button", { name: "+ Add expense" }).click();
  const add = page.getByRole("dialog", { name: "Add expense" });
  await add.getByRole("textbox", { name: "Description" }).fill("Hotel");
  await add.getByRole("textbox", { name: "Amount" }).fill("100.00");
  await add.getByRole("combobox", { name: "Currency" }).click();
  await page.getByRole("option", { name: "EUR", exact: true }).click();
  await expect(add).toContainText("estimated rate");
  await add.getByLabel("Date").fill("2026-06-05");
  await expect(add).toContainText("≈ £80.00 in group currency · ECB rate for 5 Jun");
  await add.getByRole("button", { name: "Save" }).click();
  await sync(page);

  await page.getByRole("button", { name: /Hotel/ }).click();
  const rail = page.getByRole("complementary", { name: "Balances and details" });
  await expect(rail).toContainText("£80.00");
  await rail.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit expense" });
  await edit.getByLabel("Date").fill("2026-07-03");
  await expect(edit).toContainText("≈ £90.00 in group currency · ECB rate for 3 Jul");
  await edit.getByRole("button", { name: "Save changes" }).click();
  // The save is done once the new amount shows, so `sync` cannot pass before there is anything to send.
  await expect(rail).toContainText("£90.00");
  await sync(page);
  await page.reload();
  await page.getByRole("button", { name: /Hotel/ }).click();
  await expect(rail).toContainText("£90.00");
});

test("an expense added from All expenses names its group, and can move to another", async ({
  page,
}) => {
  const first = uniqueGroupName();
  const second = uniqueGroupName();
  await createGroup(page, first);
  await createGroup(page, second);
  await page.getByRole("link", { name: "All expenses" }).click();
  await page.getByRole("button", { name: "+ Add expense" }).click();

  const dialog = page.getByRole("dialog", { name: "Add expense" });
  const picker = dialog.getByRole("combobox", { name: "Group" });
  await expect(picker).toContainText(second);
  await dialog.getByRole("textbox", { name: "Description" }).fill("Ferry");
  await dialog.getByRole("textbox", { name: "Amount" }).fill("12.34");
  await picker.click();
  await page.getByRole("option", { name: first, exact: true }).click();

  await expect(picker).toContainText(first);
  await expect(dialog.getByRole("textbox", { name: "Description" })).toHaveValue("Ferry");
  await expect(dialog.getByRole("textbox", { name: "Amount" })).toHaveValue("12.34");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 1, name: first })).toBeVisible();
  await expect(page.getByRole("button", { name: /Ferry/ })).toContainText("£12.34");
});
