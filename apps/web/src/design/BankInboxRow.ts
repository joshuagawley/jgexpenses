import type { Html } from "@effect/ui/html";
import type { BankTransaction } from "../services/ExpenseSync.ts";
import { formatDateParts, formatMinor } from "./MoneyText.ts";

export interface BankInboxListProps<M> {
  readonly transactions: readonly BankTransaction[];
  readonly onDismiss: (bankId: string) => M;
  readonly onSplit: (bankId: string) => M;
}

/**
 * Owner-private UK Bank inbox list (`BankInboxRow` in `design/DESIGN.md`).
 * Prominent right-aligned amount, quiet `Not shared` dismiss, and `Split` group picker trigger.
 */
export const BankInboxList = <M>(h: Html.H<M>, props: BankInboxListProps<M>) => {
  if (props.transactions.length === 0) {
    return h.div
      .class("px-6 py-12 text-center text-body text-text-secondary")
      .children("All caught up — no unsplit bank transactions.");
  }

  return h.div.children(
    ...props.transactions.map((tx) => {
      const { day, monthShort } = formatDateParts(tx.isoDate);
      return h.div
        .class(
          "flex flex-col gap-2 border-b border-surface-hairline px-4 py-3 last:border-b-0 sm:grid sm:min-h-[68px] sm:grid-cols-[36px_minmax(0,1fr)_auto_auto] sm:items-center sm:gap-4 lg:px-6",
        )
        .children(
          h.div
            .class("flex items-center gap-3 sm:contents")
            .children(
              h.div
                .class("flex flex-col items-start leading-tight text-text-secondary tabular-nums")
                .children(
                  h.span.class("text-body font-normal").children(day),
                  h.span.class("text-small font-normal").children(monthShort),
                ),
              h.div
                .class("min-w-0 flex-1")
                .children(
                  h.div
                    .class("truncate text-body font-semibold text-text-primary")
                    .children(tx.merchant),
                  h.div.class("text-small text-text-secondary").children(tx.bank),
                ),
              h.div
                .class("text-body font-semibold text-text-primary tabular-nums")
                .children(formatMinor(tx.amountMinor, "GBP")),
            ),
          h.div
            .class("flex items-center justify-end gap-2")
            .children(
              h.button
                .attr("type", "button")
                .class(
                  "min-h-[44px] rounded-md px-2.5 text-small font-medium text-text-secondary transition-colors hover:bg-surface-subtle hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring sm:min-h-0 sm:py-2",
                )
                .on("click", props.onDismiss(tx.id))
                .children("Not shared"),
              h.button
                .attr("type", "button")
                .class(
                  "min-h-[44px] rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 text-body font-medium text-text-primary transition-colors hover:bg-surface-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring sm:min-h-0 sm:py-1.5",
                )
                .on("click", props.onSplit(tx.id))
                .children("Split"),
            ),
        );
    }),
  );
};
