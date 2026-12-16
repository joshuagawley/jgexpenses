import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Field, Form, fieldValidationProps } from "@effect/ui-kit";
import { Option, Schema } from "effect";
import {
  AlertBanner,
  FIELD_ERROR_CLS,
  INPUT_BASE_CLS,
  LABEL_TEXT_CLS,
  ModalDialog,
  SECONDARY_BTN_CLS,
} from "../design/FormPrimitives.ts";
import { GroupSnapshot } from "../services/ExpenseSync.ts";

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
  h.div.class("space-y-2").children(
    h.div.class("text-small font-semibold text-text-secondary").children("Share invite link"),
    joinUrl !== null
      ? h.div.class("flex gap-2").children(
          h.input
            .attrs({ type: "text", readonly: "" })
            .value(joinUrl)
            .class(
              "min-w-0 flex-1 rounded-md border border-action-secondary-border bg-surface-subtle px-3 py-2 text-small text-text-primary tabular-nums focus-visible:outline-2 focus-visible:outline-focus-ring",
            ),
          h.button
            .attr("type", "button")
            .class(
              "shrink-0 rounded-md bg-action-primary px-3 py-2 text-small font-semibold text-text-inverse hover:bg-action-primary-hover",
            )
            .on("click", InviteMessage.ClickedCopyLink({ url: joinUrl }))
            .children(copied ? "Copied" : "Copy link"),
        )
      : h.button
          .attr("type", "button")
          .disabled(busy)
          .class("w-full disabled:opacity-50", SECONDARY_BTN_CLS)
          .on("click", InviteMessage.ClickedGenerateInvite())
          .children(busy ? "Generating…" : "Generate invite link"),
    h.p
      .class("text-small text-text-secondary")
      .children("Anyone signed in with this link can join the group for 7 days."),
  );

const renderAddByEmailForm = (
  h: Html.H<InviteMsg>,
  emailValue: string,
  emailField: Validation.Field<unknown>,
  emailError: string | null,
  busy: boolean,
) =>
  Form(h, {
    onEmit: { Submitted: () => InviteMessage.SubmittedEmail() },
    view: (form) =>
      form.root(h.form).children(
        Field(h, {
          key: "email",
          props: fieldValidationProps(emailField),
          view: (field) =>
            field.root(h.div.class("space-y-2")).children(
              field.label(h.label.class("block", LABEL_TEXT_CLS)).children("Add by email"),
              h.div.class("flex gap-2").children(
                field
                  .control(h.input)
                  .attrs({
                    type: "email",
                    name: "email",
                    placeholder: "friend@example.com",
                  })
                  .class(
                    "min-w-0 flex-1",
                    INPUT_BASE_CLS,
                    emailError !== null ? "border-sync-error" : "border-action-secondary-border",
                  )
                  .value(emailValue)
                  .on("input", ({ value }) => InviteMessage.ChangedEmail({ value }))
                  .on("blur", InviteMessage.BlurredEmail()),
                h.button
                  .attr("type", "submit")
                  .disabled(busy)
                  .class("shrink-0 disabled:opacity-50", SECONDARY_BTN_CLS)
                  .children("Add"),
              ),
              field.error(h.span.class(FIELD_ERROR_CLS))?.children(emailError),
            ),
        }),
      ),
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
      onClose: InviteMessage.ClickedClose(),
      maxWidthClass: "max-w-[440px]",
      children: (dialog) => [
        h.div
          .class("mb-4 flex items-center justify-between gap-3")
          .children(
            dialog
              .title(h.h3.class("text-body font-bold text-text-primary"))
              .children(`Invite to ${h.props.group.name}`),
            dialog
              .close(
                h.button
                  .attr("type", "button")
                  .class("text-small font-semibold text-text-link hover:underline"),
              )
              .children("Done"),
          ),

        AlertBanner(h, h.props.error, "mb-4"),

        h.div
          .class("space-y-5")
          .children(
            renderShareInviteSection(h, joinUrl, model.copied, h.props.busy),
            h.div.class("h-px bg-surface-hairline"),
            renderAddByEmailForm(h, model.form.values.email, emailField, emailError, h.props.busy),
          ),
      ],
    });
  },
});
