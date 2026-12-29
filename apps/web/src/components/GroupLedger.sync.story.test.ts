import { Component, Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { describe, expect, it } from "vitest";
import {
  AutoSyncGroups,
  DismissFailedSync,
  GroupLedgerMessage,
  LoadWorkspace,
  PersistLastGroupId,
  RefreshWorkspace,
  readSavedTheme,
  ShowToast,
  SignOut,
  SyncAllGroups,
  saveTheme,
  toastClose,
  toastError,
  WORKSPACE_ERROR_TOAST_ID,
} from "#/commands/WorkspaceCommands.ts";
import { GroupLedgerNoDeps } from "#/components/GroupLedger.ts";
import { isPolling } from "#/components/groupLedger/model.ts";
import { GROUP_TWINS, makeWorkspace } from "#/components/ledgerTestHelpers.ts";
import { SignInView } from "#/components/SignInView.ts";
import type { QueryError } from "#/queries/ledgerQueries.ts";
import { AppRoute } from "#/routes.ts";
import {
  OnlineAtom,
  SessionErrorAtom,
  ShortcutsAtom,
  ThemeAtom,
  WorkspaceAtom,
} from "#/state/appAtoms.ts";
import { emptyWorkspace } from "#/state/ledgerSelectors.ts";

const bgFail: QueryError = { _tag: "Failed", message: "offline" };

const seedShared = (s: Story.Steps<typeof GroupLedgerNoDeps>) =>
  s
    .shared(WorkspaceAtom, emptyWorkspace)
    .shared(ThemeAtom, "system")
    .shared(ShortcutsAtom, true)
    .shared(SessionErrorAtom, null);

describe("GroupLedger sync and resilience", () => {
  it("mirrors theme from ThemeAtom and auto-syncs pending items on reconnect", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = seedShared(
            yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Settings() }),
          );
          const pending = makeWorkspace({ totalPendingCount: 1 });
          s.expectExact(LoadWorkspace);
          s.resolve(LoadWorkspace, pending);
          s.resolve(WorkspaceAtom.set(pending), Component.noop);
          s.keepPending("poll");
          s.fail(AutoSyncGroups, bgFail);

          s.send(GroupLedgerMessage.SyncedTheme({ theme: "light" }));
          expect(s.model.theme).toBe("light");

          s.send(GroupLedgerMessage.ChangedConnectivity({ online: false }));
          s.resolve(OnlineAtom.set(false), Component.noop);
          expect(s.model.online).toBe(false);

          s.send(GroupLedgerMessage.ChangedConnectivity({ online: true })).expectExact(
            OnlineAtom.set(true),
            SyncAllGroups,
          );
          s.resolve(OnlineAtom.set(true), Component.noop);
          const cleared = makeWorkspace({ totalPendingCount: 0 });
          s.resolve(SyncAllGroups, cleared);
          s.resolve(WorkspaceAtom.set(cleared), Component.noop);
          s.keepPending("poll");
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
          const s = seedShared(
            yield* Story.make(GroupLedgerNoDeps, {
              route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
            }),
          );
          const clean = makeWorkspace();
          s.expectExact(LoadWorkspace);
          s.resolve(LoadWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.keepPending("poll");
          s.expectNone();

          const pending = makeWorkspace({ totalPendingCount: 1 });
          s.send(GroupLedgerMessage.SucceededWorkspace({ workspace: pending }));
          s.resolve(WorkspaceAtom.set(pending), Component.noop);
          s.expectExact(AutoSyncGroups);
          // A failed background sync leaves no error behind.
          s.fail(AutoSyncGroups, bgFail);
          s.expectNone();
          expect(s.model.error).toBeNull();

          // With changes still pending, focus sends them rather than only pulling.
          s.send(GroupLedgerMessage.FocusedWindow()).expectExact(AutoSyncGroups);
          // Changes that arrived during the sync wait for the next poll instead of looping.
          s.resolve(AutoSyncGroups, pending);
          s.resolve(WorkspaceAtom.set(pending), Component.noop);
          s.expectNone();

          s.send(GroupLedgerMessage.FocusedWindow()).expectExact(AutoSyncGroups);
          s.resolve(AutoSyncGroups, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.expectNone();

          s.send(GroupLedgerMessage.ChangedConnectivity({ online: false }));
          s.resolve(OnlineAtom.set(false), Component.noop);
          s.send(GroupLedgerMessage.SucceededWorkspace({ workspace: pending }));
          s.resolve(WorkspaceAtom.set(pending), Component.noop);
          s.expectNone();
        }),
      ),
    );
  });

  it("pulls updates when the tab becomes visible while online and signed in", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = seedShared(
            yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Settings() }),
          );
          const clean = makeWorkspace();
          s.expectExact(LoadWorkspace);
          s.resolve(LoadWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.loaded("poll", clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.send(GroupLedgerMessage.RefreshAged());

          s.send(GroupLedgerMessage.ChangedVisibility({ visible: false })).expectNone();
          // The restarted poll is the only refresh, even though the window is focused as well.
          s.send(GroupLedgerMessage.ChangedVisibility({ visible: true }));
          s.send(GroupLedgerMessage.FocusedWindow()).expectNone();
          s.loaded("poll", clean, { waiting: true }).expectNone();
          s.loaded("poll", clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);

          s.send(GroupLedgerMessage.ChangedConnectivity({ online: false }));
          s.resolve(OnlineAtom.set(false), Component.noop);
          s.send(GroupLedgerMessage.ChangedVisibility({ visible: true })).expectNone();
        }),
      ),
    );
  });

  it("rests the poll while nobody uses the page, and refreshes once on the next use", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = seedShared(
            yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Settings() }),
          );
          const clean = makeWorkspace();
          s.expectExact(LoadWorkspace);
          s.resolve(LoadWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.loaded("poll", clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.send(GroupLedgerMessage.RefreshAged());

          // The restarted poll is the only refresh, whichever of the two events comes first.
          const idleEnds = GroupLedgerMessage.ChangedIdle({ idle: false });
          const focus = GroupLedgerMessage.FocusedWindow();
          for (const events of [
            [idleEnds, focus],
            [focus, idleEnds],
          ]) {
            s.send(GroupLedgerMessage.ChangedIdle({ idle: true })).expectNone();
            expect(isPolling(s.model)).toBe(false);
            for (const event of events) s.send(event).expectNone();
            expect(isPolling(s.model)).toBe(true);
            s.loaded("poll", clean, { waiting: true }).expectNone();
            s.loaded("poll", clean);
            s.resolve(WorkspaceAtom.set(clean), Component.noop);
            s.send(GroupLedgerMessage.RefreshAged());
          }

          // Coming back online refreshes even though the poll stays at rest.
          s.send(GroupLedgerMessage.ChangedIdle({ idle: true }));
          s.send(GroupLedgerMessage.ChangedConnectivity({ online: false }));
          s.resolve(OnlineAtom.set(false), Component.noop);
          s.send(GroupLedgerMessage.ChangedConnectivity({ online: true })).expectExact(
            OnlineAtom.set(true),
            RefreshWorkspace,
          );
          s.resolve(OnlineAtom.set(true), Component.noop);
          s.resolve(RefreshWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          expect(isPolling(s.model)).toBe(false);

          // A change waiting to be sent keeps the poll going.
          const pending = makeWorkspace({ totalPendingCount: 1 });
          s.send(GroupLedgerMessage.SucceededWorkspace({ workspace: pending }));
          s.resolve(WorkspaceAtom.set(pending), Component.noop);
          s.fail(AutoSyncGroups, bgFail);
          expect(isPolling(s.model)).toBe(true);
        }),
      ),
    );
  });

  it("pulls remote updates on data-route navigation, window focus, and periodic poll while online", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = seedShared(
            yield* Story.make(GroupLedgerNoDeps, {
              route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
            }),
          );
          const clean = makeWorkspace();
          s.expectExact(LoadWorkspace);
          s.resolve(LoadWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.loaded("poll", clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);

          // Each successful refresh stands in for the next one for a few seconds.
          s.send(GroupLedgerMessage.ChangedRoute({ route: AppRoute.All() })).expectNone();
          s.send(GroupLedgerMessage.FocusedWindow()).expectNone();
          s.send(GroupLedgerMessage.RefreshAged());

          // Navigating between Expenses and Bank inbox triggers pull-only refresh.
          s.send(GroupLedgerMessage.ChangedRoute({ route: AppRoute.Inbox() })).expectExact(
            RefreshWorkspace,
          );
          // One that is still running counts too.
          s.send(GroupLedgerMessage.FocusedWindow()).expectExact(RefreshWorkspace);
          s.resolve(RefreshWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.send(GroupLedgerMessage.RefreshAged());

          s.send(
            GroupLedgerMessage.ChangedRoute({
              route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
            }),
          ).expectExact(RefreshWorkspace);
          s.resolve(RefreshWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.send(GroupLedgerMessage.RefreshAged());

          // Navigating to Settings does not trigger a data refresh.
          s.send(GroupLedgerMessage.ChangedRoute({ route: AppRoute.Settings() })).expectNone();

          // Window focus and poll query trigger refresh while online & signed in.
          s.send(GroupLedgerMessage.FocusedWindow()).expectExact(RefreshWorkspace);
          s.resolve(RefreshWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);

          s.loaded("poll", clean, { waiting: true }).expectNone();
          s.loaded("poll", clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);

          // Offline suppresses background refreshes.
          s.send(GroupLedgerMessage.ChangedConnectivity({ online: false }));
          s.resolve(OnlineAtom.set(false), Component.noop);
          s.send(GroupLedgerMessage.ChangedRoute({ route: AppRoute.Inbox() })).expectNone();
          s.send(GroupLedgerMessage.FocusedWindow()).expectNone();
        }),
      ),
    );
  });

  it("refreshes the page a new group opens, however recent the last refresh", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = seedShared(yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.All() }));
          const before = makeWorkspace();
          s.resolve(LoadWorkspace, before);
          s.resolve(WorkspaceAtom.set(before), Component.noop);
          s.loaded("poll", before);
          s.resolve(WorkspaceAtom.set(before), Component.noop);

          // The group's own dialog reports it, which can come before its workspace.
          s.send(GroupLedgerMessage.CreatedGroupSucceeded({ groupId: GROUP_TWINS }));
          s.resolve(Router.Push, "navigated");
          s.resolve(ShowToast, Component.noop);
          s.send(
            GroupLedgerMessage.ChangedRoute({
              route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
            }),
          ).expectExact(RefreshWorkspace);
          s.fail(RefreshWorkspace, bgFail);
        }),
      ),
    );
  });

  it("refreshes again after one that failed", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = seedShared(yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.All() }));
          const clean = makeWorkspace();
          s.resolve(LoadWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.loadFailed("poll", bgFail);

          s.send(GroupLedgerMessage.FocusedWindow()).expectExact(RefreshWorkspace);
          s.fail(RefreshWorkspace, bgFail);
          s.send(GroupLedgerMessage.ChangedRoute({ route: AppRoute.Inbox() })).expectExact(
            RefreshWorkspace,
          );
          s.fail(RefreshWorkspace, bgFail);
        }),
      ),
    );
  });

  it("keeps a change made since the last poll while the next one runs and when it fails", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = seedShared(yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.All() }));
          const before = makeWorkspace();
          s.resolve(LoadWorkspace, before);
          s.resolve(WorkspaceAtom.set(before), Component.noop);
          s.loaded("poll", before);
          s.resolve(WorkspaceAtom.set(before), Component.noop);

          const after = makeWorkspace({ totalPendingCount: 1 });
          s.send(GroupLedgerMessage.SucceededWorkspace({ workspace: after }));
          s.resolve(WorkspaceAtom.set(after), Component.noop);
          s.fail(AutoSyncGroups, bgFail);

          // A refetch starts by repeating the last result.
          s.loaded("poll", before, { waiting: true }).expectNone();
          expect(s.model.workspace).toEqual(after);
          s.loadFailed("poll", bgFail).expectNone();
          expect(s.model.workspace).toEqual(after);

          // An expired session still signs out.
          s.loadFailed("poll", { _tag: "Unauthenticated", message: "Please sign in again." });
          expect(s.model.workspace.auth.mode).toBe("unauthenticated");
          s.expectHas(SignOut);
          s.resolve(WorkspaceAtom.set(s.model.workspace), Component.noop);
          s.resolve(PersistLastGroupId, undefined);
          s.resolve(SignOut, before);
          s.resolve(ShowToast, Component.noop);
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
          const s = seedShared(yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Home() }));
          const clean = makeWorkspace();
          s.expectExact(LoadWorkspace);
          s.resolve(LoadWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.keepPending("poll");

          s.send(GroupLedgerMessage.FailedWorkspace({ reason: "Sync failed: offline" }));
          s.expectExact(toastError("Sync failed: offline"));
          s.resolve(ShowToast, Component.noop);
          expect(s.model.error).toBe("Sync failed: offline");

          s.send(GroupLedgerMessage.SucceededWorkspace({ workspace: clean }));
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.expectExact(toastClose(WORKSPACE_ERROR_TOAST_ID));
          s.resolve(ShowToast, Component.noop);
          expect(s.model.error).toBeNull();
        }),
      ),
    );
  });

  it("resets to unauthenticated mode and clears session on SessionExpired and SyncedSessionError", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = seedShared(yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Home() }));
          const oidcWs = makeWorkspace({
            auth: {
              mode: "oidc",
              oidcEnabled: true,
              neonAuthEnabled: true,
              allowDevAuth: false,
              devUsers: [],
            },
          });
          s.expectExact(LoadWorkspace);
          s.resolve(LoadWorkspace, oidcWs);
          s.resolve(WorkspaceAtom.set(oidcWs), Component.noop);
          s.keepPending("poll");

          const expiredMessage = "Your session has expired. Please sign in again.";
          s.send(GroupLedgerMessage.SessionExpired({ reason: expiredMessage }));
          s.expectHas(toastError(expiredMessage));
          s.expectHas(SignOut);
          const signedOut = s.model.workspace;
          expect(signedOut.auth.mode).toBe("unauthenticated");
          expect(signedOut.auth.neonAuthEnabled).toBe(true);
          expect(signedOut.groups).toEqual([]);
          expect(s.model.error).toBe(expiredMessage);
          s.resolve(WorkspaceAtom.set(signedOut), Component.noop);
          s.resolve(PersistLastGroupId, undefined);
          s.resolve(SignOut, oidcWs);
          s.resolve(ShowToast, Component.noop);

          // Child dialogs can also trigger session expiry via SessionErrorAtom.
          s.send(GroupLedgerMessage.SyncedSessionError({ reason: expiredMessage }));
          s.resolve(SessionErrorAtom.set(null), Component.noop);
          s.resolve(WorkspaceAtom.set(s.model.workspace), Component.noop);
          s.resolve(PersistLastGroupId, undefined);
          s.resolve(SignOut, oidcWs);
          s.resolve(ShowToast, Component.noop);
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
          s.shared(WorkspaceAtom, emptyWorkspace);
          s.shared(ThemeAtom, "system");
          s.shared(ShortcutsAtom, true);
          s.shared(SessionErrorAtom, null);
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

          const clean = makeWorkspace();
          s.resolve(LoadWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.keepPending("poll");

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
          s.shared(WorkspaceAtom, emptyWorkspace);
          s.shared(ThemeAtom, "system");
          s.shared(ShortcutsAtom, true);
          s.shared(SessionErrorAtom, null);
          s.expectExact(LoadWorkspace);

          s.fail(LoadWorkspace, { _tag: "Failed", message: "Backend unavailable" });
          s.expectExact(toastError("Backend unavailable"));
          s.resolve(ShowToast, Component.noop);

          s.expect(Locator.attr("data-loading-frost", "active")).toHaveAttribute("role", false);
          s.expect(HtmlLocator.role("alert")).toHaveText("Backend unavailable");
          s.expect(Locator.attr("data-workspace-shell")).toHaveAttributes({
            "aria-hidden": "true",
            inert: "",
          });

          s.click(HtmlLocator.role("button", { name: "Try again" })).expectExact(
            LoadWorkspace,
            toastClose(WORKSPACE_ERROR_TOAST_ID),
          );
          s.resolve(ShowToast, Component.noop);
          const clean = makeWorkspace();
          s.resolve(LoadWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.keepPending("poll");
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
          const s = seedShared(yield* Story.make(GroupLedgerNoDeps, { route: AppRoute.Home() }));
          s.expectExact(LoadWorkspace);
          s.fail(LoadWorkspace, { _tag: "Failed", message: "WASM init failed" });
          s.expectExact(toastError("WASM init failed"));
          s.resolve(ShowToast, Component.noop);

          s.send(GroupLedgerMessage.ChangedVisibility({ visible: true })).expectExact(
            LoadWorkspace,
            toastClose(WORKSPACE_ERROR_TOAST_ID),
          );
          s.resolve(ShowToast, Component.noop);
          const clean = makeWorkspace();
          s.resolve(LoadWorkspace, clean);
          s.resolve(WorkspaceAtom.set(clean), Component.noop);
          s.keepPending("poll");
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
          s.shared(WorkspaceAtom, emptyWorkspace);
          s.shared(ThemeAtom, "system");
          s.shared(ShortcutsAtom, true);
          s.shared(SessionErrorAtom, null);
          s.expectExact(LoadWorkspace);

          const unauth = makeWorkspace({
            auth: {
              mode: "unauthenticated",
              oidcEnabled: false,
              neonAuthEnabled: true,
              allowDevAuth: false,
              devUsers: [],
            },
            groups: [],
          });
          s.resolve(LoadWorkspace, unauth);
          s.resolve(WorkspaceAtom.set(unauth), Component.noop);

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
          const s = seedShared(
            yield* Story.make(GroupLedgerNoDeps, {
              route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
            }),
          );
          s.resolve(LoadWorkspace, workspace);
          s.resolve(WorkspaceAtom.set(workspace), Component.noop);
          s.keepPending("poll");

          // The "n" shortcut must not cover, or discard, a dialog that is already open.
          s.send(GroupLedgerMessage.OpenedCreateGroupModal());
          s.send(GroupLedgerMessage.OpenedAddModal());
          expect(s.model.dialog).toEqual({ _tag: "CreateGroup" });

          s.send(GroupLedgerMessage.SessionExpired({ reason: "Please sign in again." }));
          expect(s.model.dialog).toBeNull();
          s.expectHas(toastError("Please sign in again."));
          s.resolve(WorkspaceAtom.set(s.model.workspace), Component.noop);
          s.resolve(PersistLastGroupId, undefined);
          s.resolve(SignOut, workspace);
          s.resolve(ShowToast, Component.noop);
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
          s.shared(WorkspaceAtom, emptyWorkspace);
          s.shared(ThemeAtom, "system");
          s.shared(ShortcutsAtom, true);
          s.shared(SessionErrorAtom, null);
          s.expectExact(LoadWorkspace);
          const unreadable = makeWorkspace({ unreadableGroupIds: [GROUP_TWINS] });
          s.resolve(LoadWorkspace, unreadable);
          s.resolve(WorkspaceAtom.set(unreadable), Component.noop);
          s.keepPending("poll");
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
              problem: { code: "notAMember" },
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
          s.shared(WorkspaceAtom, emptyWorkspace);
          s.shared(ThemeAtom, "system");
          s.shared(ShortcutsAtom, true);
          s.shared(SessionErrorAtom, null);
          s.expectExact(LoadWorkspace);
          s.resolve(LoadWorkspace, withFailure);
          s.resolve(WorkspaceAtom.set(withFailure), Component.noop);
          s.keepPending("poll");

          s.expect(Locator.text("Could not sync 1 change")).toExist();
          s.expect(Locator.text("Rejected lunch")).toExist();
          s.expect(Locator.text("You are not a member of this group.")).toExist();

          s.click(HtmlLocator.role("button", { name: "Dismiss" })).expectExact(DismissFailedSync);
          s.resolve(DismissFailedSync, base);
          s.resolve(WorkspaceAtom.set(base), Component.noop);

          s.expect(Locator.text("Could not sync 1 change")).toBeAbsent();
        }),
      ),
    );
  });
});
