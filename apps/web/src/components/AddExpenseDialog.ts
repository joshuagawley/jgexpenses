import { UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
import { formatMinor } from "#/design/MoneyText.ts";
import {
  fromMinorUnits,
  isSupportedAmount,
  MAX_EXPENSE_AMOUNT,
  toMinorUnits,
  validateAmount,
} from "#/state/amountInput.ts";
import {
  buildCurrencyOptions,
  buildInitialPercentMap,
  buildSplitSpec,
  convertExpense,
  initialFields,
  rateNote,
  SPLIT_MODE_OPTIONS,
  SplitMode,
} from "#/state/expenseFormMath.ts";
import {
  BankTransaction,
  DayRate,
  GroupSnapshot,
  LedgerEntry,
  type MemberBalance,
  SplitSpec,
} from "#/state/ledgerSelectors.ts";
import { currencyExponent, inferSplitDefaults } from "#/state/splitMath.ts";
import {
  CheckboxField,
  DialogFooter,
  FormSurface,
  Inline,
  KeyValueRow,
  ModalDialog,
  NumberInputField,
  SELECT_TRIGGER_CLS,
  SegmentedControl,
  SelectField,
  Stack,
  Text,
  TextField,
} from "#/ui/index.ts";

const ExpenseForm = Validation.make(
  {
    description: {
      required: "Enter a description.",
      rules: [[(v) => v.trim().length > 0, "Enter a description."]],
    },
    currency: {
      required: "Select a currency.",
    },
    payerId: {
      required: "Select who paid.",
    },
    occurredOn: {
      required: "Pick a date.",
    },
  },
  { mode: "onBlur" },
);

const AddExpenseMessage = UiSchema.TaggedEnum({
  ChangedDescription: { value: Schema.String },
  BlurredDescription: {},
  ChangedDate: { value: Schema.String },
  ChangedAmount: { value: Schema.NullOr(Schema.Number) },
  BlurredAmount: {},
  RequestedOpenCurrency: {},
  RequestedCloseCurrency: {},
  SelectedCurrency: { value: Schema.String },
  RequestedOpenPayer: {},
  RequestedClosePayer: {},
  SelectedPayer: { value: Schema.String },
  SelectedSplitMode: { mode: SplitMode },
  ToggledEqualMember: { userId: Schema.String, checked: Schema.Boolean },
  ChangedExactAmount: { userId: Schema.String, value: Schema.NullOr(Schema.Number) },
  ChangedShareWeight: { userId: Schema.String, value: Schema.NullOr(Schema.Number) },
  ChangedPercent: { userId: Schema.String, value: Schema.NullOr(Schema.Number) },
  Submitted: {},
  Cancelled: {},
});

type AddExpenseMsg = typeof AddExpenseMessage.Type;

export const AddExpenseEvents = UiSchema.TaggedEnum({
  Submitted: {
    groupId: Schema.String,
    expenseId: Schema.NullOr(Schema.String),
    paidBy: Schema.String,
    description: Schema.String,
    amountMinor: Schema.Number,
    currency: Schema.String,
    split: SplitSpec,
    occurredOn: Schema.String,
    dayRate: Schema.optional(DayRate),
  },
  RequestedDayRate: { from: Schema.String, to: Schema.String, date: Schema.String },
  Cancelled: {},
});

const renderEqualRow = (
  h: Html.H<AddExpenseMsg>,
  member: MemberBalance,
  checked: boolean,
  shareLabel: string,
) =>
  Inline(h, {
    justify: "between",
    align: "center",
    gap: "sm",
    children: [
      CheckboxField(h, {
        key: `eq-${member.userId}`,
        label: member.name,
        checked,
        onToggle: (next) =>
          AddExpenseMessage.ToggledEqualMember({
            userId: member.userId,
            checked: next,
          }),
      }),
      Text(h, {
        variant: "small",
        tone: checked ? "primary" : "secondary",
        tabular: true,
        children: shareLabel,
      }),
    ],
  });

const renderExactRow = (
  h: Html.H<AddExpenseMsg>,
  member: MemberBalance,
  baseCurrency: string,
  value: number | null,
  baseExp: number,
  baseStep: number,
) =>
  h.div.class("grid grid-cols-[1fr_112px] items-center gap-2").children(
    Text(h, { variant: "body", children: member.name }),
    NumberInputField(h, {
      key: `exact-${member.userId}`,
      label: `${member.name} (${baseCurrency})`,
      name: `exact-${member.userId}`,
      hideLabel: true,
      value,
      placeholder: "0.00",
      min: 0,
      max: MAX_EXPENSE_AMOUNT,
      step: baseStep,
      format: { minimumFractionDigits: 0, maximumFractionDigits: baseExp },
      onChange: (next) =>
        AddExpenseMessage.ChangedExactAmount({ userId: member.userId, value: next }),
    }),
  );

const renderWeightedRow = (
  h: Html.H<AddExpenseMsg>,
  opts: {
    readonly key: string;
    readonly label: string;
    readonly name: string;
    readonly memberName: string;
    readonly value: number | null;
    readonly max: number;
    readonly step: number;
    readonly maxFractionDigits: number;
    readonly shareLabel: string;
    readonly onChange: (value: number | null) => AddExpenseMsg;
  },
) =>
  h.div.class("grid grid-cols-[1fr_84px_76px] items-center gap-2").children(
    Text(h, { variant: "body", children: opts.memberName }),
    NumberInputField(h, {
      key: opts.key,
      label: opts.label,
      name: opts.name,
      hideLabel: true,
      value: opts.value,
      min: 0,
      max: opts.max,
      step: opts.step,
      format: { minimumFractionDigits: 0, maximumFractionDigits: opts.maxFractionDigits },
      onChange: opts.onChange,
    }),
    Text(h, {
      variant: "small",
      tone: "secondary",
      tabular: true,
      className: "text-right",
      children: opts.shareLabel,
    }),
  );

const renderMemberSplitRow = (
  h: Html.H<AddExpenseMsg>,
  opts: {
    readonly member: MemberBalance;
    readonly splitMode: SplitMode;
    readonly baseCurrency: string;
    readonly baseExp: number;
    readonly baseStep: number;
    readonly targetBaseMinor: number | null;
    readonly shareMinor: number;
    readonly equalMemberIds: readonly string[];
    readonly exactAmounts: Readonly<Record<string, number | null>>;
    readonly shareWeights: Readonly<Record<string, number | null>>;
    readonly percentValues: Readonly<Record<string, number | null>>;
  },
) => {
  const { member, targetBaseMinor, shareMinor, baseCurrency } = opts;
  const shareLabel = targetBaseMinor !== null ? formatMinor(shareMinor, baseCurrency) : "—";

  switch (opts.splitMode) {
    case "equal": {
      const checked = opts.equalMemberIds.includes(member.userId);
      const equalLabel =
        targetBaseMinor !== null ? formatMinor(checked ? shareMinor : 0, baseCurrency) : "—";
      return renderEqualRow(h, member, checked, equalLabel);
    }
    case "exact":
      return renderExactRow(
        h,
        member,
        baseCurrency,
        opts.exactAmounts[member.userId] ?? null,
        opts.baseExp,
        opts.baseStep,
      );
    case "shares":
      return renderWeightedRow(h, {
        key: `shares-${member.userId}`,
        label: `${member.name} shares`,
        name: `shares-${member.userId}`,
        memberName: member.name,
        value: opts.shareWeights[member.userId] ?? 1,
        max: 1000,
        step: 1,
        maxFractionDigits: 0,
        shareLabel,
        onChange: (value) => AddExpenseMessage.ChangedShareWeight({ userId: member.userId, value }),
      });
    case "percent":
      return renderWeightedRow(h, {
        key: `pct-${member.userId}`,
        label: `${member.name} %`,
        name: `pct-${member.userId}`,
        memberName: member.name,
        value: opts.percentValues[member.userId] ?? 0,
        max: 100,
        step: 0.5,
        maxFractionDigits: 2,
        shareLabel,
        onChange: (value) => AddExpenseMessage.ChangedPercent({ userId: member.userId, value }),
      });
  }
};

export const AddExpenseDialog = Html.component({
  name: "AddExpenseDialog",
  props: Schema.Struct({
    group: GroupSnapshot,
    defaultPayerId: Schema.String,
    initialEntry: Schema.optional(LedgerEntry),
    /** Prefills a new expense from the inbox row it splits. */
    bankTransaction: Schema.optional(BankTransaction),
    dayRate: Schema.optional(Schema.NullOr(DayRate)),
  }),
  model: Schema.Struct({
    form: ExpenseForm.State,
    amount: Schema.NullOr(Schema.Number),
    amountTouched: Schema.Boolean,
    submitted: Schema.Boolean,
    currencySelectOpen: Schema.Boolean,
    payerSelectOpen: Schema.Boolean,
    splitMode: SplitMode,
    equalMemberIds: Schema.Array(Schema.String),
    exactAmounts: Schema.Record(Schema.String, Schema.NullOr(Schema.Number)),
    shareWeights: Schema.Record(Schema.String, Schema.NullOr(Schema.Number)),
    percentValues: Schema.Record(Schema.String, Schema.NullOr(Schema.Number)),
    splitError: Schema.NullOr(Schema.String),
  }),
  message: AddExpenseMessage,
  events: AddExpenseEvents,
}).make({
  init: ($) => {
    const entry = $.props.initialEntry;
    const group = $.props.group;
    const memberIds = group.members.map((m) => m.userId);
    const { values, amount } = initialFields(
      entry ?? $.props.bankTransaction,
      group.baseCurrency,
      $.props.defaultPayerId,
    );

    const inferred =
      entry !== undefined
        ? inferSplitDefaults(entry.baseAmountMinor, entry.payerId, entry.shares, memberIds)
        : null;

    const exactAmounts: Record<string, number | null> = {};
    const shareWeights: Record<string, number | null> = {};
    for (const uid of memberIds) {
      const existingShare = entry?.shares.find((s) => s.userId === uid);
      exactAmounts[uid] =
        entry !== undefined
          ? fromMinorUnits(existingShare?.amountMinor ?? 0, group.baseCurrency)
          : null;
      shareWeights[uid] = entry !== undefined && existingShare === undefined ? 0 : 1;
    }

    return {
      form: ExpenseForm.init(values),
      amount,
      amountTouched: false,
      submitted: false,
      currencySelectOpen: false,
      payerSelectOpen: false,
      splitMode: inferred?.mode ?? "equal",
      equalMemberIds: inferred?.mode === "equal" ? [...inferred.selectedUserIds] : [...memberIds],
      exactAmounts,
      shareWeights,
      percentValues: buildInitialPercentMap(memberIds),
      splitError: null,
    };
  },
  update: {
    ChangedDescription: ($, { value }) =>
      $.evolve({ form: ExpenseForm.change($.model.form, "description", value) }),
    BlurredDescription: ($) => $.evolve({ form: ExpenseForm.blur($.model.form, "description") }),
    ChangedDate: ($, { value }) => {
      const next = $.evolve({ form: ExpenseForm.change($.model.form, "occurredOn", value) });
      const from = $.model.form.values.currency;
      const to = $.props.group.baseCurrency;
      return from === to || value === ""
        ? next
        : next.emit(AddExpenseEvents.RequestedDayRate({ from, to, date: value }));
    },
    ChangedAmount: ($, { value }) => $.evolve({ amount: value, splitError: null }),
    BlurredAmount: ($) => $.evolve({ amountTouched: true }),
    RequestedOpenCurrency: ($) => $.evolve({ currencySelectOpen: true }),
    RequestedCloseCurrency: ($) => $.evolve({ currencySelectOpen: false }),
    SelectedCurrency: ($, { value }) => {
      const next = $.evolve({
        form: ExpenseForm.change($.model.form, "currency", value),
        currencySelectOpen: false,
        splitError: null,
      });
      const to = $.props.group.baseCurrency;
      const date = $.model.form.values.occurredOn;
      return value === to || date === ""
        ? next
        : next.emit(AddExpenseEvents.RequestedDayRate({ from: value, to, date }));
    },
    RequestedOpenPayer: ($) => $.evolve({ payerSelectOpen: true }),
    RequestedClosePayer: ($) => $.evolve({ payerSelectOpen: false }),
    SelectedPayer: ($, { value }) =>
      $.evolve({
        form: ExpenseForm.change($.model.form, "payerId", value),
        payerSelectOpen: false,
      }),
    SelectedSplitMode: ($, { mode }) => $.evolve({ splitMode: mode, splitError: null }),
    ToggledEqualMember: ($, { userId, checked }) => {
      let next = $.model.equalMemberIds;
      if (checked && !next.includes(userId)) {
        next = [...next, userId];
      } else if (!checked) {
        next = next.filter((id) => id !== userId);
      }
      return $.evolve({ equalMemberIds: next, splitError: null });
    },
    ChangedExactAmount: ($, { userId, value }) =>
      $.evolve({
        exactAmounts: { ...$.model.exactAmounts, [userId]: value },
        splitError: null,
      }),
    ChangedShareWeight: ($, { userId, value }) =>
      $.evolve({
        shareWeights: { ...$.model.shareWeights, [userId]: value },
        splitError: null,
      }),
    ChangedPercent: ($, { userId, value }) =>
      $.evolve({
        percentValues: { ...$.model.percentValues, [userId]: value },
        splitError: null,
      }),
    Cancelled: ($) => $.emit(AddExpenseEvents.Cancelled()),
    Submitted: ($) => {
      const submittedForm = ExpenseForm.submit($.model.form);
      const validated = ExpenseForm.validate(submittedForm);
      const currency = $.model.form.values.currency;
      const amount = $.model.amount;
      if (Option.isNone(validated.value) || !isSupportedAmount(amount, currency)) {
        return $.evolve({ form: submittedForm, submitted: true });
      }
      const { description, payerId, occurredOn } = validated.value.value;
      const { targetBaseMinor, dayRate } = convertExpense($.props, amount, currency, occurredOn);
      if (targetBaseMinor === null) {
        return $.evolve({
          form: submittedForm,
          submitted: true,
          splitError: `No exchange rate cached for ${currency} to ${$.props.group.baseCurrency}.`,
        });
      }
      const built = buildSplitSpec({
        splitMode: $.model.splitMode,
        group: $.props.group,
        paidBy: payerId,
        targetBaseMinor,
        equalMemberIds: $.model.equalMemberIds,
        exactAmounts: $.model.exactAmounts,
        shareWeights: $.model.shareWeights,
        percentValues: $.model.percentValues,
      });
      if (!built.ok) {
        return $.evolve({
          form: submittedForm,
          submitted: true,
          splitError: built.error,
        });
      }

      return $.evolve({ form: submittedForm, submitted: true, splitError: null }).emit(
        AddExpenseEvents.Submitted({
          groupId: $.props.group.groupId,
          expenseId: $.props.initialEntry?.id ?? null,
          paidBy: payerId,
          description: description.trim(),
          amountMinor: toMinorUnits(amount, currency),
          currency,
          split: built.split,
          occurredOn,
          dayRate,
        }),
      );
    },
  },
  view: (h, model) => {
    const isEdit = h.props.initialEntry !== undefined;
    const validated = ExpenseForm.validate(model.form);
    const descField = validated.fields.description;
    const descError = descField._tag === "Invalid" ? descField.errors[0] : null;
    const dateField = validated.fields.occurredOn;
    const dateError = dateField._tag === "Invalid" ? dateField.errors[0] : null;
    const currency = model.form.values.currency;
    const amountError = validateAmount(
      model.amount,
      currency,
      model.amountTouched || model.submitted,
    );
    const currencyOptions = buildCurrencyOptions(
      h.props.group,
      (h.props.initialEntry ?? h.props.bankTransaction)?.currency,
    );
    const conversion = convertExpense(
      h.props,
      model.amount,
      currency,
      model.form.values.occurredOn,
    );
    const { targetBaseMinor } = conversion;
    const built = buildSplitSpec({
      splitMode: model.splitMode,
      group: h.props.group,
      paidBy: model.form.values.payerId,
      targetBaseMinor,
      equalMemberIds: model.equalMemberIds,
      exactAmounts: model.exactAmounts,
      shareWeights: model.shareWeights,
      percentValues: model.percentValues,
    });
    const previewByUser = new Map(built.preview.map((p) => [p.userId, p.amountMinor]));
    const baseExp = currencyExponent(h.props.group.baseCurrency);
    const baseStep = 1 / 10 ** baseExp;
    const origExp = currencyExponent(currency);
    const origStep = 1 / 10 ** origExp;

    const newTitle = h.props.bankTransaction ? "Split transaction" : "Add expense";

    return ModalDialog(h, {
      title: isEdit ? "Edit expense" : newTitle,
      onClose: AddExpenseMessage.Cancelled(),
      children: (dialog) =>
        FormSurface(h, {
          onSubmit: AddExpenseMessage.Submitted(),
          children: [
            Stack(h, {
              gap: "sm-md",
              children: [
                TextField(h, {
                  key: "description",
                  label: "Description",
                  value: model.form.values.description,
                  field: descField,
                  error: descError,
                  type: "text",
                  name: "description",
                  placeholder: "Sainos shop, Eurostar coffee…",
                  initialFocusDialog: dialog,
                  onInput: (value) => AddExpenseMessage.ChangedDescription({ value }),
                  onBlur: AddExpenseMessage.BlurredDescription(),
                }),
                TextField(h, {
                  key: "occurred-on",
                  label: "Date",
                  name: "occurredOn",
                  type: "date",
                  value: model.form.values.occurredOn,
                  error: dateError,
                  onInput: (value) => AddExpenseMessage.ChangedDate({ value }),
                }),
                h.div.class("grid grid-cols-[1fr_96px] gap-2").children(
                  NumberInputField(h, {
                    key: "amount",
                    label: "Amount",
                    name: "amount",
                    value: model.amount,
                    error: amountError,
                    placeholder: origExp === 0 ? "1200" : "16.40",
                    min: 0,
                    max: MAX_EXPENSE_AMOUNT,
                    step: origStep,
                    format: { minimumFractionDigits: 0, maximumFractionDigits: origExp },
                    allowOutOfRange: true,
                    onChange: (value) => AddExpenseMessage.ChangedAmount({ value }),
                    onCommit: () => AddExpenseMessage.BlurredAmount(),
                  }),
                  SelectField(h, {
                    key: "currency",
                    label: "Currency",
                    name: "currency",
                    open: model.currencySelectOpen,
                    value: currency,
                    items: currencyOptions,
                    triggerClassName: `${SELECT_TRIGGER_CLS} px-2.5`,
                    onRequestedOpen: AddExpenseMessage.RequestedOpenCurrency(),
                    onRequestedClose: AddExpenseMessage.RequestedCloseCurrency(),
                    onPicked: (value) => AddExpenseMessage.SelectedCurrency({ value }),
                  }),
                ),
                currency !== h.props.group.baseCurrency &&
                  Text(h, {
                    as: "p",
                    variant: "small",
                    tone: "secondary",
                    tabular: true,
                    children:
                      targetBaseMinor !== null
                        ? `≈ ${formatMinor(targetBaseMinor, h.props.group.baseCurrency)} in group currency${rateNote(conversion)}`
                        : `No cached exchange rate for ${currency} → ${h.props.group.baseCurrency}.`,
                  }),
                SelectField(h, {
                  key: "payer",
                  label: "Paid by",
                  name: "payerId",
                  open: model.payerSelectOpen,
                  value: model.form.values.payerId,
                  items: h.props.group.members.map((m) => ({
                    value: m.userId,
                    label: m.name,
                  })),
                  onRequestedOpen: AddExpenseMessage.RequestedOpenPayer(),
                  onRequestedClose: AddExpenseMessage.RequestedClosePayer(),
                  onPicked: (value) => AddExpenseMessage.SelectedPayer({ value }),
                }),
                h.div.class("space-y-2 border-t border-surface-hairline pt-2").children(
                  Inline(h, {
                    justify: "between",
                    align: "center",
                    gap: "sm",
                    children: [
                      Text(h, {
                        variant: "small",
                        weight: "semibold",
                        tone: "secondary",
                        children: "Split",
                      }),
                      SegmentedControl(h, {
                        ariaLabel: "Split mode",
                        options: SPLIT_MODE_OPTIONS,
                        value: model.splitMode,
                        onSelect: (mode) => AddExpenseMessage.SelectedSplitMode({ mode }),
                      }),
                    ],
                  }),
                  Stack(h, {
                    gap: "xs",
                    className: "rounded-md border border-surface-border bg-surface-canvas p-2.5",
                    children: h.props.group.members.map((member) =>
                      renderMemberSplitRow(h, {
                        member,
                        splitMode: model.splitMode,
                        baseCurrency: h.props.group.baseCurrency,
                        baseExp,
                        baseStep,
                        targetBaseMinor,
                        shareMinor: previewByUser.get(member.userId) ?? 0,
                        equalMemberIds: model.equalMemberIds,
                        exactAmounts: model.exactAmounts,
                        shareWeights: model.shareWeights,
                        percentValues: model.percentValues,
                      }),
                    ),
                  }),
                  !built.ok &&
                    (model.splitMode === "exact" ||
                      model.splitMode === "percent" ||
                      model.submitted ||
                      model.splitError !== null) &&
                    Text(h, {
                      as: "p",
                      variant: "small",
                      className: "text-money-debt",
                      tabular: true,
                      children: model.splitError ?? built.error,
                    }),
                  built.ok &&
                    targetBaseMinor !== null &&
                    (model.splitMode === "exact" || model.splitMode === "percent") &&
                    KeyValueRow(h, {
                      size: "sm",
                      label: "Split total",
                      value: formatMinor(targetBaseMinor, h.props.group.baseCurrency),
                    }),
                ),
              ],
            }),
            DialogFooter(h, {
              cancelLabel: "Cancel",
              onCancel: AddExpenseMessage.Cancelled(),
              submitLabel: isEdit ? "Save changes" : "Save offline",
            }),
          ],
        }),
    });
  },
});
