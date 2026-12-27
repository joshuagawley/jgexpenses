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
  /** By the code of a `Problem`, from the core or the server. */
  errors: {
    unexpected: "Something went wrong. Please try again.",
    offline: "Network request failed. Check your connection and try again.",
    serverUnavailable: ({ status }: { readonly status: number }) =>
      `The server is unavailable (${status}). Try again shortly.`,
    requestFailed: ({ status }: { readonly status: number }) => `Request failed (${status})`,
    sessionExpired: "Your session has expired. Please sign in again.",
    accountDeleted: "This account has been deleted.",
    accountChanged: "Sync stopped because the account changed.",
    emailSignInUnavailable: "Email sign-in is not configured on this server.",
    codeNotSent: "Could not send sign-in code.",
    invalidCode: "That code is invalid or expired. Check your email or request a new one.",
    tooManyAttempts: "Too many attempts. Request a new code.",
    signInIncomplete: "Signed in, but could not retrieve an access token. Please try again.",
    displayNameEmpty: "Display name must not be empty.",
    displayNameTooLong: ({ max }: { readonly max: number }) =>
      `Display name must be ${max} characters or fewer.`,
    accountNotSettled: ({ group }: { readonly group: string }) =>
      `Settle your balance in "${group}" before deleting your account.`,
    groupNotFound: "This group no longer exists.",
    notAMember: "You are not a member of this group.",
    groupNameEmpty: "Group name must not be empty.",
    groupNameTooLong: ({ max }: { readonly max: number }) =>
      `Group name must be ${max} characters or fewer.`,
    groupNotSettled: "All group balances must be settled before deleting this group.",
    invalidEmail: "Enter a valid email address.",
    noAccountWithEmail: "No user found with that email — share an invite link instead.",
    memberNotFound: "That person is no longer in this group.",
    memberNotSettled: "Cannot remove a member with an unsettled balance. Settle up first.",
    inviteNotFound: "Invite link not found.",
    inviteExpired: "Invite link has expired.",
    descriptionEmpty: "Enter a description.",
    invalidAmount: "Amount must be a positive whole number within the supported limit.",
    splitMismatch: "The split does not add up to the total.",
    splitEmpty: "Choose at least one person to split between.",
    personNotInGroup: "Everyone involved must be a member of this group.",
    exactSplitNeedsGroupCurrency:
      "Exact amounts need the group's own currency, as the exchange rate changes each time. Split by shares instead.",
    noExchangeRate: ({ from, to }: { readonly from: string; readonly to: string }) =>
      `There is no exchange rate from ${from} to ${to}.`,
    formerMemberBalance:
      "This would change the balance of someone who has left the group. Add them back first.",
    samePayerAndRecipient: "Payer and recipient must be different people.",
    noteTooLong: ({ max }: { readonly max: number }) => `Note must be ${max} characters or fewer.`,
    scheduleNotFound: "This schedule no longer exists.",
    startDateTooEarly: "Start date cannot be more than 1 year in the past.",
    endDateBeforeStart: "End date must be on or after the start date.",
    nothingLeftToRepeat: "Nothing is left to repeat before the end date.",
    dueExpenseNeedsRate: ({ description }: { readonly description: string }) =>
      `"${description}" is due but waiting for an exchange rate. Try again later, or pause it first.`,
    unsupportedReceipt: "Unsupported receipt format. Choose a JPEG, PNG, WebP, or text file.",
    receiptSize: ({ maxMb }: { readonly maxMb: number }) =>
      `Receipt file must be between 1 byte and ${maxMb} MB.`,
    receiptNotFound: "This receipt no longer exists.",
    bankTransactionNotFound: "This bank transaction is no longer in your inbox.",
    bankTransactionUsed: "This bank transaction has already been split or dismissed.",
    statementSize: ({ maxMb }: { readonly maxMb: number }) =>
      `Bank statement must be between 1 byte and ${maxMb} MB.`,
    statementNoDate: "This statement has no date column.",
    statementNoMerchant: "This statement has no merchant or description column.",
    statementNoAmount: "This statement has no amount or debit column.",
    statementEmpty: "This statement has no transactions.",
    statementTooLong: ({ max }: { readonly max: number }) =>
      `This statement has more than ${max} transactions.`,
    unreadableCsv: "This file is not a readable CSV.",
    splitwiseSize: ({ maxMb }: { readonly maxMb: number }) =>
      `Splitwise export must be between 1 byte and ${maxMb} MB.`,
    notSplitwise: "This is not a Splitwise group export.",
    splitwiseTotals:
      'The rows add up to different balances from the export\'s "Total balance" row.',
    splitwiseMembers: "Choose a different group member for each Splitwise name.",
    splitwiseRowCurrency: ({
      row,
      base,
      currency,
    }: {
      readonly row: string;
      readonly base: string;
      readonly currency: string;
    }) => `${row}: only ${base} rows can be imported into this group, not ${currency}.`,
    splitwiseRowColumns: ({
      row,
      expected,
      found,
    }: {
      readonly row: string;
      readonly expected: number;
      readonly found: number;
    }) => `${row}: expected ${expected} columns, found ${found}.`,
    splitwiseRowValue: ({ row, value }: { readonly row: string; readonly value: string }) =>
      `${row}: could not read "${value}".`,
    splitwiseRowUnbalanced: ({ row }: { readonly row: string }) =>
      `${row}: member amounts do not add up to zero.`,
    splitwiseRowPayers: ({ row }: { readonly row: string }) =>
      `${row}: more than one person paid, which this app cannot record.`,
    splitwiseRowPayment: ({ row }: { readonly row: string }) =>
      `${row}: a payment must be from one person to one other.`,
    splitwiseRowShare: ({ row }: { readonly row: string }) =>
      `${row}: a share is larger than the cost.`,
    /** A change that the server refused without saying why. */
    changeRefused: "The server did not accept this change.",
    appNotLoaded: "The app could not finish loading. Check your connection and try again.",
    unreadableFile: "This file could not be read. Try choosing it again.",
  },
  /** Words the core puts into the ledger. `{payer}` and `{payee}` stand for names. */
  labels: {
    you: "You",
    formerMember: "Member",
    youPaid: "You paid {payee}",
    paidYou: "{payer} paid you",
    paid: "{payer} paid {payee}",
    expenseEdit: "Expense edit",
    expenseDeletion: "Expense deletion",
    settlement: "Settlement",
    settlementEdit: "Settlement edit",
    settlementDeletion: "Settlement deletion",
    receiptScan: "Receipt scan",
    otherChange: "Other change",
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
