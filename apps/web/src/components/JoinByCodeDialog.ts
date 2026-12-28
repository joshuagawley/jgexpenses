import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
import { messages } from "#/i18n/index.ts";
import { parseInviteCode } from "#/services/inviteLink.ts";
import { DialogFooter, FormSurface, ModalDialog, TextField } from "#/ui/index.ts";

const InviteCodeForm = Validation.make(
  {
    input: {
      required: messages.join.codeRequired,
      rules: [[(v) => parseInviteCode(v) !== null, messages.join.codeRequired]],
    },
  },
  { mode: "onBlur" },
);

const JoinByCodeMessage = UiSchema.TaggedEnum({
  ChangedInput: { value: Schema.String },
  BlurredInput: {},
  Submitted: {},
  Cancelled: {},
});

export const JoinByCodeEvents = UiSchema.TaggedEnum({
  Submitted: { code: Schema.String },
  Cancelled: {},
});

export const JoinByCodeDialog = Html.component({
  name: "JoinByCodeDialog",
  props: Schema.Struct({}),
  model: Schema.Struct({
    form: InviteCodeForm.State,
  }),
  message: JoinByCodeMessage,
  events: JoinByCodeEvents,
}).make({
  init: () => ({
    form: InviteCodeForm.init({ input: "" }),
  }),
  update: {
    ChangedInput: ($, { value }) =>
      $.evolve({ form: InviteCodeForm.change($.model.form, "input", value) }),
    BlurredInput: ($) => $.evolve({ form: InviteCodeForm.blur($.model.form, "input") }),
    Cancelled: ($) => $.emit(JoinByCodeEvents.Cancelled()),
    Submitted: ($) => {
      const submittedForm = InviteCodeForm.submit($.model.form);
      const validated = InviteCodeForm.validate(submittedForm);
      if (Option.isNone(validated.value)) {
        return $.evolve({ form: submittedForm });
      }
      const code = parseInviteCode(validated.value.value.input);
      if (code === null) {
        return $.evolve({ form: submittedForm });
      }
      return $.emit(JoinByCodeEvents.Submitted({ code }));
    },
  },
  view: (h, model) => {
    const validated = InviteCodeForm.validate(model.form);
    const inputField = validated.fields.input;
    const inputError = inputField._tag === "Invalid" ? inputField.errors[0] : null;

    return ModalDialog(h, {
      title: messages.join.dialogTitle,
      onClose: JoinByCodeMessage.Cancelled(),
      children: (dialog) =>
        FormSurface(h, {
          onSubmit: JoinByCodeMessage.Submitted(),
          children: [
            TextField(h, {
              key: "inviteCode",
              label: messages.join.codeLabel,
              value: model.form.values.input,
              field: inputField,
              error: inputError,
              type: "text",
              name: "inviteCode",
              placeholder: messages.join.codePlaceholder,
              initialFocusDialog: dialog,
              onInput: (value) => JoinByCodeMessage.ChangedInput({ value }),
              onBlur: JoinByCodeMessage.BlurredInput(),
            }),
            DialogFooter(h, {
              cancelLabel: messages.actions.cancel,
              onCancel: JoinByCodeMessage.Cancelled(),
              submitLabel: messages.join.openInvite,
            }),
          ],
        }),
    });
  },
});
