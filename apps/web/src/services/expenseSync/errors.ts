import { Data, Option, Schema } from "effect";
import { messages } from "#/i18n/index.ts";
import { Problem, problemText } from "#/i18n/problem.ts";

export class UnauthenticatedError extends Data.TaggedError("UnauthenticatedError")<{
  readonly message: string;
}> {}

/**
 * Any other failure. `kind` is one of the core's error kinds, e.g. `NetworkError`; `detail` is for
 * logs, in English.
 */
export class OperationError extends Data.TaggedError("OperationError")<{
  readonly kind: string;
  readonly message: string;
  readonly detail: string;
  readonly status?: number | undefined;
  readonly code?: string | undefined;
}> {}

export class ExpenseSyncError extends Data.TaggedError("ExpenseSyncError")<{
  readonly reason: UnauthenticatedError | OperationError;
}> {
  get message(): string {
    return this.reason.message;
  }
}

export const localError = (
  detail: string,
  message: string = messages.errors.unexpected,
): ExpenseSyncError =>
  new ExpenseSyncError({
    reason: new OperationError({ kind: "LocalStateError", message, detail }),
  });

const decodeAppError = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      kind: Schema.String,
      problem: Problem,
      message: Schema.String,
      status: Schema.optional(Schema.Number),
      code: Schema.optional(Schema.String),
    }),
  ),
);

/** Reads what the Rust app threw: its own JSON errors, or anything else as a local failure. */
export const fromAppError = (thrown: unknown): ExpenseSyncError => {
  const error = Option.getOrNull(decodeAppError(thrown));
  if (error === null) return localError(String(thrown));
  const { kind, problem, message: detail, status, code } = error;
  const message = problemText(problem);
  return new ExpenseSyncError({
    reason:
      kind === "UnauthenticatedError"
        ? new UnauthenticatedError({ message })
        : new OperationError({ kind, message, detail, status, code }),
  });
};
