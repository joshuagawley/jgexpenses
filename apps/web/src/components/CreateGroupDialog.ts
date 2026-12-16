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

    return ModalDialog(h, {
      onClose: CreateGroupMessage.Cancelled(),
      children: (dialog) => [
        Form(h, {
          onEmit: { Submitted: () => CreateGroupMessage.Submitted() },
          view: (form) =>
            form.root(h.form).children(
              dialog
                .title(h.h3.class("mb-4 text-body font-bold text-text-primary"))
                .children("New group"),
              h.div.class("space-y-3").children(
                FieldInput(h, {
                  key: "name",
                  label: "Group name",
                  value: model.form.values.name,
                  field: nameField,
                  error: nameError,
                  attrs: {
                    type: "text",
                    name: "groupName",
                    placeholder: "Lisbon trip, Flat 4B…",
                  },
                  initialFocusDialog: dialog,
                  onInput: (value) => CreateGroupMessage.ChangedName({ value }),
                  onBlur: CreateGroupMessage.BlurredName(),
                }),
                h.label.class("block space-y-1").children(
                  h.span.class(LABEL_TEXT_CLS).children("Base currency"),
                  h.select
                    .attr("name", "baseCurrency")
                    .class(SELECT_CLS)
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
              DialogFooter(h, {
                cancelLabel: "Cancel",
                onCancel: CreateGroupMessage.Cancelled(),
                submitLabel: "Create group",
              }),
            ),
        }),
      ],
    });
  },
});
