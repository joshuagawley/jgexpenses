import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { MAX_EXPENSE_AMOUNT } from "#/components/AddExpenseDialog.ts";
import { formatMinor } from "#/design/MoneyText.ts";
import {
  type GroupSnapshot,
  GroupSnapshot as GroupSnapshotSchema,
  type MemberBalance,
  RecurrenceFrequency,
  ScheduledSettlementInfo,
  ScheduledSettlementStatus,
} from "#/state/ledgerSelectors.ts";
import { currencyExponent } from "#/state/splitMath.ts";
import {
  Alert,
  Badge,
  Button,
  Divider,
  FormSurface,
  Heading,
  Inline,
  ModalDialog,
  NumberInputField,
  SegmentedControl,
  SelectField,
  Stack,
  Text,
  TextField,
} from "#/ui/index.ts";

const FREQUENCY_OPTIONS = [
  { value: "weekly", label: "Weekly" },
  { value: "fortnightly", label: "Fortnightly" },
  { value: "monthly", label: "Monthly" },
] as const;

const FREQUENCY_LABELS: Record<RecurrenceFrequency, string> = {
  weekly: "Every week",
  fortnightly: "Every 2 weeks",
  monthly: "Every month",
};

const DATE_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const WEEKDAY_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  timeZone: "UTC",
});

const MAX_NOTE_LENGTH = 120;

const todayIsoDate = (): string => new Date().toISOString().slice(0, 10);

const parseIsoDateUtc = (iso: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const formatDisplayDate = (iso: string): string => {
  const parsed = parseIsoDateUtc(iso);
  return parsed ? DATE_FORMATTER.format(parsed) : iso;
};

const recurrenceHint = (frequency: RecurrenceFrequency, startDate: string): string => {
  const parsed = parseIsoDateUtc(startDate);
  if (!parsed) return FREQUENCY_LABELS[frequency];
  if (frequency === "monthly") {
    return `Repeats on day ${parsed.getUTCDate()} of each month (clamped to month end)`;
  }
  const weekday = WEEKDAY_FORMATTER.format(parsed);
  return frequency === "weekly" ? `Repeats every ${weekday}` : `Repeats every second ${weekday}`;
};

const toMinorUnits = (amount: number, currency: string): number =>
  Math.round(amount * 10 ** currencyExponent(currency));

const fromMinorUnits = (minor: number, currency: string): number =>
  minor / 10 ** currencyExponent(currency);

const isSupportedAmount = (amount: number | null, currency: string): amount is number =>
  amount !== null &&
  Number.isFinite(amount) &&
  amount > 0 &&
  amount <= MAX_EXPENSE_AMOUNT &&
  Number.isSafeInteger(toMinorUnits(amount, currency));

const validateAmount = (
  amount: number | null,
  currency: string,
  showError: boolean,
): string | null => {
  if (!showError) return null;
  if (amount === null) return "Enter an amount.";
  if (!Number.isFinite(amount) || amount <= 0) {
    return "Enter a positive amount (e.g. 20.00).";
  }
  if (!isSupportedAmount(amount, currency)) {
    return "Enter an amount up to 1,000,000,000.";
  }
  return null;
};

const validateDates = (
  startDate: string,
  endDate: string,
): { readonly startError: string | null; readonly endError: string | null } => {
  const parsedStart = parseIsoDateUtc(startDate);
  const startError = parsedStart === null ? "Choose a valid start date." : null;
  if (endDate.trim().length === 0) {
    return { startError, endError: null };
  }
  const parsedEnd = parseIsoDateUtc(endDate);
  if (parsedEnd === null) {
    return { startError, endError: "Choose a valid end date." };
  }
  if (parsedStart !== null && parsedEnd < parsedStart) {
    return { startError, endError: "End date must be on or after the start date." };
  }
  return { startError, endError: null };
};

const validateNote = (note: string): string | null =>
  note.trim().length > MAX_NOTE_LENGTH
    ? `Note must be ${MAX_NOTE_LENGTH} characters or fewer.`
    : null;

const defaultCounterparty = (members: readonly MemberBalance[], fromUser: string): string =>
  members.find((m) => m.userId !== fromUser)?.userId ?? fromUser;

const defaultPayer = (members: readonly MemberBalance[]): string =>
  members.find((m) => m.isMe)?.userId ?? members[0]?.userId ?? "";

const memberDisplayName = (group: GroupSnapshot, userId: string): string =>
  group.members.find((m) => m.userId === userId)?.name ?? "Former member";

const statusBadgeTone = (status: ScheduledSettlementStatus): "success" | "warning" | "neutral" => {
  if (status === "active") return "success";
  if (status === "paused") return "warning";
  return "neutral";
};

const statusLabel = (status: ScheduledSettlementStatus): string => {
  if (status === "active") return "Active";
  if (status === "paused") return "Paused";
  return "Completed";
};

const ScheduledSettlementsMessage = UiSchema.TaggedEnum({
  OpenedAddForm: {},
  StartedEdit: { schedule: ScheduledSettlementInfo },
  CancelledForm: {},
  RequestedOpenFrom: {},
  RequestedCloseFrom: {},
  SelectedFrom: { userId: Schema.String },
  RequestedOpenTo: {},
  RequestedCloseTo: {},
  SelectedTo: { userId: Schema.String },
  ChangedAmount: { value: Schema.NullOr(Schema.Number) },
  BlurredAmount: {},
  SelectedFrequency: { frequency: RecurrenceFrequency },
  ChangedStartDate: { value: Schema.String },
  ChangedEndDate: { value: Schema.String },
  ChangedNote: { value: Schema.String },
  SubmittedForm: {},
  ToggledStatus: { scheduleId: Schema.String, status: ScheduledSettlementStatus },
  RequestedConfirmDelete: { scheduleId: Schema.String },
  CancelledDelete: {},
  ConfirmedDelete: { scheduleId: Schema.String },
  ClickedClose: {},
});
type ScheduledSettlementsMsg = typeof ScheduledSettlementsMessage.Type;

export const ScheduledSettlementsEvents = UiSchema.TaggedEnum({
  RequestedCreate: {
    groupId: Schema.String,
    fromUser: Schema.String,
    toUser: Schema.String,
    baseAmountMinor: Schema.Number,
    note: Schema.NullOr(Schema.String),
    frequency: RecurrenceFrequency,
    startDate: Schema.String,
    endDate: Schema.NullOr(Schema.String),
  },
  RequestedUpdate: {
    groupId: Schema.String,
    scheduleId: Schema.String,
    fromUser: Schema.String,
    toUser: Schema.String,
    baseAmountMinor: Schema.Number,
    note: Schema.String,
    frequency: RecurrenceFrequency,
    startDate: Schema.String,
    endDate: Schema.NullOr(Schema.String),
    clearEndDate: Schema.Boolean,
  },
  RequestedToggleStatus: {
    groupId: Schema.String,
    scheduleId: Schema.String,
    status: ScheduledSettlementStatus,
  },
  RequestedDelete: {
    groupId: Schema.String,
    scheduleId: Schema.String,
  },
  Closed: {},
});

const renderScheduleDatesMeta = (schedule: ScheduledSettlementInfo): string => {
  const parts = [FREQUENCY_LABELS[schedule.frequency]];
  if (schedule.status === "completed") {
    parts.push(`Ended ${formatDisplayDate(schedule.endDate ?? schedule.startDate)}`);
  } else if (schedule.nextRunDate) {
    parts.push(`Next ${formatDisplayDate(schedule.nextRunDate)}`);
  }
  if (schedule.endDate && schedule.status !== "completed") {
    parts.push(`Ends ${formatDisplayDate(schedule.endDate)}`);
  }
  return parts.join(" · ");
};

const renderScheduleDeleteBar = (
  h: Html.H<ScheduledSettlementsMsg>,
  scheduleId: string,
  busy: boolean,
) =>
  Alert(h, {
    tone: "warning",
    children: Stack(h, {
      gap: "sm",
      children: [
        Text(h, {
          as: "p",
          variant: "small",
          weight: "medium",
          children: "Stop future payments from this schedule? Past settlements stay in the ledger.",
        }),
        Inline(h, {
          justify: "end",
          gap: "sm",
          children: [
            Button(h, {
              variant: "secondary",
              size: "sm",
              disabled: busy,
              onPress: ScheduledSettlementsMessage.CancelledDelete(),
              children: "Cancel",
            }),
            Button(h, {
              variant: "danger",
              size: "sm",
              disabled: busy,
              onPress: ScheduledSettlementsMessage.ConfirmedDelete({ scheduleId }),
              children: "Delete schedule",
            }),
          ],
        }),
      ],
    }),
  });

const renderScheduleActions = (
  h: Html.H<ScheduledSettlementsMsg>,
  schedule: ScheduledSettlementInfo,
  canEdit: boolean,
  disabled: boolean,
) =>
  Inline(h, {
    gap: "xs",
    className: "mt-2",
    children: [
      canEdit &&
        Button(h, {
          variant: "secondary",
          size: "sm",
          disabled,
          onPress: ScheduledSettlementsMessage.StartedEdit({ schedule }),
          children: "Edit",
        }),
      schedule.status !== "completed" &&
        Button(h, {
          variant: "secondary",
          size: "sm",
          disabled,
          onPress: ScheduledSettlementsMessage.ToggledStatus({
            scheduleId: schedule.id,
            status: schedule.status === "active" ? "paused" : "active",
          }),
          children: schedule.status === "active" ? "Pause" : "Resume",
        }),
      Button(h, {
        variant: "danger",
        size: "sm",
        disabled,
        onPress: ScheduledSettlementsMessage.RequestedConfirmDelete({ scheduleId: schedule.id }),
        children: "Delete",
      }),
    ],
  });

const renderScheduleCard = (
  h: Html.H<ScheduledSettlementsMsg>,
  opts: {
    readonly group: GroupSnapshot;
    readonly schedule: ScheduledSettlementInfo;
    readonly confirmingDelete: boolean;
    readonly disabled: boolean;
  },
) => {
  const { group, schedule } = opts;
  const fromName = memberDisplayName(group, schedule.fromUser);
  const toName = memberDisplayName(group, schedule.toUser);
  const canEdit = group.members.length >= 2 && schedule.status !== "completed";

  return h.div.class("rounded-md border border-surface-hairline bg-surface-canvas p-3").children(
    Inline(h, {
      justify: "between",
      align: "start",
      gap: "sm",
      children: [
        h.div.class("min-w-0 flex-1").children(
          Inline(h, {
            gap: "xs",
            align: "center",
            children: [
              Text(h, {
                as: "span",
                weight: "semibold",
                truncate: true,
                children: `${fromName} → ${toName}`,
              }),
              Badge(h, {
                tone: statusBadgeTone(schedule.status),
                size: "xs",
                children: statusLabel(schedule.status),
              }),
            ],
          }),
          Text(h, {
            as: "div",
            variant: "small",
            tone: "secondary",
            className: "mt-0.5",
            children: renderScheduleDatesMeta(schedule),
          }),
          schedule.note &&
            Text(h, {
              as: "div",
              variant: "small",
              tone: "primary",
              className: "mt-0.5",
              children: schedule.note,
            }),
        ),
        Text(h, {
          as: "div",
          weight: "bold",
          tabular: true,
          className: "shrink-0",
          children: formatMinor(schedule.baseAmountMinor, group.baseCurrency),
        }),
      ],
    }),
    opts.confirmingDelete
      ? h.div.class("mt-2").children(renderScheduleDeleteBar(h, schedule.id, opts.disabled))
      : renderScheduleActions(h, schedule, canEdit, opts.disabled),
  );
};

const renderSchedulesSection = (
  h: Html.H<ScheduledSettlementsMsg>,
  opts: {
    readonly group: GroupSnapshot;
    readonly schedules: readonly ScheduledSettlementInfo[];
    readonly loading: boolean;
    readonly confirmDeleteId: string | null;
    readonly showAddButton: boolean;
    readonly disabled: boolean;
  },
) =>
  Stack(h, {
    gap: "sm",
    children: [
      Inline(h, {
        justify: "between",
        align: "center",
        children: [
          Heading(h, { level: 4, children: `Schedules (${opts.schedules.length})` }),
          opts.showAddButton &&
            Button(h, {
              variant: "secondary",
              size: "sm",
              disabled: opts.disabled,
              onPress: ScheduledSettlementsMessage.OpenedAddForm(),
              children: "+ Add schedule",
            }),
        ],
      }),
      opts.loading &&
        Text(h, {
          as: "p",
          variant: "small",
          tone: "secondary",
          children: "Loading scheduled settlements…",
        }),
      !opts.loading &&
        opts.schedules.length === 0 &&
        Text(h, {
          as: "p",
          variant: "small",
          tone: "secondary",
          children:
            "No scheduled settlements yet. Set up a recurring fixed payment (such as a monthly rent transfer share).",
        }),
      ...opts.schedules.map((schedule) =>
        renderScheduleCard(h, {
          group: opts.group,
          schedule,
          confirmingDelete: opts.confirmDeleteId === schedule.id,
          disabled: opts.disabled,
        }),
      ),
    ],
  });

const renderPreviewSummary = (
  h: Html.H<ScheduledSettlementsMsg>,
  opts: {
    readonly group: GroupSnapshot;
    readonly fromUser: string;
    readonly toUser: string;
    readonly amount: number | null;
    readonly frequency: RecurrenceFrequency;
    readonly startDate: string;
  },
) => {
  if (!isSupportedAmount(opts.amount, opts.group.baseCurrency)) return false;
  if (opts.fromUser === opts.toUser) return false;
  const formatted = formatMinor(
    toMinorUnits(opts.amount, opts.group.baseCurrency),
    opts.group.baseCurrency,
  );
  const fromName = memberDisplayName(opts.group, opts.fromUser);
  const toName = memberDisplayName(opts.group, opts.toUser);
  const cadence = FREQUENCY_LABELS[opts.frequency].toLowerCase();
  const startLabel = formatDisplayDate(opts.startDate);
  return Text(h, {
    as: "p",
    variant: "small",
    tone: "secondary",
    className: "rounded-md bg-surface-subtle px-3 py-2",
    children: `Records ${formatted} from ${fromName} to ${toName} ${cadence} starting ${startLabel}, regardless of current balance.`,
  });
};

const renderScheduleForm = (
  h: Html.H<ScheduledSettlementsMsg>,
  opts: {
    readonly group: GroupSnapshot;
    readonly editingId: string | null;
    readonly canCancel: boolean;
    readonly disabled: boolean;
    readonly fromUser: string;
    readonly toUser: string;
    readonly fromSelectOpen: boolean;
    readonly toSelectOpen: boolean;
    readonly amount: number | null;
    readonly amountTouched: boolean;
    readonly submitted: boolean;
    readonly frequency: RecurrenceFrequency;
    readonly startDate: string;
    readonly endDate: string;
    readonly note: string;
  },
) => {
  const exp = currencyExponent(opts.group.baseCurrency);
  const step = 1 / 10 ** exp;
  const memberItems = opts.group.members.map((m) => ({ value: m.userId, label: m.name }));
  const amountError = validateAmount(
    opts.amount,
    opts.group.baseCurrency,
    opts.amountTouched || opts.submitted,
  );
  const { startError, endError } = opts.submitted
    ? validateDates(opts.startDate, opts.endDate)
    : { startError: null, endError: null };
  const noteError = opts.submitted ? validateNote(opts.note) : null;
  const samePersonError =
    opts.submitted && opts.fromUser === opts.toUser
      ? "Payer and recipient must be different people."
      : null;

  return FormSurface(h, {
    onSubmit: ScheduledSettlementsMessage.SubmittedForm(),
    children: Stack(h, {
      gap: "sm-md",
      children: [
        Heading(h, {
          level: 4,
          children: opts.editingId ? "Edit scheduled settlement" : "New scheduled settlement",
        }),
        h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
          SelectField(h, {
            key: "sched-from",
            label: "From",
            name: "fromUser",
            open: opts.fromSelectOpen,
            value: opts.fromUser,
            items: memberItems,
            disabled: opts.disabled,
            onRequestedOpen: ScheduledSettlementsMessage.RequestedOpenFrom(),
            onRequestedClose: ScheduledSettlementsMessage.RequestedCloseFrom(),
            onPicked: (userId) => ScheduledSettlementsMessage.SelectedFrom({ userId }),
          }),
          SelectField(h, {
            key: "sched-to",
            label: "To",
            name: "toUser",
            open: opts.toSelectOpen,
            value: opts.toUser,
            items: memberItems,
            disabled: opts.disabled,
            onRequestedOpen: ScheduledSettlementsMessage.RequestedOpenTo(),
            onRequestedClose: ScheduledSettlementsMessage.RequestedCloseTo(),
            onPicked: (userId) => ScheduledSettlementsMessage.SelectedTo({ userId }),
          }),
        ),
        samePersonError !== null &&
          Text(h, { as: "p", variant: "small", tone: "debt", children: samePersonError }),
        NumberInputField(h, {
          key: "sched-amount",
          label: `Fixed amount (${opts.group.baseCurrency})`,
          name: "amount",
          value: opts.amount,
          error: amountError,
          disabled: opts.disabled,
          placeholder: exp === 0 ? "2000" : "20.00",
          min: 0,
          max: MAX_EXPENSE_AMOUNT,
          step,
          format: { minimumFractionDigits: 0, maximumFractionDigits: exp },
          allowOutOfRange: true,
          onChange: (value) => ScheduledSettlementsMessage.ChangedAmount({ value }),
          onCommit: () => ScheduledSettlementsMessage.BlurredAmount(),
        }),
        h.div.class("space-y-1").children(
          Text(h, {
            as: "div",
            variant: "small",
            weight: "semibold",
            tone: "secondary",
            children: "Frequency",
          }),
          SegmentedControl(h, {
            ariaLabel: "Recurrence frequency",
            options: FREQUENCY_OPTIONS,
            value: opts.frequency,
            onSelect: (frequency) => ScheduledSettlementsMessage.SelectedFrequency({ frequency }),
          }),
        ),
        h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
          TextField(h, {
            key: "sched-start",
            label: "Start date",
            name: "startDate",
            type: "date",
            value: opts.startDate,
            error: startError,
            disabled: opts.disabled,
            onInput: (value) => ScheduledSettlementsMessage.ChangedStartDate({ value }),
          }),
          TextField(h, {
            key: "sched-end",
            label: "End date (optional)",
            name: "endDate",
            type: "date",
            value: opts.endDate,
            error: endError,
            disabled: opts.disabled,
            onInput: (value) => ScheduledSettlementsMessage.ChangedEndDate({ value }),
          }),
        ),
        Text(h, {
          as: "p",
          variant: "small",
          tone: "secondary",
          children: recurrenceHint(opts.frequency, opts.startDate),
        }),
        TextField(h, {
          key: "sched-note",
          label: "Note (optional)",
          name: "note",
          type: "text",
          value: opts.note,
          error: noteError,
          disabled: opts.disabled,
          placeholder: "Rent transfer, utilities…",
          onInput: (value) => ScheduledSettlementsMessage.ChangedNote({ value }),
        }),
        renderPreviewSummary(h, {
          group: opts.group,
          fromUser: opts.fromUser,
          toUser: opts.toUser,
          amount: opts.amount,
          frequency: opts.frequency,
          startDate: opts.startDate,
        }),
        Inline(h, {
          justify: "end",
          gap: "sm",
          children: [
            opts.canCancel &&
              Button(h, {
                variant: "secondary",
                disabled: opts.disabled,
                onPress: ScheduledSettlementsMessage.CancelledForm(),
                children: "Cancel",
              }),
            Button(h, {
              type: "submit",
              variant: "primary",
              disabled: opts.disabled,
              children: opts.editingId ? "Save changes" : "Schedule settlement",
            }),
          ],
        }),
      ],
    }),
  });
};

export const ScheduledSettlementsDialog = Html.component({
  name: "ScheduledSettlementsDialog",
  props: Schema.Struct({
    group: GroupSnapshotSchema,
    schedules: Schema.Array(ScheduledSettlementInfo),
    loading: Schema.Boolean,
    busy: Schema.Boolean,
    online: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    formOpen: Schema.Boolean,
    editingId: Schema.NullOr(Schema.String),
    fromUser: Schema.String,
    toUser: Schema.String,
    fromSelectOpen: Schema.Boolean,
    toSelectOpen: Schema.Boolean,
    amount: Schema.NullOr(Schema.Number),
    amountTouched: Schema.Boolean,
    frequency: RecurrenceFrequency,
    startDate: Schema.String,
    endDate: Schema.String,
    note: Schema.String,
    submitted: Schema.Boolean,
    confirmDeleteId: Schema.NullOr(Schema.String),
  }),
  message: ScheduledSettlementsMessage,
  events: ScheduledSettlementsEvents,
}).make({
  init: ({ props }) => {
    const fromUser = defaultPayer(props.group.members);
    return {
      formOpen: false,
      editingId: null,
      fromUser,
      toUser: defaultCounterparty(props.group.members, fromUser),
      fromSelectOpen: false,
      toSelectOpen: false,
      amount: null,
      amountTouched: false,
      frequency: "monthly" as const,
      startDate: todayIsoDate(),
      endDate: "",
      note: "",
      submitted: false,
      confirmDeleteId: null,
    };
  },
  update: {
    OpenedAddForm: ($) => {
      const fromUser = defaultPayer($.props.group.members);
      return $.evolve({
        formOpen: true,
        editingId: null,
        fromUser,
        toUser: defaultCounterparty($.props.group.members, fromUser),
        amount: null,
        amountTouched: false,
        frequency: "monthly",
        startDate: todayIsoDate(),
        endDate: "",
        note: "",
        submitted: false,
        confirmDeleteId: null,
      });
    },
    StartedEdit: ($, { schedule }) =>
      $.evolve({
        formOpen: true,
        editingId: schedule.id,
        fromUser: schedule.fromUser,
        toUser: schedule.toUser,
        amount: fromMinorUnits(schedule.baseAmountMinor, $.props.group.baseCurrency),
        amountTouched: false,
        frequency: schedule.frequency,
        startDate: schedule.startDate,
        endDate: schedule.endDate ?? "",
        note: schedule.note ?? "",
        submitted: false,
        confirmDeleteId: null,
      }),
    CancelledForm: ($) => $.evolve({ formOpen: false, editingId: null, submitted: false }),
    RequestedOpenFrom: ($) => $.evolve({ fromSelectOpen: true }),
    RequestedCloseFrom: ($) => $.evolve({ fromSelectOpen: false }),
    SelectedFrom: ($, { userId }) => {
      const members = $.props.group.members;
      const nextTo =
        userId === $.model.toUser && members.length === 2 ? $.model.fromUser : $.model.toUser;
      return $.evolve({ fromUser: userId, toUser: nextTo, fromSelectOpen: false });
    },
    RequestedOpenTo: ($) => $.evolve({ toSelectOpen: true }),
    RequestedCloseTo: ($) => $.evolve({ toSelectOpen: false }),
    SelectedTo: ($, { userId }) => {
      const members = $.props.group.members;
      const nextFrom =
        userId === $.model.fromUser && members.length === 2 ? $.model.toUser : $.model.fromUser;
      return $.evolve({ toUser: userId, fromUser: nextFrom, toSelectOpen: false });
    },
    ChangedAmount: ($, { value }) => $.evolve({ amount: value }),
    BlurredAmount: ($) => $.evolve({ amountTouched: true }),
    SelectedFrequency: ($, { frequency }) => $.evolve({ frequency }),
    ChangedStartDate: ($, { value }) => $.evolve({ startDate: value }),
    ChangedEndDate: ($, { value }) => $.evolve({ endDate: value }),
    ChangedNote: ($, { value }) => $.evolve({ note: value }),
    SubmittedForm: ($) => {
      if ($.props.busy || !$.props.online || $.props.group.members.length < 2) return $;
      const currency = $.props.group.baseCurrency;
      const { startError, endError } = validateDates($.model.startDate, $.model.endDate);
      const noteError = validateNote($.model.note);
      const amountValid = isSupportedAmount($.model.amount, currency);
      const diffUsers = $.model.fromUser !== $.model.toUser;
      if (!amountValid || !diffUsers || startError || endError || noteError) {
        return $.evolve({ submitted: true });
      }

      const baseAmountMinor = toMinorUnits($.model.amount, currency);
      const trimmedNote = $.model.note.trim();
      const trimmedEnd = $.model.endDate.trim();
      const endDate = trimmedEnd.length > 0 ? trimmedEnd : null;

      if ($.model.editingId) {
        const scheduleId = $.model.editingId;
        return $.evolve({ formOpen: false, editingId: null, submitted: false }).emit(
          ScheduledSettlementsEvents.RequestedUpdate({
            groupId: $.props.group.groupId,
            scheduleId,
            fromUser: $.model.fromUser,
            toUser: $.model.toUser,
            baseAmountMinor,
            note: trimmedNote,
            frequency: $.model.frequency,
            startDate: $.model.startDate,
            endDate,
            clearEndDate: endDate === null,
          }),
        );
      }

      return $.evolve({ formOpen: false, editingId: null, submitted: false }).emit(
        ScheduledSettlementsEvents.RequestedCreate({
          groupId: $.props.group.groupId,
          fromUser: $.model.fromUser,
          toUser: $.model.toUser,
          baseAmountMinor,
          note: trimmedNote.length > 0 ? trimmedNote : null,
          frequency: $.model.frequency,
          startDate: $.model.startDate,
          endDate,
        }),
      );
    },
    ToggledStatus: ($, { scheduleId, status }) =>
      $.emit(
        ScheduledSettlementsEvents.RequestedToggleStatus({
          groupId: $.props.group.groupId,
          scheduleId,
          status,
        }),
      ),
    RequestedConfirmDelete: ($, { scheduleId }) => $.evolve({ confirmDeleteId: scheduleId }),
    CancelledDelete: ($) => $.evolve({ confirmDeleteId: null }),
    ConfirmedDelete: ($, { scheduleId }) =>
      $.evolve({ confirmDeleteId: null }).emit(
        ScheduledSettlementsEvents.RequestedDelete({
          groupId: $.props.group.groupId,
          scheduleId,
        }),
      ),
    ClickedClose: ($) => $.emit(ScheduledSettlementsEvents.Closed()),
  },
  view: (h, model) => {
    const { group, schedules, loading, busy, online, error } = h.props;
    const disabled = busy || !online;
    const canCreate = group.members.length >= 2;
    const showForm = canCreate && (model.formOpen || (!loading && schedules.length === 0));

    return ModalDialog(h, {
      size: "lg",
      title: `Scheduled settlements · ${group.name}`,
      closeLabel: "Done",
      onClose: ScheduledSettlementsMessage.ClickedClose(),
      children: () => [
        !online &&
          Alert(h, {
            tone: "warning",
            className: "mb-4",
            message: "You are offline. Reconnect to create or update scheduled settlements.",
          }),
        Alert(h, { tone: "danger", message: error, className: "mb-4" }),
        Stack(h, {
          gap: "md",
          className: "max-h-[75vh] overflow-y-auto pr-1",
          children: [
            renderSchedulesSection(h, {
              group,
              schedules,
              loading,
              confirmDeleteId: model.confirmDeleteId,
              showAddButton: canCreate && !showForm,
              disabled,
            }),
            !canCreate &&
              Text(h, {
                as: "p",
                variant: "small",
                tone: "secondary",
                children: "Add another member to this group before scheduling a settlement.",
              }),
            showForm && Divider(h),
            showForm &&
              renderScheduleForm(h, {
                group,
                editingId: model.editingId,
                canCancel: schedules.length > 0,
                disabled,
                fromUser: model.fromUser,
                toUser: model.toUser,
                fromSelectOpen: model.fromSelectOpen,
                toSelectOpen: model.toSelectOpen,
                amount: model.amount,
                amountTouched: model.amountTouched,
                submitted: model.submitted,
                frequency: model.frequency,
                startDate: model.startDate,
                endDate: model.endDate,
                note: model.note,
              }),
          ],
        }),
      ],
    });
  },
});
