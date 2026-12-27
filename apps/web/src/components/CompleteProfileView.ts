import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
import { messages } from "#/i18n/index.ts";
import {
  Alert,
  Button,
  CenteredPage,
  FormSurface,
  Heading,
  Inline,
  Text,
  TextField,
} from "#/ui/index.ts";

const CompleteProfileForm = Validation.make(
  {
    displayName: {
      required: messages.profile.displayNameRequired,
      rules: [
        [(v) => v.trim().length > 0, messages.profile.displayNameRequired],
        [(v) => v.trim().length <= 80, messages.errors.displayNameTooLong({ max: 80 })],
      ],
    },
  },
  { mode: "onBlur" },
);

const CompleteProfileMessage = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  BlurredName: {},
  Submitted: {},
  ClickedSignOut: {},
});

export const CompleteProfileEvents = UiSchema.TaggedEnum({
  Submitted: { displayName: Schema.String },
  RequestedSignOut: {},
});

export const CompleteProfileView = Html.component({
  name: "CompleteProfileView",
  props: Schema.Struct({
    email: Schema.String,
    busy: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    form: CompleteProfileForm.State,
  }),
  message: CompleteProfileMessage,
  events: CompleteProfileEvents,
}).make({
  init: () => ({
    form: CompleteProfileForm.init({ displayName: "" }),
  }),
  update: {
    ChangedName: ($, { value }) =>
      $.evolve({ form: CompleteProfileForm.change($.model.form, "displayName", value) }),
    BlurredName: ($) => $.evolve({ form: CompleteProfileForm.blur($.model.form, "displayName") }),
    Submitted: ($) => {
      if ($.props.busy) return $;
      const submitted = CompleteProfileForm.submit($.model.form);
      const validated = CompleteProfileForm.validate(submitted);
      if (Option.isNone(validated.value)) {
        return $.evolve({ form: submitted });
      }
      return $.evolve({ form: submitted }).emit(
        CompleteProfileEvents.Submitted({
          displayName: validated.value.value.displayName.trim(),
        }),
      );
    },
    ClickedSignOut: ($) => $.emit(CompleteProfileEvents.RequestedSignOut()),
  },
  view: (h, model) => {
    const nameField = CompleteProfileForm.validate(model.form).fields.displayName;
    const nameError = nameField._tag === "Invalid" ? nameField.errors[0] : null;
    const busy = h.props.busy;

    return CenteredPage(h, {
      gap: "md",
      children: [
        h.div.children(
          Heading(h, { level: 1, children: messages.profile.title }),
          Text(h, {
            as: "p",
            tone: "secondary",
            className: "mt-1",
            children:
              h.props.email.length > 0
                ? messages.profile.introFor(h.props.email)
                : messages.profile.intro,
          }),
        ),

        Alert(h, { tone: "danger", message: h.props.error }),

        FormSurface(h, {
          onSubmit: CompleteProfileMessage.Submitted(),
          className: "space-y-4",
          children: [
            TextField(h, {
              key: "displayName",
              label: messages.profile.displayName,
              value: model.form.values.displayName,
              field: nameField,
              error: nameError,
              type: "text",
              name: "displayName",
              autoComplete: "name",
              placeholder: messages.profile.displayNameExample,
              disabled: busy,
              onInput: (value) => CompleteProfileMessage.ChangedName({ value }),
              onBlur: CompleteProfileMessage.BlurredName(),
            }),
            Button(h, {
              type: "submit",
              variant: "primary",
              size: "lg",
              fullWidth: true,
              disabled: busy,
              children: busy ? messages.actions.saving : messages.actions.continue,
            }),
            Inline(h, {
              justify: "end",
              children: Button(h, {
                variant: "ghost",
                size: "sm",
                disabled: busy,
                className: "px-0 py-0 hover:bg-transparent",
                onPress: CompleteProfileMessage.ClickedSignOut(),
                children: messages.actions.signOut,
              }),
            }),
          ],
        }),
      ],
    });
  },
});
