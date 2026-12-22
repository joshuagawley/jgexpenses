import { Data, Option, Schema } from "effect";

export class UnauthenticatedError extends Data.TaggedError("UnauthenticatedError")<{
  readonly message: string;
}> {}

/** Any other failure. `kind` is one of the core's error kinds, e.g. `NetworkError`. */
export class OperationError extends Data.TaggedError("OperationError")<{
  readonly kind: string;
  readonly message: string;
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

export const localError = (message: string): ExpenseSyncError =>
  new ExpenseSyncError({ reason: new OperationError({ kind: "LocalStateError", message }) });

const decodeAppError = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      kind: Schema.String,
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
  return new ExpenseSyncError({
    reason:
      error.kind === "UnauthenticatedError"
        ? new UnauthenticatedError({ message: error.message })
        : new OperationError(error),
  });
};
