import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  addExpense,
  createGroup,
  generateInviteLink,
  Persona,
  sync,
  uniqueGroupName,
  usePersona,
} from "#e2e/support.ts";

const balances = (page: Page) => page.getByRole("complementary", { name: "Balances and details" });

/** Joshua creates a group and Megan joins it via an invite link, each in their own browser. */
const groupWithTwoMembers = async (page: Page, browser: Browser) => {
  const group = uniqueGroupName();
  await createGroup(page, group);
  const link = await generateInviteLink(page);

  const megan = await (await browser.newContext()).newPage();
  await usePersona(megan, Persona.megan);
  await megan.goto(link);
  await megan.getByRole("button", { name: "Join group" }).click();
  await expect(megan.getByRole("heading", { level: 1, name: group })).toBeVisible();

  // Joshua must see Megan as a member before adding, or she won't be in the equal split.
  await page.reload();
  await expect(balances(page)).toContainText(Persona.megan);
  return { group, megan };
};

test("an invited member sees shared expenses and the balance between them", async ({
  page,
  browser,
}) => {
  const { megan } = await groupWithTwoMembers(page, browser);

  await addExpense(page, { description: "Dinner", amount: "30.00" });
  await sync(page);
  await expect(page.getByRole("button", { name: /Dinner/ })).toHaveAccessibleName(
    /You lent £15\.00/,
  );
  await expect(balances(page)).toContainText("You are owed £15.00");

  await megan.reload();
  await expect(megan.getByRole("button", { name: /Dinner/ })).toHaveAccessibleName(
    /You borrowed £15\.00/,
  );
  await expect(balances(megan)).toContainText("You owe £15.00");
});

test("expenses from both members net out, and settling up clears the balance for both", async ({
  page,
  browser,
}) => {
  const { megan } = await groupWithTwoMembers(page, browser);

  await addExpense(page, { description: "Dinner", amount: "30.00" });
  await sync(page);

  await megan.reload();
  await addExpense(megan, { description: "Taxi", amount: "10.00" });
  await sync(megan);
  // Megan owes 15.00 for dinner, Joshua owes 5.00 for the taxi.
  await expect(balances(megan)).toContainText("You owe £10.00");

  await megan.getByRole("button", { name: "Settle up" }).click();
  await sync(megan);
  await expect(balances(megan)).toContainText("All settled up");

  await page.reload();
  await expect(balances(page)).toContainText("All settled up");
  await expect(balances(page).getByRole("button", { name: "Settle up" })).toBeDisabled();
});

test("settling up in a three-person group pays the people who are owed", async ({
  page,
  browser,
}) => {
  const { group, megan } = await groupWithTwoMembers(page, browser);
  const link = await generateInviteLink(page);
  const rowan = await (await browser.newContext()).newPage();
  await usePersona(rowan, Persona.rowan);
  await rowan.goto(link);
  await rowan.getByRole("button", { name: "Join group" }).click();
  await expect(rowan.getByRole("heading", { level: 1, name: group })).toBeVisible();
  await megan.reload();
  await expect(balances(megan)).toContainText(Persona.rowan);

  await addExpense(megan, { description: "Villa", amount: "90.00" });
  await sync(megan);
  await rowan.reload();
  await addExpense(rowan, { description: "Car", amount: "60.00" });
  await sync(rowan);

  // Joshua owes 50.00: Megan is owed 40.00 and Rowan 10.00.
  await page.reload();
  await expect(balances(page)).toContainText(/You owe\s*£50\.00/);
  await page.getByRole("button", { name: "Settle up" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Record 2 payments?" });
  await expect(confirm).toContainText("You pay Megan S £40.00. You pay Rowan Browning £10.00.");
  await confirm.getByRole("button", { name: "Record payments" }).click();
  await sync(page);
  await expect(balances(page)).toContainText("All settled up");

  for (const other of [megan, rowan]) {
    await other.reload();
    await expect(balances(other)).toContainText("All settled up");
  }
});
