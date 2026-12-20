import { expect, test } from "@playwright/test";
import { createGroup, sync, uniqueGroupName } from "#e2e/support.ts";

test("imports a CSV bank statement into the private inbox, deduplicates re-imports, and splits into a group", async ({
  page,
}) => {
  const group = uniqueGroupName();
  await createGroup(page, group);

  await page.getByRole("link", { name: "Bank inbox" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bank inbox" })).toBeVisible();

  const monzoCsv = [
    "Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Notes and #tags,Address,Receipt,Description,Category split,Money Out,Money In",
    `tx_e2e_${Date.now()},18/12/2026,12:30:00,Card payment,Waitrose E2E,,Groceries,-24.50,GBP,-24.50,GBP,,,,,WAITROSE,,-24.50,`,
    `tx_e2e_credit_${Date.now()},18/12/2026,13:00:00,Faster payment,Salary,,Income,1500.00,GBP,1500.00,GBP,,,,,,,1500.00`,
  ].join("\n");

  const fileInput = page.getByLabel("Import bank statement");
  await fileInput.setInputFiles({
    name: "monzo-export.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(monzoCsv),
  });

  await expect(page.getByText("Waitrose E2E")).toBeVisible();
  await expect(page.getByText("£24.50")).toBeVisible();
  await expect(page.getByText(/1 imported from Monzo/)).toBeVisible();

  // Re-importing the exact same CSV deduplicates instead of creating a duplicate inbox item.
  await fileInput.setInputFiles({
    name: "monzo-export.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(monzoCsv),
  });
  await expect(page.getByText(/0 imported from Monzo · 1 already in inbox/)).toBeVisible();

  // Split the imported transaction into the new group.
  const waitroseRow = page
    .locator("div", { hasText: "Waitrose E2E" })
    .filter({
      has: page.getByRole("button", { name: "Split" }),
    })
    .first();
  await waitroseRow.getByRole("button", { name: "Split" }).click();

  const splitDialog = page.getByRole("dialog", { name: "Split transaction" });
  await splitDialog.getByRole("combobox", { name: "Group" }).click();
  await page.getByRole("option", { name: group, exact: true }).click();
  await splitDialog.getByRole("button", { name: "Split equally" }).click();

  await expect(page.getByRole("heading", { level: 1, name: group })).toBeVisible();
  await expect(page.getByRole("button", { name: /Waitrose E2E/ })).toContainText("£24.50");
  await sync(page);
});
