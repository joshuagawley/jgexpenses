import { Cause, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { toastSuccess } from "#/commands/WorkspaceCommands.ts";
import { messages } from "#/i18n/index.ts";
import { QueryError } from "#/queries/ledgerQueries.ts";
import type { RecurringExpenseInfo } from "#/state/ledgerSelectors.ts";
import { formatDisplayDate } from "#/state/recurrence.ts";

export const countOf = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/** Says what saving a repeating expense did, as the ledger may not show anything new yet. */
export const recurringSavedToast = (recurring: RecurringExpenseInfo, recorded: number) => {
  const text = messages.repeatingExpense;
  const outcome = [
    recorded > 0 && text.savedRecorded(recorded),
    recurring.waitingForRate && text.savedWaitingForRate,
    recorded === 0 &&
      !recurring.waitingForRate &&
      recurring.nextRunDate !== null &&
      text.savedNext(formatDisplayDate(recurring.nextRunDate)),
  ].filter((part) => part !== false);
  return toastSuccess(`recurring-saved-${recurring.id}`, [text.saved, ...outcome].join(" · "));
};

export const CommandFailedFields = {
  error: QueryError,
};

export const queryErrorOf = (res: AsyncResult.Failure<unknown, QueryError>): QueryError => {
  const err = Cause.findErrorOption(res.cause);
  if (Option.isSome(err)) return err.value;
  return { _tag: "Failed", message: String(Cause.squash(res.cause)) };
};

export const queryErrorMessage = (
  res: AsyncResult.AsyncResult<unknown, QueryError>,
): string | null => (AsyncResult.isFailure(res) ? queryErrorOf(res).message : null);
