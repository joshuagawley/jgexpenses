import { expect, test } from "@playwright/test";
import { balances, groupWithTwoMembers } from "#e2e/support.ts";

test("repeats an expense, then edits, pauses and deletes the schedule", async ({
  page,
  browser,
}) => {
  const { group, megan } = await groupWithTwoMembers(page, browser);

  await page.getByRole("button", { name: "+ Add expense" }).click();
  const add = page.getByRole("dialog", { name: "Add expense" });
  await add.getByRole("textbox", { name: "Description" }).fill("Rent");
  await add.getByRole("textbox", { name: "Amount" }).fill("900");
  await add.getByRole("combobox", { name: "Repeat" }).click();
  await page.getByRole("option", { name: "Monthly" }).click();
  await add.getByRole("button", { name: "Save" }).click();
  await expect(add).toBeHidden();

  // Today's expense is in the ledger straight away, for both members.
  await expect(page.getByRole("button", { name: /Rent.*You paid £900\.00 · Repeats/ })).toHaveCount(
    1,
  );
  await expect(balances(page)).toContainText("£450.00");
  await megan.reload();
  await expect(megan.getByRole("button", { name: /Rent.*Repeats/ })).toHaveCount(1);

  // Megan can change it. What is already recorded stays as it was.
  await balances(megan)
    .getByRole("button", { name: /Repeating & scheduled.*1 active/ })
    .click();
  const scheduled = megan.getByRole("dialog", { name: `Scheduled · ${group}` });
  await scheduled.getByRole("button", { name: "Edit" }).click();
  const edit = megan.getByRole("dialog", { name: "Edit repeating expense" });
  await edit.getByRole("textbox", { name: "Amount" }).fill("950");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(scheduled.getByText("£950.00")).toBeVisible();

  await scheduled.getByRole("button", { name: "Pause" }).click();
  await expect(scheduled.getByText("Paused")).toBeVisible();
  await scheduled.getByRole("button", { name: "Resume" }).click();
  await expect(scheduled.getByText("Active")).toBeVisible();
  await scheduled.getByRole("button", { name: "Delete" }).click();
  await scheduled.getByRole("button", { name: "Delete schedule" }).click();
  await expect(scheduled.getByText(/Nothing repeats yet/)).toBeVisible();
  await scheduled.getByRole("button", { name: "Done" }).click();

  await expect(megan.getByRole("button", { name: /Rent.*£900\.00/ })).toHaveCount(1);
  await expect(
    balances(megan).getByRole("button", { name: /Repeating & scheduled.*Set up/ }),
  ).toBeVisible();
});
