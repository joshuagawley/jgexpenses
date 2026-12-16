import type { Html } from "@effect/ui/html";
import {
  GroupLedgerMessage,
  type GroupLedgerMsg,
  type ThemePreference,
} from "../commands/WorkspaceCommands.ts";
import type { AuthState, UserProfile } from "../services/AuthService.ts";

export interface SettingsViewProps {
  readonly theme: ThemePreference;
  readonly currentUser: UserProfile;
  readonly auth: AuthState;
}

const THEME_OPTIONS = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
] as const;

export const SettingsView = (h: Html.H<GroupLedgerMsg>, props: SettingsViewProps) =>
  h.div.class("divide-y divide-surface-hairline").children(
    h.div
      .class("flex flex-col gap-3 px-4 py-5 sm:flex-row sm:items-center sm:justify-between lg:px-6")
      .children(
        h.div.children(
          h.div.class("text-body font-semibold text-text-primary").children("Appearance"),
          h.div
            .class("mt-0.5 text-small text-text-secondary")
            .children("Choose light, dark, or match your system setting."),
        ),
        h.div
          .attr("role", "group")
          .attr("aria-label", "Appearance theme")
          .class("inline-flex rounded-md bg-surface-subtle p-1")
          .children(
            ...THEME_OPTIONS.map((option) => {
              const active = props.theme === option.id;
              return h.button
                .attr("type", "button")
                .class(
                  "min-h-[36px] rounded-sm px-3 py-1.5 text-small font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                  active
                    ? "bg-surface-card text-text-primary shadow-xs"
                    : "text-text-secondary hover:text-text-primary",
                )
                .on("click", GroupLedgerMessage.SelectedTheme({ theme: option.id }))
                .children(option.label);
            }),
          ),
      ),

    h.div
      .class("flex flex-col gap-3 px-4 py-5 sm:flex-row sm:items-center sm:justify-between lg:px-6")
      .children(
        h.div.children(
          h.div.class("text-body font-semibold text-text-primary").children("Account"),
          h.div
            .class("mt-0.5 text-small text-text-secondary")
            .children(
              props.auth.mode === "unauthenticated"
                ? "Not signed in"
                : `${props.currentUser.displayName} · ${props.currentUser.email}`,
            ),
        ),
        h.div
          .class("flex flex-wrap items-center gap-2")
          .children(
            props.auth.oidcEnabled &&
              (props.auth.mode === "oidc"
                ? h.button
                    .attr("type", "button")
                    .class(
                      "min-h-[36px] rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-1.5 text-small font-medium text-text-primary hover:bg-surface-canvas",
                    )
                    .on("click", GroupLedgerMessage.ClickedSignOut())
                    .children("Sign out")
                : h.button
                    .attr("type", "button")
                    .class(
                      "min-h-[36px] rounded-md bg-action-primary px-3 py-1.5 text-small font-semibold text-text-inverse hover:bg-action-primary-hover",
                    )
                    .on("click", GroupLedgerMessage.ClickedSignIn())
                    .children("Sign in")),
          ),
      ),

    props.auth.allowDevAuth &&
      props.auth.devUsers.length > 0 &&
      h.div
        .class(
          "flex flex-col gap-3 px-4 py-5 sm:flex-row sm:items-center sm:justify-between lg:px-6",
        )
        .children(
          h.div.children(
            h.div.class("text-body font-semibold text-text-primary").children("Dev persona"),
            h.div
              .class("mt-0.5 text-small text-text-secondary")
              .children("Switch active local user to test invites and multi-member sync."),
          ),
          h.select
            .attr("aria-label", "Dev persona")
            .class(
              "min-h-[36px] rounded-md border border-action-secondary-border bg-surface-input px-3 py-1.5 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring",
            )
            .value(props.currentUser.userId)
            .on("change", ({ value }) => GroupLedgerMessage.SelectedDevUser({ userId: value }))
            .children(
              ...props.auth.devUsers.map((u) =>
                h.option.attr("value", u.userId).children(u.displayName),
              ),
            ),
        ),
  );
