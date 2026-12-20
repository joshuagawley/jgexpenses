import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { formatMinor } from "#/design/MoneyText.ts";
import {
  GroupSnapshot,
  LedgerEntry,
  type MemberBalance,
  ReceiptLineItem,
  ReceiptPreview,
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
  FOCUS_RING_CLS,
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
});

type ReceiptAssignerMsg = typeof ReceiptAssignerMessage.Type;

export const ReceiptAssignerEvents = UiSchema.TaggedEnum({
  UploadedFile: { file: Schema.instanceOf(File) },
  RequestedPreview: { receiptId: Schema.String },
  ClearedPreview: {},
  RequestedReparse: { receiptId: Schema.String },
  OpenedManual: {},
  Applied: {
    receiptId: Schema.String,
    merchant: Schema.NullOr(Schema.String),
    items: Schema.Array(ReceiptLineItem),
    taxMinor: Schema.Number,
    tipMinor: Schema.Number,
    discountMinor: Schema.Number,
  },
});

const renderUploadControl = (h: Html.H<ReceiptAssignerMsg>, label: string, uploading: boolean) =>
  h.label
    .class(
      "inline-flex min-h-[44px] sm:min-h-0 cursor-pointer items-center justify-center rounded-md border border-action-secondary-border bg-action-secondary-bg px-2.5 py-1.5 text-small font-medium text-text-primary transition-colors hover:bg-surface-canvas",
      FOCUS_RING_CLS,
      uploading ? "pointer-events-none opacity-50" : "",
    )
    .children(
      h.input
        .attr("type", "file")
        .attr("accept", "image/jpeg,image/png,image/webp,text/plain,.txt")
        .attr("aria-label", label)
        .disabled(uploading)
        .class("sr-only")
        .value("")
        .on("change", ({ files }) => {
          const file = files[0];
          return file ? ReceiptAssignerMessage.PickedFile({ file }) : undefined;
        }),
      h.span.children(uploading ? "Uploading…" : label),
    );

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
    .attr("alt", "Uploaded receipt")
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
    .attr("aria-label", `${member.name} for item ${index + 1}`)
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
                ariaLabel: `Remove ${item.name}`,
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
          .attr("aria-label", `All for ${item.name}`)
          .class(
            "min-h-[32px] rounded-pill border px-2 py-0.5 text-small font-medium transition-colors",
            FOCUS_RING_CLS,
            allSelected
              ? "border-action-primary bg-action-primary text-text-inverse"
              : "border-surface-border bg-surface-card text-text-secondary hover:text-text-primary",
          )
          .on("click", ReceiptAssignerMessage.ToggledAllAssignees({ index }))
          .children("All"),
        ...members.map((member) =>
          renderMemberChip(h, index, member, item.assignedTo.includes(member.userId)),
        ),
      ),
    );
};

const previewToggleLabel = (loadingPreview: boolean, previewOpen: boolean): string => {
  if (loadingPreview) return "Loading…";
  return previewOpen ? "Hide receipt" : "View receipt";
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
        children: opts.merchant ? `Receipt · ${opts.merchant}` : "Receipt items",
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
              children: opts.reparsing ? "Re-parsing…" : "Re-parse",
            }),
          renderUploadControl(
            h,
            opts.hasReceipt ? "Replace receipt" : "Upload receipt",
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
  if (!opts.splitResult.ok) {
    return Text(h, {
      as: "p",
      variant: "small",
      className: "text-money-debt",
      children: opts.splitResult.error,
    });
  }
  const { entry, group, splitResult, baseShares } = opts;
  return h.div
    .class("space-y-1.5 rounded-md border border-surface-border bg-surface-canvas p-2.5")
    .children(
      KeyValueRow(h, {
        size: "sm",
        label: "Itemized total",
        value: formatMinor(splitResult.grandTotalMinor, entry.currency),
      }),
      splitResult.grandTotalMinor !== entry.amountMinor &&
        Text(h, {
          as: "p",
          variant: "small",
          tone: "secondary",
          tabular: true,
          children: `Updates expense total from ${formatMinor(entry.amountMinor, entry.currency)} to ${formatMinor(splitResult.grandTotalMinor, entry.currency)}.`,
        }),
      Divider(h, { spacing: "sm" }),
      ...(baseShares ?? []).map((share) => {
        const memberName = group.members.find((m) => m.userId === share.userId)?.name ?? "Member";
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
      label: `Tax (${opts.currency})`,
      name: "receipt-tax",
      value: opts.taxAmount,
      placeholder: "0.00",
      min: 0,
      step: opts.step,
      format: { minimumFractionDigits: 0, maximumFractionDigits: opts.exp },
      onChange: (value) => ReceiptAssignerMessage.ChangedTax({ value }),
    }),
    NumberInputField(h, {
      key: "receipt-tip",
      label: `Tip (${opts.currency})`,
      name: "receipt-tip",
      value: opts.tipAmount,
      placeholder: "0.00",
      min: 0,
      step: opts.step,
      format: { minimumFractionDigits: 0, maximumFractionDigits: opts.exp },
      onChange: (value) => ReceiptAssignerMessage.ChangedTip({ value }),
    }),
    NumberInputField(h, {
      key: "receipt-discount",
      label: `Discount (${opts.currency})`,
      name: "receipt-discount",
      value: opts.discountAmount,
      placeholder: "0.00",
      min: 0,
      step: opts.step,
      format: { minimumFractionDigits: 0, maximumFractionDigits: opts.exp },
      onChange: (value) => ReceiptAssignerMessage.ChangedDiscount({ value }),
    }),
  );

const computeBaseShares = (opts: {
  readonly entry: LedgerEntry;
  readonly group: GroupSnapshot;
  readonly origTotalMinor: number;
  readonly origShares: ReadonlyArray<{ readonly userId: string; readonly amountMinor: number }>;
}): ReadonlyArray<{ readonly userId: string; readonly amountMinor: number }> | null => {
  const { entry, group, origTotalMinor, origShares } = opts;
  if (entry.currency === entry.baseCurrency) {
    return origShares;
  }
  const baseMinor =
    origTotalMinor === entry.amountMinor
      ? entry.baseAmountMinor
      : convertToBaseMinor(origTotalMinor, entry.currency, entry.baseCurrency, group.fxRates);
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
    group: GroupSnapshot,
    entry: LedgerEntry,
    uploading: Schema.Boolean,
    reparsing: Schema.optional(Schema.Boolean),
    loadingPreview: Schema.Boolean,
    preview: Schema.NullOr(ReceiptPreview),
    startOpen: Schema.Boolean,
  }),
  model: Schema.Struct({
    items: Schema.Array(ReceiptLineItem),
    taxAmount: Schema.NullOr(Schema.Number),
    tipAmount: Schema.NullOr(Schema.Number),
    discountAmount: Schema.NullOr(Schema.Number),
    newItemName: Schema.String,
    newItemAmount: Schema.NullOr(Schema.Number),
  }),
  message: ReceiptAssignerMessage,
  events: ReceiptAssignerEvents,
}).make({
  init: ($) => {
    const receipt = $.props.entry.receipt;
    const currency = $.props.entry.currency;
    return {
      items: receipt ? receipt.items.map((i) => ({ ...i, assignedTo: [...i.assignedTo] })) : [],
      taxAmount: receipt ? fromMinorUnits(receipt.taxMinor, currency) : null,
      tipAmount: receipt ? fromMinorUnits(receipt.tipMinor, currency) : null,
      discountAmount: receipt ? fromMinorUnits(receipt.discountMinor, currency) : null,
      newItemName: "",
      newItemAmount: null,
    };
  },
  update: {
    PickedFile: ($, { file }) => $.emit(ReceiptAssignerEvents.UploadedFile({ file })),
    ClickedTogglePreview: ($) => {
      const receiptId = $.props.entry.receipt?.receiptId;
      if (!receiptId) return $;
      if ($.props.preview?.receiptId === receiptId) {
        return $.emit(ReceiptAssignerEvents.ClearedPreview());
      }
      return $.emit(ReceiptAssignerEvents.RequestedPreview({ receiptId }));
    },
    ClickedReparse: ($) => {
      const receiptId = $.props.entry.receipt?.receiptId;
      if (!receiptId || $.props.uploading || $.props.reparsing) return $;
      return $.emit(ReceiptAssignerEvents.RequestedReparse({ receiptId }));
    },
    ClickedOpenManual: ($) => $.emit(ReceiptAssignerEvents.OpenedManual()),
    ToggledAssignee: ($, { index, userId }) => {
      const nextItems = $.model.items.map((item, idx) => {
        if (idx !== index) return item;
        const exists = item.assignedTo.includes(userId);
        const assignedTo = exists
          ? item.assignedTo.filter((id) => id !== userId)
          : [...item.assignedTo, userId];
        return { ...item, assignedTo };
      });
      return $.evolve({ items: nextItems });
    },
    ToggledAllAssignees: ($, { index }) => {
      const memberIds = $.props.group.members.map((m) => m.userId);
      const nextItems = $.model.items.map((item, idx) => {
        if (idx !== index) return item;
        const allSelected = memberIds.every((id) => item.assignedTo.includes(id));
        return { ...item, assignedTo: allSelected ? [] : memberIds };
      });
      return $.evolve({ items: nextItems });
    },
    RemovedItem: ($, { index }) =>
      $.evolve({ items: $.model.items.filter((_, idx) => idx !== index) }),
    ChangedNewItemName: ($, { value }) => $.evolve({ newItemName: value }),
    ChangedNewItemAmount: ($, { value }) => $.evolve({ newItemAmount: value }),
    SubmittedNewItem: ($) => {
      const name = $.model.newItemName.trim();
      const minor = toMinorUnits($.model.newItemAmount, $.props.entry.currency);
      if (name.length === 0 || $.model.newItemAmount === null || minor < 0) {
        return $;
      }
      const nextItem: ReceiptLineItem = {
        name,
        totalMinor: minor,
        assignedTo: $.props.group.members.map((m) => m.userId),
      };
      return $.evolve({
        items: [...$.model.items, nextItem],
        newItemName: "",
        newItemAmount: null,
      });
    },
    ChangedTax: ($, { value }) => $.evolve({ taxAmount: value }),
    ChangedTip: ($, { value }) => $.evolve({ tipAmount: value }),
    ChangedDiscount: ($, { value }) => $.evolve({ discountAmount: value }),
    ClickedApply: ($) => {
      const currency = $.props.entry.currency;
      const taxMinor = toMinorUnits($.model.taxAmount, currency);
      const tipMinor = toMinorUnits($.model.tipAmount, currency);
      const discountMinor = toMinorUnits($.model.discountAmount, currency);
      const result = splitReceiptPreview({
        items: $.model.items,
        taxMinor,
        tipMinor,
        discountMinor,
        paidBy: $.props.entry.payerId,
      });
      if (!result.ok) return $;
      return $.emit(
        ReceiptAssignerEvents.Applied({
          receiptId: $.props.entry.receipt?.receiptId ?? crypto.randomUUID(),
          merchant: $.props.entry.receipt?.merchant ?? null,
          items: $.model.items,
          taxMinor,
          tipMinor,
          discountMinor,
        }),
      );
    },
  },
  view: (h, model) => {
    const { entry, group } = h.props;
    const receipt = entry.receipt;
    const isExpanded = receipt !== null || h.props.startOpen || model.items.length > 0;

    if (!isExpanded) {
      return h.div.class("mt-4 border-t border-surface-hairline pt-3").children(
        Inline(h, {
          justify: "between",
          align: "center",
          gap: "sm",
          children: [
            renderUploadControl(h, "Upload receipt", h.props.uploading),
            Button(h, {
              variant: "ghost",
              size: "sm",
              touchTarget: true,
              onPress: ReceiptAssignerMessage.ClickedOpenManual(),
              children: "Itemize manually",
            }),
          ],
        }),
      );
    }

    const currency = entry.currency;
    const exp = currencyExponent(currency);
    const step = 1 / 10 ** exp;
    const taxMinor = toMinorUnits(model.taxAmount, currency);
    const tipMinor = toMinorUnits(model.tipAmount, currency);
    const discountMinor = toMinorUnits(model.discountAmount, currency);
    const splitResult = splitReceiptPreview({
      items: model.items,
      taxMinor,
      tipMinor,
      discountMinor,
      paidBy: entry.payerId,
    });
    const baseShares = splitResult.ok
      ? computeBaseShares({
          entry,
          group,
          origTotalMinor: splitResult.grandTotalMinor,
          origShares: splitResult.shares,
        })
      : null;
    const previewOpen = receipt !== null && h.props.preview?.receiptId === receipt.receiptId;
    const canAddNewItem = model.newItemName.trim().length > 0 && model.newItemAmount !== null;

    return h.div.class("mt-4 space-y-3 border-t border-surface-hairline pt-3").children(
      renderReceiptHeader(h, {
        merchant: receipt?.merchant,
        hasReceipt: receipt !== null,
        uploading: h.props.uploading,
        reparsing: h.props.reparsing ?? false,
        loadingPreview: h.props.loadingPreview,
        previewOpen,
      }),
      previewOpen && h.props.preview !== null && renderPreviewBody(h, h.props.preview),
      receipt?.needsReview &&
        Alert(h, {
          tone: "warning",
          role: "status",
          message:
            receipt.items.length === 0
              ? "Receipt saved. Add line items below to split item by item."
              : "Assign each item below, then apply to update the expense shares.",
        }),
      model.items.length > 0 &&
        Stack(h, {
          gap: "xs",
          children: model.items.map((item, index) =>
            renderLineItemRow(h, { index, item, currency, members: group.members }),
          ),
        }),
      h.div.class("grid grid-cols-[1fr_84px_auto] items-center gap-1.5").children(
        h.input
          .attr("type", "text")
          .attr("aria-label", "Item name")
          .attr("placeholder", "Add item")
          .class(INPUT_BASE_CLS)
          .value(model.newItemName)
          .on("input", ({ value }) => ReceiptAssignerMessage.ChangedNewItemName({ value })),
        NumberInputField(h, {
          key: "new-item-price",
          label: "Item price",
          name: "new-item-price",
          hideLabel: true,
          value: model.newItemAmount,
          placeholder: "0.00",
          min: 0,
          step,
          format: { minimumFractionDigits: 0, maximumFractionDigits: exp },
          onChange: (value) => ReceiptAssignerMessage.ChangedNewItemAmount({ value }),
        }),
        Button(h, {
          variant: "secondary",
          size: "sm",
          disabled: !canAddNewItem,
          onPress: ReceiptAssignerMessage.SubmittedNewItem(),
          children: "Add",
        }),
      ),
      renderAdjustmentsGrid(h, {
        currency,
        taxAmount: model.taxAmount,
        tipAmount: model.tipAmount,
        discountAmount: model.discountAmount,
        exp,
        step,
      }),
      renderSplitSummaryCard(h, { entry, group, splitResult, baseShares }),
      Button(h, {
        variant: "primary",
        size: "sm",
        fullWidth: true,
        touchTarget: true,
        disabled: !splitResult.ok || baseShares === null,
        onPress: ReceiptAssignerMessage.ClickedApply(),
        children: "Apply itemized split",
      }),
    );
  },
});
