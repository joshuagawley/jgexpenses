import type { Html } from "@effect/ui/html";
import { formatDateParts, formatMinor } from "#/design/MoneyText.ts";
import { fxRateLabel, type LedgerEntry } from "#/state/ledgerSelectors.ts";
import {
  Alert,
  Button,
  Card,
  Divider,
  Heading,
  Inline,
  KeyValueRow,
  Stack,
  Text,
  type UiChildren,
} from "#/ui/index.ts";

export interface ExpenseDetailCardProps<M, R = never> {
  readonly entry: LedgerEntry;
  /** The way back from the right rail; the phone sheet has its own Close button. */
  readonly back?: { readonly label: string; readonly onPress: M } | undefined;
  readonly onEdit?: M | undefined;
  readonly onDelete?: M | undefined;
  readonly receiptSlot?: UiChildren<M, R> | undefined;
}

/**
 * Right-rail / mobile sheet expense detail panel showing explicit per-member shares
 * so odd-penny splits visibly sum to the total, plus FX rate details when foreign.
 */
const renderScheduledMetaSection = <M>(h: Html.H<M>, entry: LedgerEntry) => {
  const schedule =
    (entry.scheduledSettlementId && "Scheduled settlement") ||
    (entry.recurringExpenseId && "Repeating expense");
  const note = entry.kind === "settlement" && entry.note;
  if (!schedule && !note) return false;
  return h.div.class("mt-4 border-t border-surface-hairline pt-3").children(
    Stack(h, {
      gap: "xs",
      className: "gap-1.5",
      children: [
        schedule &&
          KeyValueRow(h, {
            size: "sm",
            boldValue: false,
            label: "Schedule",
            value: schedule,
          }),
        note &&
          KeyValueRow(h, {
            size: "sm",
            boldValue: false,
            label: "Note",
            value: note,
          }),
      ],
    }),
  );
};

export const ExpenseDetailCard = <M, R = never>(
  h: Html.H<M>,
  props: ExpenseDetailCardProps<M, R>,
) => {
  const { entry } = props;
  const fxRate = fxRateLabel(entry);
  const { day, monthShort } = formatDateParts(entry.isoDate);
  const paidDisplay =
    entry.currency !== entry.baseCurrency
      ? `${formatMinor(entry.amountMinor, entry.currency)} (${formatMinor(entry.baseAmountMinor, entry.baseCurrency)})`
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
          props.back !== undefined &&
            Button(h, {
              variant: "link",
              size: "sm",
              onPress: props.back.onPress,
              children: `← ${props.back.label}`,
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
      renderScheduledMetaSection(h, entry),
      entry.concurrentEditFlagged &&
        Alert(h, {
          tone: "warning",
          role: "status",
          className: "mt-3",
          message:
            "This expense was edited in two places at once, and the edits were combined. Check the shares.",
        }),
      (props.onEdit !== undefined || props.onDelete !== undefined) &&
        Inline(h, {
          gap: "sm",
          className: "mt-3",
          children: [
            props.onEdit !== undefined &&
              Button(h, {
                variant: "secondary",
                size: "sm",
                touchTarget: true,
                onPress: props.onEdit,
                children: "Edit",
              }),
            props.onDelete !== undefined &&
              Button(h, {
                variant: "danger",
                size: "sm",
                touchTarget: true,
                onPress: props.onDelete,
                children: "Delete",
              }),
          ],
        }),
      entry.kind === "expense" &&
        h.div.class("mt-4 border-t border-surface-hairline pt-3").children(
          Stack(h, {
            gap: "xs",
            className: "gap-1.5",
            children: entry.shares.map((share) =>
              KeyValueRow(h, {
                label: share.name,
                value: formatMinor(share.amountMinor, entry.baseCurrency),
              }),
            ),
          }),
          Divider(h, { spacing: "md" }),
          KeyValueRow(h, {
            label: impactLabel,
            value: formatMinor(entry.impactMinor, entry.baseCurrency),
            tone: impactTone,
          }),
        ),
      fxRate !== null &&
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
                children: fxRate,
              }),
            }),
            KeyValueRow(h, {
              size: "sm",
              boldValue: false,
              label: `Group base (${entry.baseCurrency})`,
              value: Text(h, {
                as: "strong",
                variant: "small",
                weight: "bold",
                children: formatMinor(entry.baseAmountMinor, entry.baseCurrency),
              }),
            }),
          ),
      props.receiptSlot !== undefined && h.div.children(props.receiptSlot),
    ],
  });
};
