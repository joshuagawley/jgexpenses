import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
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
    h.dialog
      .modal(true)
      .attr("aria-labelledby", "split-bank-title")
      .class(
        "m-auto w-[calc(100%-2rem)] max-w-[400px] rounded-lg border border-surface-border bg-surface-card p-6 text-text-primary shadow-xl",
      )
      .on("cancel", SplitBankMessage.Cancelled())
      .children(
        h.form.on("submit", SplitBankMessage.Submitted()).children(
          h.h3
            .attr("id", "split-bank-title")
            .class("mb-1 text-body font-bold text-text-primary")
            .children("Split transaction"),
          h.p
            .class("mb-4 text-body text-text-secondary tabular-nums")
            .children(`${h.props.item.merchant} · ${formatMinor(h.props.item.amountMinor, "GBP")}`),
          h.label.class("block space-y-1").children(
            h.span.class("text-small font-semibold text-text-secondary").children("Group"),
            h.select
              .attr("name", "groupId")
              .class(
                "w-full rounded-md border border-action-secondary-border bg-surface-input px-3 py-2 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring",
              )
              .value(model.targetGroupId)
              .on("change", ({ value }) => SplitBankMessage.ChangedGroup({ groupId: value }))
              .children(
                ...h.props.groups.map((grp) =>
                  h.option.attr("value", grp.groupId).children(grp.name),
                ),
              ),
          ),
          h.div
            .class("mt-5 flex justify-end gap-2")
            .children(
              h.button
                .attr("type", "button")
                .class(
                  "rounded-md border border-action-secondary-border bg-action-secondary-bg px-3 py-2 text-body font-medium text-text-primary hover:bg-surface-canvas",
                )
                .on("click", SplitBankMessage.Cancelled())
                .children("Cancel"),
              h.button
                .attr("type", "submit")
                .class(
                  "rounded-md bg-action-primary px-3.5 py-2 text-body font-semibold text-text-inverse hover:bg-action-primary-hover",
                )
                .children("Split equally"),
            ),
        ),
      ),
});
