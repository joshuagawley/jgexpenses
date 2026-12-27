import { Command, UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
import { CreateGroupInvite, toastError } from "#/commands/WorkspaceCommands.ts";
import { CommandFailedFields } from "#/components/dialogHelpers.ts";
import { messages } from "#/i18n/index.ts";
import { SessionErrorAtom, WorkspaceAtom } from "#/state/appAtoms.ts";
import { GroupInviteInfo } from "#/state/ledgerSelectors.ts";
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
} from "#/ui/index.ts";

const EmailForm = Validation.make(
  {
    email: {
      required: messages.invite.emailRequired,
      rules: [Validation.Rule.email(messages.errors.invalidEmail)],
    },
  },
  { mode: "onBlur" },
);

const InviteMessage = UiSchema.TaggedEnum({
  ChangedEmail: { value: Schema.String },
  BlurredEmail: {},
  SubmittedEmail: {},
  ClickedGenerateInvite: {},
  CreatedInvite: { invite: GroupInviteInfo },
  Failed: CommandFailedFields,
  ClickedCopyLink: { url: Schema.String },
  ClickedClose: {},
});

export const InviteMembersEvents = UiSchema.TaggedEnum({
  /** The parent adds them, as a save issued here would end with the dialog. */
  RequestedAddMember: { email: Schema.String },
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
        label: messages.invite.share,
        value: joinUrl,
        copied,
        copyLabel: messages.invite.copyLink,
        onCopy: InviteMessage.ClickedCopyLink({ url: joinUrl }),
        description: messages.invite.hint,
      })
    : Stack(h, {
        gap: "sm",
        children: [
          h.div.class(LABEL_TEXT_CLS).children(messages.invite.share),
          Button(h, {
            variant: "secondary",
            fullWidth: true,
            disabled: busy,
            onPress: InviteMessage.ClickedGenerateInvite(),
            children: busy ? messages.invite.generating : messages.invite.generate,
          }),
          Text(h, {
            as: "p",
            variant: "small",
            tone: "secondary",
            children: messages.invite.hint,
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
      label: messages.invite.addByEmail,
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
        children: messages.actions.add,
      }),
    }),
  });

export const InviteMembersDialog = Html.component({
  name: "InviteMembersDialog",
  props: Schema.Struct({
    groupId: Schema.String,
    adding: Schema.Boolean,
    addError: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    form: EmailForm.State,
    inviteCode: Schema.NullOr(Schema.String),
    copied: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  message: InviteMessage,
  events: InviteMembersEvents,
  reads: { workspace: WorkspaceAtom },
}).make({
  init: () => ({
    form: EmailForm.init({ email: "" }),
    inviteCode: null,
    copied: false,
    error: null,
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
      return $.evolve({ form: EmailForm.init({ email: "" }), error: null }).emit(
        InviteMembersEvents.RequestedAddMember({ email }),
      );
    },
    ClickedGenerateInvite: ($) =>
      $.evolve({ copied: false, error: null }).run(
        CreateGroupInvite.make({ groupId: $.props.groupId }).pipe(
          Command.match({
            onSuccess: (invite) => InviteMessage.CreatedInvite({ invite }),
            onFailure: (error) => InviteMessage.Failed({ error }),
          }),
        ),
      ),
    CreatedInvite: ($, { invite }) => $.evolve({ inviteCode: invite.code, error: null }),
    Failed: ($, { error }) =>
      error._tag === "Unauthenticated"
        ? $.evolve({ error: null }).run(SessionErrorAtom.set(error.message))
        : $.evolve({ error: error.message }).run(toastError(error.message)),
    ClickedCopyLink: ($, { url }) => {
      if (typeof globalThis.window !== "undefined") {
        void globalThis.navigator?.clipboard?.writeText(url);
      }
      return $.evolve({ copied: true });
    },
    ClickedClose: ($) => $.emit(InviteMembersEvents.Closed()),
  },
  view: (h, model) => {
    const group = h.reads.workspace.groups.find((g) => g.groupId === h.props.groupId);
    if (!group) return h.span.attr("hidden", "");
    const busy = h.isRunning(CreateGroupInvite) || h.props.adding;
    const validated = EmailForm.validate(model.form);
    const emailField = validated.fields.email;
    const emailError = emailField._tag === "Invalid" ? emailField.errors[0] : null;
    const joinUrl = model.inviteCode ? shareableJoinUrl(model.inviteCode) : null;

    return ModalDialog(h, {
      size: "md",
      title: messages.invite.title(group.name),
      closeLabel: messages.actions.done,
      onClose: InviteMessage.ClickedClose(),
      children: () => [
        Alert(h, { tone: "danger", message: model.error ?? h.props.addError, className: "mb-4" }),
        Stack(h, {
          gap: "lg",
          children: [
            renderShareInviteSection(h, joinUrl, model.copied, busy),
            Divider(h),
            renderAddByEmailForm(h, model.form.values.email, emailField, emailError, busy),
          ],
        }),
      ],
    });
  },
});
