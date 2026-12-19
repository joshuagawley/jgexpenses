import type { Html } from "@effect/ui/html";
import { formatDateParts, formatMinor } from "#/design/MoneyText.ts";
import type { LedgerEntry } from "#/services/ExpenseSync.ts";
import {
  EmptyState,
  FOCUS_RING_INSET_CLS,
  ListSectionHeader,
  StatusDot,
  Text,
} from "#/ui/index.ts";

export interface ExpenseListProps<M> {
  readonly entries: readonly LedgerEntry[];
  readonly selectedEntryId: string | null;
  readonly showGroupName: boolean;
  readonly onSelectEntry: (entry: LedgerEntry) => M;
}

interface MonthGroup {
  readonly monthYear: string;
  readonly items: LedgerEntry[];
}

const groupEntriesByMonth = (entries: readonly LedgerEntry[]): MonthGroup[] => {
  const groups: MonthGroup[] = [];
  for (const entry of entries) {
    const { monthYear } = formatDateParts(entry.isoDate);
    const existing = groups.find((g) => g.monthYear === monthYear);
    if (existing) {
      existing.items.push(entry);
    } else {
      groups.push({ monthYear, items: [entry] });
    }
  }
  return groups;
};

const renderDateBlock = <M>(h: Html.H<M>, isoDate: string) => {
  const { day, monthShort } = formatDateParts(isoDate);
  return h.div
    .class("flex flex-col items-start leading-tight text-text-secondary tabular-nums")
    .children(
      Text(h, { weight: "normal", tone: "secondary", children: day }),
      Text(h, { variant: "small", weight: "normal", tone: "secondary", children: monthShort }),
    );
};

const renderUnsyncedBadge = <M>(h: Html.H<M>, unsynced: boolean) =>
  unsynced ? StatusDot(h, { tone: "warning", label: "Unsynced", nowrap: true }) : false;

type DivElement<M> = ReturnType<typeof renderDateBlock<M>>;

const renderLedgerRowShell = <M>(
  h: Html.H<M>,
  opts: {
    readonly isSelected: boolean;
    readonly onClick: M;
    readonly dateBlock: DivElement<M>;
    readonly body: DivElement<M>;
    readonly trailing: DivElement<M>;
  },
) =>
  h.button
    .attr("type", "button")
    .class(
      "grid min-h-[68px] w-full grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 border-b border-surface-hairline px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-surface-canvas lg:gap-4 lg:px-6",
      FOCUS_RING_INSET_CLS,
      opts.isSelected ? "bg-surface-subtle" : "bg-transparent",
    )
    .on("click", opts.onClick)
    .children(opts.dateBlock, opts.body, opts.trailing);

const renderSettlementRow = <M>(h: Html.H<M>, entry: LedgerEntry, props: ExpenseListProps<M>) => {
  const hasMeta = props.showGroupName || entry.unsynced;
  return renderLedgerRowShell(h, {
    isSelected: props.selectedEntryId === entry.id,
    onClick: props.onSelectEntry(entry),
    dateBlock: renderDateBlock(h, entry.isoDate),
    body: h.div
      .class("min-w-0")
      .children(
        Text(h, { as: "div", weight: "semibold", truncate: true, children: entry.title }),
        hasMeta &&
          h.div
            .class("mt-0.5 flex flex-wrap items-center gap-x-1.5 text-small text-text-secondary")
            .children(
              props.showGroupName && h.span.children(entry.groupName),
              renderUnsyncedBadge(h, entry.unsynced),
            ),
      ),
    trailing: h.div.class("shrink-0 text-right leading-snug tabular-nums").children(
      Text(h, { as: "div", variant: "small", tone: "secondary", children: "Settled" }),
      Text(h, {
        as: "div",
        weight: "semibold",
        tone: "secondary",
        children: formatMinor(entry.amountMinor, entry.currency),
      }),
    ),
  });
};

const renderExpenseRow = <M>(h: Html.H<M>, entry: LedgerEntry, props: ExpenseListProps<M>) => {
  const paidFormatted =
    entry.currency !== entry.baseCurrency
      ? `${formatMinor(entry.amountMinor, entry.currency)} (${formatMinor(entry.baseAmountMinor, entry.baseCurrency)})`
      : formatMinor(entry.amountMinor, entry.currency);

  const metaParts: string[] = [];
  if (props.showGroupName) metaParts.push(entry.groupName);
  metaParts.push(`${entry.payerName} paid ${paidFormatted}`);
  if (entry.fxIsEstimate) metaParts.push("Est. rate");

  const impactTone = entry.impactType === "credit" ? "credit" : "debt";
  const impactLabel = entry.impactType === "credit" ? "You lent" : "You borrowed";

  return renderLedgerRowShell(h, {
    isSelected: props.selectedEntryId === entry.id,
    onClick: props.onSelectEntry(entry),
    dateBlock: renderDateBlock(h, entry.isoDate),
    body: h.div
      .class("min-w-0")
      .children(
        Text(h, { as: "div", weight: "semibold", truncate: true, children: entry.title }),
        h.div
          .class(
            "mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-small text-text-secondary tabular-nums",
          )
          .children(h.span.children(metaParts.join(" · ")), renderUnsyncedBadge(h, entry.unsynced)),
      ),
    trailing: h.div.class("shrink-0 text-right leading-snug tabular-nums").children(
      Text(h, {
        as: "div",
        variant: "small",
        weight: "medium",
        tone: impactTone,
        nowrap: true,
        children: impactLabel,
      }),
      Text(h, {
        as: "div",
        weight: "semibold",
        tone: impactTone,
        nowrap: true,
        children: formatMinor(entry.impactMinor, entry.baseCurrency),
      }),
    ),
  });
};

/**
 * Month-grouped list of uniform-height ledger rows (`ExpenseRow` in `design/DESIGN.md`).
 * Day-first UK dates left-aligned with month dividers, calm paid total in metadata,
 * coloured `You lent` / `You borrowed` share on the right, and aligned `Settled` payments.
 */
export const ExpenseList = <M>(h: Html.H<M>, props: ExpenseListProps<M>) => {
  if (props.entries.length === 0) {
    return EmptyState(h, {
      message: "No expenses yet. Add one offline to get started.",
    });
  }

  const groups = groupEntriesByMonth(props.entries);

  return h.div.children(
    ...groups.flatMap((group) => [
      ListSectionHeader(h, { label: group.monthYear }),
      ...group.items.map((entry) =>
        entry.kind === "settlement"
          ? renderSettlementRow(h, entry, props)
          : renderExpenseRow(h, entry, props),
      ),
    ]),
  );
};
