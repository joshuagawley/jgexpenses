import { expect, type Route, test } from "@playwright/test";
import {
  addExpense,
  balances,
  createGroup,
  generateInviteLink,
  groupWithTwoMembers,
  Persona,
  settleUp,
  sync,
  uniqueGroupName,
  usePersona,
} from "#e2e/support.ts";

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

  await settleUp(megan, "4.00");
  await expect(balances(megan)).toContainText("You owe £6.00");
  await settleUp(megan);
  await expect(balances(megan)).toContainText("All settled up");
  await sync(megan);

  await page.reload();
  await expect(balances(page)).toContainText("All settled up");
  await expect(balances(page).getByRole("button", { name: "Settle up" })).toBeDisabled();
});

test("a recorded payment can be corrected, then deleted, for everyone", async ({
  page,
  browser,
}) => {
  const { megan } = await groupWithTwoMembers(page, browser);
  await addExpense(page, { description: "Dinner", amount: "30.00" });
  await settleUp(page);
  await expect(balances(page)).toContainText("All settled up");

  await page.getByRole("button", { name: /Megan paid you/ }).click();
  await page.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit payment" });
  await edit.getByRole("textbox").fill("5.00");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await balances(page).getByRole("button", { name: "Balances" }).click();
  await expect(balances(page)).toContainText("You are owed £10.00");
  await sync(page);
  await megan.reload();
  await expect(balances(megan)).toContainText("You owe £10.00");

  await megan.getByRole("button", { name: /You paid Joshua/ }).click();
  await megan.getByRole("button", { name: "Delete" }).click();
  await megan.getByRole("button", { name: "Delete payment" }).click();
  await expect(balances(megan)).toContainText("You owe £15.00");
  await sync(megan);
  await page.reload();
  await expect(balances(page)).toContainText("You are owed £15.00");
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
  await balances(page).getByRole("button", { name: "Settle up" }).click();
  const confirm = page.getByRole("dialog", { name: "Settle up" });
  await expect(confirm.getByLabel("You pay Megan S (GBP)")).toHaveValue("40");
  await expect(confirm.getByLabel("You pay Rowan Browning (GBP)")).toHaveValue("10");
  await confirm.getByRole("button", { name: "Record payments" }).click();
  await expect(balances(page)).toContainText("All settled up");
  await sync(page);

  for (const other of [megan, rowan]) {
    await other.reload();
    await expect(balances(other)).toContainText("All settled up");
  }
});

test("an expense started before the server replies includes whoever has joined since", async ({
  browser,
  page,
}) => {
  const group = uniqueGroupName();
  await createGroup(page, group);
  const link = await generateInviteLink(page);
  const megan = await (await browser.newContext()).newPage();
  await usePersona(megan, Persona.megan);
  await megan.goto(link);
  await megan.getByRole("button", { name: "Join group" }).click();
  await expect(megan.getByRole("heading", { level: 1, name: group })).toBeVisible();

  const held: Route[] = [];
  let isHolding = true;
  await page.route("**/v1/**", async (route) => {
    if (isHolding) held.push(route);
    else await route.continue();
  });
  await page.reload();
  await page.getByRole("button", { name: "+ Add expense" }).click();
  const dialog = page.getByRole("dialog", { name: "Add expense" });
  await expect(dialog.getByRole("checkbox")).toHaveCount(1);
  isHolding = false;
  await Promise.all(held.map((route) => route.continue()));
  await expect(dialog.getByRole("checkbox", { name: Persona.megan })).toBeChecked();

  // Nothing was entered, so closing it asks nothing.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
