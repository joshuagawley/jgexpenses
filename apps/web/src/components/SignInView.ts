import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Field, Form, OTPField } from "@effect/ui-kit";
import { Option, Redacted, Schema } from "effect";
import {
  AlertBanner,
  FIELD_ERROR_CLS,
  FieldInput,
  LABEL_TEXT_CLS,
} from "../design/FormPrimitives.ts";

const EmailStepForm = Validation.make(
  {
    email: {
      required: "Enter your email address.",
      rules: [Validation.Rule.email("Enter a valid email address.")],
    },
  },
  { mode: "onBlur" },
);

const validateOtp = (otp: Redacted.Redacted<string>, showError: boolean): string | null => {
  if (!showError) return null;
  const trimmed = Redacted.value(otp).trim();
  if (trimmed.length === 0) return "Enter the 6-digit code.";
  if (!/^\d{6}$/.test(trimmed)) return "Enter the 6-digit code from your email.";
  return null;
};

const SignInMessage = UiSchema.TaggedEnum({
  ChangedEmail: { value: Schema.String },
  BlurredEmail: {},
  SubmittedEmail: {},
  ChangedOtp: { value: Schema.Redacted(Schema.String) },
  SubmittedOtp: {},
  ClickedResend: {},
  ClickedChangeEmail: {},
});

export const SignInEvents = UiSchema.TaggedEnum({
  SubmittedEmail: { email: Schema.String },
  SubmittedOtp: { email: Schema.String, otp: Schema.String },
  RequestedResend: { email: Schema.String },
  ChangedEmail: {},
});

type SignInMsg = typeof SignInMessage.Type;

const SIGN_IN_SUBMIT_CLS =
  "w-full rounded-md bg-action-primary px-4 py-2.5 text-body font-semibold text-text-inverse transition-colors hover:bg-action-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-50";

const renderEmailStepForm = (
  h: Html.H<SignInMsg>,
  email: string,
  emailField: Validation.Field<unknown>,
  emailError: string | null,
  busy: boolean,
) =>
  Form(h, {
    onEmit: { Submitted: () => SignInMessage.SubmittedEmail() },
    view: (form) =>
      form.root(h.form.class("space-y-4")).children(
        FieldInput(h, {
          key: "email",
          label: "Email address",
          value: email,
          field: emailField,
          error: emailError,
          attrs: {
            type: "email",
            name: "email",
            autocomplete: "email",
            placeholder: "you@example.com",
          },
          onInput: (value) => SignInMessage.ChangedEmail({ value }),
          onBlur: SignInMessage.BlurredEmail(),
        }),
        h.button
          .attr("type", "submit")
          .disabled(busy)
          .class(SIGN_IN_SUBMIT_CLS)
          .children(busy ? "Sending code…" : "Send sign-in code"),
      ),
  });

const renderOtpStepForm = (
  h: Html.H<SignInMsg>,
  otp: Redacted.Redacted<string>,
  otpError: string | null,
  busy: boolean,
) =>
  Form(h, {
    onEmit: { Submitted: () => SignInMessage.SubmittedOtp() },
    view: (form) =>
      form.root(h.form.class("space-y-4")).children(
        Field(h, {
          key: "otp",
          props: {
            invalid: otpError !== null ? true : undefined,
            filled: Redacted.value(otp).length > 0,
          },
          view: (field) =>
            field.root(h.div.class("space-y-1.5")).children(
              field.legend(h.span.class(LABEL_TEXT_CLS)).children("Verification code"),
              OTPField(h, {
                props: {
                  value: otp,
                  length: 6,
                  name: "otp",
                  validationType: "numeric",
                  disabled: field.disabled || busy,
                },
                onEmit: {
                  Updated: ({ value }) => SignInMessage.ChangedOtp({ value }),
                  Completed: () => undefined,
                  Rejected: () => undefined,
                },
                view: (otpField) =>
                  otpField.root(field.group(h.div.class("grid grid-cols-6 gap-2"))).children(
                    ...Array.from({ length: otpField.length }, (_, index) =>
                      otpField.input({
                        element: field.member(
                          h.input.class(
                            "h-11 w-full rounded-md border bg-surface-input text-center text-body font-semibold text-text-primary tabular-nums focus-visible:outline-2 focus-visible:outline-focus-ring",
                            otpError !== null
                              ? "border-sync-error"
                              : "border-action-secondary-border",
                          ),
                        ),
                        index,
                      }),
                    ),
                  ),
              }),
              field.error(h.span.class(FIELD_ERROR_CLS))?.children(otpError),
            ),
        }),
        h.button
          .attr("type", "submit")
          .disabled(busy)
          .class(SIGN_IN_SUBMIT_CLS)
          .children(busy ? "Signing in…" : "Verify and sign in"),
        h.div
          .class("flex items-center justify-between gap-3 text-small")
          .children(
            h.button
              .attr("type", "button")
              .disabled(busy)
              .class("font-medium text-text-link hover:underline disabled:opacity-50")
              .on("click", SignInMessage.ClickedResend())
              .children("Resend code"),
            h.button
              .attr("type", "button")
              .disabled(busy)
              .class("font-medium text-text-secondary hover:text-text-primary disabled:opacity-50")
              .on("click", SignInMessage.ClickedChangeEmail())
              .children("Use a different email"),
          ),
      ),
  });

const renderSignInBody = (
  h: Html.H<SignInMsg>,
  opts: {
    readonly neonAuthEnabled: boolean;
    readonly pendingEmail: string | null;
    readonly email: string;
    readonly emailField: Validation.Field<unknown>;
    readonly otp: Redacted.Redacted<string>;
    readonly emailError: string | null;
    readonly otpError: string | null;
    readonly busy: boolean;
  },
) => {
  if (!opts.neonAuthEnabled) {
    return h.p
      .class("text-body text-text-secondary")
      .children("Email sign-in is not configured on this server.");
  }
  if (opts.pendingEmail === null) {
    return renderEmailStepForm(h, opts.email, opts.emailField, opts.emailError, opts.busy);
  }
  return renderOtpStepForm(h, opts.otp, opts.otpError, opts.busy);
};

export const SignInView = Html.component({
  name: "SignInView",
  props: Schema.Struct({
    neonAuthEnabled: Schema.Boolean,
    pendingEmail: Schema.NullOr(Schema.String),
    inviteCode: Schema.NullOr(Schema.String),
    busy: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    emailForm: EmailStepForm.State,
    otp: Schema.Redacted(Schema.String),
    otpSubmitted: Schema.Boolean,
  }),
  message: SignInMessage,
  events: SignInEvents,
}).make({
  init: () => ({
    emailForm: EmailStepForm.init({ email: "" }),
    otp: Redacted.make(""),
    otpSubmitted: false,
  }),
  update: {
    ChangedEmail: ($, { value }) =>
      $.evolve({ emailForm: EmailStepForm.change($.model.emailForm, "email", value) }),
    BlurredEmail: ($) => $.evolve({ emailForm: EmailStepForm.blur($.model.emailForm, "email") }),
    SubmittedEmail: ($) => {
      const submitted = EmailStepForm.submit($.model.emailForm);
      const validated = EmailStepForm.validate(submitted);
      if (Option.isNone(validated.value)) {
        return $.evolve({ emailForm: submitted });
      }
      return $.evolve({
        emailForm: submitted,
        otp: Redacted.make(""),
        otpSubmitted: false,
      }).emit(SignInEvents.SubmittedEmail({ email: validated.value.value.email.trim() }));
    },
    ChangedOtp: ($, { value }) =>
      $.evolve({
        otp: Redacted.make(Redacted.value(value).replace(/\D/g, "").slice(0, 6)),
      }),
    SubmittedOtp: ($) => {
      const otp = Redacted.value($.model.otp).trim();
      const email = $.props.pendingEmail ?? "";
      if (!/^\d{6}$/.test(otp) || !email) {
        return $.evolve({ otpSubmitted: true });
      }
      return $.evolve({ otpSubmitted: true }).emit(SignInEvents.SubmittedOtp({ email, otp }));
    },
    ClickedResend: ($) => {
      const email = $.props.pendingEmail;
      if (!email) return $;
      return $.emit(SignInEvents.RequestedResend({ email }));
    },
    ClickedChangeEmail: ($) =>
      $.evolve({ otp: Redacted.make(""), otpSubmitted: false }).emit(SignInEvents.ChangedEmail()),
  },
  view: (h, model) => {
    const emailField = EmailStepForm.validate(model.emailForm).fields.email;
    const emailError = emailField._tag === "Invalid" ? emailField.errors[0] : null;
    const otpError = validateOtp(model.otp, model.otpSubmitted);
    const pendingEmail = h.props.pendingEmail;

    return h.div.class("grid min-h-screen place-items-center bg-surface-canvas px-4").children(
      h.div
        .class(
          "w-full max-w-[380px] space-y-5 rounded-lg border border-surface-border bg-surface-card p-6 shadow-sm",
        )
        .children(
          h.div.children(
            h.h1
              .class("text-title font-bold tracking-tight text-text-primary")
              .children("JGExpenses"),
            h.p
              .class("mt-1 text-body text-text-secondary")
              .children(
                pendingEmail !== null
                  ? `Enter the 6-digit code sent to ${pendingEmail}.`
                  : "Sign in to sync your shared group expenses and balances.",
              ),
          ),

          AlertBanner(h, h.props.error),

          h.props.inviteCode !== null &&
            h.div
              .class(
                "rounded-md border border-surface-border bg-surface-subtle px-3 py-2 text-small text-text-secondary",
              )
              .children(`Group invite code: ${h.props.inviteCode}`),

          renderSignInBody(h, {
            neonAuthEnabled: h.props.neonAuthEnabled,
            pendingEmail,
            email: model.emailForm.values.email,
            emailField,
            otp: model.otp,
            emailError,
            otpError,
            busy: h.props.busy,
          }),
        ),
    );
  },
});
