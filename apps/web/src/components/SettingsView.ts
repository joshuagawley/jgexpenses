import { Command, UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Field, fieldValidationProps } from "@effect/ui-kit";
import { Option, Schema } from "effect";
import {
  DeleteAccount,
  ExportAccountData,
  PersistShortcuts,
  PersistTheme,
  SignOut,
  SwitchDevUser,
  toastError,
  toastSuccess,
  UpdateDisplayName,
} from "#/commands/WorkspaceCommands.ts";
import { CommandFailedFields } from "#/components/dialogHelpers.ts";
import { messages } from "#/i18n/index.ts";
import { AppNavigation } from "#/routes.ts";
import {
  SessionErrorAtom,
  ShortcutsAtom,
  ThemeAtom,
  type ThemePreference,
  WorkspaceAtom,
} from "#/state/appAtoms.ts";
import { WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";
import type { AuthState } from "#/state/session.ts";
import {
  Button,
  ConfirmDialog,
  FIELD_ERROR_CLS,
  FormSurface,
  INPUT_BASE_CLS,
  Inline,
  NativeSelect,
  SegmentedControl,
  SettingRow,
} from "#/ui/index.ts";

const DisplayNameValidation = Validation.make(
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
            field.label(h.label.class("sr-only")).children(messages.profile.displayName),
            h.div.class("flex gap-2").children(
              field
                .control(h.input)
                .attrs({
                  type: "text",
                  name: "displayName",
                  placeholder: messages.settings.yourName,
                  "aria-label": messages.profile.displayName,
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
                children: busy ? messages.actions.saving : messages.actions.save,
              }),
            ),
            field.error(h.span.class(FIELD_ERROR_CLS))?.children(nameError ?? false),
          ),
      }),
    });
  },
});

const THEME_OPTIONS = [
  { value: "system", label: messages.settings.system },
  { value: "light", label: messages.settings.light },
  { value: "dark", label: messages.settings.dark },
] as const;

const SHORTCUT_OPTIONS = [
  { value: "on", label: messages.settings.on },
  { value: "off", label: messages.settings.off },
] as const;

const SettingsMessage = UiSchema.TaggedEnum({
  SelectedTheme: { theme: Schema.Literals(["system", "light", "dark"]) },
  ToggledShortcuts: { enabled: Schema.Boolean },
  SubmittedDisplayName: { displayName: Schema.String },
  SelectedDevUser: { userId: Schema.String },
  ClickedSignOut: {},
  ClickedExportAccount: {},
  ExportedAccount: {},
  RequestedDeleteAccount: {},
  CancelledDeleteAccount: {},
  ConfirmedDeleteAccount: {},
  DeletedAccount: { workspace: WorkspaceSnapshot },
  UpdatedWorkspace: { workspace: WorkspaceSnapshot },
  Failed: CommandFailedFields,
});

type SettingsMsg = typeof SettingsMessage.Type;

const renderAccountAction = (h: Html.H<SettingsMsg>, auth: AuthState) => {
  if (!auth.oidcEnabled) return false;
  if (auth.mode === "oidc") {
    return Button(h, {
      variant: "secondary",
      size: "sm",
      className: "min-h-[36px] px-3",
      onPress: SettingsMessage.ClickedSignOut(),
      children: messages.actions.signOut,
    });
  }
  return Button(h, {
    variant: "primary",
    size: "sm",
    className: "min-h-[36px] px-3",
    onPress: SettingsMessage.ClickedSignOut(),
    children: messages.actions.signIn,
  });
};

const runWorkspace = <R, K extends Command.Kind>(
  cmd: Command.Unmatched<
    WorkspaceSnapshot,
    | { readonly _tag: "Unauthenticated"; readonly message: string }
    | { readonly _tag: "Failed"; readonly message: string },
    R,
    K
  >,
) =>
  cmd.pipe(
    Command.match({
      onSuccess: (workspace) => SettingsMessage.UpdatedWorkspace({ workspace }),
      onFailure: (error) => SettingsMessage.Failed({ error }),
    }),
  );

export const SettingsView = Html.component({
  name: "SettingsView",
  props: Schema.Struct({}),
  model: Schema.Struct({
    confirmingDeleteAccount: Schema.Boolean,
  }),
  message: SettingsMessage,
  reads: {
    workspace: WorkspaceAtom,
    theme: ThemeAtom,
    shortcuts: ShortcutsAtom,
  },
}).make({
  init: () => ({ confirmingDeleteAccount: false }),
  update: {
    SelectedTheme: ($, { theme }: { readonly theme: ThemePreference }) =>
      $.run(ThemeAtom.set(theme), PersistTheme.make({ theme }).pipe(Command.asNoop)),
    ToggledShortcuts: ($, { enabled }) =>
      $.run(ShortcutsAtom.set(enabled), PersistShortcuts.make({ enabled }).pipe(Command.asNoop)),
    SubmittedDisplayName: ($, { displayName }) =>
      $.run(runWorkspace(UpdateDisplayName.make({ displayName }))),
    SelectedDevUser: ($, { userId }) => $.run(runWorkspace(SwitchDevUser.make({ userId }))),
    ClickedSignOut: ($) => $.run(runWorkspace(SignOut.make())),
    ClickedExportAccount: ($) =>
      $.run(
        ExportAccountData.make().pipe(
          Command.match({
            onSuccess: () => SettingsMessage.ExportedAccount(),
            onFailure: (error) => SettingsMessage.Failed({ error }),
          }),
        ),
      ),
    ExportedAccount: ($) => $.run(toastSuccess("account-exported", messages.settings.exported)),
    RequestedDeleteAccount: ($) => $.evolve({ confirmingDeleteAccount: true }),
    CancelledDeleteAccount: ($) => $.evolve({ confirmingDeleteAccount: false }),
    ConfirmedDeleteAccount: ($) =>
      $.evolve({ confirmingDeleteAccount: false }).run(
        DeleteAccount.make().pipe(
          Command.match({
            onSuccess: (workspace) => SettingsMessage.DeletedAccount({ workspace }),
            onFailure: (error) => SettingsMessage.Failed({ error }),
          }),
        ),
      ),
    DeletedAccount: ($, { workspace }) =>
      $.run(
        WorkspaceAtom.set(workspace),
        AppNavigation.Home.push().pipe(Command.asNoop),
        toastSuccess("account-deleted", messages.settings.deleted),
      ),
    UpdatedWorkspace: ($, { workspace }) => $.run(WorkspaceAtom.set(workspace)),
    Failed: ($, { error }) =>
      error._tag === "Unauthenticated"
        ? $.run(SessionErrorAtom.set(error.message))
        : $.run(toastError(error.message)),
  },
  view: (h, model) => {
    const workspace = h.reads.workspace;
    const theme = h.reads.theme;
    const shortcuts = h.reads.shortcuts;
    const savingName = h.isRunning(UpdateDisplayName);
    const exporting = h.isRunning(ExportAccountData);
    const deletingAccount = h.isRunning(DeleteAccount);
    const hasUnsettledBalances = workspace.groups.some((g) => g.yourNetMinor !== 0);
    const hasPendingChanges = workspace.totalPendingCount > 0;

    return h.div.class("divide-y divide-surface-hairline").children(
      SettingRow(h, {
        title: messages.settings.appearance,
        description: messages.settings.appearanceHint,
        control: SegmentedControl(h, {
          ariaLabel: messages.settings.appearanceTheme,
          options: THEME_OPTIONS,
          value: theme,
          onSelect: (next) => SettingsMessage.SelectedTheme({ theme: next }),
        }),
      }),

      SettingRow(h, {
        title: messages.settings.shortcut,
        description: messages.settings.shortcutHint,
        control: SegmentedControl(h, {
          ariaLabel: messages.settings.shortcut,
          options: SHORTCUT_OPTIONS,
          value: shortcuts ? "on" : "off",
          onSelect: (choice) => SettingsMessage.ToggledShortcuts({ enabled: choice === "on" }),
        }),
      }),

      SettingRow(h, {
        title: messages.settings.account,
        description:
          workspace.auth.mode === "unauthenticated"
            ? messages.settings.notSignedIn
            : `${workspace.currentUser.displayName} · ${workspace.currentUser.email}`,
        control: Inline(h, {
          wrap: true,
          children: renderAccountAction(h, workspace.auth),
        }),
      }),

      workspace.auth.mode !== "unauthenticated" &&
        SettingRow(h, {
          title: messages.profile.displayName,
          description: messages.settings.displayNameHint,
          control: DisplayNameForm(h, {
            key: `${workspace.currentUser.userId}:${workspace.currentUser.displayName}`,
            props: {
              initialName: workspace.currentUser.displayName,
              busy: savingName,
            },
            onEmit: {
              Submitted: ({ displayName }) => SettingsMessage.SubmittedDisplayName({ displayName }),
            },
          }),
        }),

      workspace.auth.allowDevAuth &&
        workspace.auth.devUsers.length > 0 &&
        SettingRow(h, {
          title: messages.settings.devPersona,
          description: messages.settings.devPersonaHint,
          control: NativeSelect(h, {
            ariaLabel: messages.settings.devPersona,
            value: workspace.currentUser.userId,
            options: workspace.auth.devUsers.map((u) => ({
              value: u.userId,
              label: u.displayName,
            })),
            onChange: (userId) => SettingsMessage.SelectedDevUser({ userId }),
          }),
        }),

      workspace.auth.mode !== "unauthenticated" &&
        SettingRow(h, {
          title: messages.settings.exportData,
          description: messages.settings.exportHint,
          control: Button(h, {
            variant: "secondary",
            size: "sm",
            disabled: exporting,
            className: "min-h-[36px] shrink-0 px-3",
            onPress: SettingsMessage.ClickedExportAccount(),
            children: exporting ? messages.settings.exporting : messages.settings.downloadJson,
          }),
        }),

      workspace.auth.mode !== "unauthenticated" &&
        SettingRow(h, {
          title: messages.settings.deleteAccount,
          description:
            hasUnsettledBalances || hasPendingChanges
              ? messages.settings.deleteBlocked
              : messages.settings.deleteHint,
          control: Button(h, {
            variant: "danger",
            size: "sm",
            disabled: hasUnsettledBalances || hasPendingChanges || deletingAccount,
            className: "min-h-[36px] shrink-0 px-3",
            onPress: SettingsMessage.RequestedDeleteAccount(),
            children: deletingAccount
              ? messages.settings.deletingAccount
              : messages.settings.deleteAccount,
          }),
        }),

      model.confirmingDeleteAccount &&
        ConfirmDialog(h, {
          title: messages.settings.deleteTitle,
          description: messages.settings.deleteWarning,
          cancelLabel: messages.actions.cancel,
          confirmLabel: messages.settings.deleteConfirm,
          confirmVariant: "danger",
          onCancel: SettingsMessage.CancelledDeleteAccount(),
          onConfirm: SettingsMessage.ConfirmedDeleteAccount(),
        }),
    );
  },
});
