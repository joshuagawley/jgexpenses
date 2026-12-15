import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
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

    return h.dialog
      .modal(true)
      .attr("aria-labelledby", "add-expense-title")
      .class(
        "m-auto w-[calc(100%-2rem)] max-w-[400px] rounded-lg border border-surface-border bg-surface-card p-6 text-text-primary shadow-xl",
      )
      .on("cancel", AddExpenseMessage.Cancelled())
      .children(
        h.form.on("submit", AddExpenseMessage.Submitted()).children(
          h.h3
            .attr("id", "add-expense-title")
            .class("mb-4 text-body font-bold text-text-primary")
            .children("Add expense"),
          h.div.class("space-y-3").children(
            h.div.class("space-y-1").children(
              h.label.class("block space-y-1").children(
                h.span
                  .class("text-small font-semibold text-text-secondary")
                  .children("Description"),
                h.input
                  .attrs({
                    type: "text",
                    name: "description",
                    placeholder: "Sainos shop, Eurostar coffee…",
                    autofocus: "",
                    "aria-invalid": descError !== null ? "true" : "false",
                  })
                  .class(
                    "w-full rounded-md border bg-surface-input px-3 py-2 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring",
                    descError !== null ? "border-sync-error" : "border-action-secondary-border",
                  )
                  .value(model.form.values.description)
                  .on("input", ({ value }) => AddExpenseMessage.ChangedDescription({ value }))
                  .on("blur", AddExpenseMessage.BlurredDescription()),
              ),
              descError !== null &&
                h.span
                  .attr("role", "alert")
                  .class("block text-small text-sync-error")
                  .children(descError),
            ),
            h.div.class("grid grid-cols-[1fr_92px] gap-2").children(
              h.div.class("space-y-1").children(
                h.label.class("block space-y-1").children(
                  h.span.class("text-small font-semibold text-text-secondary").children("Amount"),
                  h.input
                    .attrs({
                      type: "text",
                      inputmode: "decimal",
                      name: "amount",
                      placeholder: "16.40",
                      "aria-invalid": amountError !== null ? "true" : "false",
                    })
                    .class(
                      "w-full rounded-md border bg-surface-input px-3 py-2 text-body text-text-primary tabular-nums focus-visible:outline-2 focus-visible:outline-focus-ring",
                      amountError !== null ? "border-sync-error" : "border-action-secondary-border",
                    )
                    .value(model.form.values.amount)
                    .on("input", ({ value }) => AddExpenseMessage.ChangedAmount({ value }))
                    .on("blur", AddExpenseMessage.BlurredAmount()),
                ),
                amountError !== null &&
                  h.span
                    .attr("role", "alert")
                    .class("block text-small text-sync-error")
                    .children(amountError),
              ),
              h.label.class("block space-y-1").children(
                h.span.class("text-small font-semibold text-text-secondary").children("Currency"),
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
              h.span.class("text-small font-semibold text-text-secondary").children("Paid by"),
              h.select
                .attr("name", "payerId")
                .class(
                  "w-full rounded-md border border-action-secondary-border bg-surface-input px-3 py-2 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring",
                )
                .value(model.form.values.payerId)
                .on("change", ({ value }) => AddExpenseMessage.SelectedPayer({ value }))
                .children(
                  ...h.props.group.members.map((m) =>
                    h.option.attr("value", m.userId).children(`${m.name} (split equally)`),
                  ),
                ),
            ),
          ),
          h.div
            .class("mt-5 flex justify-end gap-2")
            .children(
              h.button
                .attr("type", "button")
                .class(
                  "rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-2 text-body font-medium text-text-primary hover:bg-surface-canvas",
                )
                .on("click", AddExpenseMessage.Cancelled())
                .children("Cancel"),
              h.button
                .attr("type", "submit")
                .class(
                  "rounded-md bg-action-primary px-3.5 py-2 text-body font-semibold text-text-inverse hover:bg-action-primary-hover",
                )
                .children("Save offline"),
            ),
        ),
      );
  },
});
