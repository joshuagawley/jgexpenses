import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Form } from "@effect/ui-kit";
import { Option, Schema } from "effect";
import {
  DialogFooter,
  FieldInput,
  LABEL_TEXT_CLS,
  ModalDialog,
  SELECT_CLS,
} from "../design/FormPrimitives.ts";
import { GroupSnapshot } from "../services/ExpenseSync.ts";

const POSITIVE_AMOUNT = /^\d+(?:\.\d{1,2})?$/;

const ExpenseForm = Validation.make(
  {
    description: {
      required: "Enter a description.",
      rules: [[(v) => v.trim().length > 0, "Enter a description."]],
    },
    amount: {
      required: "Enter an amount.",
      rules: [
        [
          (v) => {
            const trimmed = v.trim();
            if (!POSITIVE_AMOUNT.test(trimmed)) return false;
            const parsed = Number.parseFloat(trimmed);
            return Number.isFinite(parsed) && parsed > 0;
          },
          "Enter a positive amount (e.g. 16.40).",
        ],
      ],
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

const AddExpenseMessage = UiSchema.TaggedEnum({
  ChangedDescription: { value: Schema.String },
  BlurredDescription: {},
  ChangedAmount: { value: Schema.String },
  BlurredAmount: {},
  SelectedCurrency: { value: Schema.Literals(["GBP", "EUR"]) },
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
  }),
  message: AddExpenseMessage,
  events: AddExpenseEvents,
}).make({
  init: ($) => ({
    form: ExpenseForm.init({
      description: "",
      amount: "",
      currency: "GBP",
      payerId: $.props.defaultPayerId,
    }),
  }),
  update: {
    ChangedDescription: ($, { value }) =>
      $.evolve({ form: ExpenseForm.change($.model.form, "description", value) }),
    BlurredDescription: ($) => $.evolve({ form: ExpenseForm.blur($.model.form, "description") }),
    ChangedAmount: ($, { value }) =>
      $.evolve({ form: ExpenseForm.change($.model.form, "amount", value) }),
    BlurredAmount: ($) => $.evolve({ form: ExpenseForm.blur($.model.form, "amount") }),
    SelectedCurrency: ($, { value }) =>
      $.evolve({ form: ExpenseForm.change($.model.form, "currency", value) }),
    SelectedPayer: ($, { value }) =>
      $.evolve({ form: ExpenseForm.change($.model.form, "payerId", value) }),
    Cancelled: ($) => $.emit(AddExpenseEvents.Cancelled()),
    Submitted: ($) => {
      const submittedForm = ExpenseForm.submit($.model.form);
      const validated = ExpenseForm.validate(submittedForm);
      if (Option.isNone(validated.value)) {
        return $.evolve({ form: submittedForm });
      }
      const { description, amount, currency, payerId } = validated.value.value;
      return $.evolve({ form: submittedForm }).emit(
        AddExpenseEvents.Submitted({
          groupId: $.props.group.groupId,
          paidBy: payerId,
          description: description.trim(),
          amountMinor: Math.round(Number.parseFloat(amount.trim()) * 100),
          currency,
        }),
      );
    },
  },
  view: (h, model) => {
    const validated = ExpenseForm.validate(model.form);
    const descField = validated.fields.description;
    const amountField = validated.fields.amount;
    const descError = descField._tag === "Invalid" ? descField.errors[0] : null;
    const amountError = amountField._tag === "Invalid" ? amountField.errors[0] : null;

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
                  FieldInput(h, {
                    key: "amount",
                    label: "Amount",
                    value: model.form.values.amount,
                    field: amountField,
                    error: amountError,
                    attrs: {
                      type: "text",
                      inputmode: "decimal",
                      name: "amount",
                      placeholder: "16.40",
                    },
                    extraInputClass: "tabular-nums",
                    onInput: (value) => AddExpenseMessage.ChangedAmount({ value }),
                    onBlur: AddExpenseMessage.BlurredAmount(),
                  }),
                  h.label.class("block space-y-1").children(
                    h.span.class(LABEL_TEXT_CLS).children("Currency"),
                    h.select
                      .attr("name", "currency")
                      .class(
                        "w-full rounded-md border border-action-secondary-border bg-surface-input px-2.5 py-2 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring",
                      )
                      .value(model.form.values.currency)
                      .on("change", ({ value }) =>
                        AddExpenseMessage.SelectedCurrency({
                          value: value === "EUR" ? "EUR" : "GBP",
                        }),
                      )
                      .children(
                        h.option.attr("value", "GBP").children("GBP"),
                        h.option.attr("value", "EUR").children("EUR"),
                      ),
                  ),
                ),
                h.label.class("block space-y-1").children(
                  h.span.class(LABEL_TEXT_CLS).children("Paid by"),
                  h.select
                    .attr("name", "payerId")
                    .class(SELECT_CLS)
                    .value(model.form.values.payerId)
                    .on("change", ({ value }) => AddExpenseMessage.SelectedPayer({ value }))
                    .children(
                      ...h.props.group.members.map((m) =>
                        h.option.attr("value", m.userId).children(`${m.name} (split equally)`),
                      ),
                    ),
                ),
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
