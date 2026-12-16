import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { DialogFooter, LABEL_TEXT_CLS, modalDialog, SELECT_CLS } from "../design/FormPrimitives.ts";
import { formatMinor } from "../design/MoneyText.ts";
import { BankTransaction, GroupSnapshot } from "../services/ExpenseSync.ts";

const SplitBankMessage = UiSchema.TaggedEnum({
  ChangedGroup: { groupId: Schema.String },
  Submitted: {},
  Cancelled: {},
});

export const SplitBankEvents = UiSchema.TaggedEnum({
  Submitted: { bankId: Schema.String, groupId: Schema.String },
  Cancelled: {},
});

export const SplitBankDialog = Html.component({
  name: "SplitBankDialog",
  props: Schema.Struct({
    item: BankTransaction,
    groups: Schema.Array(GroupSnapshot),
    defaultGroupId: Schema.String,
  }),
  model: Schema.Struct({
    targetGroupId: Schema.String,
  }),
  message: SplitBankMessage,
  events: SplitBankEvents,
}).make({
  init: ($) => ({
    targetGroupId: $.props.defaultGroupId || $.props.groups[0]?.groupId || "",
  }),
  update: {
    ChangedGroup: ($, { groupId }) => $.evolve({ targetGroupId: groupId }),
    Cancelled: ($) => $.emit(SplitBankEvents.Cancelled()),
    Submitted: ($) => {
      const groupId = $.model.targetGroupId || $.props.groups[0]?.groupId;
      if (!groupId) return $.emit(SplitBankEvents.Cancelled());
      return $.emit(SplitBankEvents.Submitted({ bankId: $.props.item.id, groupId }));
    },
  },
  view: (h, model) =>
    modalDialog(h, "split-bank-title", SplitBankMessage.Cancelled()).children(
      h.form.on("submit", SplitBankMessage.Submitted()).children(
        h.h3
          .attr("id", "split-bank-title")
          .class("mb-1 text-body font-bold text-text-primary")
          .children("Split transaction"),
        h.p
          .class("mb-4 text-body text-text-secondary tabular-nums")
          .children(`${h.props.item.merchant} · ${formatMinor(h.props.item.amountMinor, "GBP")}`),
        h.label.class("block space-y-1").children(
          h.span.class(LABEL_TEXT_CLS).children("Group"),
          h.select
            .attr("name", "groupId")
            .class(SELECT_CLS)
            .value(model.targetGroupId)
            .on("change", ({ value }) => SplitBankMessage.ChangedGroup({ groupId: value }))
            .children(
              ...h.props.groups.map((grp) =>
                h.option.attr("value", grp.groupId).children(grp.name),
              ),
            ),
        ),
        DialogFooter(h, {
          cancelLabel: "Cancel",
          onCancel: SplitBankMessage.Cancelled(),
          submitLabel: "Split equally",
        }),
      ),
    ),
});
