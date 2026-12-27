import { Command, UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  DeleteGroup,
  RemoveGroupMember,
  RenameGroup,
  RevokeGroupInvite,
  toastError,
} from "#/commands/WorkspaceCommands.ts";
import { CommandFailedFields, queryErrorMessage } from "#/components/dialogHelpers.ts";
import { balancePresentation } from "#/design/GroupBalanceCard.ts";
import { formatMinor } from "#/design/MoneyText.ts";
import { DATE_LOCALE } from "#/i18n/locale.ts";
import { GroupInvitesQuery } from "#/queries/ledgerQueries.ts";
import { SessionErrorAtom, WorkspaceAtom } from "#/state/appAtoms.ts";
import {
  type GroupInviteInfo,
  type GroupSnapshot,
  type MemberBalance,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Divider,
  FormSurface,
  Heading,
  Inline,
  ModalDialog,
  Stack,
  Text,
  TextField,
} from "#/ui/index.ts";

const RenameForm = Validation.make(
  {
    name: {
      required: "Enter a group name.",
      rules: [
        [(v) => v.trim().length > 0, "Enter a group name."],
        [(v) => v.trim().length <= 80, "Group name must be 80 characters or fewer."],
      ],
    },
  },
  { mode: "onBlur" },
);

const PendingConfirmAction = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("RemoveMember"),
    userId: Schema.String,
    name: Schema.String,
    isMe: Schema.Boolean,
  }),
  Schema.Struct({
    _tag: Schema.Literal("DeleteGroup"),
  }),
]);
type PendingConfirmAction = typeof PendingConfirmAction.Type;

const GroupSettingsMessage = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  BlurredName: {},
  SubmittedRename: {},
  RequestedConfirmRemove: { userId: Schema.String, name: Schema.String, isMe: Schema.Boolean },
  RequestedConfirmDeleteGroup: {},
  CancelledConfirm: {},
  ConfirmedAction: {},
  ClickedCopyInvite: { code: Schema.String },
  ClickedRevokeInvite: { code: Schema.String },
  ClickedImportSplitwise: {},
  ClickedClose: {},
  UpdatedWorkspace: { workspace: WorkspaceSnapshot },
  RemovedMember: {
    workspace: WorkspaceSnapshot,
    removedSelf: Schema.Boolean,
    groupDeleted: Schema.Boolean,
  },
  RevokedInvite: {},
  DeletedGroup: { workspace: WorkspaceSnapshot },
  Failed: CommandFailedFields,
});

export const GroupSettingsEvents = UiSchema.TaggedEnum({
  RequestedImportSplitwise: { groupId: Schema.String },
  GroupLeftOrDeleted: { nextGroupId: Schema.String },
  Closed: {},
});

type GroupSettingsMsg = typeof GroupSettingsMessage.Type;

const EXPIRY_FORMATTER = new Intl.DateTimeFormat(DATE_LOCALE, {
  day: "numeric",
  month: "short",
});

const formatExpiry = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return EXPIRY_FORMATTER.format(date);
};

const shareableJoinUrl = (code: string): string => {
  if (typeof globalThis.window === "undefined") {
    return `/#/join/${code}`;
  }
  return `${globalThis.window.location.origin}${globalThis.window.location.pathname}#/join/${code}`;
};

const memberStatusText = (member: MemberBalance, baseCurrency: string): string => {
  if (member.netMinor === 0) return "Settled";
  const amount = formatMinor(Math.abs(member.netMinor), baseCurrency);
  if (member.isMe) {
    return member.netMinor > 0 ? `You are owed ${amount}` : `You owe ${amount}`;
  }
  return member.netMinor > 0 ? `Is owed ${amount}` : `Owes ${amount}`;
};

const renderRenameSection = (
  h: Html.H<GroupSettingsMsg>,
  group: GroupSnapshot,
  nameValue: string,
  nameField: Validation.Field<unknown>,
  nameError: string | null,
  busy: boolean,
) => {
  const unchanged = nameValue.trim() === group.name;
  return FormSurface(h, {
    onSubmit: GroupSettingsMessage.SubmittedRename(),
    children: TextField(h, {
      key: "groupName",
      label: "Group name",
      value: nameValue,
      field: nameField,
      error: nameError,
      disabled: busy,
      type: "text",
      name: "groupName",
      onInput: (value) => GroupSettingsMessage.ChangedName({ value }),
      onBlur: GroupSettingsMessage.BlurredName(),
      trailing: Button(h, {
        type: "submit",
        variant: "secondary",
        disabled: busy || unchanged,
        className: "shrink-0",
        children: "Save",
      }),
    }),
  });
};

const confirmRemoveMessage = (
  groupName: string,
  memberCount: number,
  confirmAction: Extract<PendingConfirmAction, { readonly _tag: "RemoveMember" }>,
): string => {
  if (!confirmAction.isMe) {
    return `Remove ${confirmAction.name} from "${groupName}"?`;
  }
  if (memberCount === 1) {
    return `Leave "${groupName}"? Since you are the last member, this group will also be deleted.`;
  }
  return `Leave "${groupName}"? You can only rejoin with a new invite.`;
};

const renderMemberConfirmBar = (
  h: Html.H<GroupSettingsMsg>,
  group: GroupSnapshot,
  confirmAction: PendingConfirmAction,
  busy: boolean,
) => {
  if (confirmAction._tag !== "RemoveMember") return false;
  const message = confirmRemoveMessage(group.name, group.members.length, confirmAction);

  return Alert(h, {
    tone: "warning",
    children: Stack(h, {
      gap: "sm",
      children: [
        Text(h, { as: "p", variant: "small", weight: "medium", children: message }),
        Inline(h, {
          justify: "end",
          gap: "sm",
          children: [
            Button(h, {
              variant: "secondary",
              size: "sm",
              disabled: busy,
              onPress: GroupSettingsMessage.CancelledConfirm(),
              children: "Cancel",
            }),
            Button(h, {
              variant: "danger",
              size: "sm",
              disabled: busy,
              onPress: GroupSettingsMessage.ConfirmedAction(),
              children: confirmAction.isMe ? "Leave group" : "Remove member",
            }),
          ],
        }),
      ],
    }),
  });
};

const renderMembersSection = (
  h: Html.H<GroupSettingsMsg>,
  group: GroupSnapshot,
  confirmAction: PendingConfirmAction | null,
  busy: boolean,
) => {
  const hasPending = group.pendingCount > 0;
  return Stack(h, {
    gap: "sm",
    children: [
      Inline(h, {
        justify: "between",
        children: [
          Heading(h, { level: 4, children: `Members (${group.members.length})` }),
          hasPending &&
            Text(h, {
              as: "span",
              variant: "small",
              tone: "secondary",
              children: "Sync pending changes before removing",
            }),
        ],
      }),
      Stack(h, {
        gap: "xs",
        children: group.members.map((member) => {
          const settled = member.netMinor === 0;
          const disabled = busy || hasPending || !settled;
          const label = member.isMe ? `${member.fullName} (You)` : member.fullName;
          return Inline(h, {
            justify: "between",
            align: "center",
            gap: "sm",
            className: "rounded-md border border-surface-hairline px-3 py-2",
            children: [
              Inline(h, {
                align: "center",
                gap: "sm",
                className: "min-w-0 flex-1",
                children: [
                  Avatar(h, { initials: member.initials, size: "sm" }),
                  h.div.class("min-w-0 flex-1").children(
                    Text(h, {
                      as: "div",
                      variant: "body",
                      weight: "medium",
                      truncate: true,
                      children: label,
                    }),
                    Text(h, {
                      as: "div",
                      variant: "small",
                      tone: balancePresentation(member.netMinor, member.isMe ? "you" : "member")
                        .tone,
                      tabular: true,
                      children: memberStatusText(member, group.baseCurrency),
                    }),
                  ),
                ],
              }),
              Button(h, {
                variant: "secondary",
                size: "sm",
                disabled,
                className: "shrink-0",
                onPress: GroupSettingsMessage.RequestedConfirmRemove({
                  userId: member.userId,
                  name: member.fullName,
                  isMe: member.isMe,
                }),
                children: member.isMe ? "Leave" : "Remove",
              }),
            ],
          });
        }),
      }),
      confirmAction !== null && renderMemberConfirmBar(h, group, confirmAction, busy),
    ],
  });
};

const renderInvitesBody = (
  h: Html.H<GroupSettingsMsg>,
  invites: readonly GroupInviteInfo[],
  loadingInvites: boolean,
  copiedCode: string | null,
  busy: boolean,
) => {
  if (loadingInvites) {
    return Text(h, {
      as: "p",
      variant: "small",
      tone: "secondary",
      children: "Loading active invite links…",
    });
  }
  if (invites.length === 0) {
    return Text(h, {
      as: "p",
      variant: "small",
      tone: "secondary",
      children: "No active invite links.",
    });
  }
  return Stack(h, {
    gap: "xs",
    children: invites.map((inv) => {
      const uses = inv.useCount ?? 0;
      const usesLabel = uses === 1 ? "1 use" : `${uses} uses`;
      return Inline(h, {
        justify: "between",
        align: "center",
        gap: "sm",
        className: "rounded-md border border-surface-hairline px-3 py-2",
        children: [
          h.div.class("min-w-0 flex-1").children(
            Inline(h, {
              gap: "xs",
              align: "center",
              children: [
                Text(h, {
                  as: "span",
                  variant: "small",
                  weight: "semibold",
                  tabular: true,
                  truncate: true,
                  children: inv.code,
                }),
                Badge(h, { tone: "neutral", size: "xs", children: usesLabel }),
              ],
            }),
            Text(h, {
              as: "div",
              variant: "small",
              tone: "secondary",
              children: `Expires ${formatExpiry(inv.expiresAt)}`,
            }),
          ),
          Inline(h, {
            gap: "xs",
            className: "shrink-0",
            children: [
              Button(h, {
                variant: "secondary",
                size: "sm",
                disabled: busy,
                onPress: GroupSettingsMessage.ClickedCopyInvite({ code: inv.code }),
                children: copiedCode === inv.code ? "Copied" : "Copy",
              }),
              Button(h, {
                variant: "danger",
                size: "sm",
                disabled: busy,
                onPress: GroupSettingsMessage.ClickedRevokeInvite({ code: inv.code }),
                children: "Revoke",
              }),
            ],
          }),
        ],
      });
    }),
  });
};

const renderInvitesSection = (
  h: Html.H<GroupSettingsMsg>,
  invites: readonly GroupInviteInfo[],
  loadingInvites: boolean,
  copiedCode: string | null,
  busy: boolean,
) =>
  Stack(h, {
    gap: "sm",
    children: [
      Heading(h, { level: 4, children: "Active invite links" }),
      renderInvitesBody(h, invites, loadingInvites, copiedCode, busy),
    ],
  });

const renderImportSection = (h: Html.H<GroupSettingsMsg>, busy: boolean) =>
  Stack(h, {
    gap: "sm",
    children: [
      Heading(h, { level: 4, children: "Import" }),
      Text(h, {
        as: "p",
        variant: "small",
        tone: "secondary",
        children:
          "Bring in the expenses and payments from a Splitwise group export. Rows already in this group are skipped.",
      }),
      h.div.children(
        Button(h, {
          variant: "secondary",
          disabled: busy,
          onPress: GroupSettingsMessage.ClickedImportSplitwise(),
          children: "Import from Splitwise",
        }),
      ),
    ],
  });

const renderDangerZone = (
  h: Html.H<GroupSettingsMsg>,
  group: GroupSnapshot,
  confirmAction: PendingConfirmAction | null,
  busy: boolean,
) => {
  const hasUnsettled = group.members.some((m) => m.netMinor !== 0);
  const hasPending = group.pendingCount > 0;
  const disabled = busy || hasUnsettled || hasPending;
  const confirmingDelete = confirmAction?._tag === "DeleteGroup";

  return Stack(h, {
    gap: "sm",
    children: [
      Heading(h, { level: 4, children: "Danger zone" }),
      Text(h, {
        as: "p",
        variant: "small",
        tone: "secondary",
        children:
          hasUnsettled || hasPending
            ? "Settle all group balances and sync pending changes before deleting this group."
            : "Permanently delete this group, its expenses, and its invite links.",
      }),
      confirmingDelete
        ? Alert(h, {
            tone: "danger",
            children: Stack(h, {
              gap: "sm",
              children: [
                Text(h, {
                  as: "p",
                  variant: "small",
                  weight: "medium",
                  children: `Delete "${group.name}" permanently for all members?`,
                }),
                Inline(h, {
                  justify: "end",
                  gap: "sm",
                  children: [
                    Button(h, {
                      variant: "secondary",
                      size: "sm",
                      disabled: busy,
                      onPress: GroupSettingsMessage.CancelledConfirm(),
                      children: "Cancel",
                    }),
                    Button(h, {
                      variant: "danger",
                      size: "sm",
                      disabled: busy,
                      onPress: GroupSettingsMessage.ConfirmedAction(),
                      children: "Confirm delete",
                    }),
                  ],
                }),
              ],
            }),
          })
        : h.div.children(
            Button(h, {
              variant: "danger",
              disabled,
              onPress: GroupSettingsMessage.RequestedConfirmDeleteGroup(),
              children: "Delete group",
            }),
          ),
    ],
  });
};

export const GroupSettingsDialog = Html.component({
  name: "GroupSettingsDialog",
  props: Schema.Struct({
    groupId: Schema.String,
    initialName: Schema.String,
  }),
  model: Schema.Struct({
    form: RenameForm.State,
    copiedCode: Schema.NullOr(Schema.String),
    confirmAction: Schema.NullOr(PendingConfirmAction),
    error: Schema.NullOr(Schema.String),
  }),
  message: GroupSettingsMessage,
  events: GroupSettingsEvents,
  reads: { workspace: WorkspaceAtom },
  queries: {
    invites: {
      query: GroupInvitesQuery,
      args: ({ props }) => ({ groupId: props.groupId }),
    },
  },
}).make({
  init: ({ props }) => ({
    form: RenameForm.init({ name: props.initialName }),
    copiedCode: null,
    confirmAction: null,
    error: null,
  }),
  update: {
    ChangedName: ($, { value }) =>
      $.evolve({ form: RenameForm.change($.model.form, "name", value) }),
    BlurredName: ($) => $.evolve({ form: RenameForm.blur($.model.form, "name") }),
    SubmittedRename: ($) => {
      const group = $.reads.workspace.groups.find((g) => g.groupId === $.props.groupId);
      if (!group) return $;
      const submitted = RenameForm.submit($.model.form);
      const validated = RenameForm.validate(submitted);
      if (Option.isNone(validated.value)) {
        return $.evolve({ form: submitted });
      }
      const nextName = validated.value.value.name.trim();
      if (nextName === group.name) {
        return $.evolve({ form: submitted });
      }
      return $.evolve({ form: submitted, error: null }).run(
        RenameGroup.make({ groupId: group.groupId, name: nextName }).pipe(
          Command.match({
            onSuccess: (workspace) => GroupSettingsMessage.UpdatedWorkspace({ workspace }),
            onFailure: (error) => GroupSettingsMessage.Failed({ error }),
          }),
        ),
      );
    },
    RequestedConfirmRemove: ($, { userId, name, isMe }) =>
      $.evolve({
        confirmAction: { _tag: "RemoveMember" as const, userId, name, isMe },
      }),
    RequestedConfirmDeleteGroup: ($) =>
      $.evolve({ confirmAction: { _tag: "DeleteGroup" as const } }),
    CancelledConfirm: ($) => $.evolve({ confirmAction: null }),
    ConfirmedAction: ($) => {
      const action = $.model.confirmAction;
      if (!action) return $;
      if (action._tag === "RemoveMember") {
        return $.evolve({ confirmAction: null, error: null }).run(
          RemoveGroupMember.make({ groupId: $.props.groupId, userId: action.userId }).pipe(
            Command.match({
              onSuccess: (res) => GroupSettingsMessage.RemovedMember(res),
              onFailure: (error) => GroupSettingsMessage.Failed({ error }),
            }),
          ),
        );
      }
      return $.evolve({ confirmAction: null, error: null }).run(
        DeleteGroup.make({ groupId: $.props.groupId }).pipe(
          Command.match({
            onSuccess: (workspace) => GroupSettingsMessage.DeletedGroup({ workspace }),
            onFailure: (error) => GroupSettingsMessage.Failed({ error }),
          }),
        ),
      );
    },
    ClickedCopyInvite: ($, { code }) => {
      if (typeof globalThis.window !== "undefined") {
        void globalThis.navigator?.clipboard?.writeText(shareableJoinUrl(code));
      }
      return $.evolve({ copiedCode: code });
    },
    ClickedRevokeInvite: ($, { code }) =>
      $.evolve({ error: null }).run(
        RevokeGroupInvite.make({ groupId: $.props.groupId, code }).pipe(
          Command.match({
            onSuccess: () => GroupSettingsMessage.RevokedInvite(),
            onFailure: (error) => GroupSettingsMessage.Failed({ error }),
          }),
        ),
      ),
    ClickedImportSplitwise: ($) =>
      $.emit(GroupSettingsEvents.RequestedImportSplitwise({ groupId: $.props.groupId })),
    ClickedClose: ($) => $.emit(GroupSettingsEvents.Closed()),
    UpdatedWorkspace: ($, { workspace }) =>
      $.evolve({ error: null }).run(WorkspaceAtom.set(workspace)),
    RemovedMember: ($, { workspace, removedSelf, groupDeleted }) => {
      const next = $.evolve({ error: null }).run(WorkspaceAtom.set(workspace));
      if (removedSelf || groupDeleted) {
        return next.emit(
          GroupSettingsEvents.GroupLeftOrDeleted({
            nextGroupId: workspace.groups[0]?.groupId ?? "",
          }),
        );
      }
      return next;
    },
    RevokedInvite: ($) => $.evolve({ error: null }),
    DeletedGroup: ($, { workspace }) =>
      $.evolve({ error: null })
        .run(WorkspaceAtom.set(workspace))
        .emit(
          GroupSettingsEvents.GroupLeftOrDeleted({
            nextGroupId: workspace.groups[0]?.groupId ?? "",
          }),
        ),
    Failed: ($, { error }) =>
      error._tag === "Unauthenticated"
        ? $.evolve({ error: null }).run(SessionErrorAtom.set(error.message))
        : $.evolve({ error: error.message }).run(toastError(error.message)),
  },
  view: (h, model) => {
    const group = h.reads.workspace.groups.find((g) => g.groupId === h.props.groupId);
    if (!group) return h.span.attr("hidden", "");
    const busy =
      h.isRunning(RenameGroup) ||
      h.isRunning(RemoveGroupMember) ||
      h.isRunning(RevokeGroupInvite) ||
      h.isRunning(DeleteGroup);
    const loadingInvites = AsyncResult.isInitial(h.queries.invites);
    const invites = AsyncResult.isSuccess(h.queries.invites) ? h.queries.invites.value : [];
    const invitesError = queryErrorMessage(h.queries.invites);
    const error = model.error ?? invitesError;
    const validated = RenameForm.validate(model.form);
    const nameField = validated.fields.name;
    const nameError = nameField._tag === "Invalid" ? nameField.errors[0] : null;

    return ModalDialog(h, {
      size: "lg",
      title: `Manage ${group.name}`,
      closeLabel: "Done",
      onClose: GroupSettingsMessage.ClickedClose(),
      children: () => [
        Alert(h, { tone: "danger", message: error, className: "mb-4" }),
        Stack(h, {
          gap: "md",
          className: "max-h-[75vh] overflow-y-auto pr-1",
          children: [
            renderRenameSection(h, group, model.form.values.name, nameField, nameError, busy),
            Divider(h),
            renderMembersSection(h, group, model.confirmAction, busy),
            Divider(h),
            renderInvitesSection(h, invites, loadingInvites, model.copiedCode, busy),
            Divider(h),
            renderImportSection(h, busy),
            Divider(h),
            renderDangerZone(h, group, model.confirmAction, busy),
          ],
        }),
      ],
    });
  },
});
