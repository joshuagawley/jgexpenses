import { Command, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { ByteSize, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  ImportSplitwise,
  ReadSplitwiseFile,
  toastError,
  toastSuccess,
} from "#/commands/WorkspaceCommands.ts";
import { CommandFailedFields, countOf, queryErrorMessage } from "#/components/dialogHelpers.ts";
import { formatMinor } from "#/design/MoneyText.ts";
import { ImportSplitwiseFeatureEvents } from "#/features/appFeatures.ts";
import { PreviewSplitwiseQuery } from "#/queries/ledgerQueries.ts";
import { SessionErrorAtom, WorkspaceAtom } from "#/state/appAtoms.ts";
import {
  type GroupSnapshot,
  type MemberBalance,
  SplitwiseImportSummary,
  SplitwisePreview,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";
import {
  Alert,
  DialogFooter,
  FilePicker,
  FormSurface,
  ModalDialog,
  SelectField,
  Stack,
  Text,
} from "#/ui/index.ts";

const ImportSplitwiseMessage = UiSchema.TaggedEnum({
  PickedFile: { file: Schema.instanceOf(File) },
  ReadCsv: { csv: Schema.String },
  LoadedPreview: { preview: SplitwisePreview },
  PickedMember: { index: Schema.Number, userId: Schema.String },
  Submitted: {},
  Imported: { workspace: WorkspaceSnapshot, summary: SplitwiseImportSummary },
  Failed: CommandFailedFields,
  Cancelled: {},
});

type ImportSplitwiseMsg = typeof ImportSplitwiseMessage.Type;

export const ImportSplitwiseEvents = ImportSplitwiseFeatureEvents;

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
  FilePicker(h, {
    ariaLabel: "Splitwise export",
    label: filePickerLabel(loading, hasPreview),
    accept: [".csv", "text/csv"],
    maxSize: ByteSize.mebibytes(5),
    busy: loading,
    onPick: (file) => ImportSplitwiseMessage.PickedFile({ file }),
  });

const renderMapping = (
  h: Html.H<ImportSplitwiseMsg>,
  group: GroupSnapshot,
  preview: SplitwisePreview,
  memberIds: readonly string[],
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
          key: `member-${index}-${preview.members.length}`,
          label: balanceLabel(name, preview.net_minor[index] ?? 0, group.baseCurrency),
          name: `member-${index}`,
          value: memberIds[index] ?? "",
          items,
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
    groupId: Schema.String,
  }),
  model: Schema.Struct({
    csv: Schema.NullOr(Schema.String),
    memberIds: Schema.Array(Schema.String),
    error: Schema.NullOr(Schema.String),
  }),
  message: ImportSplitwiseMessage,
  events: ImportSplitwiseEvents,
  reads: { workspace: WorkspaceAtom },
  queries: {
    preview: {
      query: PreviewSplitwiseQuery,
      args: ({ model, props }) =>
        model.csv === null ? undefined : { groupId: props.groupId, csv: model.csv },
      onChange: (result) =>
        AsyncResult.isSuccess(result)
          ? ImportSplitwiseMessage.LoadedPreview({ preview: result.value })
          : undefined,
    },
  },
}).make({
  init: () => ({
    csv: null,
    memberIds: [],
    error: null,
  }),
  update: {
    PickedFile: ($, { file }) =>
      $.evolve({ error: null }).run(
        ReadSplitwiseFile.make({ file }).pipe(
          Command.match({
            onSuccess: (csv) => ImportSplitwiseMessage.ReadCsv({ csv }),
            onFailure: (error) => ImportSplitwiseMessage.Failed({ error }),
          }),
        ),
      ),
    ReadCsv: ($, { csv }) => $.evolve({ csv, memberIds: [], error: null }),
    LoadedPreview: ($, { preview }) => {
      const group = $.reads.workspace.groups.find((g) => g.groupId === $.props.groupId);
      return $.evolve({
        memberIds: group ? suggestMemberIds(preview.members, group.members) : [],
        error: null,
      });
    },
    PickedMember: ($, { index, userId }) =>
      $.evolve({
        memberIds: $.model.memberIds.map((id, i) => (i === index ? userId : id)),
      }),
    Submitted: ($) => {
      const preview = AsyncResult.isSuccess($.queries.preview) ? $.queries.preview.value : null;
      if ($.model.csv === null || !canSubmit(preview, $.model.memberIds, false)) return $;
      return $.evolve({ error: null }).run(
        ImportSplitwise.make({
          groupId: $.props.groupId,
          csv: $.model.csv,
          memberIds: $.model.memberIds,
        }).pipe(
          Command.match({
            onSuccess: (res) => ImportSplitwiseMessage.Imported(res),
            onFailure: (error) => ImportSplitwiseMessage.Failed({ error }),
          }),
        ),
      );
    },
    Imported: ($, { workspace, summary }) => {
      const parts = [
        `Imported ${countOf(summary.expenses, "expense")} and ${countOf(summary.settlements, "payment")} from Splitwise`,
      ];
      if (summary.already_recorded > 0) parts.push(`${summary.already_recorded} already here`);
      return $.evolve({ error: null })
        .run(
          WorkspaceAtom.set(workspace),
          toastSuccess("splitwise-import-result", parts.join(" · ")),
        )
        .emit(ImportSplitwiseEvents.Imported({ groupId: $.props.groupId }));
    },
    Failed: ($, { error }) =>
      error._tag === "Unauthenticated"
        ? $.evolve({ error: null }).run(SessionErrorAtom.set(error.message))
        : $.evolve({ error: error.message }).run(toastError(error.message)),
    Cancelled: ($) => $.emit(ImportSplitwiseEvents.Cancelled()),
  },
  view: (h, model) => {
    const group = h.reads.workspace.groups.find((g) => g.groupId === h.props.groupId);
    if (!group) return h.span.attr("hidden", "");
    const preview = AsyncResult.isSuccess(h.queries.preview) ? h.queries.preview.value : null;
    const loading =
      h.isRunning(ReadSplitwiseFile) ||
      (model.csv !== null && AsyncResult.isInitial(h.queries.preview));
    const busy = h.isRunning(ImportSplitwise);
    const queryError = queryErrorMessage(h.queries.preview);
    const error = model.error ?? queryError;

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
                preview !== null && renderMapping(h, group, preview, model.memberIds),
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
