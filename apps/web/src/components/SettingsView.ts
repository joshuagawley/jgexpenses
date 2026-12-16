import type { Html } from "@effect/ui/html";
import {
  GroupLedgerMessage,
  type GroupLedgerMsg,
  type ThemePreference,
} from "../commands/WorkspaceCommands.ts";
import type { AuthState, UserProfile } from "../services/AuthService.ts";
import { Button, Inline, NativeSelect, SegmentedControl, SettingRow } from "../ui/index.ts";

export interface SettingsViewProps {
  readonly theme: ThemePreference;
  readonly currentUser: UserProfile;
  readonly auth: AuthState;
}

const THEME_OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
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

export const SettingsView = (h: Html.H<GroupLedgerMsg>, props: SettingsViewProps) =>
  h.div.class("divide-y divide-surface-hairline").children(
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
  );
