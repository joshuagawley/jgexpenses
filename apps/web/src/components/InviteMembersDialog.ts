import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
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

    return h.dialog
      .modal(true)
      .attr("aria-labelledby", "invite-members-title")
      .class(
        "m-auto w-[calc(100%-2rem)] max-w-[440px] rounded-lg border border-surface-border bg-surface-card p-6 text-text-primary shadow-xl",
      )
      .on("cancel", InviteMessage.ClickedClose())
      .children(
        h.div
          .class("mb-4 flex items-center justify-between gap-3")
          .children(
            h.h3
              .attr("id", "invite-members-title")
              .class("text-body font-bold text-text-primary")
              .children(`Invite to ${h.props.group.name}`),
            h.button
              .attr("type", "button")
              .class("text-small font-semibold text-text-link hover:underline")
              .on("click", InviteMessage.ClickedClose())
              .children("Done"),
          ),

        h.props.error !== null &&
          h.div
            .attr("role", "alert")
            .class(
              "mb-4 rounded-md border border-sync-error-border bg-sync-error-bg px-3 py-2 text-small text-sync-error",
            )
            .children(h.props.error),

        h.div.class("space-y-5").children(
          // Shareable invite link section
          h.div.class("space-y-2").children(
            h.div
              .class("text-small font-semibold text-text-secondary")
              .children("Share invite link"),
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
                    .children(model.copied ? "Copied" : "Copy link"),
                )
              : h.button
                  .attr("type", "button")
                  .disabled(h.props.busy)
                  .class(
                    "w-full rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-2 text-body font-medium text-text-primary hover:bg-surface-canvas disabled:opacity-50",
                  )
                  .on("click", InviteMessage.ClickedGenerateInvite())
                  .children(h.props.busy ? "Generating…" : "Generate invite link"),
            h.p
              .class("text-small text-text-secondary")
              .children("Anyone signed in with this link can join the group for 7 days."),
          ),

          h.div.class("h-px bg-surface-hairline"),

          // Add existing user by email section
          h.form.on("submit", InviteMessage.SubmittedEmail()).children(
            h.div.class("space-y-2").children(
              h.label.class("block space-y-1").children(
                h.span
                  .class("text-small font-semibold text-text-secondary")
                  .children("Add by email"),
                h.div.class("flex gap-2").children(
                  h.input
                    .attrs({
                      type: "email",
                      name: "email",
                      placeholder: "friend@example.com",
                      "aria-invalid": emailError !== null ? "true" : "false",
                    })
                    .class(
                      "min-w-0 flex-1 rounded-md border bg-surface-input px-3 py-2 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring",
                      emailError !== null ? "border-sync-error" : "border-action-secondary-border",
                    )
                    .value(model.form.values.email)
                    .on("input", ({ value }) => InviteMessage.ChangedEmail({ value }))
                    .on("blur", InviteMessage.BlurredEmail()),
                  h.button
                    .attr("type", "submit")
                    .disabled(h.props.busy)
                    .class(
                      "shrink-0 rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-2 text-body font-medium text-text-primary hover:bg-surface-canvas disabled:opacity-50",
                    )
                    .children("Add"),
                ),
              ),
              emailError !== null &&
                h.span
                  .attr("role", "alert")
                  .class("block text-small text-sync-error")
                  .children(emailError),
            ),
          ),
        ),
      );
  },
});
