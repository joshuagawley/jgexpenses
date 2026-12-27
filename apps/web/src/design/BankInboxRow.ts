import type { Html } from "@effect/ui/html";
import { ByteSize } from "effect";
import { formatDateParts, formatMinor } from "#/design/MoneyText.ts";
import { messages } from "#/i18n/index.ts";
import type { BankTransaction } from "#/state/ledgerSelectors.ts";
import { Badge, Button, EmptyState, FilePicker, Inline, Text } from "#/ui/index.ts";

export interface BankInboxListProps<M> {
  readonly transactions: readonly BankTransaction[];
  readonly importing?: boolean | undefined;
  readonly onImportFile?: ((file: File) => M) | undefined;
  readonly onDismiss: (bankId: string) => M;
  readonly onSplit: (bankId: string) => M;
}

const renderImportHeader = <M>(h: Html.H<M>, props: BankInboxListProps<M>) => {
  if (!props.onImportFile) return false;
  return h.div
    .class(
      "flex flex-col gap-2 border-b border-surface-hairline px-4 py-3 sm:flex-row sm:items-center sm:justify-between lg:px-6",
    )
    .children(
      h.div.class("min-w-0").children(
        Inline(h, {
          gap: "sm",
          wrap: true,
          className: "mb-1",
          children: [
            Text(h, {
              as: "span",
              variant: "small",
              weight: "semibold",
              children: messages.inbox.importTitle,
            }),
            Badge(h, {
              tone: "info",
              size: "sm",
              children: messages.inbox.privateHint,
            }),
          ],
        }),
        Text(h, {
          as: "div",
          variant: "small",
          tone: "secondary",
          children: messages.inbox.banks,
        }),
      ),
      FilePicker(h, {
        ariaLabel: messages.inbox.importLabel,
        label: props.importing ? messages.inbox.importing : messages.inbox.importStatement,
        accept: [".csv", ".ofx", ".qfx", "text/csv", "application/x-ofx", "text/plain"],
        maxSize: ByteSize.mebibytes(5),
        busy: props.importing,
        onPick: props.onImportFile,
      }),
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
        message: messages.inbox.empty,
      }),
    );
  }

  return h.div.children(
    renderImportHeader(h, props),
    ...props.transactions.map((tx) => {
      const { day, monthShort } = formatDateParts(tx.isoDate);
      const amount = formatMinor(tx.amountMinor, tx.currency);
      const transaction = `${tx.merchant}, ${amount}`;
      return h.div
        .class(
          "flex flex-col gap-2 border-b border-surface-hairline px-4 py-3 last:border-b-0 sm:grid sm:min-h-[68px] sm:grid-cols-[2.25rem_minmax(0,1fr)_auto_auto] sm:items-center sm:gap-4 lg:px-6",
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
              children: amount,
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
                ariaLabel: messages.inbox.notSharedLabel(transaction),
                onPress: props.onDismiss(tx.id),
                children: messages.inbox.notShared,
              }),
              Button(h, {
                variant: "secondary",
                touchTarget: true,
                className: "sm:py-1.5",
                ariaLabel: messages.inbox.splitLabel(transaction),
                onPress: props.onSplit(tx.id),
                children: messages.inbox.split,
              }),
            ],
          }),
        );
    }),
  );
};
