import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
import { GroupSnapshot } from "../services/ExpenseSync.ts";
import {
  Alert,
  Button,
  CopyableInput,
  Divider,
  FormSurface,
  LABEL_TEXT_CLS,
  ModalDialog,
  Stack,
  Text,
  TextField,
} from "../ui/index.ts";

const EmailForm = Validation.make(
  {
    email: {
      required: "Enter an email address.",
      rules: [Validation.Rule.email("Enter a valid email address.")],
    },
  },
  { mode: "onBlur" },
);

const InviteMessage = UiSchema.TaggedEnum({
  ChangedEmail: { value: Schema.String },
  BlurredEmail: {},
  SubmittedEmail: {},
  ClickedGenerateInvite: {},
  ClickedCopyLink: { url: Schema.String },
  ClickedClose: {},
});

export const InviteMembersEvents = UiSchema.TaggedEnum({
  RequestedInvite: { groupId: Schema.String },
  RequestedAddEmail: { groupId: Schema.String, email: Schema.String },
  Closed: {},
});

const shareableJoinUrl = (code: string): string => {
  if (typeof globalThis.window === "undefined") {
    return `/#/join/${code}`;
  }
  return `${globalThis.window.location.origin}${globalThis.window.location.pathname}#/join/${code}`;
};

type InviteMsg = typeof InviteMessage.Type;

const renderShareInviteSection = (
  h: Html.H<InviteMsg>,
  joinUrl: string | null,
  copied: boolean,
  busy: boolean,
) =>
  joinUrl !== null
    ? CopyableInput(h, {
        label: "Share invite link",
        value: joinUrl,
        copied,
        copyLabel: "Copy link",
        onCopy: InviteMessage.ClickedCopyLink({ url: joinUrl }),
        description: "Anyone signed in with this link can join the group for 7 days.",
      })
    : Stack(h, {
        gap: "sm",
        children: [
          h.div.class(LABEL_TEXT_CLS).children("Share invite link"),
          Button(h, {
            variant: "secondary",
            fullWidth: true,
            disabled: busy,
            onPress: InviteMessage.ClickedGenerateInvite(),
            children: busy ? "Generating…" : "Generate invite link",
          }),
          Text(h, {
            as: "p",
            variant: "small",
            tone: "secondary",
            children: "Anyone signed in with this link can join the group for 7 days.",
          }),
        ],
      });

const renderAddByEmailForm = (
  h: Html.H<InviteMsg>,
  emailValue: string,
  emailField: Validation.Field<unknown>,
  emailError: string | null,
  busy: boolean,
) =>
  FormSurface(h, {
    onSubmit: InviteMessage.SubmittedEmail(),
    children: TextField(h, {
      key: "email",
      label: "Add by email",
      value: emailValue,
      field: emailField,
      error: emailError,
      type: "email",
      name: "email",
      placeholder: "friend@example.com",
      onInput: (value) => InviteMessage.ChangedEmail({ value }),
      onBlur: InviteMessage.BlurredEmail(),
      trailing: Button(h, {
        type: "submit",
        variant: "secondary",
        disabled: busy,
        className: "shrink-0",
        children: "Add",
      }),
    }),
  });

export const InviteMembersDialog = Html.component({
  name: "InviteMembersDialog",
  props: Schema.Struct({
    group: GroupSnapshot,
    inviteCode: Schema.NullOr(Schema.String),
    error: Schema.NullOr(Schema.String),
    busy: Schema.Boolean,
  }),
  model: Schema.Struct({
    form: EmailForm.State,
    copied: Schema.Boolean,
  }),
  message: InviteMessage,
  events: InviteMembersEvents,
}).make({
  init: () => ({
    form: EmailForm.init({ email: "" }),
    copied: false,
  }),
  update: {
    ChangedEmail: ($, { value }) =>
      $.evolve({ form: EmailForm.change($.model.form, "email", value), copied: false }),
    BlurredEmail: ($) => $.evolve({ form: EmailForm.blur($.model.form, "email") }),
    SubmittedEmail: ($) => {
      const submitted = EmailForm.submit($.model.form);
      const validated = EmailForm.validate(submitted);
      if (Option.isNone(validated.value)) {
        return $.evolve({ form: submitted });
      }
      const email = validated.value.value.email.trim();
      return $.evolve({ form: EmailForm.init({ email: "" }) }).emit(
        InviteMembersEvents.RequestedAddEmail({ groupId: $.props.group.groupId, email }),
      );
    },
    ClickedGenerateInvite: ($) =>
      $.evolve({ copied: false }).emit(
        InviteMembersEvents.RequestedInvite({ groupId: $.props.group.groupId }),
      ),
    ClickedCopyLink: ($, { url }) => {
      if (typeof globalThis.window !== "undefined") {
        void globalThis.navigator?.clipboard?.writeText(url);
      }
      return $.evolve({ copied: true });
    },
    ClickedClose: ($) => $.emit(InviteMembersEvents.Closed()),
  },
  view: (h, model) => {
    const validated = EmailForm.validate(model.form);
    const emailField = validated.fields.email;
    const emailError = emailField._tag === "Invalid" ? emailField.errors[0] : null;
    const joinUrl = h.props.inviteCode ? shareableJoinUrl(h.props.inviteCode) : null;

    return ModalDialog(h, {
      size: "md",
      title: `Invite to ${h.props.group.name}`,
      closeLabel: "Done",
      onClose: InviteMessage.ClickedClose(),
      children: () => [
        Alert(h, { tone: "danger", message: h.props.error, className: "mb-4" }),
        Stack(h, {
          gap: "lg",
          children: [
            renderShareInviteSection(h, joinUrl, model.copied, h.props.busy),
            Divider(h),
            renderAddByEmailForm(h, model.form.values.email, emailField, emailError, h.props.busy),
          ],
        }),
      ],
    });
  },
});
