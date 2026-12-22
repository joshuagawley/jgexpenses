import { Router } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story, TestHost } from "@effect/ui/testing";
import { ToastProvider } from "@effect/ui-kit";
import { Deferred, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { describe, expect, it } from "vitest";
import {
  AutoSyncGroups,
  CreateGroup,
  CreateGroupInvite,
  DeleteOfflineExpense,
  DeleteOfflineSettlement,
  DismissBankTx,
  DismissFailedSync,
  GroupLedgerMessage,
  ImportBankStatement,
  JoinGroupByInvite,
  LedgerCommandsLayer,
  ListScheduledSettlements,
  LoadWorkspace,
  PersistTheme,
  RecordOfflineExpense,
  RecordSettlement,
  RefreshWorkspace,
  readSavedTheme,
  SignOut,
  SwitchDevUser,
  SyncAllGroups,
  saveTheme,
  UpdateDisplayName,
  UpdateOfflineExpense,
  UpdateOfflineSettlement,
} from "#/commands/WorkspaceCommands.ts";
import { AddExpenseDialog, AddExpenseEvents } from "#/components/AddExpenseDialog.ts";
import { CreateGroupDialog, CreateGroupEvents } from "#/components/CreateGroupDialog.ts";
import { GroupLedgerNoDeps } from "#/components/GroupLedger.ts";
import { SettlementDialog, SettlementEvents } from "#/components/SettlementDialog.ts";
import { SignInEvents, SignInView } from "#/components/SignInView.ts";
import { SplitBankDialog, SplitBankEvents } from "#/components/SplitBankDialog.ts";
import { AppRoute } from "#/routes.ts";
import { CURRENT_USER_ID, type WorkspaceSnapshot } from "#/services/ExpenseSync.ts";

const OTHER_USER = "0193b8a0-0000-7000-8000-000000000020";
const THIRD_USER = "0193b8a0-0000-7000-8000-000000000030";
const GROUP_TWINS = "0193b8a0-0000-7000-8000-000000000001";
const GROUP_LISBON = "0193b8a0-0000-7000-8000-000000000099";

const makeWorkspace = (overrides?: Partial<WorkspaceSnapshot>): WorkspaceSnapshot => ({
  currentUserId: CURRENT_USER_ID,
  currentUser: {
    userId: CURRENT_USER_ID,
    displayName: "Joshua Gawley",
    email: "self@joshuagawley.com",
  },
  auth: {
    mode: "dev",
    oidcEnabled: false,
    neonAuthEnabled: false,
    allowDevAuth: true,
    devUsers: [
      { userId: CURRENT_USER_ID, displayName: "Joshua Gawley", email: "self@joshuagawley.com" },
      { userId: OTHER_USER, displayName: "Nicholas Gawley", email: "nicholas@example.com" },
    ],
  },
  groups: [
    {
      groupId: GROUP_TWINS,
      name: "Twins",
      baseCurrency: "GBP",
      fxRates: { EUR: "0.855" },
      pendingCount: 0,
      lastSeq: 1,
      yourNetMinor: 87,
      yourSyncedNetMinor: 87,
      members: [
        {
          userId: CURRENT_USER_ID,
          name: "You",
          fullName: "Joshua Gawley",
          email: "self@joshuagawley.com",
          initials: "JG",
          isMe: true,
          netMinor: 87,
          breakdown: [
            {
              otherUserId: OTHER_USER,
              otherName: "Nicholas Gawley",
              direction: "credit",
              amountMinor: 87,
            },
          ],
        },
        {
          userId: OTHER_USER,
          name: "Nicholas Gawley",
          fullName: "Nicholas Gawley",
          email: "nicholas@example.com",
          initials: "NG",
          isMe: false,
          netMinor: -87,
          breakdown: [
            {
              otherUserId: CURRENT_USER_ID,
              otherName: "You",
              direction: "debt",
              amountMinor: 87,
            },
          ],
        },
      ],
      entries: [],
      failedItems: [],
    },
  ],
  bankInbox: [
    {
      id: "bank-1",
      isoDate: "2026-12-14T11:30:00Z",
      merchant: "Sainsbury's Local",
      bank: "Monzo",
      amountMinor: 1640,
      currency: "GBP",
    },
  ],
  totalPendingCount: 0,
  totalFailedCount: 0,
  unreadableGroupIds: [],
  ...overrides,
});

describe("AddExpenseDialog", () => {
  it("validates fields with @effect/ui Validation and emits typed Submitted event", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
        });

        yield* play.expect(HtmlLocator.role("dialog", { name: "Add expense" })).toExist();
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Add expense" }))
          .toHaveAttribute("aria-labelledby");
        yield* play.click(HtmlLocator.role("button", { name: "Save offline" }));
        yield* play.expect(Locator.text("Enter a description.")).toExist();
        yield* play.expect(Locator.text("Enter an amount.")).toExist();

        yield* play.type(HtmlLocator.label("Description"), "Milk");
        yield* play.type(HtmlLocator.label("Amount"), "500000000000000");
        yield* play.click(HtmlLocator.role("button", { name: "Save offline" }));
        yield* play.expect(Locator.text("Enter an amount up to 1,000,000,000.")).toExist();
        expect(play.root.emitted).toEqual([]);

        yield* play.type(HtmlLocator.label("Amount"), "1.75");
        yield* play.click(HtmlLocator.role("combobox", { name: "Currency" }));
        yield* play.click(HtmlLocator.role("option", { name: "EUR" }));
        yield* play.click(HtmlLocator.role("button", { name: "Save offline" }));
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.RequestedDayRate({
            from: "EUR",
            to: "GBP",
            date: new Date().toLocaleDateString("en-CA"),
          }),
          AddExpenseEvents.Submitted({
            groupId: GROUP_TWINS,
            expenseId: null,
            paidBy: CURRENT_USER_ID,
            description: "Milk",
            amountMinor: 175,
            currency: "EUR",
            split: { mode: "equal", participants: [CURRENT_USER_ID, OTHER_USER] },
            occurredOn: new Date().toLocaleDateString("en-CA"),
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("CreateGroupDialog", () => {
  it("validates group name, reflects busy and error props, and emits Submitted event", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(CreateGroupDialog, { busy: false, error: null });

        yield* play.expect(HtmlLocator.role("dialog", { name: "New group" })).toExist();
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "New group" }))
          .toHaveAttribute("aria-labelledby");
        yield* play.click(HtmlLocator.role("button", { name: "Create group" }));
        yield* play.expect(Locator.text("Enter a group name.")).toExist();

        yield* play.type(HtmlLocator.label("Group name"), "Lisbon trip");
        yield* play.click(HtmlLocator.role("button", { name: "Create group" }));
        expect(play.root.emitted).toEqual([
          CreateGroupEvents.Submitted({
            name: "Lisbon trip",
            baseCurrency: "GBP",
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const busyPlay = yield* HtmlPlay.make(CreateGroupDialog, {
          busy: true,
          error: "Network request failed.",
        });
        yield* busyPlay.expect(HtmlLocator.role("alert")).toHaveText("Network request failed.");
        yield* busyPlay
          .expect(HtmlLocator.role("button", { name: "Creating…" }))
          .toHaveAttribute("disabled");
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("SettlementDialog", () => {
  const lines = [
    { id: OTHER_USER, label: "You pay Nicholas", amountMinor: 7_000 },
    { id: THIRD_USER, label: "You pay Megan", amountMinor: 3_000 },
  ];
  const props = {
    title: "Settle up",
    submitLabel: "Record payments",
    currency: "EUR",
    lines,
    warning: null,
  };

  it("starts from the full amounts and records only part of one debt", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SettlementDialog, props);
        yield* play.click(HtmlLocator.role("button", { name: "Record payments" }));
        yield* play.type(HtmlLocator.label("You pay Nicholas (EUR)"), "25.50");
        yield* play.type(HtmlLocator.label("You pay Megan (EUR)"), "0");
        yield* play.click(HtmlLocator.role("button", { name: "Record payments" }));
        expect(play.root.emitted).toEqual([
          SettlementEvents.Submitted({
            amounts: { [OTHER_USER]: 7_000, [THIRD_USER]: 3_000 },
          }),
          SettlementEvents.Submitted({ amounts: { [OTHER_USER]: 2_550 } }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("shows the unsynced warning and refuses to record nothing", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SettlementDialog, {
          ...props,
          lines: lines.slice(0, 1),
          warning: "Other members may see an older balance.",
        });
        yield* play.expect(Locator.text("Other members may see an older balance.")).toExist();
        yield* play.type(HtmlLocator.label("You pay Nicholas (EUR)"), "0");
        yield* play.click(HtmlLocator.role("button", { name: "Record payments" }));
        yield* play.expect(Locator.text("Enter an amount.")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Cancel" }));
        expect(play.root.emitted).toEqual([SettlementEvents.Cancelled()]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("settlement corrections", () => {
  it("edits and deletes a recorded payment", async () => {
    const base = makeWorkspace();
    const twins = base.groups[0];
    if (!twins) throw new Error("Expected group fixture");
    const payment = {
      id: "settle-1",
      groupId: GROUP_TWINS,
      groupName: "Twins",
      kind: "settlement" as const,
      isoDate: "2026-12-18T12:00:00Z",
      title: "Nicholas paid you",
      payerId: OTHER_USER,
      payerName: "Nicholas",
      amountMinor: 500,
      currency: "GBP",
      baseCurrency: "GBP",
      baseAmountMinor: 500,
      fxRate: null,
      fxIsEstimate: false,
      impactType: "settled" as const,
      impactMinor: 500,
      unsynced: false,
      concurrentEditFlagged: false,
      shares: [],
      receipt: null,
    };
    const workspace = { ...base, groups: [{ ...twins, entries: [payment] }] };
    const target = { groupId: GROUP_TWINS, settlementId: payment.id };

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Home() });
          const done = GroupLedgerMessage.SucceededWorkspace({ workspace });
          s.resolve(LoadWorkspace, done);

          s.send(GroupLedgerMessage.OpenedEditModal({ entryId: payment.id }));
          s.send(
            GroupLedgerMessage.SubmittedEditSettlement({ ...target, amountMinor: 200 }),
          ).expectExact(UpdateOfflineSettlement.make({ ...target, amountMinor: 200 }));
          expect(s.model.dialog).toBeNull();
          s.resolve(UpdateOfflineSettlement, done);

          // Saving without a change records nothing.
          s.send(
            GroupLedgerMessage.SubmittedEditSettlement({ ...target, amountMinor: 500 }),
          ).expectExact();

          s.send(GroupLedgerMessage.RequestedDeleteEntry({ entryId: payment.id }));
          s.send(GroupLedgerMessage.ConfirmedDeleteEntry()).expectExact(
            DeleteOfflineSettlement.make(target),
          );
          s.resolve(DeleteOfflineSettlement, done);
        }),
      ),
    );
  });
});

describe("SplitBankDialog", () => {
  it("selects target group with Select and emits Submitted", async () => {
    const ws = makeWorkspace();
    const item = ws.bankInbox[0];
    const twins = ws.groups[0];
    if (!item || !twins) throw new Error("Expected bank/group fixture");
    const lisbon = { ...twins, groupId: GROUP_LISBON, name: "Lisbon trip" };

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SplitBankDialog, {
          item,
          groups: [twins, lisbon],
          defaultGroupId: GROUP_TWINS,
        });

        yield* play.expect(HtmlLocator.role("dialog", { name: "Split transaction" })).toExist();
        yield* play.expect(Locator.text("Sainsbury's Local · £16.40")).toExist();
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Split transaction" }))
          .toHaveAttribute("aria-labelledby");
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Split transaction" }))
          .toHaveAttribute("aria-describedby");
        yield* play.click(HtmlLocator.role("combobox", { name: "Group" }));
        yield* play.click(HtmlLocator.role("option", { name: "Lisbon trip" }));
        yield* play.click(HtmlLocator.role("button", { name: "Continue" }));
        expect(play.root.emitted).toEqual([
          SplitBankEvents.Submitted({
            bankId: item.id,
            groupId: GROUP_LISBON,
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("AddExpenseDialog for a bank transaction", () => {
  it("starts from the merchant, amount and bank date, and allows an uneven split", async () => {
    const ws = makeWorkspace();
    const group = ws.groups[0];
    if (!group) throw new Error("Expected group fixture");
    const bankTransaction = {
      id: "bank-1",
      isoDate: "2026-11-03T12:00:00Z",
      merchant: "Sainsbury's Local",
      bank: "Monzo",
      amountMinor: 1640,
      currency: "GBP",
    };

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
          bankTransaction,
        });
        yield* play.click(HtmlLocator.role("button", { name: "Exact" }));
        yield* play.type(HtmlLocator.label("You (GBP)"), "6.40");
        yield* play.type(HtmlLocator.label("Nicholas Gawley (GBP)"), "10");
        yield* play.click(HtmlLocator.role("button", { name: "Save offline" }));
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.Submitted({
            groupId: GROUP_TWINS,
            expenseId: null,
            paidBy: CURRENT_USER_ID,
            description: "Sainsbury's Local",
            amountMinor: 1640,
            currency: "GBP",
            split: {
              mode: "exact",
              splits: [
                { user_id: CURRENT_USER_ID, amount_minor: 640 },
                { user_id: OTHER_USER, amount_minor: 1000 },
              ],
            },
            occurredOn: "2026-11-03",
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("AddExpenseDialog exchange rates", () => {
  const eurRate = (date: string, rate: string) => ({
    date,
    from: "EUR",
    to: "GBP",
    rate,
    rateDate: date,
  });

  it("asks for the rate of the chosen day and submits the one that fits", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");
    const fill = (dayRate: ReturnType<typeof eurRate>) =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
          dayRate,
        });
        yield* play.type(HtmlLocator.label("Description"), "Hotel");
        yield* play.type(HtmlLocator.label("Amount"), "10");
        yield* play.type(HtmlLocator.label("Date"), "2026-06-05");
        yield* play.click(HtmlLocator.role("combobox", { name: "Currency" }));
        yield* play.click(HtmlLocator.role("option", { name: "EUR" }));
        return play;
      });

    await Effect.runPromise(
      Effect.gen(function* () {
        const june = eurRate("2026-06-05", "0.8");
        const play = yield* fill(june);
        yield* play
          .expect(Locator.text("≈ £8.00 in group currency · ECB rate for 05 Jun"))
          .toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Save offline" }));
        expect(play.root.emitted).toMatchObject([
          { _tag: "RequestedDayRate", from: "EUR", to: "GBP", date: "2026-06-05" },
          { _tag: "Submitted", amountMinor: 1000, dayRate: june },
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        // A rate left over from another day is not used: the cached 0.855 is, as an estimate.
        const play = yield* fill(eurRate("2026-06-04", "0.5"));
        yield* play.expect(Locator.text("≈ £8.55 in group currency · estimated rate")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Save offline" }));
        const submitted = play.root.emitted.at(-1);
        expect(submitted).toMatchObject({ _tag: "Submitted", amountMinor: 1000 });
        expect(submitted).not.toHaveProperty("dayRate.rate");
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("SignInView", () => {
  it("validates email and 6-digit OTP code before emitting Neon Auth events", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const emailPlay = yield* HtmlPlay.make(SignInView, {
          neonAuthEnabled: true,
          pendingEmail: null,
          inviteCode: null,
          busy: false,
          error: null,
        });

        yield* emailPlay.click(HtmlLocator.role("button", { name: "Send sign-in code" }));
        yield* emailPlay.expect(Locator.text("Enter your email address.")).toExist();

        yield* emailPlay.type(HtmlLocator.label("Email address"), "joshua@example.com");
        yield* emailPlay.click(HtmlLocator.role("button", { name: "Send sign-in code" }));
        expect(emailPlay.root.emitted).toEqual([
          SignInEvents.SubmittedEmail({ email: "joshua@example.com" }),
        ]);

        const otpPlay = yield* HtmlPlay.make(SignInView, {
          neonAuthEnabled: true,
          pendingEmail: "joshua@example.com",
          inviteCode: "jg-abc123",
          busy: false,
          error: null,
        });

        yield* otpPlay.click(HtmlLocator.role("button", { name: "Verify and sign in" }));
        yield* otpPlay.expect(Locator.text("Enter the 6-digit code.")).toExist();

        yield* otpPlay.type(
          HtmlLocator.role("textbox", { name: /Verification code 1 of 6/ }),
          "123456",
        );
        yield* otpPlay.click(HtmlLocator.role("button", { name: "Verify and sign in" }));
        expect(otpPlay.root.emitted).toEqual([
          SignInEvents.SubmittedOtp({
            email: "joshua@example.com",
            otp: "123456",
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("GroupLedger", () => {
  it("records an offline expense emitted by AddExpenseDialog", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Home() });
          expect(s.model.workspaceLoaded).toBe(false);
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );
          expect(s.model.workspaceLoaded).toBe(true);

          s.send(GroupLedgerMessage.OpenedAddModal());
          expect(s.model.dialog?._tag).toBe("AddExpense");

          s.send(
            GroupLedgerMessage.SubmittedAddExpense({
              groupId: GROUP_TWINS,
              paidBy: CURRENT_USER_ID,
              description: "Milk",
              amountMinor: 175,
              currency: "GBP",
            }),
          );

          const updated = makeWorkspace({ totalPendingCount: 1 });
          s.resolve(
            RecordOfflineExpense,
            GroupLedgerMessage.SucceededWorkspace({ workspace: updated }),
          );
          s.resolve(Router.Push, "navigated");

          expect(s.model.dialog).toBeNull();
          expect(s.model.workspace.totalPendingCount).toBe(1);

          // Online, so the new expense is sent without waiting for Sync.
          s.expectExact(AutoSyncGroups);
          s.resolve(
            AutoSyncGroups,
            GroupLedgerMessage.AutoSynced({ workspace: makeWorkspace({ totalPendingCount: 0 }) }),
          );
          expect(s.model.workspace.totalPendingCount).toBe(0);
        }),
      ),
    );
  });

  it("warns before settling when a group has unsynced items", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const base = makeWorkspace({ totalPendingCount: 1 });
          const withPending: WorkspaceSnapshot = {
            ...base,
            groups: base.groups.map((g, idx) =>
              idx === 0 ? { ...g, pendingCount: 1, yourSyncedNetMinor: 0 } : g,
            ),
          };
          const s = yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Home() });
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: withPending }),
          );
          // The automatic sync fails, so the group still has unsynced items.
          s.resolve(AutoSyncGroups, GroupLedgerMessage.BackgroundRefreshFailed());

          s.send(
            GroupLedgerMessage.RequestedSettleGroup({ groupId: GROUP_TWINS, withUserId: null }),
          );
          expect(s.model.dialog).toMatchObject({ _tag: "SettleUp", groupId: GROUP_TWINS });

          s.send(
            GroupLedgerMessage.SubmittedSettleUp({
              groupId: GROUP_TWINS,
              payments: [{ fromUserId: OTHER_USER, toUserId: CURRENT_USER_ID, amountMinor: 87 }],
            }),
          ).expectExact(RecordSettlement);
          expect(s.model.dialog).toBeNull();
          const settled: WorkspaceSnapshot = {
            ...withPending,
            groups: withPending.groups.map((g, idx) => (idx === 0 ? { ...g, yourNetMinor: 0 } : g)),
          };
          s.resolve(
            RecordSettlement,
            GroupLedgerMessage.SucceededWorkspace({ workspace: settled }),
          );
          s.resolve(AutoSyncGroups, GroupLedgerMessage.BackgroundRefreshFailed());
          expect(s.model.workspace.groups[0]?.yourNetMinor).toBe(0);
        }),
      ),
    );
  });

  it("splits or dismisses private bank inbox transactions", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Inbox() });
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );

          // With a single group there is nothing to pick, so the expense form opens directly.
          s.send(GroupLedgerMessage.ClickedSplitBank({ bankId: "bank-1" }));
          expect(s.model.dialog).toEqual({
            _tag: "SplitBankExpense",
            bankId: "bank-1",
            groupId: GROUP_TWINS,
          });

          const split = {
            groupId: GROUP_TWINS,
            paidBy: CURRENT_USER_ID,
            description: "Sainsbury's Local",
            amountMinor: 1640,
            currency: "GBP",
            occurredOn: "2026-12-18",
            bankId: "bank-1",
          };
          s.send(GroupLedgerMessage.SubmittedAddExpense(split)).expectExact(
            RecordOfflineExpense,
            Router.Push,
          );
          s.resolve(
            RecordOfflineExpense,
            GroupLedgerMessage.SucceededWorkspace({
              workspace: makeWorkspace({ bankInbox: [] }),
            }),
          );
          s.resolve(Router.Push, "navigated");
          expect(s.model.workspace.bankInbox).toHaveLength(0);

          s.send(GroupLedgerMessage.ClickedDismissBank({ bankId: "bank-1" })).expectExact(
            DismissBankTx,
          );
          s.resolve(
            DismissBankTx,
            GroupLedgerMessage.SucceededWorkspace({
              workspace: makeWorkspace({ bankInbox: [] }),
            }),
          );

          const csvFile = new File(
            ["Date,Description,Amount\n2026-12-18,Cafe,-12.50\n"],
            "revolut.csv",
            {
              type: "text/csv",
            },
          );
          s.send(GroupLedgerMessage.RequestedImportBankStatement({ file: csvFile })).expectExact(
            ImportBankStatement,
          );
          const importedWorkspace = makeWorkspace({
            bankInbox: [
              {
                id: "bank-2",
                isoDate: "2026-12-18T12:00:00Z",
                merchant: "Cafe",
                bank: "Revolut",
                amountMinor: 1250,
                currency: "EUR",
              },
            ],
          });
          s.resolve(
            ImportBankStatement,
            GroupLedgerMessage.ImportedBankStatementSucceeded({
              workspace: importedWorkspace,
              bankName: "Revolut",
              importedCount: 1,
              duplicateCount: 0,
              skippedCount: 1,
            }),
          );
          s.sent(ToastProvider, {
            _tag: "RequestedAdd",
            toast: {
              id: "bank-import-result",
              title: "1 imported from Revolut · 1 credits/transfers skipped",
              type: "success",
            },
          });
          expect(s.model.workspace.bankInbox).toHaveLength(1);
          expect(s.model.workspace.bankInbox[0]?.currency).toBe("EUR");
        }),
      ),
    );
  });

  it("creates a group, generates an invite, joins via invite link, and switches dev persona", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Home() });
          expect(s.model.workspaceLoaded).toBe(false);
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );
          expect(s.model.workspaceLoaded).toBe(true);

          s.send(GroupLedgerMessage.OpenedCreateGroupModal());
          expect(s.model.dialog?._tag).toBe("CreateGroup");

          s.send(
            GroupLedgerMessage.SubmittedCreateGroup({ name: "Lisbon trip", baseCurrency: "GBP" }),
          ).expectExact(CreateGroup);
          expect(s.model.dialog?._tag).toBe("CreateGroup");

          const withLisbon = makeWorkspace({
            groups: [
              ...makeWorkspace().groups,
              {
                groupId: GROUP_LISBON,
                name: "Lisbon trip",
                baseCurrency: "GBP",
                fxRates: {},
                pendingCount: 0,
                lastSeq: 0,
                yourNetMinor: 0,
                yourSyncedNetMinor: 0,
                members: [],
                entries: [],
                failedItems: [],
              },
            ],
          });
          s.resolve(
            CreateGroup,
            GroupLedgerMessage.CreatedGroupSucceeded({
              workspace: withLisbon,
              groupId: GROUP_LISBON,
            }),
          );
          s.resolve(Router.Push, "navigated");
          expect(s.model.dialog).toBeNull();
          expect(s.model.lastUsedGroupId).toBe(GROUP_LISBON);

          s.send(GroupLedgerMessage.OpenedInviteModal({ groupId: GROUP_LISBON }));
          s.send(GroupLedgerMessage.RequestedCreateInvite({ groupId: GROUP_LISBON })).expectExact(
            CreateGroupInvite,
          );
          s.resolve(
            CreateGroupInvite,
            GroupLedgerMessage.CreatedInviteSucceeded({
              invite: {
                code: "jg-abc123456789",
                groupId: GROUP_LISBON,
                expiresAt: "2026-12-22T20:00:00Z",
              },
            }),
          );
          expect(s.model.dialog).toMatchObject({ _tag: "Invite", code: "jg-abc123456789" });
          s.send(GroupLedgerMessage.ClosedDialog());

          s.send(GroupLedgerMessage.SelectedDevUser({ userId: OTHER_USER })).expectExact(
            SwitchDevUser,
          );
          const nickWorkspace = makeWorkspace({
            currentUserId: OTHER_USER,
            currentUser: {
              userId: OTHER_USER,
              displayName: "Nicholas Gawley",
              email: "nicholas@example.com",
            },
          });
          s.resolve(
            SwitchDevUser,
            GroupLedgerMessage.SucceededWorkspace({ workspace: nickWorkspace }),
          );
          expect(s.model.workspace.currentUserId).toBe(OTHER_USER);

          s.send(GroupLedgerMessage.RequestedJoinInvite({ code: "jg-abc123456789" })).expectExact(
            JoinGroupByInvite,
          );
          s.resolve(
            JoinGroupByInvite,
            GroupLedgerMessage.JoinedGroupSucceeded({
              workspace: withLisbon,
              groupId: GROUP_LISBON,
            }),
          );
          s.resolve(Router.Push, "navigated");
          expect(s.model.lastUsedGroupId).toBe(GROUP_LISBON);
        }),
      ),
    );
  });

  it("switches appearance theme and auto-syncs pending items on reconnect", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Settings() });
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({
              workspace: makeWorkspace({ totalPendingCount: 1 }),
            }),
          );
          s.resolve(AutoSyncGroups, GroupLedgerMessage.BackgroundRefreshFailed());

          s.send(GroupLedgerMessage.SelectedTheme({ theme: "light" })).expectExact(PersistTheme);
          s.resolve(PersistTheme, undefined);
          expect(s.model.theme).toBe("light");

          s.send(GroupLedgerMessage.ChangedConnectivity({ online: false }));
          expect(s.model.online).toBe(false);

          s.send(GroupLedgerMessage.ChangedConnectivity({ online: true })).expectExact(
            SyncAllGroups,
          );
          s.resolve(
            SyncAllGroups,
            GroupLedgerMessage.SucceededWorkspace({
              workspace: makeWorkspace({ totalPendingCount: 0 }),
            }),
          );
          expect(s.model.online).toBe(true);
          expect(s.model.workspace.totalPendingCount).toBe(0);
        }),
      ),
    );
  });

  it("sends pending changes automatically while online, quietly, retrying on the poll", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, {
            route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
          });
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );
          s.expectNone();

          const pending = makeWorkspace({ totalPendingCount: 1 });
          s.send(GroupLedgerMessage.SucceededWorkspace({ workspace: pending })).expectExact(
            AutoSyncGroups,
          );
          // A failed background sync leaves no error behind.
          s.resolve(AutoSyncGroups, GroupLedgerMessage.BackgroundRefreshFailed());
          expect(s.model.error).toBeNull();

          // With changes still pending, the poll and focus send them rather than only pulling.
          s.send(GroupLedgerMessage.PolledWorkspace()).expectExact(AutoSyncGroups);
          // Changes that arrived during the sync wait for the next poll instead of looping.
          s.resolve(AutoSyncGroups, GroupLedgerMessage.AutoSynced({ workspace: pending }));
          s.expectNone();
          s.send(GroupLedgerMessage.FocusedWindow()).expectExact(AutoSyncGroups);
          s.resolve(AutoSyncGroups, GroupLedgerMessage.AutoSynced({ workspace: makeWorkspace() }));

          s.send(GroupLedgerMessage.ChangedConnectivity({ online: false }));
          s.send(GroupLedgerMessage.SucceededWorkspace({ workspace: pending })).expectNone();
        }),
      ),
    );
  });

  it("pulls updates when the tab becomes visible while online and signed in", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Settings() });
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );

          s.send(GroupLedgerMessage.ChangedVisibility({ visible: false })).expectNone();
          s.send(GroupLedgerMessage.ChangedVisibility({ visible: true })).expectExact(
            SyncAllGroups,
          );
          s.resolve(
            SyncAllGroups,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );

          s.send(GroupLedgerMessage.ChangedConnectivity({ online: false }));
          s.send(GroupLedgerMessage.ChangedVisibility({ visible: true })).expectNone();
        }),
      ),
    );
  });

  it("pulls remote updates on data-route navigation, window focus, and periodic poll while online", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, {
            route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
          });
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );

          // Navigating between Expenses and Bank inbox triggers pull-only refresh.
          s.send(GroupLedgerMessage.ChangedRoute({ route: AppRoute.Inbox() })).expectExact(
            RefreshWorkspace,
          );
          s.resolve(
            RefreshWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );

          s.send(
            GroupLedgerMessage.ChangedRoute({
              route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
            }),
          ).expectExact(RefreshWorkspace);
          s.resolve(
            RefreshWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );

          // Navigating to Settings does not trigger a data refresh.
          s.send(GroupLedgerMessage.ChangedRoute({ route: AppRoute.Settings() })).expectNone();

          // Window focus and poll trigger refresh while online & signed in.
          s.send(GroupLedgerMessage.FocusedWindow()).expectExact(RefreshWorkspace);
          s.resolve(
            RefreshWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );
          s.send(GroupLedgerMessage.PolledWorkspace()).expectExact(RefreshWorkspace);
          s.resolve(
            RefreshWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );

          // Offline suppresses background refreshes.
          s.send(GroupLedgerMessage.ChangedConnectivity({ online: false }));
          s.send(GroupLedgerMessage.ChangedRoute({ route: AppRoute.Inbox() })).expectNone();
          s.send(GroupLedgerMessage.FocusedWindow()).expectNone();
          s.send(GroupLedgerMessage.PolledWorkspace()).expectNone();
        }),
      ),
    );
  });

  it("reads and persists theme preference through KeyValueStore", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        expect(yield* readSavedTheme).toBe("system");
        yield* saveTheme("dark");
        expect(yield* readSavedTheme).toBe("dark");
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );
  });

  it("emits high-priority error toast on FailedWorkspace and closes it on recovery", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Home() });
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );

          s.send(GroupLedgerMessage.FailedWorkspace({ reason: "Sync failed: offline" }));
          s.sent(ToastProvider, {
            _tag: "RequestedAdd",
            toast: {
              id: "workspace-error",
              title: "Sync failed: offline",
              type: "error",
              priority: "high",
            },
          });
          expect(s.model.error).toBe("Sync failed: offline");

          s.send(GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }));
          s.sent(ToastProvider, {
            _tag: "RequestedClose",
            id: "workspace-error",
          });
          expect(s.model.error).toBeNull();
        }),
      ),
    );
  });

  it("resets to unauthenticated mode and clears session on SessionExpired", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Home() });
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({
              workspace: makeWorkspace({
                auth: {
                  mode: "oidc",
                  oidcEnabled: true,
                  neonAuthEnabled: true,
                  allowDevAuth: false,
                  devUsers: [],
                },
              }),
            }),
          );

          const expiredMessage = "Your session has expired. Please sign in again.";
          s.send(GroupLedgerMessage.SessionExpired({ reason: expiredMessage })).expectExact(
            SignOut,
          );
          s.sent(ToastProvider, {
            _tag: "RequestedAdd",
            toast: {
              id: "workspace-error",
              title: expiredMessage,
              type: "error",
              priority: "high",
            },
          });
          s.resolve(SignOut, GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }));
          expect(s.model.workspace.auth.mode).toBe("unauthenticated");
          expect(s.model.workspace.auth.neonAuthEnabled).toBe(true);
          expect(s.model.workspace.groups).toEqual([]);
          expect(s.model.error).toBe(expiredMessage);
        }),
      ),
    );
  });

  it("renders the main workspace frosted in the background while loading and clears the frost once loaded", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(GroupLedgerNoDeps, { route: AppRoute.Home() });
          s.expectExact(LoadWorkspace);

          const shell = Locator.attr("data-workspace-shell");
          s.expect(shell).toHaveAttributes({
            "aria-hidden": "true",
            inert: "",
          });
          s.expect(Locator.attr("data-loading-frost", "active")).toHaveAttributes({
            role: "status",
            "aria-hidden": false,
          });
          s.expect(Locator.text("Loading…")).toExist();

          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );

          s.expect(shell).toHaveAttributes({
            "aria-hidden": false,
            inert: false,
          });
          s.expect(HtmlLocator.role("heading", { level: 1, name: "Twins" })).toExist();
          s.expect(HtmlLocator.role("button", { name: "+ New" })).toExist();

          const clearedFrost = Locator.attr("data-loading-frost", "cleared");
          s.expect(clearedFrost).toHaveAttributes({
            "aria-hidden": "true",
            inert: "",
            class: /pointer-events-none/,
          });
          s.expect(clearedFrost).toHaveAttribute("class", /opacity-0/);
        }),
      ),
    );
  });

  it("keeps the frosted overlay active and shows an alert if initial workspace loading fails", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(GroupLedgerNoDeps, { route: AppRoute.Home() });
          s.expectExact(LoadWorkspace);

          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.FailedWorkspace({ reason: "Backend unavailable" }),
          );
          s.sent(ToastProvider, {
            _tag: "RequestedAdd",
            toast: {
              id: "workspace-error",
              title: "Backend unavailable",
              type: "error",
              priority: "high",
            },
          });

          s.expect(Locator.attr("data-loading-frost", "active")).toHaveAttribute("role", false);
          s.expect(HtmlLocator.role("alert")).toHaveText("Backend unavailable");
          s.expect(Locator.attr("data-workspace-shell")).toHaveAttributes({
            "aria-hidden": "true",
            inert: "",
          });

          s.click(HtmlLocator.role("button", { name: "Try again" })).expectExact(LoadWorkspace);
          s.sent(ToastProvider, { _tag: "RequestedClose", id: "workspace-error" });
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );
          s.expect(Locator.attr("data-loading-frost", "cleared")).toHaveAttribute(
            "aria-hidden",
            "true",
          );
        }),
      ),
    );
  });

  it("retries initial workspace load when becoming visible or reconnecting after failure", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Home() });
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.FailedWorkspace({ reason: "WASM init failed" }),
          );
          s.sent(ToastProvider, {
            _tag: "RequestedAdd",
            toast: {
              id: "workspace-error",
              title: "WASM init failed",
              type: "error",
              priority: "high",
            },
          });

          s.send(GroupLedgerMessage.ChangedVisibility({ visible: true })).expectExact(
            LoadWorkspace,
          );
          s.sent(ToastProvider, { _tag: "RequestedClose", id: "workspace-error" });
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );
          expect(s.model.workspaceLoaded).toBe(true);
          expect(s.model.error).toBeNull();
        }),
      ),
    );
  });

  it("clears the frosted overlay and renders SignInView when unauthenticated", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(GroupLedgerNoDeps, { route: AppRoute.Home() });
          s.expectExact(LoadWorkspace);

          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({
              workspace: makeWorkspace({
                auth: {
                  mode: "unauthenticated",
                  oidcEnabled: false,
                  neonAuthEnabled: true,
                  allowDevAuth: false,
                  devUsers: [],
                },
                groups: [],
              }),
            }),
          );

          s.expect(Locator.attr("data-workspace-shell")).toBeAbsent();
          expect(s.view).toMatchObject({
            _tag: "Element",
            children: [
              { _tag: "Child", key: "sign-in", component: SignInView },
              { _tag: "Element", attrs: { "data-loading-frost": "cleared" } },
            ],
          });
          s.expect(Locator.attr("data-loading-frost", "cleared")).toHaveAttributes({
            "aria-hidden": "true",
            inert: "",
          });
        }),
      ),
    );
  });

  it("requires setting a display name before entering the workspace when needsDisplayName is true", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const updateDeferred = yield* Deferred.make<typeof GroupLedgerMessage.Type>();
        let updatedName: string | null = null;
        const base = makeWorkspace();
        const onboardingWorkspace = makeWorkspace({
          currentUser: { ...base.currentUser, displayName: "megan", needsDisplayName: true },
        });
        const completedWorkspace = makeWorkspace({
          currentUser: { ...base.currentUser, displayName: "Megan S", needsDisplayName: false },
        });

        const dummyHttp = HttpClient.make((req) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify({}), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          ),
        );
        const baseCommands = LedgerCommandsLayer.pipe(
          Layer.provide(
            Layer.merge(Layer.succeed(HttpClient.HttpClient, dummyHttp), KeyValueStore.layerMemory),
          ),
        );
        const testCommands = Layer.mergeAll(
          baseCommands,
          LoadWorkspace.toLayer(() =>
            Effect.succeed(
              GroupLedgerMessage.SucceededWorkspace({ workspace: onboardingWorkspace }),
            ),
          ),
          SyncAllGroups.toLayer(() =>
            Effect.succeed(
              GroupLedgerMessage.SucceededWorkspace({ workspace: onboardingWorkspace }),
            ),
          ),
          RefreshWorkspace.toLayer(() =>
            Effect.succeed(GroupLedgerMessage.BackgroundRefreshFailed()),
          ),
          UpdateDisplayName.toLayer(({ displayName }) => {
            updatedName = displayName;
            return Deferred.await(updateDeferred);
          }),
        );

        const TestShell = Html.component({
          name: "TestOnboardingShell",
          props: Schema.Struct({ route: AppRoute }),
          model: Schema.Null,
          message: Schema.Never,
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) =>
            ToastProvider(h, {
              props: { timeout: 6000 },
              view: () => GroupLedgerNoDeps(h, { key: "ledger", props: h.props }),
            }),
        });

        const play = yield* HtmlPlay.make(TestShell, { route: AppRoute.Home() }).pipe(
          Effect.provide(testCommands),
        );

        yield* play
          .expect(HtmlLocator.role("heading", { level: 1, name: "Set your display name" }))
          .toExist();
        yield* play.expect(Locator.attr("data-workspace-shell")).toBeAbsent();

        yield* play.click(HtmlLocator.role("button", { name: "Continue" }));
        yield* play.expect(Locator.text("Enter a display name.")).toExist();
        expect(updatedName).toBeNull();

        yield* play.type(HtmlLocator.label("Display name"), "  Megan S  ");
        yield* play.click(HtmlLocator.role("button", { name: "Continue" }));
        expect(updatedName).toBe("Megan S");

        yield* Deferred.succeed(
          updateDeferred,
          GroupLedgerMessage.SucceededWorkspace({ workspace: completedWorkspace }),
        );
        yield* play.expect(Locator.attr("data-workspace-shell")).toExist();
      }).pipe(
        Effect.scoped,
        Effect.provide(TestHost.layer()),
        Effect.provide(Router.memory({ routes: AppRoute, url: "/" })),
      ),
    );
  });

  it("shows creating state and immediately displays a newly created group without reloading", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const loadDeferred = yield* Deferred.make<typeof GroupLedgerMessage.Type>();
        const createDeferred = yield* Deferred.make<typeof GroupLedgerMessage.Type>();

        const dummyHttp = HttpClient.make((req) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify({}), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          ),
        );
        const baseCommands = LedgerCommandsLayer.pipe(
          Layer.provide(
            Layer.merge(Layer.succeed(HttpClient.HttpClient, dummyHttp), KeyValueStore.layerMemory),
          ),
        );
        const testCommands = Layer.mergeAll(
          baseCommands,
          LoadWorkspace.toLayer(() => Deferred.await(loadDeferred)),
          RefreshWorkspace.toLayer(() =>
            Effect.succeed(GroupLedgerMessage.BackgroundRefreshFailed()),
          ),
          CreateGroup.toLayer(() => Deferred.await(createDeferred)),
        );

        const TestShell = Html.component({
          name: "TestGroupLedgerShell",
          props: Schema.Struct({ route: AppRoute }),
          model: Schema.Null,
          message: Schema.Never,
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) =>
            ToastProvider(h, {
              props: { timeout: 6000 },
              view: () => GroupLedgerNoDeps(h, { key: "ledger", props: h.props }),
            }),
        });

        const play = yield* HtmlPlay.make(TestShell, { route: AppRoute.Home() }).pipe(
          Effect.provide(testCommands),
        );

        yield* Deferred.succeed(
          loadDeferred,
          GroupLedgerMessage.SucceededWorkspace({
            workspace: makeWorkspace({ groups: [], bankInbox: [], totalPendingCount: 0 }),
          }),
        );

        yield* play
          .expect(Locator.text("No groups yet. Create one to start tracking expenses."))
          .toExist();
        yield* play.click(HtmlLocator.role("button", { name: "+ New group" }));
        yield* play.expect(HtmlLocator.role("dialog", { name: "New group" })).toExist();

        yield* play.type(HtmlLocator.label("Group name"), "Flat 4B");
        yield* play.click(HtmlLocator.role("button", { name: "Create group" }));
        yield* play
          .expect(HtmlLocator.role("button", { name: "Creating…" }))
          .toHaveAttribute("disabled");

        const withFlat4B = makeWorkspace({
          groups: [
            {
              groupId: GROUP_LISBON,
              name: "Flat 4B",
              baseCurrency: "GBP",
              fxRates: {},
              pendingCount: 0,
              lastSeq: 0,
              yourNetMinor: 0,
              yourSyncedNetMinor: 0,
              members: [],
              entries: [],
              failedItems: [],
            },
          ],
          bankInbox: [],
          totalPendingCount: 0,
          totalFailedCount: 0,
          unreadableGroupIds: [],
        });

        yield* Deferred.succeed(
          createDeferred,
          GroupLedgerMessage.CreatedGroupSucceeded({
            workspace: withFlat4B,
            groupId: GROUP_LISBON,
          }),
        );

        yield* play.expect(HtmlLocator.role("dialog", { name: "New group" })).toBeAbsent();
        yield* play.expect(HtmlLocator.role("heading", { level: 1, name: "Flat 4B" })).toExist();
        yield* play.expect(HtmlLocator.role("link", { name: "Flat 4B" })).toExist();
      }).pipe(
        Effect.scoped,
        Effect.provide(TestHost.layer()),
        Effect.provide(Router.memory({ routes: AppRoute, url: "/" })),
      ),
    );
  });

  it("shows one dialog at a time and none after the session expires", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const workspace = makeWorkspace();
          const s = yield* Story.make(GroupLedgerNoDeps, {
            route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
          });
          s.resolve(LoadWorkspace, GroupLedgerMessage.SucceededWorkspace({ workspace }));

          // The "n" shortcut must not cover, or discard, a dialog that is already open.
          s.send(GroupLedgerMessage.OpenedCreateGroupModal());
          s.send(GroupLedgerMessage.OpenedAddModal());
          expect(s.model.dialog).toEqual({ _tag: "CreateGroup" });

          s.send(GroupLedgerMessage.SessionExpired({ reason: "Please sign in again." }));
          expect(s.model.dialog).toBeNull();
          s.sent(ToastProvider, {
            _tag: "RequestedAdd",
            toast: {
              id: "workspace-error",
              title: "Please sign in again.",
              type: "error",
              priority: "high",
            },
          });
          s.resolve(SignOut, GroupLedgerMessage.SucceededWorkspace({ workspace }));
        }),
      ),
    );
  });

  it("warns when a group's saved copy could not be read", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(GroupLedgerNoDeps, {
            route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
          });
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({
              workspace: makeWorkspace({ unreadableGroupIds: [GROUP_TWINS] }),
            }),
          );
          s.expect(Locator.text("The copy of Twins saved on this device")).toExist();
        }).pipe(Effect.provide(TestHost.layer())),
      ),
    );
  });

  it("displays rejected sync items with reason and allows dismissing them", async () => {
    const base = makeWorkspace();
    const firstGroup = base.groups[0];
    if (!firstGroup) throw new Error("Expected group fixture");

    const withFailure = makeWorkspace({
      groups: [
        {
          ...firstGroup,
          failedItems: [
            {
              eventId: "ev-failed-1",
              groupId: GROUP_TWINS,
              groupName: "Twins",
              summary: "Rejected lunch",
              reason: "user is not a member of this group",
              isoDate: "2026-12-16T12:00:00Z",
            },
          ],
        },
      ],
      totalFailedCount: 1,
      unreadableGroupIds: [],
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(GroupLedgerNoDeps, {
            route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
          });
          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: withFailure }),
          );

          s.expect(Locator.text("Could not sync 1 change")).toExist();
          s.expect(Locator.text("Rejected lunch")).toExist();
          s.expect(Locator.text("user is not a member of this group")).toExist();

          s.click(HtmlLocator.role("button", { name: "Dismiss" })).expectExact(DismissFailedSync);
          s.resolve(DismissFailedSync, GroupLedgerMessage.SucceededWorkspace({ workspace: base }));

          s.expect(Locator.text("Could not sync 1 change")).toBeAbsent();
        }),
      ),
    );
  });

  it("supports custom exact and weighted splits in AddExpenseDialog", async () => {
    const group = makeWorkspace().groups[0];
    if (!group) throw new Error("Expected group fixture");

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AddExpenseDialog, {
          group,
          defaultPayerId: CURRENT_USER_ID,
        });

        yield* play.type(HtmlLocator.label("Description"), "Hotel");
        yield* play.type(HtmlLocator.label("Date"), "2026-06-05");
        yield* play.type(HtmlLocator.label("Amount"), "30.00");

        // Switch to Exact mode and validate mismatch before fixing
        yield* play.click(HtmlLocator.role("button", { name: "Exact" }));
        yield* play.type(HtmlLocator.label("You (GBP)"), "20");
        yield* play.type(HtmlLocator.label("Nicholas Gawley (GBP)"), "5");
        yield* play.expect(Locator.text("£5.00 left to assign.")).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Save offline" }));
        expect(play.root.emitted).toEqual([]);

        yield* play.type(HtmlLocator.label("Nicholas Gawley (GBP)"), "10");
        yield* play.click(HtmlLocator.role("button", { name: "Save offline" }));
        expect(play.root.emitted).toEqual([
          AddExpenseEvents.Submitted({
            groupId: GROUP_TWINS,
            expenseId: null,
            paidBy: CURRENT_USER_ID,
            description: "Hotel",
            amountMinor: 3000,
            currency: "GBP",
            split: {
              mode: "exact",
              splits: [
                { user_id: CURRENT_USER_ID, amount_minor: 2000 },
                { user_id: OTHER_USER, amount_minor: 1000 },
              ],
            },
            occurredOn: "2026-06-05",
          }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("edits and deletes an expense from the detail card", async () => {
    const base = makeWorkspace();
    const firstGroup = base.groups[0];
    if (!firstGroup) throw new Error("Expected group fixture");

    const withExpense = makeWorkspace({
      groups: [
        {
          ...firstGroup,
          entries: [
            {
              id: "exp-100",
              groupId: GROUP_TWINS,
              groupName: "Twins",
              kind: "expense",
              isoDate: "2026-12-17T10:00:00Z",
              title: "Dinner",
              payerId: CURRENT_USER_ID,
              payerName: "You",
              amountMinor: 2000,
              currency: "GBP",
              baseCurrency: "GBP",
              baseAmountMinor: 2000,
              fxRate: null,
              fxIsEstimate: false,
              impactType: "credit",
              impactMinor: 1000,
              unsynced: false,
              concurrentEditFlagged: false,
              shares: [
                { userId: CURRENT_USER_ID, name: "You", amountMinor: 1000 },
                { userId: OTHER_USER, name: "Nicholas Gawley", amountMinor: 1000 },
              ],
              receipt: null,
            },
          ],
        },
      ],
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        let updatedPayload: unknown = null;
        let deletedPayload: unknown = null;

        const dummyHttp = HttpClient.make((req) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify({}), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          ),
        );
        const baseCommands = LedgerCommandsLayer.pipe(
          Layer.provide(
            Layer.merge(Layer.succeed(HttpClient.HttpClient, dummyHttp), KeyValueStore.layerMemory),
          ),
        );
        const testCommands = Layer.mergeAll(
          baseCommands,
          LoadWorkspace.toLayer(() =>
            Effect.succeed(GroupLedgerMessage.SucceededWorkspace({ workspace: withExpense })),
          ),
          SyncAllGroups.toLayer(() =>
            Effect.succeed(GroupLedgerMessage.SucceededWorkspace({ workspace: withExpense })),
          ),
          RefreshWorkspace.toLayer(() =>
            Effect.succeed(GroupLedgerMessage.SucceededWorkspace({ workspace: withExpense })),
          ),
          UpdateOfflineExpense.toLayer((args) => {
            updatedPayload = args;
            return Effect.succeed(
              GroupLedgerMessage.SucceededWorkspace({ workspace: withExpense }),
            );
          }),
          DeleteOfflineExpense.toLayer((args) => {
            deletedPayload = args;
            return Effect.succeed(GroupLedgerMessage.SucceededWorkspace({ workspace: base }));
          }),
        );

        const TestShell = Html.component({
          name: "TestEditDeleteShell",
          props: Schema.Struct({ route: AppRoute }),
          model: Schema.Null,
          message: Schema.Never,
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) =>
            ToastProvider(h, {
              props: { timeout: 6000 },
              view: () => GroupLedgerNoDeps(h, { key: "ledger", props: h.props }),
            }),
        });

        const play = yield* HtmlPlay.make(TestShell, {
          route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
        }).pipe(Effect.provide(testCommands));

        const rightRail = Locator.attr("aria-label", "Balances and details");
        const editButton = Locator.inside(rightRail, HtmlLocator.role("button", { name: "Edit" }));
        const deleteButton = Locator.inside(
          rightRail,
          HtmlLocator.role("button", { name: "Delete" }),
        );

        yield* play.click(HtmlLocator.role("button", { name: /Dinner/ }));
        yield* play.expect(editButton).toExist();
        yield* play.expect(deleteButton).toExist();

        yield* play.click(editButton);
        yield* play.expect(HtmlLocator.role("dialog", { name: "Edit expense" })).toExist();
        yield* play.type(HtmlLocator.label("Description"), "Dinner updated");
        yield* play.click(HtmlLocator.role("button", { name: "Save changes" }));
        expect(updatedPayload).toMatchObject({
          groupId: GROUP_TWINS,
          expenseId: "exp-100",
          description: "Dinner updated",
          amountMinor: 2000,
          currency: "GBP",
        });

        yield* play.click(deleteButton);
        yield* play.expect(HtmlLocator.role("alertdialog", { name: "Delete expense?" })).toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Delete expense" }));
        expect(deletedPayload).toEqual({ groupId: GROUP_TWINS, expenseId: "exp-100" });
        yield* play.expect(deleteButton).toBeAbsent();
      }).pipe(
        Effect.scoped,
        Effect.provide(TestHost.layer()),
        Effect.provide(Router.memory({ routes: AppRoute, url: `/groups/${GROUP_TWINS}` })),
      ),
    );
  });

  it("opens Scheduled settlements from GroupBalanceCard and displays scheduled settlement metadata", async () => {
    const base = makeWorkspace();
    const firstGroup = base.groups[0];
    if (!firstGroup) throw new Error("Expected group fixture");

    const scheduledWorkspace: WorkspaceSnapshot = {
      ...base,
      groups: [
        {
          ...firstGroup,
          activeScheduledCount: 1,
          entries: [
            {
              id: "sched-settle-1",
              groupId: GROUP_TWINS,
              groupName: "Twins",
              kind: "settlement",
              isoDate: "2027-01-01T12:00:00Z",
              title: "You paid Nicholas",
              payerId: CURRENT_USER_ID,
              payerName: "You",
              amountMinor: 2000,
              currency: "GBP",
              baseCurrency: "GBP",
              baseAmountMinor: 2000,
              fxRate: null,
              fxIsEstimate: false,
              impactType: "settled",
              impactMinor: 2000,
              unsynced: false,
              concurrentEditFlagged: false,
              shares: [],
              receipt: null,
              note: "Rent transfer",
              scheduledSettlementId: "sched-1",
            },
          ],
        },
      ],
    };

    await Effect.runPromise(
      Effect.gen(function* () {
        const dummyHttp = HttpClient.make((req) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response(JSON.stringify({}), {
                status: 200,
                headers: { "content-type": "application/json" },
              }),
            ),
          ),
        );
        const baseCommands = LedgerCommandsLayer.pipe(
          Layer.provide(
            Layer.merge(Layer.succeed(HttpClient.HttpClient, dummyHttp), KeyValueStore.layerMemory),
          ),
        );
        const testCommands = Layer.mergeAll(
          baseCommands,
          LoadWorkspace.toLayer(() =>
            Effect.succeed(
              GroupLedgerMessage.SucceededWorkspace({ workspace: scheduledWorkspace }),
            ),
          ),
          SyncAllGroups.toLayer(() =>
            Effect.succeed(
              GroupLedgerMessage.SucceededWorkspace({ workspace: scheduledWorkspace }),
            ),
          ),
          RefreshWorkspace.toLayer(() =>
            Effect.succeed(
              GroupLedgerMessage.SucceededWorkspace({ workspace: scheduledWorkspace }),
            ),
          ),
          ListScheduledSettlements.toLayer(({ groupId }) =>
            Effect.succeed(
              GroupLedgerMessage.LoadedScheduledSettlements({
                groupId,
                schedules: [
                  {
                    id: "sched-1",
                    groupId,
                    fromUser: CURRENT_USER_ID,
                    toUser: OTHER_USER,
                    baseAmountMinor: 2000,
                    note: "Rent transfer",
                    frequency: "monthly",
                    startDate: "2027-01-01",
                    endDate: null,
                    nextRunDate: "2027-02-01",
                    status: "active",
                    createdBy: CURRENT_USER_ID,
                    createdAt: "2027-01-01T09:00:00Z",
                    updatedAt: "2027-01-01T09:00:00Z",
                  },
                ],
              }),
            ),
          ),
        );

        const TestShell = Html.component({
          name: "TestScheduledShell",
          props: Schema.Struct({ route: AppRoute }),
          model: Schema.Null,
          message: Schema.Never,
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) =>
            ToastProvider(h, {
              props: { timeout: 6000 },
              view: () => GroupLedgerNoDeps(h, { key: "ledger", props: h.props }),
            }),
        });

        const play = yield* HtmlPlay.make(TestShell, {
          route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
        }).pipe(Effect.provide(testCommands));

        // Ledger row shows Scheduled · Rent transfer.
        yield* play.expect(Locator.text("Scheduled · Rent transfer")).toExist();

        // Clicking row opens ExpenseDetailCard with Schedule + Note rows.
        yield* play.click(HtmlLocator.role("button", { name: /You paid Nicholas/ }));
        const rightRail = Locator.attr("aria-label", "Balances and details");
        yield* play
          .expect(Locator.inside(rightRail, Locator.text("Scheduled settlement")))
          .toExist();
        yield* play.expect(Locator.inside(rightRail, Locator.text("Rent transfer"))).toExist();
        yield* play.click(
          Locator.inside(rightRail, HtmlLocator.role("button", { name: "← Balances" })),
        );

        // GroupBalanceCard shows "Scheduled settlements" with "1 active" badge and opens the modal.
        yield* play.click(
          Locator.inside(rightRail, HtmlLocator.role("button", { name: /Scheduled settlements/ })),
        );
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Scheduled settlements · Twins" }))
          .toExist();
        yield* play.expect(Locator.text("Every month · Next 1 Feb 2027")).toExist();
      }).pipe(
        Effect.scoped,
        Effect.provide(TestHost.layer()),
        Effect.provide(Router.memory({ routes: AppRoute, url: `/groups/${GROUP_TWINS}` })),
      ),
    );
  });
});
