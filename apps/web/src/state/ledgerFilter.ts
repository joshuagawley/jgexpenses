import { Schema } from "effect";
import type { GroupSnapshot, LedgerEntry } from "#/state/ledgerSelectors.ts";
import { filter_ledger } from "#/wasm/jgexpenses_core_wasm.js";

/** Conditions on the ledger entries shown, in the shape the Rust core reads. */
export const LedgerFilter = Schema.Struct({
  text: Schema.String,
  memberId: Schema.NullOr(Schema.String),
  /** First and last day to include, as `YYYY-MM-DD`. */
  from: Schema.NullOr(Schema.String),
  to: Schema.NullOr(Schema.String),
  kind: Schema.NullOr(Schema.Literals(["expense", "settlement"])),
  currency: Schema.NullOr(Schema.String),
});
export type LedgerFilter = typeof LedgerFilter.Type;

export const NO_FILTER: LedgerFilter = {
  text: "",
  memberId: null,
  from: null,
  to: null,
  kind: null,
  currency: null,
};

/** How many conditions are set besides the search text. */
export const conditionCount = ({ text: _, ...conditions }: LedgerFilter): number =>
  Object.values(conditions).filter((value) => value !== null).length;

export const isFiltering = (filter: LedgerFilter): boolean =>
  filter.text.trim() !== "" || conditionCount(filter) > 0;

/** The entries that match. The Rust core decides, so every client finds the same ones. */
export const filterEntries = (
  entries: readonly LedgerEntry[],
  filter: LedgerFilter,
): readonly LedgerEntry[] => {
  if (!isFiltering(filter)) return entries;
  const ids = new Set(filter_ledger(JSON.stringify(entries), JSON.stringify(filter)));
  return entries.filter((entry) => ids.has(entry.id));
};

export interface FilterMember {
  readonly userId: string;
  readonly name: string;
}

/** Everyone in the groups, once each, with you first. */
export const filterMembers = (groups: readonly GroupSnapshot[]): readonly FilterMember[] => {
  const members = new Map(groups.flatMap((g) => g.members).map((m) => [m.userId, m]));
  return [...members.values()].sort(
    (a, b) => Number(b.isMe) - Number(a.isMe) || a.name.localeCompare(b.name),
  );
};

export const filterCurrencies = (entries: readonly LedgerEntry[]): readonly string[] =>
  [...new Set(entries.map((entry) => entry.currency))].sort();
