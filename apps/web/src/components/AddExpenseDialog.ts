import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
import { GroupSnapshot } from "#/services/ExpenseSync.ts";
import {
  DialogFooter,
  FormSurface,
  ModalDialog,
  NumberInputField,
  SELECT_TRIGGER_CLS,
  SelectField,
  Stack,
  TextField,
} from "#/ui/index.ts";

const CURRENCY_OPTIONS = [
  { value: "GBP", label: "GBP" },
  { value: "EUR", label: "EUR" },
] as const;

const ExpenseForm = Validation.make(
  {
    description: {
      required: "Enter a description.",
      rules: [[(v) => v.trim().length > 0, "Enter a description."]],
    },
    currency: {
      value: Schema.Literals(["GBP", "EUR"]),
    },
    payerId: {
      required: "Select who paid.",
    },
  },
  { mode: "onBlur" },
);

export const MAX_EXPENSE_AMOUNT = 1_000_000_000;

const isSupportedAmount = (amount: number | null): amount is number =>
  amount !== null &&
  Number.isFinite(amount) &&
  amount > 0 &&
  amount <= MAX_EXPENSE_AMOUNT &&
  Number.isSafeInteger(Math.round(amount * 100));

const validateAmount = (amount: number | null, showError: boolean): string | null => {
  if (!showError) return null;
  if (amount === null) return "Enter an amount.";
  if (!Number.isFinite(amount) || amount <= 0) {
    return "Enter a positive amount (e.g. 16.40).";
  }
  if (!isSupportedAmount(amount)) {
    return "Enter an amount up to 1,000,000,000.";
  }
  return null;
};

const AddExpenseMessage = UiSchema.TaggedEnum({
  ChangedDescription: { value: Schema.String },
  BlurredDescription: {},
  ChangedAmount: { value: Schema.NullOr(Schema.Number) },
  BlurredAmount: {},
  RequestedOpenCurrency: {},
  RequestedCloseCurrency: {},
  SelectedCurrency: { value: Schema.Literals(["GBP", "EUR"]) },
  RequestedOpenPayer: {},
  RequestedClosePayer: {},
  SelectedPayer: { value: Schema.String },
  Submitted: {},
  Cancelled: {},
});

export const AddExpenseEvents = UiSchema.TaggedEnum({
  Submitted: {
    groupId: Schema.String,
    paidBy: Schema.String,
    description: Schema.String,
    amountMinor: Schema.Number,
    currency: Schema.String,
  },
  Cancelled: {},
});

export const AddExpenseDialog = Html.component({
  name: "AddExpenseDialog",
  props: Schema.Struct({
    group: GroupSnapshot,
    defaultPayerId: Schema.String,
  }),
  model: Schema.Struct({
    form: ExpenseForm.State,
    amount: Schema.NullOr(Schema.Number),
    amountTouched: Schema.Boolean,
    submitted: Schema.Boolean,
    currencySelectOpen: Schema.Boolean,
    payerSelectOpen: Schema.Boolean,
  }),
  message: AddExpenseMessage,
  events: AddExpenseEvents,
}).make({
  init: ($) => ({
    form: ExpenseForm.init({
      description: "",
      currency: "GBP",
      payerId: $.props.defaultPayerId,
    }),
    amount: null,
    amountTouched: false,
    submitted: false,
    currencySelectOpen: false,
    payerSelectOpen: false,
  }),
  update: {
    ChangedDescription: ($, { value }) =>
      $.evolve({ form: ExpenseForm.change($.model.form, "description", value) }),
    BlurredDescription: ($) => $.evolve({ form: ExpenseForm.blur($.model.form, "description") }),
    ChangedAmount: ($, { value }) => $.evolve({ amount: value }),
    BlurredAmount: ($) => $.evolve({ amountTouched: true }),
    RequestedOpenCurrency: ($) => $.evolve({ currencySelectOpen: true }),
    RequestedCloseCurrency: ($) => $.evolve({ currencySelectOpen: false }),
    SelectedCurrency: ($, { value }) =>
      $.evolve({
        form: ExpenseForm.change($.model.form, "currency", value),
        currencySelectOpen: false,
      }),
    RequestedOpenPayer: ($) => $.evolve({ payerSelectOpen: true }),
    RequestedClosePayer: ($) => $.evolve({ payerSelectOpen: false }),
    SelectedPayer: ($, { value }) =>
      $.evolve({
        form: ExpenseForm.change($.model.form, "payerId", value),
        payerSelectOpen: false,
      }),
    Cancelled: ($) => $.emit(AddExpenseEvents.Cancelled()),
    Submitted: ($) => {
      const submittedForm = ExpenseForm.submit($.model.form);
      const validated = ExpenseForm.validate(submittedForm);
      const amount = $.model.amount;
      if (Option.isNone(validated.value) || !isSupportedAmount(amount)) {
        return $.evolve({ form: submittedForm, submitted: true });
      }
      const { description, currency, payerId } = validated.value.value;
      return $.evolve({ form: submittedForm, submitted: true }).emit(
        AddExpenseEvents.Submitted({
          groupId: $.props.group.groupId,
          paidBy: payerId,
          description: description.trim(),
          amountMinor: Math.round(amount * 100),
          currency,
        }),
      );
    },
  },
  view: (h, model) => {
    const validated = ExpenseForm.validate(model.form);
    const descField = validated.fields.description;
    const descError = descField._tag === "Invalid" ? descField.errors[0] : null;
    const amountError = validateAmount(model.amount, model.amountTouched || model.submitted);

    return ModalDialog(h, {
      title: "Add expense",
      onClose: AddExpenseMessage.Cancelled(),
      children: (dialog) =>
        FormSurface(h, {
          onSubmit: AddExpenseMessage.Submitted(),
          children: [
            Stack(h, {
              gap: "sm-md",
              children: [
                TextField(h, {
                  key: "description",
                  label: "Description",
                  value: model.form.values.description,
                  field: descField,
                  error: descError,
                  type: "text",
                  name: "description",
                  placeholder: "Sainos shop, Eurostar coffee…",
                  initialFocusDialog: dialog,
                  onInput: (value) => AddExpenseMessage.ChangedDescription({ value }),
                  onBlur: AddExpenseMessage.BlurredDescription(),
                }),
                h.div.class("grid grid-cols-[1fr_92px] gap-2").children(
                  NumberInputField(h, {
                    key: "amount",
                    label: "Amount",
                    name: "amount",
                    value: model.amount,
                    error: amountError,
                    placeholder: "16.40",
                    min: 0,
                    max: MAX_EXPENSE_AMOUNT,
                    step: 0.01,
                    format: { minimumFractionDigits: 0, maximumFractionDigits: 2 },
                    allowOutOfRange: true,
                    onChange: (value) => AddExpenseMessage.ChangedAmount({ value }),
                    onCommit: () => AddExpenseMessage.BlurredAmount(),
                  }),
                  SelectField(h, {
                    key: "currency",
                    label: "Currency",
                    name: "currency",
                    open: model.currencySelectOpen,
                    value: model.form.values.currency,
                    items: CURRENCY_OPTIONS,
                    triggerClassName: `${SELECT_TRIGGER_CLS} px-2.5`,
                    onRequestedOpen: AddExpenseMessage.RequestedOpenCurrency(),
                    onRequestedClose: AddExpenseMessage.RequestedCloseCurrency(),
                    onPicked: (value) =>
                      AddExpenseMessage.SelectedCurrency({
                        value: value === "EUR" ? "EUR" : "GBP",
                      }),
                  }),
                ),
                SelectField(h, {
                  key: "payer",
                  label: "Paid by",
                  name: "payerId",
                  open: model.payerSelectOpen,
                  value: model.form.values.payerId,
                  items: h.props.group.members.map((m) => ({
                    value: m.userId,
                    label: `${m.name} (split equally)`,
                  })),
                  onRequestedOpen: AddExpenseMessage.RequestedOpenPayer(),
                  onRequestedClose: AddExpenseMessage.RequestedClosePayer(),
                  onPicked: (value) => AddExpenseMessage.SelectedPayer({ value }),
                }),
              ],
            }),
            DialogFooter(h, {
              cancelLabel: "Cancel",
              onCancel: AddExpenseMessage.Cancelled(),
              submitLabel: "Save offline",
            }),
          ],
        }),
    });
  },
});
