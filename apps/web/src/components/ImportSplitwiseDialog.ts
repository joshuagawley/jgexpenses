import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { formatMinor } from "#/design/MoneyText.ts";
import { GroupSnapshot, type MemberBalance, SplitwisePreview } from "#/state/ledgerSelectors.ts";
import {
  Alert,
  DialogFooter,
  FOCUS_RING_CLS,
  FormSurface,
  ModalDialog,
  SelectField,
  Stack,
  Text,
  TOUCH_TARGET_CLS,
} from "#/ui/index.ts";

const ImportSplitwiseMessage = UiSchema.TaggedEnum({
  PickedFile: { file: Schema.instanceOf(File) },
  RequestedOpenMember: { index: Schema.Number },
  RequestedCloseMember: {},
  PickedMember: { index: Schema.Number, userId: Schema.String },
  Submitted: {},
  Cancelled: {},
});

type ImportSplitwiseMsg = typeof ImportSplitwiseMessage.Type;

export const ImportSplitwiseEvents = UiSchema.TaggedEnum({
  RequestedPreview: { groupId: Schema.String, file: Schema.instanceOf(File) },
  Submitted: { groupId: Schema.String, memberIds: Schema.Array(Schema.String) },
  Cancelled: {},
});

const words = (name: string) => name.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * Pairs each Splitwise name with a group member: full names first, then first names, then the
 * last unmatched pair. Unmatched names get "".
 */
export const suggestMemberIds = (
  splitwiseNames: readonly string[],
  members: readonly MemberBalance[],
): string[] => {
  const result = splitwiseNames.map(() => "");
  const taken = new Set<string>();
  const assign = (matches: (name: string[], member: string[]) => boolean) =>
    splitwiseNames.forEach((name, i) => {
      if (result[i] !== "") return;
      const candidates = members.filter(
        (m) => !taken.has(m.userId) && matches(words(name), words(m.fullName)),
      );
      const only = candidates.length === 1 ? candidates[0] : undefined;
      if (only) {
        result[i] = only.userId;
        taken.add(only.userId);
      }
    });
  assign((a, b) => a.join(" ") === b.join(" "));
  assign((a, b) => a[0] !== undefined && a[0] === b[0]);
  const unmatched = result.flatMap((id, i) => (id === "" ? [i] : []));
  const free = members.filter((m) => !taken.has(m.userId));
  const [lastIndex] = unmatched;
  const [lastMember] = free;
  if (unmatched.length === 1 && free.length === 1 && lastIndex !== undefined && lastMember) {
    result[lastIndex] = lastMember.userId;
  }
  return result;
};

const balanceLabel = (name: string, netMinor: number, currency: string) => {
  if (netMinor === 0) return `${name} · settled up in Splitwise`;
  const amount = formatMinor(netMinor, currency);
  return netMinor > 0 ? `${name} · is owed ${amount}` : `${name} · owes ${amount}`;
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

const summaryLines = (preview: SplitwisePreview): string[] => {
  const lines: string[] = [];
  if (preview.expenses + preview.settlements === 0) {
    lines.push("Everything in this export is already in the group.");
  } else {
    lines.push(
      `Adds ${plural(preview.expenses, "expense", "expenses")} and ${plural(preview.settlements, "payment", "payments")}.`,
    );
  }
  if (preview.already_recorded > 0) {
    lines.push(
      `${plural(preview.already_recorded, "row is", "rows are")} already here and will be skipped.`,
    );
  }
  if (preview.no_effect > 0) {
    lines.push(
      `${plural(preview.no_effect, "row changes", "rows change")} no balances and will be skipped.`,
    );
  }
  return lines;
};

const canSubmit = (
  preview: SplitwisePreview | null,
  memberIds: readonly string[],
  busy: boolean,
): preview is SplitwisePreview =>
  preview !== null &&
  !busy &&
  preview.expenses + preview.settlements > 0 &&
  memberIds.length === preview.members.length &&
  memberIds.every((id) => id !== "") &&
  new Set(memberIds).size === memberIds.length;

const filePickerLabel = (loading: boolean, hasPreview: boolean) => {
  if (loading) return "Reading…";
  return hasPreview ? "Choose a different file" : "Choose CSV file";
};

const renderFilePicker = (h: Html.H<ImportSplitwiseMsg>, loading: boolean, hasPreview: boolean) =>
  h.label
    .class(
      "inline-flex min-h-[36px] w-fit cursor-pointer items-center justify-center rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-1.5 text-small font-semibold text-text-primary transition-colors hover:bg-surface-canvas",
      FOCUS_RING_CLS,
      TOUCH_TARGET_CLS,
      loading ? "pointer-events-none opacity-50" : "",
    )
    .children(
      h.input
        .attr("type", "file")
        .attr("accept", ".csv,text/csv")
        .attr("aria-label", "Splitwise export")
        .disabled(loading)
        .class("sr-only")
        .value("")
        .on("change", ({ files }) => {
          const file = files[0];
          return file ? ImportSplitwiseMessage.PickedFile({ file }) : undefined;
        }),
      h.span.children(filePickerLabel(loading, hasPreview)),
    );

const renderMapping = (
  h: Html.H<ImportSplitwiseMsg>,
  group: GroupSnapshot,
  preview: SplitwisePreview,
  memberIds: readonly string[],
  openIndex: number | null,
) => {
  const items = group.members.map((m) => ({
    value: m.userId,
    label: m.isMe ? `${m.fullName} (you)` : m.fullName,
  }));
  const tooFewMembers = group.members.length < preview.members.length;
  return Stack(h, {
    gap: "sm",
    children: [
      Text(h, {
        as: "p",
        variant: "small",
        tone: "secondary",
        children: "Choose who each person in Splitwise is in this group.",
      }),
      tooFewMembers &&
        Alert(h, {
          tone: "warning",
          message: `The export has ${preview.members.length} people but this group has ${group.members.length}. Invite everyone first, then import.`,
        }),
      ...preview.members.map((name, index) =>
        SelectField(h, {
          key: `member-${index}`,
          label: balanceLabel(name, preview.net_minor[index] ?? 0, group.baseCurrency),
          name: `member-${index}`,
          open: openIndex === index,
          value: memberIds[index] ?? "",
          items,
          onRequestedOpen: ImportSplitwiseMessage.RequestedOpenMember({ index }),
          onRequestedClose: ImportSplitwiseMessage.RequestedCloseMember(),
          onPicked: (userId) => ImportSplitwiseMessage.PickedMember({ index, userId }),
        }),
      ),
      ...summaryLines(preview).map((line) =>
        Text(h, { as: "p", variant: "small", children: line }),
      ),
    ],
  });
};

export const ImportSplitwiseDialog = Html.component({
  name: "ImportSplitwiseDialog",
  props: Schema.Struct({
    group: GroupSnapshot,
    preview: Schema.NullOr(SplitwisePreview),
    loading: Schema.Boolean,
    busy: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    memberIds: Schema.Array(Schema.String),
    openIndex: Schema.NullOr(Schema.Number),
  }),
  message: ImportSplitwiseMessage,
  events: ImportSplitwiseEvents,
}).make({
  init: ({ props }) => ({
    memberIds: props.preview ? suggestMemberIds(props.preview.members, props.group.members) : [],
    openIndex: null,
  }),
  update: {
    PickedFile: ($, { file }) =>
      $.emit(ImportSplitwiseEvents.RequestedPreview({ groupId: $.props.group.groupId, file })),
    RequestedOpenMember: ($, { index }) => $.evolve({ openIndex: index }),
    RequestedCloseMember: ($) => $.evolve({ openIndex: null }),
    PickedMember: ($, { index, userId }) =>
      $.evolve({
        memberIds: $.model.memberIds.map((id, i) => (i === index ? userId : id)),
        openIndex: null,
      }),
    Submitted: ($) =>
      canSubmit($.props.preview, $.model.memberIds, $.props.busy)
        ? $.emit(
            ImportSplitwiseEvents.Submitted({
              groupId: $.props.group.groupId,
              memberIds: $.model.memberIds,
            }),
          )
        : $,
    Cancelled: ($) => $.emit(ImportSplitwiseEvents.Cancelled()),
  },
  view: (h, model) => {
    const { group, preview, loading, busy, error } = h.props;
    return ModalDialog(h, {
      title: "Import from Splitwise",
      description: `Adds a Splitwise group's expenses and payments to ${group.name}. In Splitwise, export the group as a spreadsheet, then choose the CSV file here.`,
      onClose: ImportSplitwiseMessage.Cancelled(),
      children: () =>
        FormSurface(h, {
          onSubmit: ImportSplitwiseMessage.Submitted(),
          children: [
            Stack(h, {
              gap: "md",
              children: [
                Alert(h, { tone: "danger", message: error }),
                renderFilePicker(h, loading, preview !== null),
                preview !== null &&
                  renderMapping(h, group, preview, model.memberIds, model.openIndex),
              ],
            }),
            DialogFooter(h, {
              cancelLabel: "Cancel",
              onCancel: ImportSplitwiseMessage.Cancelled(),
              submitLabel: busy ? "Importing…" : "Import",
              submitDisabled: !canSubmit(preview, model.memberIds, busy),
            }),
          ],
        }),
    });
  },
});
