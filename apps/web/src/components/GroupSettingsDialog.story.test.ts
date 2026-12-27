import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import { Toaster } from "@effect/ui-kit";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";
import {
  DeleteGroup,
  RemoveGroupMember,
  RenameGroup,
  RevokeGroupInvite,
  ShowToast,
} from "#/commands/WorkspaceCommands.ts";
import { GroupSettingsDialog, GroupSettingsEvents } from "#/components/GroupSettingsDialog.ts";
import { GroupInvitesQuery } from "#/queries/ledgerQueries.ts";
import { makeAtomRegistryLayer } from "#/state/appAtoms.ts";
import type { GroupInviteInfo, GroupSnapshot, WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";
import { CURRENT_USER_ID } from "#/state/session.ts";

const OTHER_USER = "0193b8a0-0000-7000-8000-000000000020";
const GROUP_TWINS = "0193b8a0-0000-7000-8000-000000000001";

const makeGroup = (settled: boolean): GroupSnapshot => ({
  groupId: GROUP_TWINS,
  name: "Twins",
  baseCurrency: "GBP",
  fxRates: {},
  pendingCount: 0,
  lastSeq: 2,
  yourNetMinor: settled ? 0 : 500,
  yourSyncedNetMinor: settled ? 0 : 500,
  members: [
    {
      userId: CURRENT_USER_ID,
      name: "You",
      fullName: "Joshua Gawley",
      email: "self@joshuagawley.com",
      initials: "JG",
      isMe: true,
      netMinor: settled ? 0 : 500,
      breakdown: settled
        ? []
        : [
            {
              otherUserId: OTHER_USER,
              otherName: "Nicholas Gawley",
              direction: "credit",
              amountMinor: 500,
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
      netMinor: settled ? 0 : -500,
      breakdown: settled
        ? []
        : [
            {
              otherUserId: CURRENT_USER_ID,
              otherName: "You",
              direction: "debt",
              amountMinor: 500,
            },
          ],
    },
  ],
  entries: [],
  failedItems: [],
});

const makeWorkspace = (groups: readonly GroupSnapshot[]): WorkspaceSnapshot => ({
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
  groups,
  bankInbox: [],
  totalPendingCount: 0,
  totalFailedCount: 0,
  unreadableGroupIds: [],
});

const SAMPLE_INVITE: GroupInviteInfo = {
  code: "jg-abc123",
  groupId: GROUP_TWINS,
  expiresAt: "2026-12-26T12:00:00Z",
  useCount: 1,
};

const makeLayer = (group: GroupSnapshot, calls: Array<readonly [string, unknown]> = []) => {
  const workspace = makeWorkspace([group]);
  return Layer.mergeAll(
    GroupInvitesQuery.toLayer(() => Effect.succeed([SAMPLE_INVITE])),
    RenameGroup.toLayer((args) => {
      calls.push(["rename", args]);
      return Effect.succeed(makeWorkspace([{ ...group, name: args.name }]));
    }),
    RemoveGroupMember.toLayer((args) => {
      calls.push(["remove", args]);
      return Effect.succeed({
        workspace: makeWorkspace([{ ...group, members: group.members.slice(0, 1) }]),
        removedSelf: false,
        groupDeleted: false,
      });
    }),
    RevokeGroupInvite.toLayer((args) => {
      calls.push(["revoke", args]);
      return Effect.succeed(null);
    }),
    DeleteGroup.toLayer((args) => {
      calls.push(["delete", args]);
      return Effect.succeed(makeWorkspace([]));
    }),
    ShowToast.layer,
  ).pipe(
    Layer.provideMerge(Toaster.layer),
    Layer.provideMerge(makeAtomRegistryLayer({ workspace })),
    Layer.provideMerge(TestHost.layer()),
  );
};

describe("GroupSettingsDialog", () => {
  it("disables member removal and group deletion while balances are unsettled", async () => {
    const group = makeGroup(false);
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(GroupSettingsDialog, {
          groupId: group.groupId,
          initialName: group.name,
        });

        yield* play
          .expect(HtmlLocator.role("button", { name: "Leave" }))
          .toHaveAttribute("disabled");
        yield* play
          .expect(HtmlLocator.role("button", { name: "Remove" }))
          .toHaveAttribute("disabled");
        yield* play
          .expect(HtmlLocator.role("button", { name: "Delete group" }))
          .toHaveAttribute("disabled");
      }).pipe(Effect.scoped, Effect.provide(makeLayer(group))),
    );
  });

  it("runs rename, inline-confirmed member removal, invite revocation, and group deletion when settled", async () => {
    const settledGroup = makeGroup(true);
    const calls: Array<readonly [string, unknown]> = [];

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(GroupSettingsDialog, {
          groupId: settledGroup.groupId,
          initialName: settledGroup.name,
        });

        yield* play.type(HtmlLocator.role("textbox", { name: "Group name" }), "Twins Updated");
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));

        yield* play.click(HtmlLocator.role("button", { name: "Remove" }));
        yield* play.click(HtmlLocator.role("button", { name: "Remove member" }));

        yield* play.click(HtmlLocator.role("button", { name: "Revoke" }));

        yield* play.click(HtmlLocator.role("button", { name: "Delete group" }));
        yield* play.click(HtmlLocator.role("button", { name: "Confirm delete" }));

        expect(calls).toEqual([
          ["rename", { groupId: GROUP_TWINS, name: "Twins Updated" }],
          ["remove", { groupId: GROUP_TWINS, userId: OTHER_USER }],
          ["revoke", { groupId: GROUP_TWINS, code: "jg-abc123" }],
          ["delete", { groupId: GROUP_TWINS }],
        ]);
        expect(play.root.emitted).toEqual([
          GroupSettingsEvents.GroupLeftOrDeleted({ nextGroupId: "" }),
        ]);
      }).pipe(Effect.scoped, Effect.provide(makeLayer(settledGroup, calls))),
    );
  });
});
