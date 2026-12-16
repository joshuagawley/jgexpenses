import type { Html } from "@effect/ui/html";
import { GroupLedgerMessage, type GroupLedgerMsg } from "../commands/WorkspaceCommands.ts";

export interface JoinGroupViewProps {
  readonly code: string;
  readonly joining: boolean;
  readonly authenticated: boolean;
}

export const JoinGroupView = (h: Html.H<GroupLedgerMsg>, props: JoinGroupViewProps) =>
  h.div.class("p-6").children(
    h.div.class("max-w-[420px] space-y-4").children(
      h.div
        .class(
          "inline-flex items-center rounded-pill border border-surface-border bg-surface-subtle px-2.5 py-1 text-small font-medium text-text-secondary tabular-nums",
        )
        .children(`Invite · ${props.code}`),
      h.p
        .class("text-body text-text-secondary")
        .children(
          props.authenticated
            ? "Accept this invite to join the group and sync its shared expenses to your device."
            : "Sign in to accept this group invite.",
        ),
      props.authenticated
        ? h.button
            .attr("type", "button")
            .disabled(props.joining)
            .class(
              "rounded-md bg-action-primary px-4 py-2 text-body font-semibold text-text-inverse transition-colors hover:bg-action-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-50",
            )
            .on("click", GroupLedgerMessage.RequestedJoinInvite({ code: props.code }))
            .children(props.joining ? "Joining…" : "Join group")
        : h.button
            .attr("type", "button")
            .class(
              "rounded-md bg-action-primary px-4 py-2 text-body font-semibold text-text-inverse transition-colors hover:bg-action-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
            )
            .on("click", GroupLedgerMessage.ClickedSignIn())
            .children("Sign in to join"),
    ),
  );
