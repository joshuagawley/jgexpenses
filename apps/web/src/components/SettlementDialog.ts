import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import {
  fromMinorUnits,
  isSupportedAmount,
  MAX_EXPENSE_AMOUNT,
  toMinorUnits,
  validateAmount,
} from "#/components/AddExpenseDialog.ts";
import { currencyExponent } from "#/state/splitMath.ts";
import {
  Alert,
  DialogFooter,
  FormSurface,
  ModalDialog,
  NumberInputField,
  Stack,
  Text,
} from "#/ui/index.ts";

export const SettlementLine = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  amountMinor: Schema.Number,
});
export type SettlementLine = typeof SettlementLine.Type;

const SettlementMessage = UiSchema.TaggedEnum({
  ChangedAmount: { id: Schema.String, value: Schema.NullOr(Schema.Number) },
  Submitted: {},
  Cancelled: {},
});

export const SettlementEvents = UiSchema.TaggedEnum({
  /** Amounts to record by line id; lines left empty or at zero are absent. */
  Submitted: { amounts: Schema.Record(Schema.String, Schema.Number) },
  Cancelled: {},
});

const lineAmount = (
  line: SettlementLine,
  edited: Readonly<Record<string, number | null>>,
  currency: string,
): number | null => {
  const value = edited[line.id];
  return value === undefined ? fromMinorUnits(line.amountMinor, currency) : value;
};

const isSkipped = (amount: number | null): boolean => amount === null || amount === 0;

/** Asks how much of each payment to record, starting from the full amounts. */
export const SettlementDialog = Html.component({
  name: "SettlementDialog",
  props: Schema.Struct({
    title: Schema.String,
    submitLabel: Schema.String,
    currency: Schema.String,
    lines: Schema.Array(SettlementLine),
    warning: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    edited: Schema.Record(Schema.String, Schema.NullOr(Schema.Number)),
    submitted: Schema.Boolean,
  }),
  message: SettlementMessage,
  events: SettlementEvents,
}).make({
  init: () => ({ edited: {}, submitted: false }),
  update: {
    ChangedAmount: ($, { id, value }) =>
      $.evolve({ edited: { ...$.model.edited, [id]: value }, submitted: false }),
    Cancelled: ($) => $.emit(SettlementEvents.Cancelled()),
    Submitted: ($) => {
      const { currency, lines } = $.props;
      const amounts: Record<string, number> = {};
      for (const line of lines) {
        const amount = lineAmount(line, $.model.edited, currency);
        if (isSkipped(amount)) continue;
        if (!isSupportedAmount(amount, currency)) return $.evolve({ submitted: true });
        amounts[line.id] = toMinorUnits(amount, currency);
      }
      if (Object.keys(amounts).length === 0) return $.evolve({ submitted: true });
      return $.emit(SettlementEvents.Submitted({ amounts }));
    },
  },
  view: (h, model) => {
    const { currency, lines, warning } = h.props;
    const exponent = currencyExponent(currency);
    const nothingToRecord = lines.every((line) =>
      isSkipped(lineAmount(line, model.edited, currency)),
    );
    return ModalDialog(h, {
      title: h.props.title,
      onClose: SettlementMessage.Cancelled(),
      children: () =>
        FormSurface(h, {
          onSubmit: SettlementMessage.Submitted(),
          children: [
            Stack(h, {
              gap: "sm-md",
              children: [
                warning !== null && Alert(h, { tone: "warning", role: "status", message: warning }),
                ...lines.map((line) => {
                  const amount = lineAmount(line, model.edited, currency);
                  return NumberInputField(h, {
                    key: line.id,
                    label: `${line.label} (${currency})`,
                    name: `settlement-${line.id}`,
                    value: amount,
                    error: isSkipped(amount)
                      ? null
                      : validateAmount(amount, currency, model.submitted),
                    min: 0,
                    max: MAX_EXPENSE_AMOUNT,
                    step: 1 / 10 ** exponent,
                    format: { minimumFractionDigits: 0, maximumFractionDigits: exponent },
                    allowOutOfRange: true,
                    onChange: (value) => SettlementMessage.ChangedAmount({ id: line.id, value }),
                  });
                }),
                model.submitted &&
                  nothingToRecord &&
                  Text(h, {
                    as: "p",
                    variant: "small",
                    className: "text-money-debt",
                    children: "Enter an amount.",
                  }),
              ],
            }),
            DialogFooter(h, {
              cancelLabel: "Cancel",
              onCancel: SettlementMessage.Cancelled(),
              submitLabel: h.props.submitLabel,
            }),
          ],
        }),
    });
  },
});
