import { Router } from "@effect/ui";
import { HtmlLocator, HtmlPlay, TestFiles } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { Toaster } from "@effect/ui-kit";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import {
  DeleteAccount,
  ExportAccountData,
  PersistShortcuts,
  PersistTheme,
  ShowToast,
  SignOut,
  SwitchDevUser,
  UpdateDisplayName,
} from "#/commands/WorkspaceCommands.ts";
import { DisplayNameForm, DisplayNameFormEvents, SettingsView } from "#/components/SettingsView.ts";
import { AppRoute } from "#/routes.ts";
import { ExpenseSync } from "#/services/ExpenseSync.ts";
import { makeAtomRegistryLayer, type ThemePreference } from "#/state/appAtoms.ts";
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

const makeSettingsLayer = (opts: {
  readonly workspace: WorkspaceSnapshot;
  readonly theme?: ThemePreference;
  readonly shortcuts?: boolean;
}) => {
  const renamed: Array<string> = [];
  const themes: Array<ThemePreference> = [];
  const shortcutsLog: Array<boolean> = [];
  let exported = 0;
  let deleted = 0;

  const afterDelete: WorkspaceSnapshot = {
    ...opts.workspace,
    currentUserId: OTHER_USER,
    currentUser: {
      userId: OTHER_USER,
      displayName: "Nicholas Gawley",
      email: "nicholas@example.com",
    },
    groups: [],
  };

  const payload = {
    exported_at: "2026-12-19T12:00:00Z",
    profile: { user_id: CURRENT_USER_ID },
    groups: [],
    bank_inbox: [],
  };

  const layer = Layer.mergeAll(
    UpdateDisplayName.toLayer(({ displayName }) => {
      renamed.push(displayName);
      return Effect.succeed({
        ...opts.workspace,
        currentUser: { ...opts.workspace.currentUser, displayName },
      });
    }),
    ExportAccountData.toLayer(() => {
      exported += 1;
      return Effect.succeed(payload);
    }),
    DeleteAccount.toLayer(() => {
      deleted += 1;
      return Effect.succeed(afterDelete);
    }),
    PersistTheme.toLayer(({ theme }) => {
      themes.push(theme);
      return Effect.void;
    }),
    PersistShortcuts.toLayer(({ enabled }) => {
      shortcutsLog.push(enabled);
      return Effect.void;
    }),
    SwitchDevUser.toLayer(() => Effect.succeed(afterDelete)),
    SignOut.toLayer(() => Effect.succeed(opts.workspace)),
    ShowToast.layer.pipe(Layer.provide(Toaster.layer)),
  ).pipe(
    Layer.provideMerge(
      makeAtomRegistryLayer({
        workspace: opts.workspace,
        theme: opts.theme ?? "system",
        shortcuts: opts.shortcuts ?? true,
      }),
    ),
    Layer.provideMerge(Router.memory({ routes: AppRoute, url: "/settings" })),
    Layer.provideMerge(TestFiles.layer),
    Layer.provideMerge(TestHost.layer()),
  );

  return {
    layer,
    renamed,
    themes,
    shortcutsLog,
    getExported: () => exported,
    getDeleted: () => deleted,
  };
};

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
  it("disables Delete account while unsettled", async () => {
    const env = makeSettingsLayer({ workspace: makeWorkspace(500) });
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SettingsView, {});
        yield* play
          .expect(HtmlLocator.role("button", { name: "Delete account" }))
          .toHaveAttribute("disabled");
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
    );
  });

  it("handles theme, shortcuts, display name update, export, and confirmed account deletion", async () => {
    const env = makeSettingsLayer({ workspace: makeWorkspace(0) });
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SettingsView, {});

        yield* play.click(HtmlLocator.role("button", { name: "Dark" }));
        expect(env.themes).toEqual(["dark"]);

        yield* play.click(HtmlLocator.role("button", { name: "Off" }));
        expect(env.shortcutsLog).toEqual([false]);

        yield* play.type(HtmlLocator.role("textbox", { name: "Display name" }), "Josh G");
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(env.renamed).toEqual(["Josh G"]);

        yield* play.click(HtmlLocator.role("button", { name: "Download JSON" }));
        expect(env.getExported()).toBe(1);

        yield* play.click(HtmlLocator.role("button", { name: "Delete account" }));
        yield* play
          .expect(HtmlLocator.role("alertdialog", { name: "Delete your account?" }))
          .toExist();
        yield* play.click(HtmlLocator.role("button", { name: "Delete my account" }));
        expect(env.getDeleted()).toBe(1);
      }).pipe(Effect.scoped, Effect.provide(env.layer)),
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
        expect(result).toEqual(payload);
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
