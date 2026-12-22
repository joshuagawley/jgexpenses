import { Router } from "@effect/ui";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Story, TestHost } from "@effect/ui/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  DeleteGroup,
  GroupLedgerMessage,
  ListGroupInvites,
  LoadWorkspace,
  RemoveGroupMember,
  RenameGroup,
  RevokeGroupInvite,
} from "#/commands/WorkspaceCommands.ts";
import { GroupLedgerNoDeps } from "#/components/GroupLedger.ts";
import { GroupSettingsDialog, GroupSettingsEvents } from "#/components/GroupSettingsDialog.ts";
import { AppRoute } from "#/routes.ts";
import { CURRENT_USER_ID } from "#/services/expenseSync/mappers.ts";
import type { GroupInviteInfo, GroupSnapshot, WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";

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

describe("GroupSettingsDialog", () => {
  it("disables member removal and group deletion while balances are unsettled", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(GroupSettingsDialog, {
          group: makeGroup(false),
          invites: [SAMPLE_INVITE],
          loadingInvites: false,
          busy: false,
          error: null,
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
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("emits rename, inline-confirmed member removal, invite revocation, and group deletion when settled", async () => {
    const settledGroup = makeGroup(true);

    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(GroupSettingsDialog, {
          group: settledGroup,
          invites: [SAMPLE_INVITE],
          loadingInvites: false,
          busy: false,
          error: null,
        });

        yield* play.type(HtmlLocator.role("textbox", { name: "Group name" }), "Twins Updated");
        yield* play.click(HtmlLocator.role("button", { name: "Save" }));
        expect(play.root.emitted).toEqual([
          GroupSettingsEvents.RequestedRename({
            groupId: GROUP_TWINS,
            name: "Twins Updated",
          }),
        ]);

        yield* play.click(HtmlLocator.role("button", { name: "Remove" }));
        yield* play.click(HtmlLocator.role("button", { name: "Remove member" }));
        expect(play.root.emitted.at(-1)).toEqual(
          GroupSettingsEvents.RequestedRemoveMember({
            groupId: GROUP_TWINS,
            userId: OTHER_USER,
          }),
        );

        yield* play.click(HtmlLocator.role("button", { name: "Revoke" }));
        expect(play.root.emitted.at(-1)).toEqual(
          GroupSettingsEvents.RequestedRevokeInvite({
            groupId: GROUP_TWINS,
            code: "jg-abc123",
          }),
        );

        yield* play.click(HtmlLocator.role("button", { name: "Delete group" }));
        yield* play.click(HtmlLocator.role("button", { name: "Confirm delete" }));
        expect(play.root.emitted.at(-1)).toEqual(
          GroupSettingsEvents.RequestedDeleteGroup({ groupId: GROUP_TWINS }),
        );
      }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
    );
  });

  it("handles Manage commands and navigates cleanly after deleting the group", async () => {
    const settledGroup = makeGroup(true);
    const initialWorkspace = makeWorkspace([settledGroup]);
    const emptyWorkspace = makeWorkspace([]);

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(GroupLedgerNoDeps, {
            route: AppRoute.Group({ params: { groupId: GROUP_TWINS } }),
          });

          s.expectExact(LoadWorkspace);
          s.resolve(
            LoadWorkspace,
            GroupLedgerMessage.SucceededWorkspace({ workspace: initialWorkspace }),
          );

          s.send(GroupLedgerMessage.OpenedGroupSettingsModal({ groupId: GROUP_TWINS })).expectExact(
            ListGroupInvites,
          );
          expect(s.model.dialog).toMatchObject({ _tag: "ManageGroup", groupId: GROUP_TWINS });
          s.resolve(
            ListGroupInvites,
            GroupLedgerMessage.LoadedGroupInvites({
              groupId: GROUP_TWINS,
              invites: [SAMPLE_INVITE],
            }),
          );
          expect(s.model.dialog).toMatchObject({ invites: [SAMPLE_INVITE] });

          s.send(
            GroupLedgerMessage.SubmittedRenameGroup({ groupId: GROUP_TWINS, name: "Flatmates" }),
          ).expectExact(RenameGroup);
          s.resolve(
            RenameGroup,
            GroupLedgerMessage.SucceededWorkspace({
              workspace: makeWorkspace([{ ...settledGroup, name: "Flatmates" }]),
            }),
          );
          expect(s.model.workspace.groups[0]?.name).toBe("Flatmates");

          s.send(
            GroupLedgerMessage.RequestedRevokeInvite({
              groupId: GROUP_TWINS,
              code: "jg-abc123",
            }),
          ).expectExact(RevokeGroupInvite);
          s.resolve(
            RevokeGroupInvite,
            GroupLedgerMessage.RevokedInviteSucceeded({
              groupId: GROUP_TWINS,
              code: "jg-abc123",
            }),
          );
          expect(s.model.dialog).toMatchObject({ _tag: "ManageGroup", invites: [] });

          s.send(
            GroupLedgerMessage.RequestedRemoveMember({
              groupId: GROUP_TWINS,
              userId: OTHER_USER,
            }),
          ).expectExact(RemoveGroupMember);
          const withoutOther = { ...settledGroup, members: settledGroup.members.slice(0, 1) };
          s.resolve(
            RemoveGroupMember,
            GroupLedgerMessage.RemovedMemberSucceeded({
              workspace: makeWorkspace([withoutOther]),
              groupId: GROUP_TWINS,
              removedSelf: false,
              groupDeleted: false,
            }),
          );
          expect(s.model.workspace.groups[0]?.members).toHaveLength(1);

          s.send(GroupLedgerMessage.RequestedDeleteGroup({ groupId: GROUP_TWINS })).expectExact(
            DeleteGroup,
          );
          s.resolve(
            DeleteGroup,
            GroupLedgerMessage.DeletedGroupSucceeded({
              workspace: emptyWorkspace,
              groupId: GROUP_TWINS,
            }),
          );
          s.resolve(Router.Push, "navigated");
          expect(s.model.dialog).toBeNull();
          expect(s.model.workspace.groups).toHaveLength(0);
        }),
      ),
    );
  });
});
