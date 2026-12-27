import { expect, type Page, test } from "@playwright/test";
import { balances, groupWithTwoMembers, pickFile, sync } from "#e2e/support.ts";

const splitwiseExport = {
  name: "twins_2026-12-21_export.csv",
  mimeType: "text/csv",
  buffer: Buffer.from(
    [
      "Date,Description,Category,Cost,Currency,Megan S,Joshua Gawley",
      "",
      "2026-06-05,Wine bar,Liquor,74.00,GBP,-37.00,37.00",
      "2026-06-06,Megan S. paid Joshua G.,Payment,19.65,GBP,19.65,-19.65",
      "2026-06-24,Dinner,Dining out,120.00,GBP,-120.00,120.00",
      '2026-10-17,"Thursday, Friday aperitivi",General,54.87,GBP,27.44,-27.44',
      "",
      "2026-12-21,Total balance, , ,GBP,-109.91,109.91",
    ].join("\n"),
  ),
};

const openImport = async (page: Page) => {
  await page.getByRole("button", { name: "Manage" }).click();
  await page.getByRole("button", { name: "Import from Splitwise" }).click();
  const dialog = page.getByRole("dialog", { name: "Import from Splitwise" });
  await pickFile(page, dialog.getByRole("button", { name: "Splitwise export" }), splitwiseExport);
  return dialog;
};

test("imports a Splitwise export with its dates and balances, and only once", async ({
  page,
  browser,
}) => {
  const { megan } = await groupWithTwoMembers(page, browser);

  const dialog = await openImport(page);
  await expect(dialog).toContainText("Adds 3 expenses and 1 payment.");
  await expect(dialog.getByRole("combobox", { name: "Megan S · owes £109.91" })).toContainText(
    "Megan S",
  );
  await dialog.getByRole("button", { name: "Import" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByRole("button", { name: /Wine bar/ })).toContainText("05Jun");
  await expect(page.getByRole("button", { name: /Thursday, Friday aperitivi/ })).toContainText(
    "17Oct",
  );
  await expect(balances(page)).toContainText("You are owed £109.91");
  await sync(page);

  await megan.reload();
  await expect(balances(megan)).toContainText("You owe £109.91");

  const again = await openImport(page);
  await expect(again).toContainText("Everything in this export is already in the group.");
  await expect(again.getByRole("button", { name: "Import" })).toBeDisabled();
});
