import { ledgerCommand, succeeded } from "#/commands/commandHelpers.ts";
import { GroupLedgerMessage } from "#/commands/messages.ts";
import { Inputs } from "#/services/expenseSync/inputs.ts";

export const LoadWorkspace = ledgerCommand(
  "LoadWorkspace",
  {},
  ({ sync }) => sync.loadWorkspace,
  succeeded,
  { mode: "concurrent" },
);

export const SyncAllGroups = ledgerCommand(
  "SyncAllGroups",
  {},
  ({ sync }) => sync.syncAllGroups,
  succeeded,
);

/**
 * Sends pending local changes without being asked. Failures stay quiet so a flaky
 * connection does not raise error toasts; the next poll tries again.
 */
export const AutoSyncGroups = ledgerCommand(
  "AutoSyncGroups",
  {},
  ({ sync }) => sync.syncAllGroups,
  (workspace) => GroupLedgerMessage.AutoSynced({ workspace }),
  { onFailure: () => GroupLedgerMessage.BackgroundRefreshFailed() },
);

export const RefreshWorkspace = ledgerCommand(
  "RefreshWorkspace",
  {},
  ({ sync }) => sync.refreshWorkspace,
  succeeded,
  { onFailure: () => GroupLedgerMessage.BackgroundRefreshFailed() },
);

export const DismissFailedSync = ledgerCommand(
  "DismissFailedSync",
  Inputs.dismissFailedSync,
  ({ sync }, args) => sync.dismissFailedSync(args),
  succeeded,
);

export const CreateGroup = ledgerCommand(
  "CreateGroup",
  Inputs.createGroup,
  ({ sync }, args) => sync.createGroup(args),
  (result) => GroupLedgerMessage.CreatedGroupSucceeded(result),
);

export const CreateGroupInvite = ledgerCommand(
  "CreateGroupInvite",
  Inputs.group,
  ({ sync }, args) => sync.createInvite(args),
  (invite) => GroupLedgerMessage.CreatedInviteSucceeded({ invite }),
);

export const AddMemberByEmail = ledgerCommand(
  "AddMemberByEmail",
  Inputs.addMemberByEmail,
  ({ sync }, args) => sync.addMemberByEmail(args),
  succeeded,
);

export const RenameGroup = ledgerCommand(
  "RenameGroup",
  Inputs.renameGroup,
  ({ sync }, args) => sync.renameGroup(args),
  succeeded,
);

export const DeleteGroup = ledgerCommand(
  "DeleteGroup",
  Inputs.group,
  ({ sync }, args) => sync.deleteGroup(args),
  (workspace, { groupId }) => GroupLedgerMessage.DeletedGroupSucceeded({ workspace, groupId }),
);

export const RemoveGroupMember = ledgerCommand(
  "RemoveGroupMember",
  Inputs.removeMember,
  ({ sync }, args) => sync.removeMember(args),
  (result, { groupId }) => GroupLedgerMessage.RemovedMemberSucceeded({ ...result, groupId }),
);

export const ListGroupInvites = ledgerCommand(
  "ListGroupInvites",
  Inputs.group,
  ({ sync }, args) => sync.listInvites(args),
  (invites, { groupId }) => GroupLedgerMessage.LoadedGroupInvites({ groupId, invites }),
);

export const RevokeGroupInvite = ledgerCommand(
  "RevokeGroupInvite",
  Inputs.revokeInvite,
  ({ sync }, args) => sync.revokeInvite(args),
  (_, args) => GroupLedgerMessage.RevokedInviteSucceeded(args),
);

export const JoinGroupByInvite = ledgerCommand(
  "JoinGroupByInvite",
  Inputs.joinByInvite,
  ({ sync }, args) => sync.joinByInvite(args),
  (result) => GroupLedgerMessage.JoinedGroupSucceeded(result),
);
