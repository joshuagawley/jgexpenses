import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story, TestHost } from "@effect/ui/testing";
import { ToastProvider } from "@effect/ui-kit";
import { Effect } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { describe, expect, it } from "vitest";
import {
  AutoSyncGroups,
  DismissFailedSync,
  GroupLedgerMessage,
  LoadWorkspace,
  PersistTheme,
  RefreshWorkspace,
  readSavedTheme,
  SignOut,
  SyncAllGroups,
  saveTheme,
} from "#/commands/WorkspaceCommands.ts";
import { GroupLedgerNoDeps } from "#/components/GroupLedger.ts";
import { GROUP_TWINS, makeWorkspace } from "#/components/ledgerTestHelpers.ts";
import { SignInView } from "#/components/SignInView.ts";
import { AppRoute } from "#/routes.ts";

describe("GroupLedger sync and resilience", () => {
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
});
