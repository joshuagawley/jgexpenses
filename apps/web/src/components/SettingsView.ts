import type { Html } from "@effect/ui/html";
import {
  GroupLedgerMessage,
  type GroupLedgerMsg,
  type ThemePreference,
} from "../commands/WorkspaceCommands.ts";

export interface SettingsViewProps {
  readonly theme: ThemePreference;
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
  );
