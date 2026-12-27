import { messages } from "#/i18n/index.ts";
import { DATE_LOCALE } from "#/i18n/locale.ts";
import type { RecurrenceFrequency, ScheduledSettlementStatus } from "#/state/ledgerSelectors.ts";

export const FREQUENCY_OPTIONS = [
  { value: "weekly", label: messages.recurrence.frequency.weekly },
  { value: "fortnightly", label: messages.recurrence.frequency.fortnightly },
  { value: "monthly", label: messages.recurrence.frequency.monthly },
] as const;

const DATE_FORMATTER = new Intl.DateTimeFormat(DATE_LOCALE, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const WEEKDAY_FORMATTER = new Intl.DateTimeFormat(DATE_LOCALE, {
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
  const text = messages.recurrence;
  if (!parsed) return text.cadence[frequency];
  if (frequency === "monthly") {
    const day = parsed.getUTCDate();
    return day > 28 ? text.repeatsMonthlyOrLastDay(day) : text.repeatsMonthly(day);
  }
  const weekday = WEEKDAY_FORMATTER.format(parsed);
  return frequency === "weekly" ? text.repeatsWeekly(weekday) : text.repeatsFortnightly(weekday);
};

/** When a schedule runs, in a few words. */
export const describeTiming = (schedule: {
  readonly frequency: RecurrenceFrequency;
  readonly startDate: string;
  readonly endDate: string | null;
  readonly nextRunDate: string | null;
  readonly status: ScheduledSettlementStatus;
}): string => {
  const text = messages.recurrence;
  const parts = [text.cadence[schedule.frequency]];
  if (schedule.status === "completed") {
    parts.push(text.ended(formatDisplayDate(schedule.endDate ?? schedule.startDate)));
  } else if (schedule.nextRunDate) {
    parts.push(text.next(formatDisplayDate(schedule.nextRunDate)));
  }
  if (schedule.endDate && schedule.status !== "completed") {
    parts.push(text.ends(formatDisplayDate(schedule.endDate)));
  }
  return parts.join(" · ");
};
