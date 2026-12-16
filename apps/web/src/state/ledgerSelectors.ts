import {
  CURRENT_USER_ID,
  type GroupSnapshot,
  type LedgerEntry,
  type WorkspaceSnapshot,
} from "../services/ExpenseSync.ts";

export const emptyWorkspace: WorkspaceSnapshot = {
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
    devUsers: [],
  },
  groups: [],
  bankInbox: [],
  totalPendingCount: 0,
};

export const findGroup = (
  workspace: WorkspaceSnapshot,
  groupId: string,
): GroupSnapshot | undefined =>
  workspace.groups.find((g) => g.groupId === groupId) ?? workspace.groups[0];

export const findEntry = (
  workspace: WorkspaceSnapshot,
  entryId: string | null,
): LedgerEntry | undefined => {
  if (!entryId) return undefined;
  for (const group of workspace.groups) {
    const hit = group.entries.find((e) => e.id === entryId);
    if (hit) return hit;
  }
  return undefined;
};

export const allEntriesSorted = (workspace: WorkspaceSnapshot): readonly LedgerEntry[] =>
  workspace.groups.flatMap((g) => g.entries).sort((a, b) => b.isoDate.localeCompare(a.isoDate));

export const buildSettlementCommandArgs = (group: GroupSnapshot, currentUserId: string) => {
  const other = group.members.find((m) => !m.isMe);
  if (!other || group.yourNetMinor === 0) return null;
  const amountMinor = Math.abs(group.yourNetMinor);
  return group.yourNetMinor > 0
    ? {
        groupId: group.groupId,
        fromUserId: other.userId,
        toUserId: currentUserId,
        amountMinor,
      }
    : {
        groupId: group.groupId,
        fromUserId: currentUserId,
        toUserId: other.userId,
        amountMinor,
      };
};
