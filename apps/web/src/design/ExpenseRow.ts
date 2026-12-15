import type { Html } from "@effect/ui/html";
import type { LedgerEntry } from "../services/ExpenseSync.ts";
import { formatDateParts, formatMinor } from "./MoneyText.ts";

export interface ExpenseListProps<M> {
  readonly entries: readonly LedgerEntry[];
  readonly selectedEntryId: string | null;
  readonly showGroupName: boolean;
  readonly onSelectEntry: (entry: LedgerEntry) => M;
}

/**
 * Month-grouped list of uniform-height ledger rows (`ExpenseRow` in `design/DESIGN.md`).
 * Day-first UK dates left-aligned with month dividers, calm paid total in metadata,
 * coloured `You lent` / `You borrowed` share on the right, and aligned `Settled` payments.
 */
export const ExpenseList = <M>(h: Html.H<M>, props: ExpenseListProps<M>) => {
  if (props.entries.length === 0) {
    return h.div
      .class("px-6 py-12 text-center text-body text-text-secondary")
      .children("No expenses yet. Add one offline to get started.");
  }

  const groups: Array<{ readonly monthYear: string; readonly items: LedgerEntry[] }> = [];
  for (const entry of props.entries) {
    const { monthYear } = formatDateParts(entry.isoDate);
    const existing = groups.find((g) => g.monthYear === monthYear);
    if (existing) {
      existing.items.push(entry);
    } else {
      groups.push({ monthYear, items: [entry] });
    }
  }

  return h.div.children(
    ...groups.flatMap((group) => [
      h.div
        .class(
          "border-b border-surface-hairline bg-surface-canvas px-4 py-1.5 text-small font-semibold text-text-secondary lg:px-6",
        )
        .children(group.monthYear),
      ...group.items.map((entry) => {
        const { day, monthShort } = formatDateParts(entry.isoDate);
        const isSelected = props.selectedEntryId === entry.id;

        const dateBlock = h.div
          .class("flex flex-col items-start leading-tight text-text-secondary tabular-nums")
          .children(
            h.span.class("text-body font-normal").children(day),
            h.span.class("text-small font-normal").children(monthShort),
          );

        const unsyncedBadge = entry.unsynced
          ? h.span
              .class(
                "inline-flex items-center gap-1 whitespace-nowrap font-medium text-sync-pending",
              )
              .children(
                h.span.class("h-1.5 w-1.5 shrink-0 rounded-full bg-sync-pending"),
                "Unsynced",
              )
          : false;

        if (entry.kind === "settlement") {
          const hasMeta = props.showGroupName || entry.unsynced;

          return h.button
            .attr("type", "button")
            .class(
              "grid min-h-[68px] w-full grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 border-b border-surface-hairline px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-surface-canvas focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring lg:gap-4 lg:px-6",
              isSelected ? "bg-surface-subtle" : "bg-transparent",
            )
            .on("click", props.onSelectEntry(entry))
            .children(
              dateBlock,
              h.div
                .class("min-w-0")
                .children(
                  h.div
                    .class("truncate text-body font-semibold text-text-primary")
                    .children(entry.title),
                  hasMeta &&
                    h.div
                      .class(
                        "mt-0.5 flex flex-wrap items-center gap-x-1.5 text-small text-text-secondary",
                      )
                      .children(
                        props.showGroupName && h.span.children(entry.groupName),
                        unsyncedBadge,
                      ),
                ),
              h.div
                .class("shrink-0 text-right leading-snug tabular-nums")
                .children(
                  h.div.class("text-small text-text-secondary").children("Settled"),
                  h.div
                    .class("text-body font-semibold text-text-secondary")
                    .children(formatMinor(entry.amountMinor, entry.currency)),
                ),
            );
        }

        const paidFormatted =
          entry.currency !== "GBP"
            ? `${formatMinor(entry.amountMinor, entry.currency)} (${formatMinor(entry.baseAmountMinor, "GBP")})`
            : formatMinor(entry.amountMinor, entry.currency);

        const metaParts: string[] = [];
        if (props.showGroupName) metaParts.push(entry.groupName);
        metaParts.push(`${entry.payerName} paid ${paidFormatted}`);
        if (entry.fxIsEstimate) metaParts.push("Est. rate");

        const impactColor = entry.impactType === "credit" ? "text-money-credit" : "text-money-debt";
        const impactLabel = entry.impactType === "credit" ? "You lent" : "You borrowed";

        return h.button
          .attr("type", "button")
          .class(
            "grid min-h-[68px] w-full grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 border-b border-surface-hairline px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-surface-canvas focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus-ring lg:gap-4 lg:px-6",
            isSelected ? "bg-surface-subtle" : "bg-transparent",
          )
          .on("click", props.onSelectEntry(entry))
          .children(
            dateBlock,
            h.div
              .class("min-w-0")
              .children(
                h.div
                  .class("truncate text-body font-semibold text-text-primary")
                  .children(entry.title),
                h.div
                  .class(
                    "mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-small text-text-secondary tabular-nums",
                  )
                  .children(h.span.children(metaParts.join(" · ")), unsyncedBadge),
              ),
            h.div
              .class("shrink-0 text-right leading-snug tabular-nums")
              .children(
                h.div
                  .class("text-small font-medium whitespace-nowrap", impactColor)
                  .children(impactLabel),
                h.div
                  .class("text-body font-semibold whitespace-nowrap", impactColor)
                  .children(formatMinor(entry.impactMinor, "GBP")),
              ),
          );
      }),
    ]),
  );
};
