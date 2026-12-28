import type { Renderer } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { expenseImpactLabel, isZeroImpactExpense, whoPaid } from "#/design/ExpenseRow.ts";
import { formatDateParts, formatMinor } from "#/design/MoneyText.ts";
import { messages } from "#/i18n/index.ts";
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
  /** Heading level for the entry title (`2` in the desktop rail, `3` inside the phone sheet). */
  readonly headingLevel?: 2 | 3 | undefined;
  /** The way back from the right rail; the phone sheet has its own Close button. */
  readonly back?:
    | {
        readonly label: string;
        readonly onPress: M;
        readonly ref?: Renderer.Ref<HTMLButtonElement> | undefined;
      }
    | undefined;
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
    (entry.scheduledSettlementId && messages.entry.scheduledSettlement) ||
    (entry.recurringExpenseId && messages.entry.repeatingExpense);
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
            label: messages.entry.schedule,
            value: schedule,
          }),
        note &&
          KeyValueRow(h, {
            size: "sm",
            boldValue: false,
            label: messages.entry.note,
            value: note,
          }),
      ],
    }),
  );
};

const formatPaidDisplay = (entry: LedgerEntry): string =>
  entry.currency !== entry.baseCurrency
    ? `${formatMinor(entry.amountMinor, entry.currency)} (${formatMinor(entry.baseAmountMinor, entry.baseCurrency)})`
    : formatMinor(entry.amountMinor, entry.currency);

const renderDetailTopBar = <M>(
  h: Html.H<M>,
  dayMonth: string,
  back: ExpenseDetailCardProps<M>["back"],
) =>
  Inline(h, {
    justify: "between",
    gap: "sm-md",
    className: "mb-3",
    children: [
      back !== undefined &&
        Button(h, {
          variant: "link",
          size: "sm",
          ...(back.ref !== undefined ? { element: h.button.ref(back.ref) } : {}),
          onPress: back.onPress,
          children: `← ${back.label}`,
        }),
      Text(h, {
        variant: "small",
        tone: "secondary",
        tabular: true,
        className: "shrink-0",
        children: dayMonth,
      }),
    ],
  });

export const ExpenseDetailCard = <M, R = never>(
  h: Html.H<M>,
  props: ExpenseDetailCardProps<M, R>,
) => {
  const { entry } = props;
  const fxRate = fxRateLabel(entry);
  const { dayMonth } = formatDateParts(entry.isoDate);
  const paidDisplay = formatPaidDisplay(entry);
  const zeroImpact = isZeroImpactExpense(entry);
  const impactTone = entry.impactType === "credit" ? "credit" : "debt";
  const impactLabel = expenseImpactLabel(entry);

  return Card(h, {
    padding: "md",
    children: [
      renderDetailTopBar(h, dayMonth, props.back),
      Heading(h, { level: props.headingLevel ?? 3, children: entry.title }),
      Text(h, {
        as: "p",
        variant: "small",
        tone: "secondary",
        tabular: true,
        className: "mt-0.5",
        children:
          entry.kind === "settlement"
            ? messages.entry.settledAmount(formatMinor(entry.amountMinor, entry.currency))
            : whoPaid(entry, paidDisplay),
      }),
      renderScheduledMetaSection(h, entry),
      entry.concurrentEditFlagged &&
        Alert(h, {
          tone: "warning",
          role: "status",
          className: "mt-3",
          message: messages.entry.combinedEdits,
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
                children: messages.actions.edit,
              }),
            props.onDelete !== undefined &&
              Button(h, {
                variant: "danger",
                size: "sm",
                touchTarget: true,
                onPress: props.onDelete,
                children: messages.actions.delete,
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
          zeroImpact
            ? Text(h, {
                as: "p",
                variant: "small",
                tone: "secondary",
                children: impactLabel,
              })
            : KeyValueRow(h, {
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
              label: messages.entry.originalAmount,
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
              label: messages.entry.exchangeRate,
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
              label: messages.entry.groupBase(entry.baseCurrency),
              value: Text(h, {
                as: "strong",
                variant: "small",
                weight: "bold",
                children: formatMinor(entry.baseAmountMinor, entry.baseCurrency),
              }),
            }),
            entry.fxIsEstimate &&
              Text(h, {
                as: "p",
                variant: "small",
                tone: "secondary",
                className: "pt-1",
                children: messages.entry.estimatedRateNote,
              }),
          ),
      props.receiptSlot !== undefined && h.div.children(props.receiptSlot),
    ],
  });
};
