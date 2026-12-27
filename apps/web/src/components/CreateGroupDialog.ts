import { Command, UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
import { CreateGroup, toastError } from "#/commands/WorkspaceCommands.ts";
import { CommandFailedFields } from "#/components/dialogHelpers.ts";
import { messages } from "#/i18n/index.ts";
import { SessionErrorAtom, WorkspaceAtom } from "#/state/appAtoms.ts";
import { WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";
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
      required: messages.groups.nameRequired,
      rules: [[(v) => v.trim().length > 0, messages.groups.nameRequired]],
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
  Created: { workspace: WorkspaceSnapshot, groupId: Schema.String },
  Failed: CommandFailedFields,
  Cancelled: {},
  KeptEditing: {},
  Discarded: {},
});

export const CreateGroupEvents = UiSchema.TaggedEnum({
  Created: { groupId: Schema.String },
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
    confirmingDiscard: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  message: CreateGroupMessage,
  events: CreateGroupEvents,
}).make({
  init: () => ({
    form: GroupForm.init({
      name: "",
      baseCurrency: "GBP",
    }),
    confirmingDiscard: false,
    error: null,
  }),
  update: {
    ChangedName: ($, { value }) =>
      $.evolve({ form: GroupForm.change($.model.form, "name", value) }),
    BlurredName: ($) => $.evolve({ form: GroupForm.blur($.model.form, "name") }),
    SelectedCurrency: ($, { value }) =>
      $.evolve({
        form: GroupForm.change($.model.form, "baseCurrency", value),
      }),
    Cancelled: ($) =>
      $.model.form.values.name.trim() === ""
        ? $.emit(CreateGroupEvents.Cancelled())
        : $.evolve({ confirmingDiscard: true }),
    KeptEditing: ($) => $.evolve({ confirmingDiscard: false }),
    Discarded: ($) => $.emit(CreateGroupEvents.Cancelled()),
    Submitted: ($) => {
      const submittedForm = GroupForm.submit($.model.form);
      const validated = GroupForm.validate(submittedForm);
      if (Option.isNone(validated.value)) {
        return $.evolve({ form: submittedForm });
      }
      return $.evolve({ form: submittedForm, error: null }).run(
        CreateGroup.make({
          name: validated.value.value.name.trim(),
          baseCurrency: validated.value.value.baseCurrency,
        }).pipe(
          Command.match({
            onSuccess: (res) => CreateGroupMessage.Created(res),
            onFailure: (error) => CreateGroupMessage.Failed({ error }),
          }),
        ),
      );
    },
    Created: ($, { workspace, groupId }) =>
      $.evolve({ error: null })
        .run(WorkspaceAtom.set(workspace))
        .emit(CreateGroupEvents.Created({ groupId })),
    Failed: ($, { error }) =>
      error._tag === "Unauthenticated"
        ? $.evolve({ error: null }).run(SessionErrorAtom.set(error.message))
        : $.evolve({ error: error.message }).run(toastError(error.message)),
  },
  view: (h, model) => {
    const validated = GroupForm.validate(model.form);
    const nameField = validated.fields.name;
    const nameError = nameField._tag === "Invalid" ? nameField.errors[0] : null;
    const busy = h.isRunning(CreateGroup);

    return ModalDialog(h, {
      title: messages.groups.newTitle,
      onClose: CreateGroupMessage.Cancelled(),
      discard: {
        open: model.confirmingDiscard,
        title: messages.discard.group,
        onKeep: CreateGroupMessage.KeptEditing(),
        onDiscard: CreateGroupMessage.Discarded(),
      },
      children: (dialog) =>
        FormSurface(h, {
          onSubmit: CreateGroupMessage.Submitted(),
          children: [
            Alert(h, { tone: "danger", message: model.error, className: "mb-4" }),
            Stack(h, {
              gap: "sm-md",
              children: [
                TextField(h, {
                  key: "name",
                  label: messages.groups.name,
                  value: model.form.values.name,
                  field: nameField,
                  error: nameError,
                  disabled: busy,
                  type: "text",
                  name: "groupName",
                  placeholder: messages.groups.nameExample,
                  initialFocusDialog: dialog,
                  onInput: (value) => CreateGroupMessage.ChangedName({ value }),
                  onBlur: CreateGroupMessage.BlurredName(),
                }),
                SelectField(h, {
                  key: "baseCurrency",
                  label: messages.groups.baseCurrency,
                  name: "baseCurrency",
                  value: model.form.values.baseCurrency,
                  items: BASE_CURRENCY_OPTIONS,
                  disabled: busy,
                  onPicked: (value) =>
                    CreateGroupMessage.SelectedCurrency({
                      value: parseBaseCurrency(value),
                    }),
                }),
              ],
            }),
            DialogFooter(h, {
              cancelLabel: messages.actions.cancel,
              onCancel: CreateGroupMessage.Cancelled(),
              submitLabel: busy ? messages.groups.creating : messages.groups.create,
              submitDisabled: busy,
            }),
          ],
        }),
    });
  },
});
