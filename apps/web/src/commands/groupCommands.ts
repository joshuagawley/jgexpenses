import { Command } from "@effect/ui";
import { Effect, Schema } from "effect";
import {
  matchBackgroundSnapshot,
  matchSnapshot,
  matchWorkspace,
  syncCmd,
} from "#/commands/commandHelpers.ts";
import { GroupLedgerMessage } from "#/commands/messages.ts";

export class LoadWorkspace extends Command.Service<LoadWorkspace>()("ledger/LoadWorkspace", {
  success: GroupLedgerMessage,
}) {
  static readonly layer = this.toLayer(syncCmd((sync) => () => matchSnapshot(sync.loadWorkspace)));
}

export class SyncGroup extends Command.Service<SyncGroup>()("ledger/SyncGroup", {
  args: {
    groupId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.syncGroup(args))),
  );
}

export class SyncAllGroups extends Command.Service<SyncAllGroups>()("ledger/SyncAllGroups", {
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(syncCmd((sync) => () => matchSnapshot(sync.syncAllGroups)));
}

/**
 * Sends pending local changes without being asked. Failures stay quiet so a flaky
 * connection does not raise error toasts; the next poll tries again.
 */
export class AutoSyncGroups extends Command.Service<AutoSyncGroups>()("ledger/AutoSyncGroups", {
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => () =>
        sync.syncAllGroups.pipe(
          Effect.map((workspace) => GroupLedgerMessage.AutoSynced({ workspace })),
          Effect.catchReason("ExpenseSyncError", "UnauthenticatedError", (reason) =>
            Effect.succeed(GroupLedgerMessage.SessionExpired({ reason: reason.message })),
          ),
          Effect.catch(() => Effect.succeed(GroupLedgerMessage.BackgroundRefreshFailed())),
        ),
    ),
  );
}

export class RefreshWorkspace extends Command.Service<RefreshWorkspace>()(
  "ledger/RefreshWorkspace",
  {
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => () => matchBackgroundSnapshot(sync.refreshWorkspace)),
  );
}

export class DismissFailedSync extends Command.Service<DismissFailedSync>()(
  "ledger/DismissFailedSync",
  {
    args: {
      groupId: Schema.String,
      eventId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.dismissFailedSync(args))),
  );
}

export class CreateGroup extends Command.Service<CreateGroup>()("ledger/CreateGroup", {
  args: {
    name: Schema.String,
    baseCurrency: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.createGroup(args), ({ workspace, groupId }) =>
          GroupLedgerMessage.CreatedGroupSucceeded({ workspace, groupId }),
        ),
    ),
  );
}

export class CreateGroupInvite extends Command.Service<CreateGroupInvite>()(
  "ledger/CreateGroupInvite",
  {
    args: {
      groupId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.createInvite(args), (invite) =>
          GroupLedgerMessage.CreatedInviteSucceeded({ invite }),
        ),
    ),
  );
}

export class AddMemberByEmail extends Command.Service<AddMemberByEmail>()(
  "ledger/AddMemberByEmail",
  {
    args: {
      groupId: Schema.String,
      email: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.addMemberByEmail(args))),
  );
}

export class RenameGroup extends Command.Service<RenameGroup>()("ledger/RenameGroup", {
  args: {
    groupId: Schema.String,
    name: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.renameGroup(args))),
  );
}

export class DeleteGroup extends Command.Service<DeleteGroup>()("ledger/DeleteGroup", {
  args: {
    groupId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.deleteGroup(args), (workspace) =>
          GroupLedgerMessage.DeletedGroupSucceeded({ workspace, groupId: args.groupId }),
        ),
    ),
  );
}

export class RemoveGroupMember extends Command.Service<RemoveGroupMember>()(
  "ledger/RemoveGroupMember",
  {
    args: {
      groupId: Schema.String,
      userId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.removeMember(args), ({ workspace, removedSelf, groupDeleted }) =>
          GroupLedgerMessage.RemovedMemberSucceeded({
            workspace,
            groupId: args.groupId,
            removedSelf,
            groupDeleted,
          }),
        ),
    ),
  );
}

export class ListGroupInvites extends Command.Service<ListGroupInvites>()(
  "ledger/ListGroupInvites",
  {
    args: {
      groupId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.listInvites(args), (invites) =>
          GroupLedgerMessage.LoadedGroupInvites({ groupId: args.groupId, invites }),
        ),
    ),
  );
}

export class RevokeGroupInvite extends Command.Service<RevokeGroupInvite>()(
  "ledger/RevokeGroupInvite",
  {
    args: {
      groupId: Schema.String,
      code: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.revokeInvite(args), () =>
          GroupLedgerMessage.RevokedInviteSucceeded({ groupId: args.groupId, code: args.code }),
        ),
    ),
  );
}

export class JoinGroupByInvite extends Command.Service<JoinGroupByInvite>()(
  "ledger/JoinGroupByInvite",
  {
    args: {
      code: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => (args) =>
        matchWorkspace(sync.joinByInvite(args), ({ workspace, groupId }) =>
          GroupLedgerMessage.JoinedGroupSucceeded({ workspace, groupId }),
        ),
    ),
  );
}
