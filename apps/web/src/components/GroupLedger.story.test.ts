import { Router } from "@effect/ui";
import { HtmlLocator } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { ToastProvider } from "@effect/ui-kit";
import { Deferred, Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import {
  AutoSyncGroups,
  CreateGroup,
  CreateGroupInvite,
  DeleteOfflineExpense,
  DeleteOfflineSettlement,
  DismissBankTx,
  GroupLedgerMessage,
  ImportBankStatement,
  JoinGroupByInvite,
  ListRecurringExpenses,
  ListScheduledSettlements,
  LoadWorkspace,
  RecordOfflineExpense,
  RecordSettlement,
  RefreshWorkspace,
  RestoreBankTx,
  SwitchDevUser,
  SyncAllGroups,
  UpdateDisplayName,
  UpdateOfflineExpense,
  UpdateOfflineSettlement,
} from "#/commands/WorkspaceCommands.ts";
import { GroupLedgerNoDeps } from "#/components/GroupLedger.ts";
import {
  GROUP_LISBON,
  GROUP_TWINS,
  makeBaseCommandsLayer,
  makeWorkspace,
  OTHER_USER,
  runGroupLedgerPlay,
} from "#/components/ledgerTestHelpers.ts";
import { AppRoute } from "#/routes.ts";
import type { WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";
import { CURRENT_USER_ID } from "#/state/session.ts";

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

          s.send(GroupLedgerMessage.AutoSynced({ workspace: makeWorkspace() }));
          s.send(GroupLedgerMessage.ClickedDismissBank({ bankId: "bank-1" })).expectExact(
            DismissBankTx,
          );
          s.resolve(
            DismissBankTx,
            GroupLedgerMessage.DismissedBankSucceeded({
              workspace: makeWorkspace({ bankInbox: [] }),
              bankId: "bank-1",
            }),
          );
          s.sent(ToastProvider, {
            _tag: "RequestedAdd",
            toast: {
              id: "bank-dismissed:bank-1",
              title: "Sainsbury's Local marked as not shared",
              type: "info",
              timeout: 10_000,
            },
          });
          s.send(GroupLedgerMessage.UndidDismissBank({ bankId: "bank-1" })).expectExact(
            RestoreBankTx,
          );
          s.sent(ToastProvider, { _tag: "RequestedClose", id: "bank-dismissed:bank-1" });
          s.resolve(
            RestoreBankTx,
            GroupLedgerMessage.SucceededWorkspace({ workspace: makeWorkspace() }),
          );
          expect(s.model.workspace.bankInbox).toHaveLength(1);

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

  it("requires setting a display name before entering the workspace when needsDisplayName is true", async () => {
    const updateDeferred = Effect.runSync(Deferred.make<typeof GroupLedgerMessage.Type>());
    let updatedName: string | null = null;
    const base = makeWorkspace();
    const onboardingWorkspace = makeWorkspace({
      currentUser: { ...base.currentUser, displayName: "megan", needsDisplayName: true },
    });
    const completedWorkspace = makeWorkspace({
      currentUser: { ...base.currentUser, displayName: "Megan S", needsDisplayName: false },
    });

    const testCommands = Layer.mergeAll(
      makeBaseCommandsLayer(),
      LoadWorkspace.toLayer(() =>
        Effect.succeed(GroupLedgerMessage.SucceededWorkspace({ workspace: onboardingWorkspace })),
      ),
      SyncAllGroups.toLayer(() =>
        Effect.succeed(GroupLedgerMessage.SucceededWorkspace({ workspace: onboardingWorkspace })),
      ),
      RefreshWorkspace.toLayer(() => Effect.succeed(GroupLedgerMessage.BackgroundRefreshFailed())),
      UpdateDisplayName.toLayer(({ displayName }) => {
        updatedName = displayName;
        return Deferred.await(updateDeferred);
      }),
    );

    await runGroupLedgerPlay({
      name: "TestOnboardingShell",
      route: AppRoute.Home(),
      url: "/",
      commands: testCommands,
      body: (play) =>
        Effect.gen(function* () {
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
        }),
    });
  });

  it("shows creating state and immediately displays a newly created group without reloading", async () => {
    const loadDeferred = Effect.runSync(Deferred.make<typeof GroupLedgerMessage.Type>());
    const createDeferred = Effect.runSync(Deferred.make<typeof GroupLedgerMessage.Type>());

    const testCommands = Layer.mergeAll(
      makeBaseCommandsLayer(),
      LoadWorkspace.toLayer(() => Deferred.await(loadDeferred)),
      RefreshWorkspace.toLayer(() => Effect.succeed(GroupLedgerMessage.BackgroundRefreshFailed())),
      CreateGroup.toLayer(() => Deferred.await(createDeferred)),
    );

    await runGroupLedgerPlay({
      name: "TestGroupLedgerShell",
      route: AppRoute.Home(),
      url: "/",
      commands: testCommands,
      body: (play) =>
        Effect.gen(function* () {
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
        }),
    });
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

    let updatedPayload: unknown = null;
    let deletedPayload: unknown = null;

    const testCommands = Layer.mergeAll(
      makeBaseCommandsLayer(),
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
        return Effect.succeed(GroupLedgerMessage.SucceededWorkspace({ workspace: withExpense }));
      }),
      DeleteOfflineExpense.toLayer((args) => {
        deletedPayload = args;
        return Effect.succeed(GroupLedgerMessage.SucceededWorkspace({ workspace: base }));
      }),
    );

    await runGroupLedgerPlay({
      name: "TestEditDeleteShell",
      route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
      url: `/groups/${GROUP_TWINS}`,
      commands: testCommands,
      body: (play) =>
        Effect.gen(function* () {
          const rightRail = Locator.attr("aria-label", "Balances and details");
          const editButton = Locator.inside(
            rightRail,
            HtmlLocator.role("button", { name: "Edit" }),
          );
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
          yield* play
            .expect(HtmlLocator.role("alertdialog", { name: "Delete expense?" }))
            .toExist();
          yield* play.click(HtmlLocator.role("button", { name: "Delete expense" }));
          expect(deletedPayload).toEqual({ groupId: GROUP_TWINS, expenseId: "exp-100" });
          yield* play.expect(deleteButton).toBeAbsent();
        }),
    });
  });

  it("opens Scheduled from GroupBalanceCard and displays scheduled settlement metadata", async () => {
    const base = makeWorkspace();
    const firstGroup = base.groups[0];
    if (!firstGroup) throw new Error("Expected group fixture");

    const scheduledWorkspace: WorkspaceSnapshot = {
      ...base,
      groups: [
        {
          ...firstGroup,
          activeScheduledCount: 1,
          activeRecurringCount: 1,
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

    const testCommands = Layer.mergeAll(
      makeBaseCommandsLayer(),
      LoadWorkspace.toLayer(() =>
        Effect.succeed(GroupLedgerMessage.SucceededWorkspace({ workspace: scheduledWorkspace })),
      ),
      SyncAllGroups.toLayer(() =>
        Effect.succeed(GroupLedgerMessage.SucceededWorkspace({ workspace: scheduledWorkspace })),
      ),
      RefreshWorkspace.toLayer(() =>
        Effect.succeed(GroupLedgerMessage.SucceededWorkspace({ workspace: scheduledWorkspace })),
      ),
      ListRecurringExpenses.toLayer(({ groupId }) =>
        Effect.succeed(GroupLedgerMessage.LoadedRecurringExpenses({ groupId, recurring: [] })),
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

    await runGroupLedgerPlay({
      name: "TestScheduledShell",
      route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
      url: `/groups/${GROUP_TWINS}`,
      commands: testCommands,
      body: (play) =>
        Effect.gen(function* () {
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

          // GroupBalanceCard shows "Scheduled" with "2 active" badge and opens the modal.
          yield* play.click(
            Locator.inside(rightRail, HtmlLocator.role("button", { name: /Scheduled.*2 active/ })),
          );
          yield* play.expect(HtmlLocator.role("dialog", { name: "Scheduled · Twins" })).toExist();
          yield* play.expect(Locator.text("Every month · Next 1 Feb 2027")).toExist();
        }),
    });
  });
});
