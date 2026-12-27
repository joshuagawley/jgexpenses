import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Redacted, Schema } from "effect";
import { messages } from "#/i18n/index.ts";
import {
  Alert,
  Button,
  CenteredPage,
  FormSurface,
  Heading,
  Inline,
  OtpInputField,
  Text,
  TextField,
} from "#/ui/index.ts";

const EmailStepForm = Validation.make(
  {
    email: {
      required: messages.signIn.emailRequired,
      rules: [Validation.Rule.email(messages.errors.invalidEmail)],
    },
  },
  { mode: "onBlur" },
);

const validateOtp = (otp: Redacted.Redacted<string>, showError: boolean): string | null => {
  if (!showError) return null;
  const trimmed = Redacted.value(otp).trim();
  if (trimmed.length === 0) return messages.signIn.codeRequired;
  if (!/^\d{6}$/.test(trimmed)) return messages.signIn.codeInvalid;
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

const renderEmailStepForm = (
  h: Html.H<SignInMsg>,
  email: string,
  emailField: Validation.Field<unknown>,
  emailError: string | null,
  busy: boolean,
) =>
  FormSurface(h, {
    onSubmit: SignInMessage.SubmittedEmail(),
    className: "space-y-4",
    children: [
      TextField(h, {
        key: "email",
        label: messages.signIn.email,
        value: email,
        field: emailField,
        error: emailError,
        type: "email",
        name: "email",
        autoComplete: "email",
        placeholder: "you@example.com",
        onInput: (value) => SignInMessage.ChangedEmail({ value }),
        onBlur: SignInMessage.BlurredEmail(),
      }),
      Button(h, {
        type: "submit",
        variant: "primary",
        size: "lg",
        fullWidth: true,
        disabled: busy,
        children: busy ? messages.signIn.sendingCode : messages.signIn.sendCode,
      }),
    ],
  });

const renderOtpStepForm = (
  h: Html.H<SignInMsg>,
  otp: Redacted.Redacted<string>,
  otpError: string | null,
  busy: boolean,
) =>
  FormSurface(h, {
    onSubmit: SignInMessage.SubmittedOtp(),
    className: "space-y-4",
    children: [
      OtpInputField(h, {
        key: "otp",
        label: messages.signIn.code,
        name: "otp",
        value: otp,
        error: otpError,
        disabled: busy,
        onChange: (value) => SignInMessage.ChangedOtp({ value }),
      }),
      Button(h, {
        type: "submit",
        variant: "primary",
        size: "lg",
        fullWidth: true,
        disabled: busy,
        children: busy ? messages.signIn.signingIn : messages.signIn.verify,
      }),
      Inline(h, {
        justify: "between",
        gap: "sm-md",
        children: [
          Button(h, {
            variant: "link",
            size: "sm",
            disabled: busy,
            onPress: SignInMessage.ClickedResend(),
            children: messages.signIn.resendCode,
          }),
          Button(h, {
            variant: "ghost",
            size: "sm",
            disabled: busy,
            className: "px-0 py-0 hover:bg-transparent",
            onPress: SignInMessage.ClickedChangeEmail(),
            children: messages.signIn.changeEmail,
          }),
        ],
      }),
    ],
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
    return Text(h, {
      as: "p",
      tone: "secondary",
      children: messages.errors.emailSignInUnavailable,
    });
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

    return CenteredPage(h, {
      gap: "md",
      children: [
        h.div.children(
          Heading(h, { level: 1, children: "JGExpenses" }),
          Text(h, {
            as: "p",
            tone: "secondary",
            className: "mt-1",
            children:
              pendingEmail !== null
                ? messages.signIn.codeSent(pendingEmail)
                : messages.signIn.intro,
          }),
        ),

        Alert(h, { tone: "danger", message: h.props.error }),

        Alert(h, {
          tone: "neutral",
          message:
            h.props.inviteCode !== null ? messages.signIn.inviteCode(h.props.inviteCode) : null,
        }),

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
      ],
    });
  },
});
