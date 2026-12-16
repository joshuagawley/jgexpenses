import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";

const GroupForm = Validation.make(
  {
    name: {
      required: "Enter a group name.",
      rules: [[(v) => v.trim().length > 0, "Enter a group name."]],
    },
    baseCurrency: {
      value: Schema.Literals(["GBP", "EUR", "USD"]),
    },
  },
  { mode: "onBlur" },
);

const CreateGroupMessage = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  BlurredName: {},
  SelectedCurrency: { value: Schema.Literals(["GBP", "EUR", "USD"]) },
  Submitted: {},
  Cancelled: {},
});

export const CreateGroupEvents = UiSchema.TaggedEnum({
  Submitted: { name: Schema.String, baseCurrency: Schema.String },
  Cancelled: {},
});

const parseBaseCurrency = (value: string): "GBP" | "EUR" | "USD" => {
  if (value === "EUR" || value === "USD") return value;
  return "GBP";
};

export const CreateGroupDialog = Html.component({
  name: "CreateGroupDialog",
  props: Schema.Struct({}),
  model: Schema.Struct({
    form: GroupForm.State,
  }),
  message: CreateGroupMessage,
  events: CreateGroupEvents,
}).make({
  init: () => ({
    form: GroupForm.init({
      name: "",
      baseCurrency: "GBP",
    }),
  }),
  update: {
    ChangedName: ($, { value }) =>
      $.evolve({ form: GroupForm.change($.model.form, "name", value) }),
    BlurredName: ($) => $.evolve({ form: GroupForm.blur($.model.form, "name") }),
    SelectedCurrency: ($, { value }) =>
      $.evolve({ form: GroupForm.change($.model.form, "baseCurrency", value) }),
    Cancelled: ($) => $.emit(CreateGroupEvents.Cancelled()),
    Submitted: ($) => {
      const submittedForm = GroupForm.submit($.model.form);
      const validated = GroupForm.validate(submittedForm);
      if (Option.isNone(validated.value)) {
        return $.evolve({ form: submittedForm });
      }
      return $.evolve({ form: submittedForm }).emit(
        CreateGroupEvents.Submitted({
          name: validated.value.value.name.trim(),
          baseCurrency: validated.value.value.baseCurrency,
        }),
      );
    },
  },
  view: (h, model) => {
    const validated = GroupForm.validate(model.form);
    const nameField = validated.fields.name;
    const nameError = nameField._tag === "Invalid" ? nameField.errors[0] : null;

    return h.dialog
      .modal(true)
      .attr("aria-labelledby", "create-group-title")
      .class(
        "m-auto w-[calc(100%-2rem)] max-w-[400px] rounded-lg border border-surface-border bg-surface-card p-6 text-text-primary shadow-xl",
      )
      .on("cancel", CreateGroupMessage.Cancelled())
      .children(
        h.form.on("submit", CreateGroupMessage.Submitted()).children(
          h.h3
            .attr("id", "create-group-title")
            .class("mb-4 text-body font-bold text-text-primary")
            .children("New group"),
          h.div.class("space-y-3").children(
            h.div.class("space-y-1").children(
              h.label.class("block space-y-1").children(
                h.span.class("text-small font-semibold text-text-secondary").children("Group name"),
                h.input
                  .attrs({
                    type: "text",
                    name: "groupName",
                    placeholder: "Lisbon trip, Flat 4B…",
                    autofocus: "",
                    "aria-invalid": nameError !== null ? "true" : "false",
                  })
                  .class(
                    "w-full rounded-md border bg-surface-input px-3 py-2 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring",
                    nameError !== null ? "border-sync-error" : "border-action-secondary-border",
                  )
                  .value(model.form.values.name)
                  .on("input", ({ value }) => CreateGroupMessage.ChangedName({ value }))
                  .on("blur", CreateGroupMessage.BlurredName()),
              ),
              nameError !== null &&
                h.span
                  .attr("role", "alert")
                  .class("block text-small text-sync-error")
                  .children(nameError),
            ),
            h.label.class("block space-y-1").children(
              h.span
                .class("text-small font-semibold text-text-secondary")
                .children("Base currency"),
              h.select
                .attr("name", "baseCurrency")
                .class(
                  "w-full rounded-md border border-action-secondary-border bg-surface-input px-3 py-2 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring",
                )
                .value(model.form.values.baseCurrency)
                .on("change", ({ value }) =>
                  CreateGroupMessage.SelectedCurrency({
                    value: parseBaseCurrency(value),
                  }),
                )
                .children(
                  h.option.attr("value", "GBP").children("GBP (£)"),
                  h.option.attr("value", "EUR").children("EUR (€)"),
                  h.option.attr("value", "USD").children("USD ($)"),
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
                .on("click", CreateGroupMessage.Cancelled())
                .children("Cancel"),
              h.button
                .attr("type", "submit")
                .class(
                  "rounded-md bg-action-primary px-3.5 py-2 text-body font-semibold text-text-inverse hover:bg-action-primary-hover",
                )
                .children("Create group"),
            ),
        ),
      );
  },
});
