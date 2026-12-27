import { Command, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { ByteSize, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  ApplyReceiptSplit,
  ReparseReceipt,
  toastError,
  UploadReceipt,
} from "#/commands/WorkspaceCommands.ts";
import { CommandFailedFields, queryErrorMessage } from "#/components/dialogHelpers.ts";
import { formatMinor } from "#/design/MoneyText.ts";
import { messages } from "#/i18n/index.ts";
import { ReceiptPreviewQuery } from "#/queries/ledgerQueries.ts";
import { exampleAmount } from "#/state/amountInput.ts";
import { SessionErrorAtom, WorkspaceAtom } from "#/state/appAtoms.ts";
import {
  findEntry,
  type GroupSnapshot,
  type LedgerEntry,
  type MemberBalance,
  ReceiptLineItem,
  type ReceiptPreview,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";
import {
  convertToBaseMinor,
  currencyExponent,
  splitReceiptPreview,
  splitWeightedWithPayer,
} from "#/state/splitMath.ts";
import {
  Alert,
  Button,
  Divider,
  FilePicker,
  FOCUS_RING_CLS,
  FormMessage,
  INPUT_BASE_CLS,
  Inline,
  KeyValueRow,
  NumberInputField,
  Stack,
  Text,
} from "#/ui/index.ts";

const toMinorUnits = (amount: number | null, currency: string): number => {
  if (amount === null || !Number.isFinite(amount) || amount < 0) return 0;
  return Math.round(amount * 10 ** currencyExponent(currency));
};

const fromMinorUnits = (minor: number, currency: string): number | null => {
  if (minor <= 0) return null;
  return minor / 10 ** currencyExponent(currency);
};

const decodeBase64Utf8 = (b64: string): string => {
  try {
    const binary = atob(b64);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
};

const ReceiptAssignerMessage = UiSchema.TaggedEnum({
  PickedFile: { file: Schema.instanceOf(File) },
  ClickedTogglePreview: {},
  ClickedReparse: {},
  ClickedOpenManual: {},
  ToggledAssignee: { index: Schema.Number, userId: Schema.String },
  ToggledAllAssignees: { index: Schema.Number },
  RemovedItem: { index: Schema.Number },
  ChangedNewItemName: { value: Schema.String },
  ChangedNewItemAmount: { value: Schema.NullOr(Schema.Number) },
  SubmittedNewItem: {},
  ChangedTax: { value: Schema.NullOr(Schema.Number) },
  ChangedTip: { value: Schema.NullOr(Schema.Number) },
  ChangedDiscount: { value: Schema.NullOr(Schema.Number) },
  ClickedApply: {},
  UpdatedWorkspace: { workspace: WorkspaceSnapshot, clearDraft: Schema.Boolean },
  Failed: CommandFailedFields,
});

type ReceiptAssignerMsg = typeof ReceiptAssignerMessage.Type;

const ReceiptDraft = Schema.Struct({
  receiptId: Schema.NullOr(Schema.String),
  items: Schema.Array(ReceiptLineItem),
  taxAmount: Schema.NullOr(Schema.Number),
  tipAmount: Schema.NullOr(Schema.Number),
  discountAmount: Schema.NullOr(Schema.Number),
});
type ReceiptDraft = typeof ReceiptDraft.Type;

const draftFromEntry = (entry: LedgerEntry): ReceiptDraft => {
  const receipt = entry.receipt;
  const currency = entry.currency;
  return {
    receiptId: receipt?.receiptId ?? null,
    items: receipt ? receipt.items.map((i) => ({ ...i, assignedTo: [...i.assignedTo] })) : [],
    taxAmount: receipt ? fromMinorUnits(receipt.taxMinor, currency) : null,
    tipAmount: receipt ? fromMinorUnits(receipt.tipMinor, currency) : null,
    discountAmount: receipt ? fromMinorUnits(receipt.discountMinor, currency) : null,
  };
};

const currentDraft = (draft: ReceiptDraft | null, entry: LedgerEntry): ReceiptDraft =>
  draft !== null && draft.receiptId === (entry.receipt?.receiptId ?? null)
    ? draft
    : draftFromEntry(entry);

const resolveEntryAndGroup = (
  workspace: WorkspaceSnapshot,
  groupId: string,
  entryId: string,
): { readonly group: GroupSnapshot; readonly entry: LedgerEntry } | null => {
  const group = workspace.groups.find((g) => g.groupId === groupId);
  const entry = findEntry(workspace, entryId);
  return group && entry ? { group, entry } : null;
};

const renderUploadControl = (h: Html.H<ReceiptAssignerMsg>, label: string, uploading: boolean) =>
  FilePicker(h, {
    ariaLabel: label,
    label: uploading ? messages.receipt.uploading : label,
    accept: ["image/jpeg", "image/png", "image/webp", "text/plain", ".txt"],
    maxSize: ByteSize.mebibytes(8),
    busy: uploading,
    onPick: (file) => ReceiptAssignerMessage.PickedFile({ file }),
  });

const renderPreviewBody = (h: Html.H<ReceiptAssignerMsg>, preview: ReceiptPreview) => {
  if (preview.contentType === "text/plain") {
    return h.pre
      .class(
        "max-h-56 overflow-auto rounded-md border border-surface-border bg-surface-canvas p-2.5 font-mono text-xs text-text-primary whitespace-pre-wrap",
      )
      .children(decodeBase64Utf8(preview.dataBase64));
  }
  return h.img
    .attr("src", `data:${preview.contentType};base64,${preview.dataBase64}`)
    .attr("alt", messages.receipt.image)
    .class(
      "max-h-64 w-full rounded-md border border-surface-border bg-surface-canvas object-contain",
    );
};

const renderMemberChip = (
  h: Html.H<ReceiptAssignerMsg>,
  index: number,
  member: MemberBalance,
  active: boolean,
) =>
  h.button
    .attr("type", "button")
    .attr("aria-pressed", active ? "true" : "false")
    .attr("aria-label", messages.receipt.personForItem(member.name, index + 1))
    .class(
      "min-h-[32px] rounded-pill border px-2.5 py-0.5 text-small font-medium transition-colors",
      FOCUS_RING_CLS,
      active
        ? "border-action-primary bg-action-primary text-text-inverse"
        : "border-surface-border bg-surface-canvas text-text-secondary hover:text-text-primary",
    )
    .on("click", ReceiptAssignerMessage.ToggledAssignee({ index, userId: member.userId }))
    .children(member.name);

const renderLineItemRow = (
  h: Html.H<ReceiptAssignerMsg>,
  opts: {
    readonly index: number;
    readonly item: ReceiptLineItem;
    readonly currency: string;
    readonly members: readonly MemberBalance[];
  },
) => {
  const { index, item, currency, members } = opts;
  const allSelected =
    members.length > 0 && members.every((m) => item.assignedTo.includes(m.userId));

  return h.div
    .class("space-y-2 rounded-md border border-surface-border bg-surface-canvas p-2.5")
    .children(
      Inline(h, {
        justify: "between",
        align: "center",
        gap: "sm",
        children: [
          Text(h, {
            variant: "body",
            weight: "medium",
            truncate: true,
            children: item.name,
          }),
          Inline(h, {
            align: "center",
            gap: "xs",
            children: [
              Text(h, {
                variant: "small",
                weight: "semibold",
                tabular: true,
                children: formatMinor(item.totalMinor, currency),
              }),
              Button(h, {
                variant: "ghost",
                size: "sm",
                ariaLabel: messages.receipt.removeItem(item.name),
                onPress: ReceiptAssignerMessage.RemovedItem({ index }),
                children: "×",
              }),
            ],
          }),
        ],
      }),
      h.div.class("flex flex-wrap gap-1.5").children(
        h.button
          .attr("type", "button")
          .attr("aria-pressed", allSelected ? "true" : "false")
          .attr("aria-label", messages.receipt.everyoneFor(item.name))
          .class(
            "min-h-[32px] rounded-pill border px-2 py-0.5 text-small font-medium transition-colors",
            FOCUS_RING_CLS,
            allSelected
              ? "border-action-primary bg-action-primary text-text-inverse"
              : "border-surface-border bg-surface-card text-text-secondary hover:text-text-primary",
          )
          .on("click", ReceiptAssignerMessage.ToggledAllAssignees({ index }))
          .children(messages.receipt.everyone),
        ...members.map((member) =>
          renderMemberChip(h, index, member, item.assignedTo.includes(member.userId)),
        ),
      ),
    );
};

const previewToggleLabel = (loadingPreview: boolean, previewOpen: boolean): string => {
  if (loadingPreview) return messages.loading.loading;
  return previewOpen ? messages.receipt.hide : messages.receipt.view;
};

const renderReceiptHeader = (
  h: Html.H<ReceiptAssignerMsg>,
  opts: {
    readonly merchant: string | null | undefined;
    readonly hasReceipt: boolean;
    readonly uploading: boolean;
    readonly reparsing: boolean;
    readonly loadingPreview: boolean;
    readonly previewOpen: boolean;
  },
) =>
  Inline(h, {
    justify: "between",
    align: "center",
    gap: "sm",
    children: [
      Text(h, {
        variant: "small",
        weight: "semibold",
        children: opts.merchant ? messages.receipt.from(opts.merchant) : messages.receipt.items,
      }),
      Inline(h, {
        align: "center",
        gap: "xs",
        children: [
          opts.hasReceipt &&
            Button(h, {
              variant: "link",
              size: "sm",
              disabled: opts.loadingPreview,
              onPress: ReceiptAssignerMessage.ClickedTogglePreview(),
              children: previewToggleLabel(opts.loadingPreview, opts.previewOpen),
            }),
          opts.hasReceipt &&
            Button(h, {
              variant: "ghost",
              size: "sm",
              disabled: opts.uploading || opts.reparsing,
              onPress: ReceiptAssignerMessage.ClickedReparse(),
              children: opts.reparsing ? messages.receipt.reading : messages.receipt.readAgain,
            }),
          renderUploadControl(
            h,
            opts.hasReceipt ? messages.receipt.replace : messages.receipt.upload,
            opts.uploading,
          ),
        ],
      }),
    ],
  });

const renderSplitSummaryCard = (
  h: Html.H<ReceiptAssignerMsg>,
  opts: {
    readonly entry: LedgerEntry;
    readonly group: GroupSnapshot;
    readonly splitResult: ReturnType<typeof splitReceiptPreview>;
    readonly baseShares: ReadonlyArray<{
      readonly userId: string;
      readonly amountMinor: number;
    }> | null;
  },
) => {
  if (!opts.splitResult.ok) return false;
  const { entry, group, splitResult, baseShares } = opts;
  return h.div
    .class("space-y-1.5 rounded-md border border-surface-border bg-surface-canvas p-2.5")
    .children(
      KeyValueRow(h, {
        size: "sm",
        label: messages.receipt.total,
        value: formatMinor(splitResult.grandTotalMinor, entry.currency),
      }),
      splitResult.grandTotalMinor !== entry.amountMinor &&
        Text(h, {
          as: "p",
          variant: "small",
          tone: "secondary",
          tabular: true,
          children: messages.receipt.updatesTotal(
            formatMinor(entry.amountMinor, entry.currency),
            formatMinor(splitResult.grandTotalMinor, entry.currency),
          ),
        }),
      Divider(h, { spacing: "sm" }),
      ...(baseShares ?? []).map((share) => {
        const memberName =
          group.members.find((m) => m.userId === share.userId)?.name ?? messages.people.member;
        return KeyValueRow(h, {
          size: "sm",
          boldValue: false,
          label: memberName,
          value: formatMinor(share.amountMinor, entry.baseCurrency),
        });
      }),
    );
};

const renderAdjustmentsGrid = (
  h: Html.H<ReceiptAssignerMsg>,
  opts: {
    readonly currency: string;
    readonly taxAmount: number | null;
    readonly tipAmount: number | null;
    readonly discountAmount: number | null;
    readonly exp: number;
    readonly step: number;
  },
) =>
  h.div.class("grid grid-cols-3 gap-2").children(
    NumberInputField(h, {
      key: "receipt-tax",
      label: messages.receipt.tax(opts.currency),
      name: "receipt-tax",
      value: opts.taxAmount,
      placeholder: exampleAmount(0),
      step: opts.step,
      fractionDigits: opts.exp,
      onChange: (value) => ReceiptAssignerMessage.ChangedTax({ value }),
    }),
    NumberInputField(h, {
      key: "receipt-tip",
      label: messages.receipt.tip(opts.currency),
      name: "receipt-tip",
      value: opts.tipAmount,
      placeholder: exampleAmount(0),
      step: opts.step,
      fractionDigits: opts.exp,
      onChange: (value) => ReceiptAssignerMessage.ChangedTip({ value }),
    }),
    NumberInputField(h, {
      key: "receipt-discount",
      label: messages.receipt.discount(opts.currency),
      name: "receipt-discount",
      value: opts.discountAmount,
      placeholder: exampleAmount(0),
      step: opts.step,
      fractionDigits: opts.exp,
      onChange: (value) => ReceiptAssignerMessage.ChangedDiscount({ value }),
    }),
  );

const computeBaseShares = (opts: {
  readonly entry: LedgerEntry;
  readonly origTotalMinor: number;
  readonly origShares: ReadonlyArray<{ readonly userId: string; readonly amountMinor: number }>;
}): ReadonlyArray<{ readonly userId: string; readonly amountMinor: number }> | null => {
  const { entry, origTotalMinor, origShares } = opts;
  if (entry.currency === entry.baseCurrency) {
    return origShares;
  }
  const baseMinor =
    origTotalMinor === entry.amountMinor
      ? entry.baseAmountMinor
      : convertToBaseMinor(origTotalMinor, entry.currency, entry.baseCurrency, entry.fxRateValue);
  if (baseMinor === null) return null;
  if (baseMinor === origTotalMinor) return origShares;
  return splitWeightedWithPayer(
    baseMinor,
    origShares.map((s) => ({ userId: s.userId, weight: s.amountMinor })),
    entry.payerId,
  );
};

export const ReceiptItemAssigner = Html.component({
  name: "ReceiptItemAssigner",
  props: Schema.Struct({
    groupId: Schema.String,
    entryId: Schema.String,
    receiptId: Schema.optional(Schema.String),
    startOpen: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({
    draft: Schema.NullOr(ReceiptDraft),
    previewOpen: Schema.Boolean,
    manualOpen: Schema.Boolean,
    newItemName: Schema.String,
    newItemAmount: Schema.NullOr(Schema.Number),
  }),
  message: ReceiptAssignerMessage,
  reads: { workspace: WorkspaceAtom },
  queries: {
    preview: {
      query: ReceiptPreviewQuery,
      args: ({ model, props }) =>
        model.previewOpen && props.receiptId !== undefined
          ? { groupId: props.groupId, receiptId: props.receiptId }
          : undefined,
    },
  },
}).make({
  init: ({ props }) => ({
    draft: null,
    previewOpen: false,
    manualOpen: props.startOpen ?? false,
    newItemName: "",
    newItemAmount: null,
  }),
  update: {
    PickedFile: ($, { file }) =>
      $.evolve({ draft: null, previewOpen: false }).run(
        UploadReceipt.make({
          groupId: $.props.groupId,
          expenseId: $.props.entryId,
          file,
        }).pipe(
          Command.match({
            onSuccess: (workspace) =>
              ReceiptAssignerMessage.UpdatedWorkspace({ workspace, clearDraft: true }),
            onFailure: (error) => ReceiptAssignerMessage.Failed({ error }),
          }),
        ),
      ),
    ClickedTogglePreview: ($) => $.evolve({ previewOpen: !$.model.previewOpen }),
    ClickedReparse: ($) => {
      const ctx = resolveEntryAndGroup($.reads.workspace, $.props.groupId, $.props.entryId);
      const receiptId = ctx?.entry.receipt?.receiptId;
      if (!receiptId) return $;
      return $.evolve({ draft: null }).run(
        ReparseReceipt.make({ groupId: $.props.groupId, receiptId }).pipe(
          Command.match({
            onSuccess: (workspace) =>
              ReceiptAssignerMessage.UpdatedWorkspace({ workspace, clearDraft: true }),
            onFailure: (error) => ReceiptAssignerMessage.Failed({ error }),
          }),
        ),
      );
    },
    ClickedOpenManual: ($) => $.evolve({ manualOpen: true }),
    ToggledAssignee: ($, { index, userId }) => {
      const ctx = resolveEntryAndGroup($.reads.workspace, $.props.groupId, $.props.entryId);
      if (!ctx) return $;
      const draft = currentDraft($.model.draft, ctx.entry);
      const items = draft.items.map((item, idx) => {
        if (idx !== index) return item;
        const exists = item.assignedTo.includes(userId);
        const assignedTo = exists
          ? item.assignedTo.filter((id) => id !== userId)
          : [...item.assignedTo, userId];
        return { ...item, assignedTo };
      });
      return $.evolve({ draft: { ...draft, items } });
    },
    ToggledAllAssignees: ($, { index }) => {
      const ctx = resolveEntryAndGroup($.reads.workspace, $.props.groupId, $.props.entryId);
      if (!ctx) return $;
      const draft = currentDraft($.model.draft, ctx.entry);
      const memberIds = ctx.group.members.map((m) => m.userId);
      const items = draft.items.map((item, idx) => {
        if (idx !== index) return item;
        const allSelected = memberIds.every((id) => item.assignedTo.includes(id));
        return { ...item, assignedTo: allSelected ? [] : memberIds };
      });
      return $.evolve({ draft: { ...draft, items } });
    },
    RemovedItem: ($, { index }) => {
      const ctx = resolveEntryAndGroup($.reads.workspace, $.props.groupId, $.props.entryId);
      if (!ctx) return $;
      const draft = currentDraft($.model.draft, ctx.entry);
      return $.evolve({
        draft: { ...draft, items: draft.items.filter((_, idx) => idx !== index) },
      });
    },
    ChangedNewItemName: ($, { value }) => $.evolve({ newItemName: value }),
    ChangedNewItemAmount: ($, { value }) => $.evolve({ newItemAmount: value }),
    SubmittedNewItem: ($) => {
      const ctx = resolveEntryAndGroup($.reads.workspace, $.props.groupId, $.props.entryId);
      if (!ctx) return $;
      const name = $.model.newItemName.trim();
      const minor = toMinorUnits($.model.newItemAmount, ctx.entry.currency);
      if (name.length === 0 || $.model.newItemAmount === null || minor < 0) return $;
      const draft = currentDraft($.model.draft, ctx.entry);
      const nextItem: ReceiptLineItem = {
        name,
        totalMinor: minor,
        assignedTo: ctx.group.members.map((m) => m.userId),
      };
      return $.evolve({
        draft: { ...draft, items: [...draft.items, nextItem] },
        newItemName: "",
        newItemAmount: null,
      });
    },
    ChangedTax: ($, { value }) => {
      const ctx = resolveEntryAndGroup($.reads.workspace, $.props.groupId, $.props.entryId);
      if (!ctx) return $;
      const draft = currentDraft($.model.draft, ctx.entry);
      return $.evolve({ draft: { ...draft, taxAmount: value } });
    },
    ChangedTip: ($, { value }) => {
      const ctx = resolveEntryAndGroup($.reads.workspace, $.props.groupId, $.props.entryId);
      if (!ctx) return $;
      const draft = currentDraft($.model.draft, ctx.entry);
      return $.evolve({ draft: { ...draft, tipAmount: value } });
    },
    ChangedDiscount: ($, { value }) => {
      const ctx = resolveEntryAndGroup($.reads.workspace, $.props.groupId, $.props.entryId);
      if (!ctx) return $;
      const draft = currentDraft($.model.draft, ctx.entry);
      return $.evolve({ draft: { ...draft, discountAmount: value } });
    },
    ClickedApply: ($) => {
      const ctx = resolveEntryAndGroup($.reads.workspace, $.props.groupId, $.props.entryId);
      if (!ctx) return $;
      const draft = currentDraft($.model.draft, ctx.entry);
      const currency = ctx.entry.currency;
      const taxMinor = toMinorUnits(draft.taxAmount, currency);
      const tipMinor = toMinorUnits(draft.tipAmount, currency);
      const discountMinor = toMinorUnits(draft.discountAmount, currency);
      const result = splitReceiptPreview({
        items: draft.items,
        taxMinor,
        tipMinor,
        discountMinor,
        paidBy: ctx.entry.payerId,
      });
      if (!result.ok) return $;
      return $.run(
        ApplyReceiptSplit.make({
          groupId: ctx.entry.groupId,
          expenseId: ctx.entry.id,
          receiptId: ctx.entry.receipt?.receiptId ?? crypto.randomUUID(),
          merchant: ctx.entry.receipt?.merchant ?? null,
          items: draft.items,
          taxMinor,
          tipMinor,
          discountMinor,
        }).pipe(
          Command.match({
            onSuccess: (workspace) =>
              ReceiptAssignerMessage.UpdatedWorkspace({ workspace, clearDraft: true }),
            onFailure: (error) => ReceiptAssignerMessage.Failed({ error }),
          }),
        ),
      );
    },
    UpdatedWorkspace: ($, { workspace, clearDraft }) =>
      $.evolve(clearDraft ? { draft: null } : {}).run(WorkspaceAtom.set(workspace)),
    Failed: ($, { error }) =>
      error._tag === "Unauthenticated"
        ? $.run(SessionErrorAtom.set(error.message))
        : $.run(toastError(error.message)),
  },
  view: (h, model) => {
    const ctx = resolveEntryAndGroup(h.reads.workspace, h.props.groupId, h.props.entryId);
    if (!ctx) return h.span.attr("hidden", "");
    const { group, entry } = ctx;
    const receipt = entry.receipt;
    const draft = currentDraft(model.draft, entry);
    const uploading = h.isRunning(UploadReceipt);
    const reparsing = h.isRunning(ReparseReceipt);
    const isExpanded = receipt !== null || model.manualOpen || draft.items.length > 0;

    if (!isExpanded) {
      return h.div.class("mt-4 border-t border-surface-hairline pt-3").children(
        Inline(h, {
          justify: "between",
          align: "center",
          gap: "sm",
          children: [
            renderUploadControl(h, messages.receipt.upload, uploading),
            Button(h, {
              variant: "ghost",
              size: "sm",
              touchTarget: true,
              onPress: ReceiptAssignerMessage.ClickedOpenManual(),
              children: messages.receipt.enterByHand,
            }),
          ],
        }),
      );
    }

    const currency = entry.currency;
    const exp = currencyExponent(currency);
    const step = 1 / 10 ** exp;
    const taxMinor = toMinorUnits(draft.taxAmount, currency);
    const tipMinor = toMinorUnits(draft.tipAmount, currency);
    const discountMinor = toMinorUnits(draft.discountAmount, currency);
    const splitResult = splitReceiptPreview({
      items: draft.items,
      taxMinor,
      tipMinor,
      discountMinor,
      paidBy: entry.payerId,
    });
    const baseShares = splitResult.ok
      ? computeBaseShares({
          entry,
          origTotalMinor: splitResult.grandTotalMinor,
          origShares: splitResult.shares,
        })
      : null;
    const previewState = model.previewOpen
      ? {
          loading: AsyncResult.isInitial(h.queries.preview),
          data: AsyncResult.isSuccess(h.queries.preview) ? h.queries.preview.value : null,
          error: queryErrorMessage(h.queries.preview),
        }
      : { loading: false, data: null, error: null };
    const canAddNewItem = model.newItemName.trim().length > 0 && model.newItemAmount !== null;

    return h.div.class("mt-4 space-y-3 border-t border-surface-hairline pt-3").children(
      renderReceiptHeader(h, {
        merchant: receipt?.merchant,
        hasReceipt: receipt !== null,
        uploading,
        reparsing,
        loadingPreview: previewState.loading,
        previewOpen: model.previewOpen,
      }),
      previewState.error !== null && Alert(h, { tone: "danger", message: previewState.error }),
      previewState.data !== null && renderPreviewBody(h, previewState.data),
      receipt?.needsReview &&
        Alert(h, {
          tone: "warning",
          role: "status",
          message:
            receipt.items.length === 0 ? messages.receipt.savedEmpty : messages.receipt.assignItems,
        }),
      draft.items.length > 0 &&
        Stack(h, {
          gap: "xs",
          children: draft.items.map((item, index) =>
            renderLineItemRow(h, { index, item, currency, members: group.members }),
          ),
        }),
      h.div.class("grid grid-cols-[1fr_5.25rem_auto] items-center gap-1.5").children(
        h.input
          .attr("type", "text")
          .attr("aria-label", messages.receipt.itemName)
          .attr("placeholder", messages.receipt.addItem)
          .class(INPUT_BASE_CLS)
          .value(model.newItemName)
          .on("input", ({ value }) => ReceiptAssignerMessage.ChangedNewItemName({ value })),
        NumberInputField(h, {
          key: "new-item-price",
          label: messages.receipt.itemPrice,
          name: "new-item-price",
          hideLabel: true,
          value: model.newItemAmount,
          placeholder: exampleAmount(0),
          step,
          fractionDigits: exp,
          onChange: (value) => ReceiptAssignerMessage.ChangedNewItemAmount({ value }),
        }),
        Button(h, {
          variant: "secondary",
          size: "sm",
          disabled: !canAddNewItem,
          onPress: ReceiptAssignerMessage.SubmittedNewItem(),
          children: messages.actions.add,
        }),
      ),
      renderAdjustmentsGrid(h, {
        currency,
        taxAmount: draft.taxAmount,
        tipAmount: draft.tipAmount,
        discountAmount: draft.discountAmount,
        exp,
        step,
      }),
      FormMessage(h, splitResult.ok ? null : splitResult.error),
      renderSplitSummaryCard(h, { entry, group, splitResult, baseShares }),
      Button(h, {
        variant: "primary",
        size: "sm",
        fullWidth: true,
        touchTarget: true,
        disabled: !splitResult.ok || baseShares === null,
        onPress: ReceiptAssignerMessage.ClickedApply(),
        children: messages.receipt.apply,
      }),
    );
  },
});
