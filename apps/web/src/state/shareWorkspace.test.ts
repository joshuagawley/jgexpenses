import { describe, expect, it } from "vitest";
import {
  emptyWorkspace,
  type LedgerEntry,
  type WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";
import { shareWorkspace } from "#/state/shareWorkspace.ts";
import { sampleEntries, sampleGroupOwed } from "#/stories/fixtures.ts";

const [first, second] = sampleEntries as readonly [LedgerEntry, LedgerEntry];

const workspace = (
  entries: readonly LedgerEntry[],
  changes: Partial<WorkspaceSnapshot> = {},
): WorkspaceSnapshot =>
  structuredClone({ ...emptyWorkspace, groups: [{ ...sampleGroupOwed, entries }], ...changes });

const entriesOf = (shared: WorkspaceSnapshot) => shared.groups[0]?.entries;

describe("shareWorkspace", () => {
  it("returns the previous workspace when nothing changed", () => {
    const prev = workspace(sampleEntries);
    expect(shareWorkspace(prev, workspace(sampleEntries))).toBe(prev);
  });

  it.each<Partial<LedgerEntry>>([
    { unsynced: !first.unsynced },
    { concurrentEditFlagged: !first.concurrentEditFlagged },
    { note: "Changed" },
    { recurringExpenseId: "r-1" },
  ])("takes an entry with %o from the new workspace, and keeps the others", (change) => {
    const prev = workspace([first, second]);
    const next = workspace([{ ...first, ...change }, second]);
    const shared = shareWorkspace(prev, next);
    expect(shared).toEqual(next);
    expect(entriesOf(shared)?.[0]).toBe(entriesOf(next)?.[0]);
    expect(entriesOf(shared)?.[1]).toBe(entriesOf(prev)?.[1]);
  });

  it("follows entries that were added, removed or moved", () => {
    const prev = workspace([first, second]);
    for (const entries of [[second, first], [second], [{ ...first, id: "new" }, first, second]]) {
      const next = workspace(entries);
      const shared = shareWorkspace(prev, next);
      expect(shared).toEqual(next);
      expect(entriesOf(shared)).toContain(entriesOf(prev)?.[1]);
    }
  });

  it("keeps entries apart that share an id", () => {
    const twin = { ...second, id: first.id };
    const next = workspace([first, twin]);
    expect(shareWorkspace(workspace([twin, first]), next)).toEqual(next);
    expect(shareWorkspace(workspace([first]), next)).toEqual(next);
  });

  it("shows nothing of the previous account after a sign-out or a switch", () => {
    const prev = workspace(sampleEntries);
    expect(shareWorkspace(prev, emptyWorkspace)).toEqual(emptyWorkspace);
    // The same group, as another member sees it.
    const theirs = workspace(
      sampleEntries.map((entry) => ({ ...entry, payerIsMe: !entry.payerIsMe })),
      { currentUserId: "u-other" },
    );
    expect(shareWorkspace(prev, theirs)).toEqual(theirs);
  });
});
