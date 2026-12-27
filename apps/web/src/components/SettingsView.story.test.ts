import { Router } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay, TestFiles } from "@effect/ui/html/testing";
import { Locator, Story, TestHost } from "@effect/ui/testing";
import { ToastProvider } from "@effect/ui-kit";
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  DeleteAccount,
  ExportAccountData,
  GroupLedgerMessage,
  LoadWorkspace,
  UpdateDisplayName,
} from "#/commands/WorkspaceCommands.ts";
import { GroupLedgerNoDeps } from "#/components/GroupLedger.ts";
import { DisplayNameForm, DisplayNameFormEvents, SettingsView } from "#/components/SettingsView.ts";
import { AppRoute } from "#/routes.ts";
import { ExpenseSync } from "#/services/ExpenseSync.ts";
import type { WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";
import { CURRENT_USER_ID } from "#/state/session.ts";

const OTHER_USER = "0193b8a0-0000-7000-8000-000000000020";
const GROUP_TWINS = "0193b8a0-0000-7000-8000-000000000001";

const makeWorkspace = (netMinor: number): WorkspaceSnapshot => ({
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
      fxRates: {},
      pendingCount: 0,
      lastSeq: 1,
      yourNetMinor: netMinor,
      yourSyncedNetMinor: netMinor,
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

const SettingsHost = Html.component({
  name: "SettingsHost",
  props: Schema.Struct({
    hasUnsettledBalances: Schema.Boolean,
    hasPendingChanges: Schema.Boolean,
  }),
  model: Schema.Null,
  message: GroupLedgerMessage,
  events: GroupLedgerMessage,
}).make({
  init: () => null,
  update: ($, msg) => $.emit(msg),
  view: (h) =>
    SettingsView(h, {
      theme: "system",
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
        devUsers: [],
      },
      hasUnsettledBalances: h.props.hasUnsettledBalances,
      hasPendingChanges: h.props.hasPendingChanges,
    }),
});

describe("DisplayNameForm", () => {
  it("validates non-empty display name and emits Submitted when changed", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(DisplayNameForm, {
          initialName: "Joshua Gawley",
          busy: false,
        });

        yield* play
          .expect(HtmlLocator.role("button", { name: "Save" }))
          .toHaveAttribute("disabled");

        yield* play.type(HtmlLocator.role("textbox", { name: "Display name" }), "   ");
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        yield* play.expect(Locator.text("Enter a display name.")).toExist();
        expect(play.root.emitted).toEqual([]);

        yield* play.type(HtmlLocator.role("textbox", { name: "Display name" }), "Josh G");
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(play.root.emitted).toEqual([
          DisplayNameFormEvents.Submitted({ displayName: "Josh G" }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("SettingsView", () => {
  it("disables Delete account while unsettled and emits export and delete actions when settled", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const unsettled = yield* HtmlPlay.make(SettingsHost, {
          hasUnsettledBalances: true,
          hasPendingChanges: false,
        });
        yield* unsettled
          .expect(HtmlLocator.role("button", { name: "Delete account" }))
          .toHaveAttribute("disabled");
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const settled = yield* HtmlPlay.make(SettingsHost, {
          hasUnsettledBalances: false,
          hasPendingChanges: false,
        });
        yield* settled.click(HtmlLocator.role("button", { name: "Download JSON" }));
        yield* settled.click(HtmlLocator.role("button", { name: "Delete account" }));
        expect(settled.root.emitted).toEqual([
          GroupLedgerMessage.ClickedExportAccount(),
          GroupLedgerMessage.RequestedDeleteAccount(),
        ]);
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });
});

describe("Settings account management commands", () => {
  it("handles display name update, account export toast, and confirmed account deletion", async () => {
    const settled = makeWorkspace(0);
    const renamed: WorkspaceSnapshot = {
      ...settled,
      currentUser: { ...settled.currentUser, displayName: "Josh G" },
    };
    const afterDelete: WorkspaceSnapshot = {
      ...settled,
      currentUserId: OTHER_USER,
      currentUser: {
        userId: OTHER_USER,
        displayName: "Nicholas Gawley",
        email: "nicholas@example.com",
      },
      groups: [],
    };

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, {
            route: AppRoute.Settings(),
          });
          s.expectExact(LoadWorkspace);
          s.resolve(LoadWorkspace, GroupLedgerMessage.SucceededWorkspace({ workspace: settled }));

          s.send(GroupLedgerMessage.SubmittedDisplayName({ displayName: "Josh G" })).expectExact(
            UpdateDisplayName,
          );
          s.resolve(
            UpdateDisplayName,
            GroupLedgerMessage.SucceededWorkspace({ workspace: renamed }),
          );
          expect(s.model.workspace.currentUser.displayName).toBe("Josh G");

          s.send(GroupLedgerMessage.ClickedExportAccount()).expectExact(ExportAccountData);
          s.resolve(
            ExportAccountData,
            GroupLedgerMessage.ExportedAccountSucceeded({
              exportedAt: "2026-12-19T12:00:00Z",
            }),
          );
          s.sent(ToastProvider, {
            _tag: "RequestedAdd",
            toast: {
              id: "account-exported",
              title: "Account data exported",
              type: "success",
            },
          });

          s.send(GroupLedgerMessage.RequestedDeleteAccount());
          expect(s.model.dialog?._tag).toBe("DeleteAccount");
          s.send(GroupLedgerMessage.ConfirmedDeleteAccount()).expectExact(DeleteAccount);
          expect(s.model.dialog).toBeNull();
          s.resolve(
            DeleteAccount,
            GroupLedgerMessage.DeletedAccountSucceeded({ workspace: afterDelete }),
          );
          s.sent(ToastProvider, {
            _tag: "RequestedAdd",
            toast: {
              id: "account-deleted",
              title: "Account deleted",
              type: "success",
            },
          });
          s.resolve(Router.Push, "navigated");
          expect(s.model.workspace.currentUserId).toBe(OTHER_USER);
        }),
      ),
    );
  });

  it("downloads exported account JSON through HtmlFiles", async () => {
    const payload = {
      exported_at: "2026-12-19T12:00:00Z",
      profile: { user_id: CURRENT_USER_ID },
      groups: [],
      bank_inbox: [],
    };
    const fakeSync = Layer.succeed(ExpenseSync, {
      exportAccountData: Effect.succeed(payload),
    } as unknown as typeof ExpenseSync.Service);
    const layer = ExportAccountData.layer.pipe(
      Layer.provide(fakeSync),
      Layer.provideMerge(TestFiles.layer),
    );

    const files = await Effect.runPromise(
      Effect.gen(function* () {
        const result = yield* ExportAccountData.make().effect;
        expect(result).toEqual(
          GroupLedgerMessage.ExportedAccountSucceeded({ exportedAt: payload.exported_at }),
        );
        return yield* TestFiles.downloads;
      }).pipe(Effect.provide(layer)),
    );

    expect(files).toHaveLength(1);
    const file = files[0];
    if (!file) throw new Error("Expected downloaded file");
    expect(file.name).toBe("jgexpenses-export-2026-12-19.json");
    expect(file.type).toBe("application/json");
    expect(JSON.parse(await file.text())).toEqual(payload);
  });
});
