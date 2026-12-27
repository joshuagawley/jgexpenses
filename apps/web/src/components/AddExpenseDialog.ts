import { Command, UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Equal, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  CreateRecurringExpense,
  RecordOfflineExpense,
  toastError,
  UpdateOfflineExpense,
  UpdateRecurringExpense,
} from "#/commands/WorkspaceCommands.ts";
import { CommandFailedFields, recurringSavedToast } from "#/components/dialogHelpers.ts";
import { formatMinor } from "#/design/MoneyText.ts";
import { messages } from "#/i18n/index.ts";
import { DayRateQuery } from "#/queries/ledgerQueries.ts";
import {
  fromMinorUnits,
  isSupportedAmount,
  MAX_EXPENSE_AMOUNT,
  toMinorUnits,
} from "#/state/amountInput.ts";
import { OnlineAtom, SessionErrorAtom, WorkspaceAtom } from "#/state/appAtoms.ts";
import {
  buildCurrencyOptions,
  buildInitialPercentMap,
  buildSplitSpec,
  convertExpense,
  type ExpensePerson,
  expensePeople,
  initialFields,
  rateNote,
  recurringFields,
  SPLIT_MODE_OPTIONS,
  type SplitBuildResult,
  SplitMode,
} from "#/state/expenseFormMath.ts";
import {
  BankTransaction,
  type DayRate,
  GroupSnapshot,
  LedgerEntry,
  RecurrenceFrequency,
  RecurringExpenseInfo,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";
import { FREQUENCY_OPTIONS, isValidIsoDate, recurrenceHint } from "#/state/recurrence.ts";
import { currencyExponent, inferSplitDefaults } from "#/state/splitMath.ts";
import {
  Alert,
  CheckboxField,
  DialogFooter,
  FormMessage,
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

const Repeat = Schema.Union([Schema.Literal("never"), RecurrenceFrequency]);
type Repeat = typeof Repeat.Type;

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
      rules: [[(v) => isValidIsoDate(v), "Choose a valid start date."]],
    },
    amount: {
      value: Schema.NullOr(Schema.Number),
      isEmpty: (v) => v === null,
      required: "Enter an amount.",
      rules: [
        [(v) => v !== null && Number.isFinite(v) && v > 0, "Enter a positive amount (e.g. 16.40)."],
        [
          (v, values) => isSupportedAmount(v, values.currency),
          "Enter an amount up to 1,000,000,000.",
        ],
      ],
    },
    repeat: {
      value: Repeat,
    },
    endDate: {
      rules: [
        [(v, values) => values.repeat === "never" || isValidIsoDate(v), "Choose a valid end date."],
        [
          (v, values) =>
            values.repeat === "never" ||
            !isValidIsoDate(values.occurredOn) ||
            v >= values.occurredOn,
          "End date must be on or after the start date.",
        ],
      ],
    },
  },
  { mode: "onBlur" },
);

const fieldError = (field: Validation.Field<unknown>): string | null =>
  field._tag === "Invalid" ? (field.errors[0] ?? null) : null;

const REPEAT_OPTIONS = [
  { value: "never", label: messages.repeatingExpense.never },
  ...FREQUENCY_OPTIONS,
] as const;

const AddExpenseMessage = UiSchema.TaggedEnum({
  ChangedDescription: { value: Schema.String },
  BlurredDescription: {},
  ChangedDate: { value: Schema.String },
  SelectedRepeat: { repeat: Repeat },
  ChangedEndDate: { value: Schema.String },
  ChangedAmount: { value: Schema.NullOr(Schema.Number) },
  BlurredAmount: {},
  SelectedCurrency: { value: Schema.String },
  SelectedPayer: { value: Schema.String },
  SelectedSplitMode: { mode: SplitMode },
  ToggledEqualMember: { userId: Schema.String, checked: Schema.Boolean },
  ChangedExactAmount: { userId: Schema.String, value: Schema.NullOr(Schema.Number) },
  ChangedShareWeight: { userId: Schema.String, value: Schema.NullOr(Schema.Number) },
  ChangedPercent: { userId: Schema.String, value: Schema.NullOr(Schema.Number) },
  Submitted: {},
  Cancelled: {},
  KeptEditing: {},
  Discarded: {},
  SavedExpense: { workspace: WorkspaceSnapshot },
  SavedRecurring: {
    workspace: WorkspaceSnapshot,
    recurringExpense: RecurringExpenseInfo,
    materializedCount: Schema.Number,
  },
  Failed: CommandFailedFields,
});

type AddExpenseMsg = typeof AddExpenseMessage.Type;

export const AddExpenseEvents = UiSchema.TaggedEnum({
  Saved: { groupId: Schema.String, recurring: Schema.Boolean },
  Cancelled: {},
});

/** ECB rates start in 1999; this also skips years that are still being typed. */
const FIRST_RATE_DATE = "1999-01-04";

const AddExpenseModel = Schema.Struct({
  form: ExpenseForm.State,
  splitMode: SplitMode,
  /** Null until someone is ticked or unticked: everyone, with whoever joins meanwhile. */
  equalMemberIds: Schema.NullOr(Schema.Array(Schema.String)),
  exactAmounts: Schema.Record(Schema.String, Schema.NullOr(Schema.Number)),
  shareWeights: Schema.Record(Schema.String, Schema.NullOr(Schema.Number)),
  percentValues: Schema.Record(Schema.String, Schema.NullOr(Schema.Number)),
  confirmingDiscard: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
  /** The group as it was when the form opened, to tell what has been entered since. */
  openedGroup: GroupSnapshot,
});
type AddExpenseModel = typeof AddExpenseModel.Type;

const renderEqualRow = (
  h: Html.H<AddExpenseMsg>,
  member: ExpensePerson,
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
  member: ExpensePerson,
  baseCurrency: string,
  value: number | null,
  baseExp: number,
  baseStep: number,
) =>
  h.div.class("grid grid-cols-[1fr_7rem] items-center gap-2").children(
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
  h.div.class("grid grid-cols-[1fr_5.25rem_4.75rem] items-center gap-2").children(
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
  opts: AddExpenseModel & {
    readonly member: ExpensePerson;
    readonly baseCurrency: string;
    readonly baseExp: number;
    readonly baseStep: number;
    readonly targetBaseMinor: number | null;
    readonly shareMinor: number;
  },
) => {
  const { member, targetBaseMinor, shareMinor, baseCurrency } = opts;
  const shareLabel = targetBaseMinor !== null ? formatMinor(shareMinor, baseCurrency) : "—";

  switch (opts.splitMode) {
    case "equal": {
      const checked = opts.equalMemberIds?.includes(member.userId) ?? true;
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

const AddExpenseProps = Schema.Struct({
  group: GroupSnapshot,
  defaultPayerId: Schema.String,
  initialEntry: Schema.optional(LedgerEntry),
  /** Prefills a new expense from the inbox row it splits. */
  bankTransaction: Schema.optional(BankTransaction),
  /** Set when the form is only for repeating expenses: the one to change, or null for a new one. */
  recurring: Schema.optional(Schema.NullOr(RecurringExpenseInfo)),
});
type AddExpenseProps = typeof AddExpenseProps.Type;

/** Receipts and bank rows are single purchases, and a recorded expense has already happened. */
const canRepeat = (props: AddExpenseProps): boolean =>
  props.initialEntry === undefined && props.bankTransaction === undefined;

/** Why this repeating expense cannot be saved, if the amounts alone do not say so. */
const repeatSplitError = (model: AddExpenseModel, baseCurrency: string): string | null =>
  model.form.values.repeat !== "never" &&
  model.splitMode === "exact" &&
  model.form.values.currency !== baseCurrency
    ? "Exact amounts would stop adding up as the exchange rate changes. Split by shares or % instead."
    : null;

/** Whether the form changes something saved, rather than adding to it. */
const isChange = (props: AddExpenseProps): boolean =>
  props.initialEntry !== undefined || !!props.recurring;

const titleFor = (props: AddExpenseProps): string => {
  if (props.recurring) return messages.repeatingExpense.editTitle;
  if (props.recurring === null) return messages.repeatingExpense.addTitle;
  if (props.initialEntry) return "Edit expense";
  return props.bankTransaction ? "Split transaction" : "Add expense";
};

const initialRepeat = ({ recurring }: AddExpenseProps): Repeat => {
  if (recurring === undefined) return "never";
  return recurring?.frequency ?? "monthly";
};

const currentDayRate = (res: AsyncResult.AsyncResult<DayRate | null, never>): DayRate | null =>
  AsyncResult.isSuccess(res) ? res.value : null;

const splitErrorToShow = (
  model: AddExpenseModel,
  built: SplitBuildResult,
  baseCurrency: string,
  targetBaseMinor: number | null,
): string | null => {
  const { currency, repeat } = model.form.values;
  if (model.form.submitted && targetBaseMinor === null && repeat === "never") {
    return `No exchange rate cached for ${currency} to ${baseCurrency}.`;
  }
  const repeatError = repeatSplitError(model, baseCurrency);
  if (repeatError !== null || built.ok) return repeatError;
  const checksAsYouType = model.splitMode === "exact" || model.splitMode === "percent";
  return checksAsYouType || model.form.submitted ? built.error : null;
};

const initialModel = (props: AddExpenseProps): AddExpenseModel => {
  const entry = props.initialEntry;
  const group = props.group;
  const memberIds = expensePeople(group, entry).map((m) => m.userId);
  const everyone = entry === undefined ? null : memberIds;
  const recurring = props.recurring ? recurringFields(props.recurring, group) : null;
  const { values, amount } =
    recurring ??
    initialFields(entry ?? props.bankTransaction, group.baseCurrency, props.defaultPayerId);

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
    form: ExpenseForm.init({
      ...values,
      amount,
      repeat: initialRepeat(props),
      endDate: props.recurring?.endDate ?? "",
    }),
    splitMode: inferred?.mode ?? "equal",
    equalMemberIds: inferred?.mode === "equal" ? inferred.selectedUserIds : everyone,
    exactAmounts,
    shareWeights,
    percentValues: buildInitialPercentMap(memberIds),
    confirmingDiscard: false,
    error: null,
    openedGroup: group,
    ...recurring?.split,
  };
};

const enteredValues = (model: AddExpenseModel) => ({
  values: model.form.values,
  splitMode: model.splitMode,
  equalMemberIds: model.equalMemberIds,
  exactAmounts: model.exactAmounts,
  shareWeights: model.shareWeights,
  percentValues: model.percentValues,
});

/** Something was entered that closing the form would lose. */
const isEdited = (props: AddExpenseProps, model: AddExpenseModel): boolean =>
  !Equal.equals(
    enteredValues(model),
    enteredValues(initialModel({ ...props, group: model.openedGroup })),
  );

/** How often the expense repeats, and until when. */
const renderRepeat = (
  h: Html.H<AddExpenseMsg>,
  props: AddExpenseProps,
  model: AddExpenseModel,
  endField: Validation.Field<unknown>,
  online: boolean,
) => {
  const { repeat, endDate, occurredOn } = model.form.values;
  const onSelect = (next: Repeat) => AddExpenseMessage.SelectedRepeat({ repeat: next });
  return Stack(h, {
    gap: "xs",
    children: [
      Text(h, {
        variant: "small",
        weight: "semibold",
        tone: "secondary",
        children: messages.repeatingExpense.repeat,
      }),
      SegmentedControl<AddExpenseMsg, Repeat>(h, {
        ariaLabel: messages.repeatingExpense.repeat,
        options: props.recurring === undefined ? REPEAT_OPTIONS : FREQUENCY_OPTIONS,
        value: repeat,
        onSelect,
      }),
      repeat !== "never" &&
        Text(h, {
          as: "p",
          variant: "small",
          tone: "secondary",
          children: recurrenceHint(repeat, occurredOn),
        }),
      repeat !== "never" &&
        TextField(h, {
          key: "end-date",
          label: messages.repeatingExpense.endDate,
          name: "endDate",
          type: "date",
          value: endDate,
          field: endField,
          error: fieldError(endField),
          onInput: (value) => AddExpenseMessage.ChangedEndDate({ value }),
        }),
      repeat !== "never" &&
        !online &&
        Alert(h, {
          tone: "warning",
          message:
            props.recurring === undefined
              ? messages.repeatingExpense.offlineOrNever
              : messages.repeatingExpense.offline,
        }),
    ],
  });
};

const renderFooter = (
  h: Html.H<AddExpenseMsg>,
  props: AddExpenseProps,
  model: AddExpenseModel,
  busy: boolean,
) => {
  const repeating = model.form.values.repeat !== "never";
  // The footer sticks to the dialog's edge only as a direct child of the form.
  const alert =
    model.error !== null
      ? Alert(h, { tone: "danger", message: model.error, className: "mt-3" })
      : false;
  return [
    ...(alert !== false ? [alert] : []),
    DialogFooter(h, {
      cancelLabel: "Cancel",
      onCancel: AddExpenseMessage.Cancelled(),
      submitLabel: isChange(props) ? "Save changes" : "Save",
      submitDisabled: repeating && busy,
    }),
  ];
};

export const AddExpenseDialog = Html.component({
  name: "AddExpenseDialog",
  props: AddExpenseProps,
  model: AddExpenseModel,
  message: AddExpenseMessage,
  events: AddExpenseEvents,
  reads: { online: OnlineAtom },
  queries: {
    dayRate: {
      query: DayRateQuery,
      args: ({ model, props }) => {
        const from = model.form.values.currency;
        const to = props.group.baseCurrency;
        const date = model.form.values.occurredOn;
        return from === to || date < FIRST_RATE_DATE ? undefined : { from, to, date };
      },
    },
  },
}).make({
  init: ($) => initialModel($.props),
  update: {
    ChangedDescription: ($, { value }) =>
      $.evolve({ form: ExpenseForm.change($.model.form, "description", value) }),
    BlurredDescription: ($) => $.evolve({ form: ExpenseForm.blur($.model.form, "description") }),
    ChangedDate: ($, { value }) =>
      $.evolve({ form: ExpenseForm.change($.model.form, "occurredOn", value) }),
    SelectedRepeat: ($, { repeat }) =>
      $.evolve({ form: ExpenseForm.change($.model.form, "repeat", repeat) }),
    ChangedEndDate: ($, { value }) =>
      $.evolve({ form: ExpenseForm.change($.model.form, "endDate", value) }),
    ChangedAmount: ($, { value }) =>
      $.evolve({ form: ExpenseForm.change($.model.form, "amount", value) }),
    BlurredAmount: ($) => $.evolve({ form: ExpenseForm.blur($.model.form, "amount") }),
    SelectedCurrency: ($, { value }) =>
      $.evolve({ form: ExpenseForm.change($.model.form, "currency", value) }),
    SelectedPayer: ($, { value }) =>
      $.evolve({
        form: ExpenseForm.change($.model.form, "payerId", value),
      }),
    SelectedSplitMode: ($, { mode }) => $.evolve({ splitMode: mode }),
    ToggledEqualMember: ($, { userId, checked }) => {
      let next =
        $.model.equalMemberIds ??
        expensePeople($.props.group, $.props.initialEntry).map((m) => m.userId);
      if (checked && !next.includes(userId)) {
        next = [...next, userId];
      } else if (!checked) {
        next = next.filter((id) => id !== userId);
      }
      return $.evolve({ equalMemberIds: next });
    },
    ChangedExactAmount: ($, { userId, value }) =>
      $.evolve({
        exactAmounts: { ...$.model.exactAmounts, [userId]: value },
      }),
    ChangedShareWeight: ($, { userId, value }) =>
      $.evolve({
        shareWeights: { ...$.model.shareWeights, [userId]: value },
      }),
    ChangedPercent: ($, { userId, value }) =>
      $.evolve({
        percentValues: { ...$.model.percentValues, [userId]: value },
      }),
    Cancelled: ($) =>
      isEdited($.props, $.model)
        ? $.evolve({ confirmingDiscard: true })
        : $.emit(AddExpenseEvents.Cancelled()),
    KeptEditing: ($) => $.evolve({ confirmingDiscard: false }),
    Discarded: ($) => $.emit(AddExpenseEvents.Cancelled()),
    Submitted: ($) => {
      const submittedForm = ExpenseForm.submit($.model.form);
      const validated = ExpenseForm.validate(submittedForm);
      if (Option.isNone(validated.value) || validated.value.value.amount === null) {
        return $.evolve({ form: submittedForm });
      }
      const { description, currency, payerId, occurredOn, amount, repeat, endDate } =
        validated.value.value;
      const { targetBaseMinor, dayRate } = convertExpense(
        {
          group: $.props.group,
          initialEntry: $.props.initialEntry,
          dayRate: currentDayRate($.queries.dayRate),
        },
        amount,
        currency,
        occurredOn,
      );
      // The server has a rate for each day a repeating expense falls on.
      if (targetBaseMinor === null && repeat === "never") {
        return $.evolve({ form: submittedForm });
      }
      const built = buildSplitSpec({
        ...$.model,
        people: expensePeople($.props.group, $.props.initialEntry),
        baseCurrency: $.props.group.baseCurrency,
        paidBy: payerId,
        targetBaseMinor,
      });
      const repeatError = repeatSplitError(
        { ...$.model, form: submittedForm },
        $.props.group.baseCurrency,
      );
      if (!built.ok || repeatError !== null) {
        return $.evolve({ form: submittedForm });
      }
      const fields = {
        groupId: $.props.group.groupId,
        paidBy: payerId,
        description: description.trim(),
        amountMinor: toMinorUnits(amount, currency),
        currency,
        split: built.split,
      };
      if (repeat !== "never") {
        if (!$.reads.online) {
          return $.evolve({ form: submittedForm });
        }
        const recurringFieldsInput = {
          ...fields,
          frequency: repeat,
          startDate: occurredOn,
          endDate: endDate.trim() || null,
        };
        const cmd = $.props.recurring
          ? UpdateRecurringExpense.make({
              ...recurringFieldsInput,
              recurringExpenseId: $.props.recurring.id,
              clearEndDate: recurringFieldsInput.endDate === null,
            }).pipe(
              Command.match({
                onSuccess: (res) => AddExpenseMessage.SavedRecurring(res),
                onFailure: (error) => AddExpenseMessage.Failed({ error }),
              }),
            )
          : CreateRecurringExpense.make(recurringFieldsInput).pipe(
              Command.match({
                onSuccess: (res) => AddExpenseMessage.SavedRecurring(res),
                onFailure: (error) => AddExpenseMessage.Failed({ error }),
              }),
            );
        return $.evolve({ form: submittedForm, error: null }).run(cmd);
      }

      const cmd = $.props.initialEntry
        ? UpdateOfflineExpense.make({
            ...fields,
            expenseId: $.props.initialEntry.id,
            occurredOn,
            dayRate,
          }).pipe(
            Command.match({
              onSuccess: (workspace) => AddExpenseMessage.SavedExpense({ workspace }),
              onFailure: (error) => AddExpenseMessage.Failed({ error }),
            }),
          )
        : RecordOfflineExpense.make({
            ...fields,
            bankId: $.props.bankTransaction?.id,
            occurredOn,
            dayRate,
          }).pipe(
            Command.match({
              onSuccess: (workspace) => AddExpenseMessage.SavedExpense({ workspace }),
              onFailure: (error) => AddExpenseMessage.Failed({ error }),
            }),
          );
      return $.evolve({ form: submittedForm, error: null }).run(cmd);
    },
    SavedExpense: ($, { workspace }) =>
      $.evolve({ error: null })
        .run(WorkspaceAtom.set(workspace))
        .emit(AddExpenseEvents.Saved({ groupId: $.props.group.groupId, recurring: false })),
    SavedRecurring: ($, { workspace, recurringExpense, materializedCount }) =>
      $.evolve({ error: null })
        .run(WorkspaceAtom.set(workspace), recurringSavedToast(recurringExpense, materializedCount))
        .emit(AddExpenseEvents.Saved({ groupId: $.props.group.groupId, recurring: true })),
    Failed: ($, { error }) =>
      error._tag === "Unauthenticated"
        ? $.evolve({ error: null }).run(SessionErrorAtom.set(error.message))
        : $.evolve({ error: error.message }).run(toastError(error.message)),
  },
  view: (h, model) => {
    const { currency, amount, occurredOn, repeat } = model.form.values;
    const repeating = repeat !== "never";
    const busy =
      h.isRunning(RecordOfflineExpense) ||
      h.isRunning(UpdateOfflineExpense) ||
      h.isRunning(CreateRecurringExpense) ||
      h.isRunning(UpdateRecurringExpense);
    const validated = ExpenseForm.validate(model.form);
    const descField = validated.fields.description;
    const descError = fieldError(descField);
    const dateField = validated.fields.occurredOn;
    const dateError = fieldError(dateField);
    const payerField = validated.fields.payerId;
    const payerError = fieldError(payerField);
    const amountError = fieldError(validated.fields.amount);
    const endField = validated.fields.endDate;
    const currencyOptions = buildCurrencyOptions(
      h.props.group,
      (h.props.initialEntry ?? h.props.bankTransaction ?? h.props.recurring)?.currency,
    );
    const conversion = convertExpense(
      {
        group: h.props.group,
        initialEntry: h.props.initialEntry,
        dayRate: currentDayRate(h.queries.dayRate),
      },
      amount,
      currency,
      occurredOn,
    );
    const { targetBaseMinor } = conversion;
    const people = expensePeople(h.props.group, h.props.initialEntry);
    const built = buildSplitSpec({
      ...model,
      people,
      baseCurrency: h.props.group.baseCurrency,
      paidBy: model.form.values.payerId,
      targetBaseMinor,
    });
    const previewByUser = new Map(built.preview.map((p) => [p.userId, p.amountMinor]));
    const baseExp = currencyExponent(h.props.group.baseCurrency);
    const baseStep = 1 / 10 ** baseExp;
    const origExp = currencyExponent(currency);
    const origStep = 1 / 10 ** origExp;

    return ModalDialog(h, {
      title: titleFor(h.props),
      onClose: AddExpenseMessage.Cancelled(),
      discard: {
        open: model.confirmingDiscard,
        what: isChange(h.props) ? "edit" : "expense",
        onKeep: AddExpenseMessage.KeptEditing(),
        onDiscard: AddExpenseMessage.Discarded(),
      },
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
                  label: repeating ? "Start date" : "Date",
                  name: "occurredOn",
                  type: "date",
                  value: model.form.values.occurredOn,
                  error: dateError,
                  onInput: (value) => AddExpenseMessage.ChangedDate({ value }),
                }),
                canRepeat(h.props)
                  ? renderRepeat(h, h.props, model, endField, h.reads.online)
                  : undefined,
                h.div.class("grid grid-cols-[1fr_6rem] gap-2").children(
                  NumberInputField(h, {
                    key: "amount",
                    label: "Amount",
                    name: "amount",
                    value: amount,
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
                    value: currency,
                    items: currencyOptions,
                    triggerClassName: `${SELECT_TRIGGER_CLS} px-2.5`,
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
                        : `No saved exchange rate for ${currency} → ${h.props.group.baseCurrency}.`,
                  }),
                SelectField(h, {
                  key: "payer",
                  label: "Paid by",
                  name: "payerId",
                  value: model.form.values.payerId,
                  items: people.map((m) => ({
                    value: m.userId,
                    label: m.name,
                  })),
                  onPicked: (value) => AddExpenseMessage.SelectedPayer({ value }),
                }),
                FormMessage(h, payerError),
                h.div.class("space-y-2 border-t border-surface-hairline pt-2").children(
                  Inline(h, {
                    justify: "between",
                    align: "center",
                    gap: "sm",
                    wrap: true,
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
                    children: people.map((member) =>
                      renderMemberSplitRow(h, {
                        ...model,
                        member,
                        baseCurrency: h.props.group.baseCurrency,
                        baseExp,
                        baseStep,
                        targetBaseMinor,
                        shareMinor: previewByUser.get(member.userId) ?? 0,
                      }),
                    ),
                  }),
                  FormMessage(
                    h,
                    splitErrorToShow(model, built, h.props.group.baseCurrency, targetBaseMinor),
                  ),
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
            ...renderFooter(h, h.props, model, busy),
          ],
        }),
    });
  },
});
