import type { Html } from "@effect/ui/html";
import { formatDateParts, formatMinor } from "#/design/MoneyText.ts";
import type { BankTransaction } from "#/services/ExpenseSync.ts";
import { Button, EmptyState, Inline, Text } from "#/ui/index.ts";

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
    return EmptyState(h, {
      message: "Unsplit bank transactions will appear here.",
    });
  }

  return h.div.children(
    ...props.transactions.map((tx) => {
      const { day, monthShort } = formatDateParts(tx.isoDate);
      return h.div
        .class(
          "flex flex-col gap-2 border-b border-surface-hairline px-4 py-3 last:border-b-0 sm:grid sm:min-h-[68px] sm:grid-cols-[36px_minmax(0,1fr)_auto_auto] sm:items-center sm:gap-4 lg:px-6",
        )
        .children(
          h.div.class("flex items-center gap-3 sm:contents").children(
            h.div
              .class("flex flex-col items-start leading-tight text-text-secondary tabular-nums")
              .children(
                Text(h, { weight: "normal", tone: "secondary", children: day }),
                Text(h, {
                  variant: "small",
                  weight: "normal",
                  tone: "secondary",
                  children: monthShort,
                }),
              ),
            h.div
              .class("min-w-0 flex-1")
              .children(
                Text(h, { as: "div", weight: "semibold", truncate: true, children: tx.merchant }),
                Text(h, { as: "div", variant: "small", tone: "secondary", children: tx.bank }),
              ),
            Text(h, {
              as: "div",
              weight: "semibold",
              tabular: true,
              children: formatMinor(tx.amountMinor, "GBP"),
            }),
          ),
          Inline(h, {
            justify: "end",
            children: [
              Button(h, {
                variant: "ghost",
                size: "sm",
                touchTarget: true,
                className: "sm:py-2",
                onPress: props.onDismiss(tx.id),
                children: "Not shared",
              }),
              Button(h, {
                variant: "secondary",
                touchTarget: true,
                className: "sm:py-1.5",
                onPress: props.onSplit(tx.id),
                children: "Split",
              }),
            ],
          }),
        );
    }),
  );
};
