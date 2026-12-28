import { expect, type Page, test } from "@playwright/test";
import { balances, groupWithTwoMembers, holdReplies } from "#e2e/support.ts";

const openScheduled = async (page: Page, group: string) => {
  await balances(page)
    .getByRole("button", { name: /Repeating & scheduled/ })
    .click();
  return page.getByRole("dialog", { name: `Scheduled · ${group}` });
};

const isActive = (page: Page) =>
  expect(
    balances(page).getByRole("button", { name: /Repeating & scheduled.*1 active/ }),
  ).toBeVisible();
const isUnused = (page: Page) =>
  expect(
    balances(page).getByRole("button", { name: /Repeating & scheduled.*Set up/ }),
  ).toBeVisible();

test("a scheduled payment closed before it is saved, changed or deleted still shows", async ({
  page,
  browser,
}) => {
  const { group } = await groupWithTwoMembers(page, browser);
  const url = "**/v1/groups/*/scheduled-settlements**";

  let release = await holdReplies(page, "POST", url);
  const dialog = await openScheduled(page, group);
  await dialog.getByRole("button", { name: "+ Add settlement" }).click();
  await dialog.getByLabel("Fixed amount (GBP)").fill("20");
  await dialog.getByRole("button", { name: "Schedule settlement" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  release();
  await isActive(page);

  release = await holdReplies(page, "PATCH", `${url}/*`);
  await openScheduled(page, group);
  await dialog.getByRole("button", { name: "Pause" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  release();
  await isUnused(page);

  release = await holdReplies(page, "DELETE", `${url}/*`);
  await openScheduled(page, group);
  await expect(dialog.getByText("Paused")).toBeVisible();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await dialog.getByRole("button", { name: "Delete schedule" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  release();
  await openScheduled(page, group);
  await expect(dialog.getByRole("button", { name: "Delete" })).toHaveCount(0);
});

test("a repeating expense paused or deleted as its dialog closes still shows", async ({
  page,
  browser,
}) => {
  const { group } = await groupWithTwoMembers(page, browser);
  await page.getByRole("button", { name: "+ Add expense" }).click();
  const add = page.getByRole("dialog", { name: "Add expense" });
  await add.getByRole("textbox", { name: "Description" }).fill("Rent");
  await add.getByRole("textbox", { name: "Amount" }).fill("900");
  await add.getByRole("combobox", { name: "Repeat" }).click();
  await page.getByRole("option", { name: "Monthly" }).click();
  await add.getByRole("button", { name: "Save" }).click();
  await isActive(page);
  const url = "**/v1/groups/*/recurring-expenses/*";

  let release = await holdReplies(page, "PATCH", url);
  const dialog = await openScheduled(page, group);
  await dialog.getByRole("button", { name: "Pause" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  release();
  await isUnused(page);

  release = await holdReplies(page, "DELETE", url);
  await openScheduled(page, group);
  await expect(dialog.getByText("Paused")).toBeVisible();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await dialog.getByRole("button", { name: "Delete schedule" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  release();
  await openScheduled(page, group);
  await expect(dialog.getByText(/Nothing repeats yet/)).toBeVisible();
});
