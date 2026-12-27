import { expect, test } from "@playwright/test";
import { createGroup, pickFile, sync, uniqueGroupName } from "#e2e/support.ts";

test("supports custom exact splits, editing, deleting, and itemized receipt splitting", async ({
  page,
}) => {
  const group = uniqueGroupName();
  await createGroup(page, group);

  // Create an expense with Exact split mode
  await page.getByRole("button", { name: "+ Add expense" }).click();
  const addDialog = page.getByRole("dialog", { name: "Add expense" });
  await addDialog.getByRole("textbox", { name: "Description" }).fill("Supermarket");
  await addDialog.getByRole("textbox", { name: "Amount" }).fill("10.00");
  await addDialog.getByRole("combobox", { name: "and split" }).click();
  await page.getByRole("option", { name: "by exact amounts" }).click();
  await addDialog.getByRole("textbox", { name: "You (GBP)" }).fill("10.00");
  await addDialog.getByRole("button", { name: "Save" }).click();
  await expect(addDialog).toBeHidden();

  // Select the expense and edit it
  await page.getByRole("button", { name: /Supermarket/ }).click();
  const rail = page.getByRole("complementary", { name: "Balances and details" });
  await rail.getByRole("button", { name: "Edit" }).click();
  const editDialog = page.getByRole("dialog", { name: "Edit expense" });
  await editDialog.getByRole("textbox", { name: "Description" }).fill("Tesco shop");
  await editDialog.getByRole("button", { name: "Save changes" }).click();
  await expect(editDialog).toBeHidden();
  await expect(page.getByRole("button", { name: /Tesco shop/ })).toBeVisible();

  // Sync lives on the balances panel, which the expense detail covers.
  const syncFromBalances = async () => {
    await rail.getByRole("button", { name: "← Balances" }).click();
    await sync(page);
    await page.getByRole("button", { name: /Tesco shop/ }).click();
  };
  await syncFromBalances();

  // Upload a text receipt and apply an itemized split
  await pickFile(page, rail.getByRole("button", { name: "Upload receipt" }), {
    name: "tesco.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Tesco\nMilk £4.00\nBread £6.00\nTotal £10.00\n"),
  });
  await expect(rail.getByText("Milk", { exact: true })).toBeVisible();
  await rail.getByRole("button", { name: "Read receipt again" }).click();
  // The button changes its name meanwhile. The items it brings replace any assigned before.
  await expect(rail.getByRole("button", { name: "Read receipt again" })).toBeEnabled();
  await expect(rail.getByText("Milk", { exact: true })).toBeVisible();
  await rail.getByRole("button", { name: "All for Milk" }).click();
  await rail.getByRole("button", { name: "All for Bread" }).click();
  await rail.getByRole("button", { name: "Apply item split" }).click();
  await syncFromBalances();

  // Delete the expense with confirmation
  await rail.getByRole("button", { name: "Delete" }).click();
  const deleteDialog = page.getByRole("alertdialog", { name: "Delete expense?" });
  await deleteDialog.getByRole("button", { name: "Delete expense" }).click();
  await expect(page.getByRole("button", { name: /Tesco shop/ })).toHaveCount(0);
});
