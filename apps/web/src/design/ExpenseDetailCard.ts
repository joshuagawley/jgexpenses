import type { Html } from "@effect/ui/html";
import { formatDateParts, formatMinor } from "#/design/MoneyText.ts";
import type { LedgerEntry } from "#/services/ExpenseSync.ts";
import { Button, Card, Divider, Heading, Inline, KeyValueRow, Stack, Text } from "#/ui/index.ts";

export interface ExpenseDetailCardProps<M> {
  readonly entry: LedgerEntry;
  readonly closeLabel: string;
  readonly onClose: M;
}

/**
 * Right-rail / mobile sheet expense detail panel showing explicit per-member shares
 * so odd-penny splits visibly sum to the total, plus FX rate details when foreign.
 */
export const ExpenseDetailCard = <M>(h: Html.H<M>, props: ExpenseDetailCardProps<M>) => {
  const { entry } = props;
  const { day, monthShort } = formatDateParts(entry.isoDate);
  const paidDisplay =
    entry.currency !== "GBP"
      ? `${formatMinor(entry.amountMinor, entry.currency)} (${formatMinor(entry.baseAmountMinor, "GBP")})`
      : formatMinor(entry.amountMinor, entry.currency);

  const impactTone = entry.impactType === "credit" ? "credit" : "debt";
  const impactLabel = entry.impactType === "credit" ? "You lent" : "You borrowed";

  return Card(h, {
    padding: "md",
    children: [
      Inline(h, {
        justify: "between",
        gap: "sm-md",
        className: "mb-3",
        children: [
          Button(h, {
            variant: "link",
            size: "sm",
            onPress: props.onClose,
            children: `← ${props.closeLabel}`,
          }),
          Text(h, {
            variant: "small",
            tone: "secondary",
            tabular: true,
            className: "shrink-0",
            children: `${day} ${monthShort}`,
          }),
        ],
      }),
      Heading(h, { level: 3, children: entry.title }),
      Text(h, {
        as: "p",
        variant: "small",
        tone: "secondary",
        tabular: true,
        className: "mt-0.5",
        children:
          entry.kind === "settlement"
            ? `Settled · ${formatMinor(entry.amountMinor, entry.currency)}`
            : `${entry.payerName} paid ${paidDisplay}`,
      }),
      entry.kind === "expense" &&
        h.div.class("mt-4 border-t border-surface-hairline pt-3").children(
          Stack(h, {
            gap: "xs",
            className: "gap-1.5",
            children: entry.shares.map((share) =>
              KeyValueRow(h, {
                label: share.name,
                value: formatMinor(share.amountMinor, "GBP"),
              }),
            ),
          }),
          Divider(h, { spacing: "md" }),
          KeyValueRow(h, {
            label: impactLabel,
            value: formatMinor(entry.impactMinor, "GBP"),
            tone: impactTone,
          }),
        ),
      entry.fxRate !== null &&
        h.div
          .class("mt-3 space-y-1.5 rounded-md border border-surface-border bg-surface-canvas p-3")
          .children(
            KeyValueRow(h, {
              size: "sm",
              boldValue: false,
              label: "Original amount",
              value: Text(h, {
                as: "strong",
                variant: "small",
                weight: "bold",
                children: formatMinor(entry.amountMinor, entry.currency),
              }),
            }),
            KeyValueRow(h, {
              size: "sm",
              boldValue: false,
              label: "Exchange rate",
              value: Text(h, {
                as: "strong",
                variant: "small",
                weight: "bold",
                children: entry.fxRate,
              }),
            }),
            KeyValueRow(h, {
              size: "sm",
              boldValue: false,
              label: "Group base (GBP)",
              value: Text(h, {
                as: "strong",
                variant: "small",
                weight: "bold",
                children: formatMinor(entry.baseAmountMinor, "GBP"),
              }),
            }),
          ),
    ],
  });
};
