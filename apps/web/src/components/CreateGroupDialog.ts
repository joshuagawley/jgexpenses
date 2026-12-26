import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
import {
  Alert,
  DialogFooter,
  FormSurface,
  ModalDialog,
  SelectField,
  Stack,
  TextField,
} from "#/ui/index.ts";

const BASE_CURRENCY_OPTIONS = [
  { value: "GBP", label: "GBP (£)" },
  { value: "EUR", label: "EUR (€)" },
  { value: "USD", label: "USD ($)" },
] as const;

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
  RequestedOpenCurrency: {},
  RequestedCloseCurrency: {},
  SelectedCurrency: { value: Schema.Literals(["GBP", "EUR", "USD"]) },
  Submitted: {},
  Cancelled: {},
  KeptEditing: {},
  Discarded: {},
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
  props: Schema.Struct({
    busy: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    form: GroupForm.State,
    currencySelectOpen: Schema.Boolean,
    confirmingDiscard: Schema.Boolean,
  }),
  message: CreateGroupMessage,
  events: CreateGroupEvents,
}).make({
  init: () => ({
    form: GroupForm.init({
      name: "",
      baseCurrency: "GBP",
    }),
    currencySelectOpen: false,
    confirmingDiscard: false,
  }),
  update: {
    ChangedName: ($, { value }) =>
      $.evolve({ form: GroupForm.change($.model.form, "name", value) }),
    BlurredName: ($) => $.evolve({ form: GroupForm.blur($.model.form, "name") }),
    RequestedOpenCurrency: ($) => ($.props.busy ? $ : $.evolve({ currencySelectOpen: true })),
    RequestedCloseCurrency: ($) => $.evolve({ currencySelectOpen: false }),
    SelectedCurrency: ($, { value }) =>
      $.evolve({
        form: GroupForm.change($.model.form, "baseCurrency", value),
        currencySelectOpen: false,
      }),
    Cancelled: ($) => {
      if ($.props.busy) return $;
      return $.model.form.values.name.trim() === ""
        ? $.emit(CreateGroupEvents.Cancelled())
        : $.evolve({ confirmingDiscard: true });
    },
    KeptEditing: ($) => $.evolve({ confirmingDiscard: false }),
    Discarded: ($) => $.emit(CreateGroupEvents.Cancelled()),
    Submitted: ($) => {
      if ($.props.busy) return $;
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
    const busy = h.props.busy;

    return ModalDialog(h, {
      title: "New group",
      onClose: CreateGroupMessage.Cancelled(),
      discard: {
        open: model.confirmingDiscard,
        what: "group",
        onKeep: CreateGroupMessage.KeptEditing(),
        onDiscard: CreateGroupMessage.Discarded(),
      },
      children: (dialog) =>
        FormSurface(h, {
          onSubmit: CreateGroupMessage.Submitted(),
          children: [
            Alert(h, { tone: "danger", message: h.props.error, className: "mb-4" }),
            Stack(h, {
              gap: "sm-md",
              children: [
                TextField(h, {
                  key: "name",
                  label: "Group name",
                  value: model.form.values.name,
                  field: nameField,
                  error: nameError,
                  disabled: busy,
                  type: "text",
                  name: "groupName",
                  placeholder: "Lisbon trip, Flat 4B…",
                  initialFocusDialog: dialog,
                  onInput: (value) => CreateGroupMessage.ChangedName({ value }),
                  onBlur: CreateGroupMessage.BlurredName(),
                }),
                SelectField(h, {
                  key: "baseCurrency",
                  label: "Base currency",
                  name: "baseCurrency",
                  open: model.currencySelectOpen,
                  value: model.form.values.baseCurrency,
                  items: BASE_CURRENCY_OPTIONS,
                  disabled: busy,
                  onRequestedOpen: CreateGroupMessage.RequestedOpenCurrency(),
                  onRequestedClose: CreateGroupMessage.RequestedCloseCurrency(),
                  onPicked: (value) =>
                    CreateGroupMessage.SelectedCurrency({
                      value: parseBaseCurrency(value),
                    }),
                }),
              ],
            }),
            DialogFooter(h, {
              cancelLabel: "Cancel",
              onCancel: CreateGroupMessage.Cancelled(),
              submitLabel: busy ? "Creating…" : "Create group",
              submitDisabled: busy,
            }),
          ],
        }),
    });
  },
});
