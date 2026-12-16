import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Form } from "@effect/ui-kit";
import { Schema } from "effect";
import { DialogFooter, ModalDialog, SelectField } from "../design/FormPrimitives.ts";
import { formatMinor } from "../design/MoneyText.ts";
import { BankTransaction, GroupSnapshot } from "../services/ExpenseSync.ts";

const SplitBankMessage = UiSchema.TaggedEnum({
  RequestedOpenGroup: {},
  RequestedCloseGroup: {},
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
    groupSelectOpen: Schema.Boolean,
  }),
  message: SplitBankMessage,
  events: SplitBankEvents,
}).make({
  init: ($) => ({
    targetGroupId: $.props.defaultGroupId || $.props.groups[0]?.groupId || "",
    groupSelectOpen: false,
  }),
  update: {
    RequestedOpenGroup: ($) => $.evolve({ groupSelectOpen: true }),
    RequestedCloseGroup: ($) => $.evolve({ groupSelectOpen: false }),
    ChangedGroup: ($, { groupId }) => $.evolve({ targetGroupId: groupId, groupSelectOpen: false }),
    Cancelled: ($) => $.emit(SplitBankEvents.Cancelled()),
    Submitted: ($) => {
      const groupId = $.model.targetGroupId || $.props.groups[0]?.groupId;
      if (!groupId) return $.emit(SplitBankEvents.Cancelled());
      return $.emit(SplitBankEvents.Submitted({ bankId: $.props.item.id, groupId }));
    },
  },
  view: (h, model) =>
    ModalDialog(h, {
      onClose: SplitBankMessage.Cancelled(),
      children: (dialog) => [
        Form(h, {
          onEmit: { Submitted: () => SplitBankMessage.Submitted() },
          view: (form) =>
            form.root(h.form).children(
              dialog
                .title(h.h3.class("mb-1 text-body font-bold text-text-primary"))
                .children("Split transaction"),
              dialog
                .description(h.p.class("mb-4 text-body text-text-secondary tabular-nums"))
                .children(
                  `${h.props.item.merchant} · ${formatMinor(h.props.item.amountMinor, "GBP")}`,
                ),
              SelectField(h, {
                key: "group",
                label: "Group",
                name: "groupId",
                open: model.groupSelectOpen,
                value: model.targetGroupId,
                items: h.props.groups.map((grp) => ({
                  value: grp.groupId,
                  label: grp.name,
                })),
                onRequestedOpen: SplitBankMessage.RequestedOpenGroup(),
                onRequestedClose: SplitBankMessage.RequestedCloseGroup(),
                onPicked: (groupId) => SplitBankMessage.ChangedGroup({ groupId }),
              }),
              DialogFooter(h, {
                cancelLabel: "Cancel",
                onCancel: SplitBankMessage.Cancelled(),
                submitLabel: "Split equally",
              }),
            ),
        }),
      ],
    }),
});
