import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { formatMinor } from "#/design/MoneyText.ts";
import { BankTransaction, GroupSnapshot } from "#/services/ExpenseSync.ts";
import { DialogFooter, FormSurface, ModalDialog, SelectField } from "#/ui/index.ts";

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
      title: "Split transaction",
      description: `${h.props.item.merchant} · ${formatMinor(h.props.item.amountMinor, h.props.item.currency)}`,
      onClose: SplitBankMessage.Cancelled(),
      children: () =>
        FormSurface(h, {
          onSubmit: SplitBankMessage.Submitted(),
          children: [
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
          ],
        }),
    }),
});
