import type { Html } from "@effect/ui/html";
import { formatDateParts, formatMinor } from "#/design/MoneyText.ts";
import type { BankTransaction } from "#/state/ledgerSelectors.ts";
import { Button, EmptyState, FOCUS_RING_CLS, Inline, Text, TOUCH_TARGET_CLS } from "#/ui/index.ts";

export interface BankInboxListProps<M> {
  readonly transactions: readonly BankTransaction[];
  readonly importing?: boolean | undefined;
  readonly onImportFile?: ((file: File) => M) | undefined;
  readonly onDismiss: (bankId: string) => M;
  readonly onSplit: (bankId: string) => M;
}

const renderImportControl = <M>(
  h: Html.H<M>,
  importing: boolean,
  onImportFile: (file: File) => M,
) =>
  h.label
    .class(
      "inline-flex min-h-[36px] shrink-0 cursor-pointer items-center justify-center rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-1.5 text-small font-semibold text-text-primary transition-colors hover:bg-surface-canvas",
      FOCUS_RING_CLS,
      TOUCH_TARGET_CLS,
      importing ? "pointer-events-none opacity-50" : "",
    )
    .children(
      h.input
        .attr("type", "file")
        .attr("accept", ".csv,.ofx,.qfx,text/csv,application/x-ofx,text/plain")
        .attr("aria-label", "Import bank statement")
        .disabled(importing)
        .class("sr-only")
        .value("")
        .on("change", ({ files }) => {
          const file = files[0];
          return file ? onImportFile(file) : undefined;
        }),
      h.span.children(importing ? "Importing…" : "Import statement"),
    );

const renderImportHeader = <M>(h: Html.H<M>, props: BankInboxListProps<M>) => {
  if (!props.onImportFile) return false;
  return h.div
    .class(
      "flex flex-col gap-2 border-b border-surface-hairline px-4 py-3 sm:flex-row sm:items-center sm:justify-between lg:px-6",
    )
    .children(
      h.div.class("min-w-0").children(
        Text(h, {
          as: "div",
          variant: "small",
          weight: "semibold",
          children: "Owner-private statement import",
        }),
        Text(h, {
          as: "div",
          variant: "small",
          tone: "secondary",
          children:
            "Monzo, Starling, Barclays, HSBC, Lloyds, Amex, Revolut, or OFX/QFX. Stays private until split.",
        }),
      ),
      renderImportControl(h, props.importing ?? false, props.onImportFile),
    );
};

/**
 * Owner-private UK Bank inbox list (`BankInboxRow` in `design/DESIGN.md`).
 * Prominent right-aligned amount, quiet `Not shared` dismiss, and `Split` group picker trigger.
 */
export const BankInboxList = <M>(h: Html.H<M>, props: BankInboxListProps<M>) => {
  if (props.transactions.length === 0) {
    return h.div.children(
      renderImportHeader(h, props),
      EmptyState(h, {
        message: "Unsplit bank transactions will appear here.",
      }),
    );
  }

  return h.div.children(
    renderImportHeader(h, props),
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
              children: formatMinor(tx.amountMinor, tx.currency),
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
