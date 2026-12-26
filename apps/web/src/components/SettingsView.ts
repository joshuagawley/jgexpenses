import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Field, fieldValidationProps } from "@effect/ui-kit";
import { Option, Schema } from "effect";
import {
  GroupLedgerMessage,
  type GroupLedgerMsg,
  type ThemePreference,
} from "#/commands/messages.ts";
import type { AuthState, UserProfile } from "#/state/session.ts";
import {
  Button,
  FIELD_ERROR_CLS,
  FormSurface,
  INPUT_BASE_CLS,
  Inline,
  NativeSelect,
  SegmentedControl,
  SettingRow,
} from "#/ui/index.ts";

export interface SettingsViewProps {
  readonly theme: ThemePreference;
  readonly shortcuts?: boolean | undefined;
  readonly currentUser: UserProfile;
  readonly auth: AuthState;
  readonly savingName?: boolean | undefined;
  readonly exporting?: boolean | undefined;
  readonly deletingAccount?: boolean | undefined;
  readonly hasUnsettledBalances?: boolean | undefined;
  readonly hasPendingChanges?: boolean | undefined;
}

const DisplayNameValidation = Validation.make(
  {
    displayName: {
      required: "Enter a display name.",
      rules: [
        [(v) => v.trim().length > 0, "Enter a display name."],
        [(v) => v.trim().length <= 80, "Display name must be 80 characters or fewer."],
      ],
    },
  },
  { mode: "onBlur" },
);

const DisplayNameFormMessage = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  BlurredName: {},
  Submitted: {},
});

export const DisplayNameFormEvents = UiSchema.TaggedEnum({
  Submitted: { displayName: Schema.String },
});

export const DisplayNameForm = Html.component({
  name: "DisplayNameForm",
  props: Schema.Struct({
    initialName: Schema.String,
    busy: Schema.Boolean,
  }),
  model: Schema.Struct({
    form: DisplayNameValidation.State,
  }),
  message: DisplayNameFormMessage,
  events: DisplayNameFormEvents,
}).make({
  init: ({ props }) => ({
    form: DisplayNameValidation.init({ displayName: props.initialName }),
  }),
  update: {
    ChangedName: ($, { value }) =>
      $.evolve({ form: DisplayNameValidation.change($.model.form, "displayName", value) }),
    BlurredName: ($) => $.evolve({ form: DisplayNameValidation.blur($.model.form, "displayName") }),
    Submitted: ($) => {
      if ($.props.busy) return $;
      const submitted = DisplayNameValidation.submit($.model.form);
      const validated = DisplayNameValidation.validate(submitted);
      if (Option.isNone(validated.value)) {
        return $.evolve({ form: submitted });
      }
      const nextName = validated.value.value.displayName.trim();
      if (nextName === $.props.initialName) {
        return $.evolve({ form: submitted });
      }
      return $.evolve({ form: submitted }).emit(
        DisplayNameFormEvents.Submitted({ displayName: nextName }),
      );
    },
  },
  view: (h, model) => {
    const validated = DisplayNameValidation.validate(model.form);
    const nameField = validated.fields.displayName;
    const nameError = nameField._tag === "Invalid" ? nameField.errors[0] : null;
    const unchanged = model.form.values.displayName.trim() === h.props.initialName;
    const busy = h.props.busy;

    return FormSurface(h, {
      onSubmit: DisplayNameFormMessage.Submitted(),
      className: "w-full sm:w-72",
      children: Field(h, {
        key: "displayName",
        props: { ...fieldValidationProps(nameField), disabled: busy },
        view: (field) =>
          field.root(h.div.class("space-y-1")).children(
            field.label(h.label.class("sr-only")).children("Display name"),
            h.div.class("flex gap-2").children(
              field
                .control(h.input)
                .attrs({
                  type: "text",
                  name: "displayName",
                  placeholder: "Your name",
                  "aria-label": "Display name",
                })
                .class(
                  "min-w-0 flex-1",
                  INPUT_BASE_CLS,
                  nameError ? "border-sync-error" : "border-surface-input-border",
                )
                .value(model.form.values.displayName)
                .on("input", ({ value }) => DisplayNameFormMessage.ChangedName({ value }))
                .on("blur", DisplayNameFormMessage.BlurredName()),
              Button(h, {
                type: "submit",
                variant: "secondary",
                size: "sm",
                disabled: busy || unchanged,
                className: "min-h-[36px] shrink-0 px-3",
                children: busy ? "Saving…" : "Save",
              }),
            ),
            field.error(h.span.class(FIELD_ERROR_CLS))?.children(nameError ?? false),
          ),
      }),
    });
  },
});

const THEME_OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

const SHORTCUT_OPTIONS = [
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
] as const;

const renderAccountAction = (h: Html.H<GroupLedgerMsg>, auth: AuthState) => {
  if (!auth.oidcEnabled) return false;
  if (auth.mode === "oidc") {
    return Button(h, {
      variant: "secondary",
      size: "sm",
      className: "min-h-[36px] px-3",
      onPress: GroupLedgerMessage.ClickedSignOut(),
      children: "Sign out",
    });
  }
  return Button(h, {
    variant: "primary",
    size: "sm",
    className: "min-h-[36px] px-3",
    onPress: GroupLedgerMessage.ClickedSignIn(),
    children: "Sign in",
  });
};

const renderPreferences = (h: Html.H<GroupLedgerMsg>, props: SettingsViewProps) => [
  SettingRow(h, {
    title: "Appearance",
    description: "Choose light, dark, or match your system setting.",
    control: SegmentedControl(h, {
      ariaLabel: "Appearance theme",
      options: THEME_OPTIONS,
      value: props.theme,
      onSelect: (theme) => GroupLedgerMessage.SelectedTheme({ theme }),
    }),
  }),

  SettingRow(h, {
    title: "Keyboard shortcut",
    description: "Press N to add an expense.",
    control: SegmentedControl(h, {
      ariaLabel: "Keyboard shortcut",
      options: SHORTCUT_OPTIONS,
      value: props.shortcuts === false ? "off" : "on",
      onSelect: (choice) => GroupLedgerMessage.ToggledShortcuts({ enabled: choice === "on" }),
    }),
  }),
];

export const SettingsView = (h: Html.H<GroupLedgerMsg>, props: SettingsViewProps) =>
  h.div.class("divide-y divide-surface-hairline").children(
    ...renderPreferences(h, props),

    SettingRow(h, {
      title: "Account",
      description:
        props.auth.mode === "unauthenticated"
          ? "Not signed in"
          : `${props.currentUser.displayName} · ${props.currentUser.email}`,
      control: Inline(h, {
        wrap: true,
        children: renderAccountAction(h, props.auth),
      }),
    }),

    props.auth.mode !== "unauthenticated" &&
      SettingRow(h, {
        title: "Display name",
        description: "Shown to other members in your shared groups.",
        control: DisplayNameForm(h, {
          key: `${props.currentUser.userId}:${props.currentUser.displayName}`,
          props: {
            initialName: props.currentUser.displayName,
            busy: props.savingName ?? false,
          },
          onEmit: {
            Submitted: ({ displayName }) =>
              GroupLedgerMessage.SubmittedDisplayName({ displayName }),
          },
        }),
      }),

    props.auth.allowDevAuth &&
      props.auth.devUsers.length > 0 &&
      SettingRow(h, {
        title: "Dev persona",
        description: "Switch active local user to test invites and multi-member sync.",
        control: NativeSelect(h, {
          ariaLabel: "Dev persona",
          value: props.currentUser.userId,
          options: props.auth.devUsers.map((u) => ({
            value: u.userId,
            label: u.displayName,
          })),
          onChange: (userId) => GroupLedgerMessage.SelectedDevUser({ userId }),
        }),
      }),

    props.auth.mode !== "unauthenticated" &&
      SettingRow(h, {
        title: "Export data",
        description: "Download your profile, shared group ledgers, and bank inbox as JSON.",
        control: Button(h, {
          variant: "secondary",
          size: "sm",
          disabled: props.exporting ?? false,
          className: "min-h-[36px] shrink-0 px-3",
          onPress: GroupLedgerMessage.ClickedExportAccount(),
          children: props.exporting ? "Exporting…" : "Download JSON",
        }),
      }),

    props.auth.mode !== "unauthenticated" &&
      SettingRow(h, {
        title: "Delete account",
        description:
          props.hasUnsettledBalances || props.hasPendingChanges
            ? "Settle all group balances and sync pending changes before deleting your account."
            : "Permanently delete your account and private bank data. Shared expenses stay in their groups, with your name removed.",
        control: Button(h, {
          variant: "danger",
          size: "sm",
          disabled:
            (props.hasUnsettledBalances ?? false) ||
            (props.hasPendingChanges ?? false) ||
            (props.deletingAccount ?? false),
          className: "min-h-[36px] shrink-0 px-3",
          onPress: GroupLedgerMessage.RequestedDeleteAccount(),
          children: props.deletingAccount ? "Deleting…" : "Delete account",
        }),
      }),
  );
