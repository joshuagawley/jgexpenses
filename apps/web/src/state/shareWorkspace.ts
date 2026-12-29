import type { GroupSnapshot, LedgerEntry, WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

/** Whether two values decoded from JSON are the same. */
const sameJson = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!isObject(a) || !isObject(b)) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => sameJson(item, b[i]))
    );
  }
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && sameJson(a[key], b[key]))
  );
};

/** `next`, or `prev` when nothing in it changed. */
const reuse = <A>(prev: A, next: A): A => (sameJson(prev, next) ? prev : next);

const shareEntries = (
  prev: readonly LedgerEntry[],
  next: readonly LedgerEntry[],
): readonly LedgerEntry[] => {
  const known = new Map(prev.map((entry) => [entry.id, entry]));
  const shared = next.map((entry) => {
    const old = known.get(entry.id);
    return old === undefined ? entry : reuse(old, entry);
  });
  return shared.length === prev.length && shared.every((entry, i) => entry === prev[i])
    ? prev
    : shared;
};

const shareGroup = (prev: GroupSnapshot | undefined, next: GroupSnapshot): GroupSnapshot =>
  prev === undefined
    ? next
    : reuse(prev, {
        ...next,
        members: reuse(prev.members, next.members),
        entries: shareEntries(prev.entries, next.entries),
      });

/**
 * `next` with every group and entry that did not change replaced by the object from `prev`, so
 * views can tell by identity what to draw again.
 */
export const shareWorkspace = (
  prev: WorkspaceSnapshot,
  next: WorkspaceSnapshot,
): WorkspaceSnapshot => {
  const known = new Map(prev.groups.map((group) => [group.groupId, group]));
  const groups = next.groups.map((group) => shareGroup(known.get(group.groupId), group));
  return reuse(prev, { ...next, groups: reuse(prev.groups, groups) });
};
