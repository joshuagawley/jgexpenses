import type { Html } from "@effect/ui/html";
import { GroupLedgerMessage, type GroupLedgerMsg } from "../commands/WorkspaceCommands.ts";
import { Badge, Button, Stack, Text } from "../ui/index.ts";

export interface JoinGroupViewProps {
  readonly code: string;
  readonly joining: boolean;
  readonly authenticated: boolean;
}

export const JoinGroupView = (h: Html.H<GroupLedgerMsg>, props: JoinGroupViewProps) =>
  h.div.class("p-6").children(
    Stack(h, {
      gap: "md",
      align: "start",
      className: "max-w-[420px]",
      children: [
        Badge(h, {
          tone: "neutral",
          size: "md",
          tabular: true,
          className: "font-medium",
          children: `Invite · ${props.code}`,
        }),
        Text(h, {
          as: "p",
          tone: "secondary",
          children: props.authenticated
            ? "Accept this invite to join the group and sync its shared expenses to your device."
            : "Sign in to accept this group invite.",
        }),
        props.authenticated
          ? Button(h, {
              variant: "primary",
              className: "px-4 py-2",
              disabled: props.joining,
              onPress: GroupLedgerMessage.RequestedJoinInvite({ code: props.code }),
              children: props.joining ? "Joining…" : "Join group",
            })
          : Button(h, {
              variant: "primary",
              className: "px-4 py-2",
              onPress: GroupLedgerMessage.ClickedSignIn(),
              children: "Sign in to join",
            }),
      ],
    }),
  );
