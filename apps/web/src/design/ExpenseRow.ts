import type { Renderer } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { type DateParts, formatDateParts, formatMinor } from "#/design/MoneyText.ts";
import { messages } from "#/i18n/index.ts";
import type { LedgerEntry } from "#/state/ledgerSelectors.ts";
import {
  Button,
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
  /** Declare it outside the view: rows are built again whenever it changes. */
  readonly onSelectEntry: (entry: LedgerEntry) => M;
  readonly rowRef?: Renderer.Ref<HTMLButtonElement> | undefined;
  readonly onAddExpense?: M | undefined;
  readonly addExpenseLabel?: string | undefined;
}

type EntryDate = Pick<DateParts, "day" | "monthShort">;

interface RowOptions<M> {
  readonly isSelected: boolean;
  readonly showGroupName: boolean;
  readonly rowRef: Renderer.Ref<HTMLButtonElement> | undefined;
  readonly onSelectEntry: (entry: LedgerEntry) => M;
}

interface MonthGroup {
  readonly monthYear: string;
  readonly items: LedgerEntry[];
}

const groupEntriesByMonth = (entries: readonly LedgerEntry[]): MonthGroup[] => {
  const byMonth = new Map<string, MonthGroup>();
  for (const entry of entries) {
    const { monthYear } = formatDateParts(entry.isoDate);
    const existing = byMonth.get(monthYear);
    if (existing) {
      existing.items.push(entry);
    } else {
      byMonth.set(monthYear, { monthYear, items: [entry] });
    }
  }
  return Array.from(byMonth.values());
};

const renderDateBlock = <M>(h: Html.H<M>, parts: EntryDate) =>
  h.div
    .class("flex flex-col items-start leading-tight text-text-secondary tabular-nums lining-nums")
    .children(
      Text(h, { weight: "normal", tone: "secondary", children: parts.day }),
      Text(h, {
        variant: "small",
        weight: "normal",
        tone: "secondary",
        children: parts.monthShort,
      }),
    );

/** E.g. "Megan paid £5.00". */
export const whoPaid = (entry: LedgerEntry, amount: string): string =>
  entry.payerIsMe
    ? messages.entry.youPaid(amount)
    : messages.entry.personPaid(entry.payerName, amount);

/** True for an expense whose net effect on you is zero (either uninvolved or paid for yourself). */
export const isZeroImpactExpense = (entry: LedgerEntry): boolean =>
  entry.kind === "expense" && (entry.impactType === "settled" || entry.impactMinor === 0);

/** Label describing your part of an expense. */
export const expenseImpactLabel = (entry: LedgerEntry): string => {
  if (isZeroImpactExpense(entry)) {
    return entry.payerIsMe ? messages.entry.paidForSelf : messages.entry.notInvolved;
  }
  return entry.impactType === "credit" ? messages.entry.youLent : messages.entry.youBorrowed;
};

const renderUnsyncedBadge = <M>(h: Html.H<M>, unsynced: boolean) =>
  unsynced
    ? StatusDot(h, { tone: "warning", label: messages.entry.unsynced, nowrap: true })
    : false;

type DivElement<M> = ReturnType<typeof renderDateBlock<M>>;

const renderLedgerRowShell = <M>(
  h: Html.H<M>,
  opts: {
    readonly entryId: string;
    readonly rowRef?: Renderer.Ref<HTMLButtonElement> | undefined;
    readonly isSelected: boolean;
    readonly onClick: M;
    readonly dateBlock: DivElement<M>;
    readonly body: DivElement<M>;
    readonly trailing: DivElement<M>;
  },
) =>
  (opts.rowRef !== undefined ? h.button.ref(opts.rowRef.at(opts.entryId)) : h.button)
    .attr("type", "button")
    .class(
      "grid min-h-[68px] w-full grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-canvas lg:gap-4 lg:px-6",
      FOCUS_RING_INSET_CLS,
      opts.isSelected
        ? "bg-surface-subtle shadow-[inset_3px_0_0_var(--color-focus-ring)]"
        : "bg-transparent",
    )
    .attr("aria-expanded", opts.isSelected ? "true" : "false")
    .on("click", opts.onClick)
    .children(opts.dateBlock, opts.body, opts.trailing);

const settlementMetaParts = (entry: LedgerEntry, showGroupName: boolean): string[] => {
  const parts: string[] = [];
  if (showGroupName) parts.push(entry.groupName);
  if (entry.scheduledSettlementId) parts.push(messages.entry.scheduled);
  if (entry.note) parts.push(entry.note);
  return parts;
};

const renderSettlementRow = <M>(h: Html.H<M>, entry: LedgerEntry, props: RowOptions<M>) => {
  const metaParts = settlementMetaParts(entry, props.showGroupName);
  const hasMeta = metaParts.length > 0 || entry.unsynced;
  return renderLedgerRowShell(h, {
    entryId: entry.id,
    rowRef: props.rowRef,
    isSelected: props.isSelected,
    onClick: props.onSelectEntry(entry),
    dateBlock: renderDateBlock(h, formatDateParts(entry.isoDate)),
    body: h.div
      .class("min-w-0")
      .children(
        Text(h, { as: "div", weight: "semibold", truncate: true, children: entry.title }),
        hasMeta &&
          h.div
            .class(
              "mt-0.5 flex flex-wrap items-center gap-x-1.5 text-small text-text-secondary tabular-nums lining-nums",
            )
            .children(
              metaParts.length > 0 && h.span.children(metaParts.join(" · ")),
              renderUnsyncedBadge(h, entry.unsynced),
            ),
      ),
    trailing: h.div.class("shrink-0 text-right leading-snug tabular-nums lining-nums").children(
      Text(h, { as: "div", variant: "small", tone: "secondary", children: messages.entry.settled }),
      Text(h, {
        as: "div",
        weight: "semibold",
        tone: "secondary",
        children: formatMinor(entry.amountMinor, entry.currency),
      }),
    ),
  });
};

const renderExpenseRow = <M>(h: Html.H<M>, entry: LedgerEntry, props: RowOptions<M>) => {
  const paidFormatted =
    entry.currency !== entry.baseCurrency
      ? `${formatMinor(entry.amountMinor, entry.currency)} (${formatMinor(entry.baseAmountMinor, entry.baseCurrency)})`
      : formatMinor(entry.amountMinor, entry.currency);

  const metaParts: string[] = [];
  if (props.showGroupName) metaParts.push(entry.groupName);
  metaParts.push(whoPaid(entry, paidFormatted));
  if (entry.recurringExpenseId) metaParts.push(messages.entry.repeats);
  if (entry.fxIsEstimate) metaParts.push(messages.entry.estimatedRate);

  const zeroImpact = isZeroImpactExpense(entry);
  let impactTone: "secondary" | "credit" | "debt" = "secondary";
  if (!zeroImpact) {
    impactTone = entry.impactType === "credit" ? "credit" : "debt";
  }
  const impactLabel = expenseImpactLabel(entry);

  return renderLedgerRowShell(h, {
    entryId: entry.id,
    rowRef: props.rowRef,
    isSelected: props.isSelected,
    onClick: props.onSelectEntry(entry),
    dateBlock: renderDateBlock(h, formatDateParts(entry.isoDate)),
    body: h.div
      .class("min-w-0")
      .children(
        Text(h, { as: "div", weight: "semibold", truncate: true, children: entry.title }),
        h.div
          .class(
            "mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-small text-text-secondary tabular-nums lining-nums",
          )
          .children(
            h.span.children(metaParts.join(" · ")),
            renderUnsyncedBadge(h, entry.unsynced),
            entry.concurrentEditFlagged &&
              StatusDot(h, { tone: "warning", label: messages.ledger.checkShares, nowrap: true }),
          ),
      ),
    trailing: h.div.class("shrink-0 text-right leading-snug tabular-nums lining-nums").children(
      Text(h, {
        as: "div",
        variant: "small",
        weight: "medium",
        tone: impactTone,
        nowrap: true,
        children: impactLabel,
      }),
      !zeroImpact &&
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

/** One ledger row. `h.lazy` calls it, so it must depend only on its arguments. */
const renderRow = <M>(
  h: Html.H<M>,
  entry: LedgerEntry,
  isSelected: boolean,
  showGroupName: boolean,
  rowRef: Renderer.Ref<HTMLButtonElement> | undefined,
  onSelectEntry: (entry: LedgerEntry) => M,
) => {
  const options = { isSelected, showGroupName, rowRef, onSelectEntry };
  return h.li
    .key(entry.id)
    .class("border-b border-surface-hairline last:group-last/month:border-b-0")
    .children(
      entry.kind === "settlement"
        ? renderSettlementRow(h, entry, options)
        : renderExpenseRow(h, entry, options),
    );
};

/** Heights of a month heading and a one-line row, which months off screen are taken to have. */
const HEADING_PX = 31;
const ROW_PX = 69;

/**
 * Month-grouped list of uniform-height ledger rows (`ExpenseRow` in `design/DESIGN.md`).
 * Day-first UK dates left-aligned with month dividers, calm paid total in metadata,
 * coloured `You lent` / `You borrowed` share on the right, and aligned `Settled` payments.
 */
export const ExpenseList = <M>(h: Html.H<M>, props: ExpenseListProps<M>) => {
  if (props.entries.length === 0) {
    return EmptyState(h, {
      message: messages.ledger.empty,
      action:
        props.onAddExpense !== undefined
          ? Button(h, {
              variant: "secondary",
              touchTarget: true,
              onPress: props.onAddExpense,
              children: props.addExpenseLabel ?? messages.ledger.addFirst,
            })
          : undefined,
    });
  }

  const groups = groupEntriesByMonth(props.entries);

  return h.div.children(
    ...groups.map((group) => {
      const headingId = `ledger-month-${group.monthYear.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`;
      return h.section
        .key(group.monthYear)
        .attr("aria-labelledby", headingId)
        .class("group/month [content-visibility:auto]")
        .style({ containIntrinsicBlockSize: `auto ${HEADING_PX + group.items.length * ROW_PX}px` })
        .children(
          ListSectionHeader(h, { id: headingId, label: group.monthYear }),
          h.ul.children(
            ...group.items.map((entry) =>
              h.lazy(
                renderRow<M>,
                entry,
                props.selectedEntryId === entry.id,
                props.showGroupName,
                props.rowRef,
                props.onSelectEntry,
              ),
            ),
          ),
        );
    }),
  );
};
