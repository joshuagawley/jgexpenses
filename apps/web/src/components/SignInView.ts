import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";

const EmailStepForm = Validation.make(
  {
    email: {
      required: "Enter your email address.",
      rules: [Validation.Rule.email("Enter a valid email address.")],
    },
  },
  { mode: "onBlur" },
);

const OtpStepForm = Validation.make(
  {
    otp: {
      required: "Enter the 6-digit code.",
      rules: [[(v) => /^\d{6}$/.test(v.trim()), "Enter the 6-digit code from your email."]],
    },
  },
  { mode: "onBlur" },
);

const SignInMessage = UiSchema.TaggedEnum({
  ChangedEmail: { value: Schema.String },
  BlurredEmail: {},
  SubmittedEmail: {},
  ChangedOtp: { value: Schema.String },
  BlurredOtp: {},
  SubmittedOtp: {},
  ClickedResend: {},
  ClickedChangeEmail: {},
  ClickedOidcSignIn: {},
});

export const SignInEvents = UiSchema.TaggedEnum({
  SubmittedEmail: { email: Schema.String },
  SubmittedOtp: { email: Schema.String, otp: Schema.String },
  RequestedResend: { email: Schema.String },
  ChangedEmail: {},
  RequestedOidcSignIn: {},
});

export const SignInView = Html.component({
  name: "SignInView",
  props: Schema.Struct({
    neonAuthEnabled: Schema.Boolean,
    oidcEnabled: Schema.Boolean,
    pendingEmail: Schema.NullOr(Schema.String),
    inviteCode: Schema.NullOr(Schema.String),
    busy: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    emailForm: EmailStepForm.State,
    otpForm: OtpStepForm.State,
  }),
  message: SignInMessage,
  events: SignInEvents,
}).make({
  init: () => ({
    emailForm: EmailStepForm.init({ email: "" }),
    otpForm: OtpStepForm.init({ otp: "" }),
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
      return $.evolve({ emailForm: submitted, otpForm: OtpStepForm.init({ otp: "" }) }).emit(
        SignInEvents.SubmittedEmail({ email: validated.value.value.email.trim() }),
      );
    },
    ChangedOtp: ($, { value }) =>
      $.evolve({
        otpForm: OtpStepForm.change($.model.otpForm, "otp", value.replace(/\D/g, "").slice(0, 6)),
      }),
    BlurredOtp: ($) => $.evolve({ otpForm: OtpStepForm.blur($.model.otpForm, "otp") }),
    SubmittedOtp: ($) => {
      const submitted = OtpStepForm.submit($.model.otpForm);
      const validated = OtpStepForm.validate(submitted);
      const email = $.props.pendingEmail ?? "";
      if (Option.isNone(validated.value) || !email) {
        return $.evolve({ otpForm: submitted });
      }
      return $.evolve({ otpForm: submitted }).emit(
        SignInEvents.SubmittedOtp({
          email,
          otp: validated.value.value.otp.trim(),
        }),
      );
    },
    ClickedResend: ($) => {
      const email = $.props.pendingEmail;
      if (!email) return $;
      return $.emit(SignInEvents.RequestedResend({ email }));
    },
    ClickedChangeEmail: ($) =>
      $.evolve({ otpForm: OtpStepForm.init({ otp: "" }) }).emit(SignInEvents.ChangedEmail()),
    ClickedOidcSignIn: ($) => $.emit(SignInEvents.RequestedOidcSignIn()),
  },
  view: (h, model) => {
    const emailField = EmailStepForm.validate(model.emailForm).fields.email;
    const emailError = emailField._tag === "Invalid" ? emailField.errors[0] : null;

    const otpField = OtpStepForm.validate(model.otpForm).fields.otp;
    const otpError = otpField._tag === "Invalid" ? otpField.errors[0] : null;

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

          h.props.error !== null &&
            h.div
              .attr("role", "alert")
              .class(
                "rounded-md border border-sync-error-border bg-sync-error-bg px-3 py-2 text-small text-sync-error",
              )
              .children(h.props.error),

          h.props.inviteCode !== null &&
            h.div
              .class(
                "rounded-md border border-surface-border bg-surface-subtle px-3 py-2 text-small text-text-secondary",
              )
              .children(`Group invite code: ${h.props.inviteCode}`),

          h.props.neonAuthEnabled
            ? pendingEmail === null
              ? h.form
                  .class("space-y-4")
                  .on("submit", SignInMessage.SubmittedEmail())
                  .children(
                    h.div.class("space-y-1").children(
                      h.label.class("block space-y-1").children(
                        h.span
                          .class("text-small font-semibold text-text-secondary")
                          .children("Email address"),
                        h.input
                          .attrs({
                            type: "email",
                            name: "email",
                            autocomplete: "email",
                            placeholder: "you@example.com",
                            "aria-invalid": emailError !== null ? "true" : "false",
                          })
                          .class(
                            "w-full rounded-md border bg-surface-input px-3 py-2 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring",
                            emailError !== null
                              ? "border-sync-error"
                              : "border-action-secondary-border",
                          )
                          .value(model.emailForm.values.email)
                          .on("input", ({ value }) => SignInMessage.ChangedEmail({ value }))
                          .on("blur", SignInMessage.BlurredEmail()),
                      ),
                      emailError !== null &&
                        h.span
                          .attr("role", "alert")
                          .class("block text-small text-sync-error")
                          .children(emailError),
                    ),
                    h.button
                      .attr("type", "submit")
                      .disabled(h.props.busy)
                      .class(
                        "w-full rounded-md bg-action-primary px-4 py-2.5 text-body font-semibold text-text-inverse transition-colors hover:bg-action-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-50",
                      )
                      .children(h.props.busy ? "Sending code…" : "Send sign-in code"),
                  )
              : h.form
                  .class("space-y-4")
                  .on("submit", SignInMessage.SubmittedOtp())
                  .children(
                    h.div.class("space-y-1").children(
                      h.label.class("block space-y-1").children(
                        h.span
                          .class("text-small font-semibold text-text-secondary")
                          .children("Verification code"),
                        h.input
                          .attrs({
                            type: "text",
                            name: "otp",
                            inputmode: "numeric",
                            autocomplete: "one-time-code",
                            maxlength: "6",
                            placeholder: "123456",
                            "aria-invalid": otpError !== null ? "true" : "false",
                          })
                          .class(
                            "w-full rounded-md border bg-surface-input px-3 py-2 text-body tracking-widest text-text-primary tabular-nums focus-visible:outline-2 focus-visible:outline-focus-ring",
                            otpError !== null
                              ? "border-sync-error"
                              : "border-action-secondary-border",
                          )
                          .value(model.otpForm.values.otp)
                          .on("input", ({ value }) => SignInMessage.ChangedOtp({ value }))
                          .on("blur", SignInMessage.BlurredOtp()),
                      ),
                      otpError !== null &&
                        h.span
                          .attr("role", "alert")
                          .class("block text-small text-sync-error")
                          .children(otpError),
                    ),
                    h.button
                      .attr("type", "submit")
                      .disabled(h.props.busy)
                      .class(
                        "w-full rounded-md bg-action-primary px-4 py-2.5 text-body font-semibold text-text-inverse transition-colors hover:bg-action-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-50",
                      )
                      .children(h.props.busy ? "Signing in…" : "Verify and sign in"),
                    h.div
                      .class("flex items-center justify-between gap-3 text-small")
                      .children(
                        h.button
                          .attr("type", "button")
                          .disabled(h.props.busy)
                          .class("font-medium text-text-link hover:underline disabled:opacity-50")
                          .on("click", SignInMessage.ClickedResend())
                          .children("Resend code"),
                        h.button
                          .attr("type", "button")
                          .disabled(h.props.busy)
                          .class(
                            "font-medium text-text-secondary hover:text-text-primary disabled:opacity-50",
                          )
                          .on("click", SignInMessage.ClickedChangeEmail())
                          .children("Use a different email"),
                      ),
                  )
            : h.button
                .attr("type", "button")
                .disabled(h.props.busy || !h.props.oidcEnabled)
                .class(
                  "w-full rounded-md bg-action-primary px-4 py-2.5 text-body font-semibold text-text-inverse transition-colors hover:bg-action-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-50",
                )
                .on("click", SignInMessage.ClickedOidcSignIn())
                .children("Sign in"),
        ),
    );
  },
});
