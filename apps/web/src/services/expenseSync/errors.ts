import { Data, Effect, Ref, Schedule, Schema } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import {
  type BadRequestBody,
  type ClientErrorReport,
  type ConflictBody,
  type ForbiddenBody,
  type NotFoundBody,
  SyncRequest,
  type UnauthorizedBody,
} from "#/api/generated.ts";

export class UnauthenticatedError extends Data.TaggedError("UnauthenticatedError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class NetworkError extends Data.TaggedError("NetworkError")<{
  readonly message: string;
  readonly status?: number | undefined;
  readonly cause?: unknown;
}> {}

export class ApiRejectedError extends Data.TaggedError("ApiRejectedError")<{
  readonly status: number;
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class LocalStateError extends Data.TaggedError("LocalStateError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export type ExpenseSyncErrorReason =
  UnauthenticatedError | NetworkError | ApiRejectedError | LocalStateError;

export class ExpenseSyncError extends Data.TaggedError("ExpenseSyncError")<{
  readonly reason: ExpenseSyncErrorReason;
}> {
  get message(): string {
    return this.reason.message;
  }
}

export type ApiCallError = HttpClientError.HttpClientError | Schema.SchemaError | ApiErrorBody;

/** Typed error bodies the backend declares per endpoint, discriminated by `code`. */
export type ApiErrorBody =
  BadRequestBody | UnauthorizedBody | ForbiddenBody | NotFoundBody | ConflictBody;

const rejectedStatusByCode = {
  bad_request: 400,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
} as const;

const decodeSyncRequest = Schema.decodeUnknownEffect(Schema.fromJsonString(SyncRequest));

export const validatePositiveMinorAmount = (
  amountMinor: number,
): Effect.Effect<bigint, ExpenseSyncError> =>
  !Number.isSafeInteger(amountMinor) || amountMinor <= 0
    ? Effect.fail(
        new ExpenseSyncError({
          reason: new LocalStateError({
            message: "Amount must be a positive whole number within the supported limit.",
          }),
        }),
      )
    : Effect.succeed(BigInt(amountMinor));

export const decodeLocalSyncRequest = (
  json: string,
): Effect.Effect<SyncRequest, ExpenseSyncError> =>
  decodeSyncRequest(json).pipe(
    Effect.mapError(
      (err) =>
        new ExpenseSyncError({
          reason: new LocalStateError({
            message: `Could not prepare sync payload (an offline entry may have an out-of-range amount): ${err.message}`,
            cause: err,
          }),
        }),
    ),
  );

const isRetryableStatus = (status: number): boolean =>
  status >= 500 || status === 429 || status === 408;

const fromHttpClientError = (err: HttpClientError.HttpClientError): ExpenseSyncErrorReason => {
  if (err.reason._tag === "TransportError") {
    return new NetworkError({
      message: "Network request failed. Check your connection and try again.",
      cause: err,
    });
  }
  if (err.reason._tag === "StatusCodeError") {
    const status = err.reason.response.status;
    if (status === 401) {
      return new UnauthenticatedError({
        message: "Your session has expired. Please sign in again.",
        cause: err,
      });
    }
    if (isRetryableStatus(status)) {
      return new NetworkError({ message: err.message, status, cause: err });
    }
    return new ApiRejectedError({ status, message: err.message, cause: err });
  }
  return new LocalStateError({ message: err.message, cause: err });
};

export const toSyncError = (err: ApiCallError): ExpenseSyncError => {
  if (HttpClientError.isHttpClientError(err)) {
    return new ExpenseSyncError({ reason: fromHttpClientError(err) });
  }
  if (Schema.isSchemaError(err)) {
    return new ExpenseSyncError({
      reason: new LocalStateError({
        message: `Invalid server response: ${err.message}`,
        cause: err,
      }),
    });
  }
  const message = err.error.length > 0 ? err.error : `Request failed (${err.code})`;
  if (err.code === "unauthorized") {
    return new ExpenseSyncError({
      reason: new UnauthenticatedError({ message, cause: err }),
    });
  }
  return new ExpenseSyncError({
    reason: new ApiRejectedError({ status: rejectedStatusByCode[err.code], message, cause: err }),
  });
};

export const invalidLocalResult = (err: Schema.SchemaError): ExpenseSyncError =>
  new ExpenseSyncError({
    reason: new LocalStateError({
      message: `Invalid local result: ${err.message}`,
      cause: err,
    }),
  });

/** Failures that point at a client or API-contract bug; offline and expired sessions are expected. */
const isReportable = (err: ExpenseSyncError): boolean =>
  err.reason._tag === "LocalStateError" || err.reason._tag === "ApiRejectedError";

/** Sends each distinct reportable failure to the server log once per page load. */
export const makeErrorReporter = (
  send: (report: ClientErrorReport) => Effect.Effect<unknown, unknown>,
): Effect.Effect<(operation: string) => (err: ExpenseSyncError) => Effect.Effect<void>> =>
  Ref.make<ReadonlySet<string>>(new Set()).pipe(
    Effect.map((reported) => (operation) => (err) => {
      if (!isReportable(err)) return Effect.void;
      const key = `${operation}|${err.reason._tag}|${err.message}`;
      return Ref.modify(reported, (seen): [boolean, ReadonlySet<string>] =>
        seen.has(key) ? [false, seen] : [true, new Set(seen).add(key)],
      ).pipe(
        Effect.flatMap((isNew) =>
          isNew
            ? send({
                operation,
                kind: err.reason._tag,
                message: err.message,
                status: err.reason._tag === "ApiRejectedError" ? err.reason.status : null,
              }).pipe(Effect.ignore)
            : Effect.void,
        ),
      );
    }),
  );

export const syncRetrySchedule = Schedule.exponential("250 millis").pipe(Schedule.jittered);

export const withSyncRetry = (client: HttpClient.HttpClient): HttpClient.HttpClient =>
  HttpClient.retryTransient(client, { schedule: syncRetrySchedule, times: 3 });

export const drainSyncPages = <E>(
  step: () => Effect.Effect<{ readonly hasMore: boolean; readonly advanced: boolean }, E>,
): Effect.Effect<number, E> =>
  Effect.gen(function* () {
    let pages = 0;
    while (true) {
      const { hasMore, advanced } = yield* step();
      pages += 1;
      if (!hasMore || !advanced) {
        return pages;
      }
    }
  });
