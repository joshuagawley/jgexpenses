import { pluralFor } from "#/i18n/plural.ts";

const plural = pluralFor("en-GB");

interface SettlementPreview {
  readonly amount: string;
  readonly from: string;
  readonly to: string;
  readonly start: string;
}

/**
 * English text, and the shape every other language must match. Messages are whole sentences, as
 * word order differs by language.
 */
export const en = {
  actions: {
    cancel: "Cancel",
    delete: "Delete",
    edit: "Edit",
    pause: "Pause",
    resume: "Resume",
  },
  recurrence: {
    frequency: { weekly: "Weekly", fortnightly: "Fortnightly", monthly: "Monthly" },
    cadence: { weekly: "Every week", fortnightly: "Every 2 weeks", monthly: "Every month" },
    repeatsWeekly: (weekday: string) => `Repeats every ${weekday}`,
    repeatsFortnightly: (weekday: string) => `Repeats every second ${weekday}`,
    repeatsMonthly: (day: number) => `Repeats on day ${day} of each month`,
    repeatsMonthlyOrLastDay: (day: number) =>
      `Repeats on day ${day} of each month, or the last day of shorter months`,
    ended: (date: string) => `Ended ${date}`,
    next: (date: string) => `Next ${date}`,
    ends: (date: string) => `Ends ${date}`,
    waitingForRate: "Waiting for an exchange rate",
  },
  repeatingExpense: {
    addTitle: "Add repeating expense",
    editTitle: "Edit repeating expense",
    repeat: "Repeat",
    never: "Never",
    endDate: "End date (optional)",
    offline: "You are offline. Reconnect to save a repeating expense.",
    offlineOrNever:
      "You are offline. Reconnect to save a repeating expense, or choose Never to add it once.",
    youPay: "You pay",
    personPays: (name: string) => `${name} pays`,
    splitBetween: (count: number) =>
      plural(count, {
        one: `Split between ${count} person`,
        other: `Split between ${count} people`,
      }),
    saved: "Repeating expense saved",
    // These follow `saved`, after a dot.
    savedRecorded: (count: number) =>
      plural(count, { one: `${count} expense recorded`, other: `${count} expenses recorded` }),
    savedWaitingForRate: "waiting for an exchange rate",
    savedNext: (date: string) => `next on ${date}`,
  },
  schedules: {
    title: (group: string) => `Scheduled · ${group}`,
    done: "Done",
    loading: "Loading…",
    offline: "You are offline. Reconnect to change what is scheduled.",
    status: { active: "Active", paused: "Paused", completed: "Completed" },
    expenses: "Expenses",
    addExpense: "+ Add expense",
    noExpenses: "Nothing repeats yet. Add rent, bills or anything else you share regularly.",
    settlements: "Settlements",
    addSettlement: "+ Add settlement",
    noSettlements:
      "No scheduled settlements yet. Add a fixed payment that one of you makes regularly.",
    needsMember: "Add another member to this group before scheduling a settlement.",
    deleteSchedule: "Delete schedule",
    deleteExpenseWarning: "Stop repeating this expense? Past expenses stay in the ledger.",
    deleteSettlementWarning:
      "Stop future payments from this schedule? Past settlements stay in the ledger.",
    settlementSaved: (count: number) =>
      plural(count, {
        one: `Scheduled settlement saved · ${count} payment recorded`,
        other: `Scheduled settlement saved · ${count} payments recorded`,
      }),
    settlementUpdated: (count: number) =>
      plural(count, {
        one: `Scheduled settlement updated · ${count} payment recorded`,
        other: `Scheduled settlement updated · ${count} payments recorded`,
      }),
    settlementPreview: {
      weekly: ({ amount, from, to, start }: SettlementPreview) =>
        `Records ${amount} from ${from} to ${to} every week starting ${start}, regardless of current balance.`,
      fortnightly: ({ amount, from, to, start }: SettlementPreview) =>
        `Records ${amount} from ${from} to ${to} every 2 weeks starting ${start}, regardless of current balance.`,
      monthly: ({ amount, from, to, start }: SettlementPreview) =>
        `Records ${amount} from ${from} to ${to} every month starting ${start}, regardless of current balance.`,
    },
  },
};

export type Messages = typeof en;
