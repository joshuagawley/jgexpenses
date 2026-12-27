import type { RecurrenceFrequency, ScheduledSettlementStatus } from "#/state/ledgerSelectors.ts";

export const FREQUENCY_OPTIONS = [
  { value: "weekly", label: "Weekly" },
  { value: "fortnightly", label: "Fortnightly" },
  { value: "monthly", label: "Monthly" },
] as const;

export const FREQUENCY_LABELS: Record<RecurrenceFrequency, string> = {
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

const parseIsoDateUtc = (iso: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

export const isValidIsoDate = (iso: string): boolean => parseIsoDateUtc(iso) !== null;

export const formatDisplayDate = (iso: string): string => {
  const parsed = parseIsoDateUtc(iso);
  return parsed ? DATE_FORMATTER.format(parsed) : iso;
};

export const recurrenceHint = (frequency: RecurrenceFrequency, startDate: string): string => {
  const parsed = parseIsoDateUtc(startDate);
  if (!parsed) return FREQUENCY_LABELS[frequency];
  if (frequency === "monthly") {
    const day = parsed.getUTCDate();
    const shorter = day > 28 ? ", or the last day of shorter months" : "";
    return `Repeats on day ${day} of each month${shorter}`;
  }
  const weekday = WEEKDAY_FORMATTER.format(parsed);
  return frequency === "weekly" ? `Repeats every ${weekday}` : `Repeats every second ${weekday}`;
};

/** When a schedule runs, in a few words. */
export const describeTiming = (schedule: {
  readonly frequency: RecurrenceFrequency;
  readonly startDate: string;
  readonly endDate: string | null;
  readonly nextRunDate: string | null;
  readonly status: ScheduledSettlementStatus;
}): string => {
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
