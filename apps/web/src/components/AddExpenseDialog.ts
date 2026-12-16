import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Field, Form, NumberField } from "@effect/ui-kit";
import { Option, Schema } from "effect";
import {
  DialogFooter,
  FIELD_ERROR_CLS,
  FieldInput,
  INPUT_BASE_CLS,
  LABEL_TEXT_CLS,
  ModalDialog,
  SELECT_TRIGGER_CLS,
  SelectField,
} from "../design/FormPrimitives.ts";
import { GroupSnapshot } from "../services/ExpenseSync.ts";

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

const validateAmount = (amount: number | null, showError: boolean): string | null => {
  if (!showError) return null;
  if (amount === null) return "Enter an amount.";
  if (!Number.isFinite(amount) || amount <= 0) {
    return "Enter a positive amount (e.g. 16.40).";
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
      const amountValid = amount !== null && Number.isFinite(amount) && amount > 0;
      if (Option.isNone(validated.value) || !amountValid) {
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
      onClose: AddExpenseMessage.Cancelled(),
      children: (dialog) => [
        Form(h, {
          onEmit: { Submitted: () => AddExpenseMessage.Submitted() },
          view: (form) =>
            form.root(h.form).children(
              dialog
                .title(h.h3.class("mb-4 text-body font-bold text-text-primary"))
                .children("Add expense"),
              h.div.class("space-y-3").children(
                FieldInput(h, {
                  key: "description",
                  label: "Description",
                  value: model.form.values.description,
                  field: descField,
                  error: descError,
                  attrs: {
                    type: "text",
                    name: "description",
                    placeholder: "Sainos shop, Eurostar coffee…",
                  },
                  initialFocusDialog: dialog,
                  onInput: (value) => AddExpenseMessage.ChangedDescription({ value }),
                  onBlur: AddExpenseMessage.BlurredDescription(),
                }),
                h.div.class("grid grid-cols-[1fr_92px] gap-2").children(
                  Field(h, {
                    key: "amount",
                    props: {
                      invalid: amountError !== null ? true : undefined,
                      filled: model.amount !== null,
                    },
                    view: (field) =>
                      NumberField(h, {
                        props: {
                          value: model.amount,
                          min: 0,
                          step: 0.01,
                          name: "amount",
                          format: { minimumFractionDigits: 0, maximumFractionDigits: 2 },
                          allowOutOfRange: true,
                          disabled: field.disabled,
                        },
                        onEmit: {
                          Updated: ({ value }) => AddExpenseMessage.ChangedAmount({ value }),
                          Committed: () => AddExpenseMessage.BlurredAmount(),
                        },
                        view: (numberField) =>
                          numberField
                            .root(field.root(h.div.class("space-y-1")))
                            .children(
                              field
                                .label(h.label.class("block", LABEL_TEXT_CLS))
                                .children("Amount"),
                              numberField.input(
                                field.control(
                                  h.input
                                    .attr("placeholder", "16.40")
                                    .class(
                                      INPUT_BASE_CLS,
                                      "tabular-nums",
                                      amountError !== null
                                        ? "border-sync-error"
                                        : "border-action-secondary-border",
                                    ),
                                ),
                              ),
                              field.error(h.span.class(FIELD_ERROR_CLS))?.children(amountError),
                            ),
                      }),
                  }),
                  SelectField(h, {
                    key: "currency",
                    label: "Currency",
                    name: "currency",
                    open: model.currencySelectOpen,
                    value: model.form.values.currency,
                    items: CURRENCY_OPTIONS,
                    triggerClass: `${SELECT_TRIGGER_CLS} px-2.5`,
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
              ),
              DialogFooter(h, {
                cancelLabel: "Cancel",
                onCancel: AddExpenseMessage.Cancelled(),
                submitLabel: "Save offline",
              }),
            ),
        }),
      ],
    });
  },
});
