import { type Context, Effect } from "effect";
import { GroupLedgerMessage, type GroupLedgerMsg } from "#/commands/messages.ts";
import { type AuthError, AuthService } from "#/services/AuthService.ts";
import { ExpenseSync, type ExpenseSyncError } from "#/services/ExpenseSync.ts";
import type { WorkspaceSnapshot } from "#/state/ledgerSelectors.ts";

export type WorkspaceCommandError = AuthError | ExpenseSyncError;

export const matchWorkspace = <A>(
  eff: Effect.Effect<A, WorkspaceCommandError>,
  onSuccess: (value: A) => GroupLedgerMsg,
) =>
  eff.pipe(
    Effect.map(onSuccess),
    Effect.catchReason("ExpenseSyncError", "UnauthenticatedError", (reason) =>
      Effect.succeed(GroupLedgerMessage.SessionExpired({ reason: reason.message })),
    ),
    Effect.catch((err) =>
      Effect.succeed(GroupLedgerMessage.FailedWorkspace({ reason: err.message })),
    ),
  );

export const matchSnapshot = (eff: Effect.Effect<WorkspaceSnapshot, WorkspaceCommandError>) =>
  matchWorkspace(eff, (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace }));

export const matchBackgroundSnapshot = (
  eff: Effect.Effect<WorkspaceSnapshot, WorkspaceCommandError>,
) =>
  eff.pipe(
    Effect.map((workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace })),
    Effect.catchReason("ExpenseSyncError", "UnauthenticatedError", (reason) =>
      Effect.succeed(GroupLedgerMessage.SessionExpired({ reason: reason.message })),
    ),
    Effect.catch(() => Effect.succeed(GroupLedgerMessage.BackgroundRefreshFailed())),
  );

export const syncCmd = <H>(make: (sync: Context.Service.Shape<typeof ExpenseSync>) => H) =>
  Effect.gen(function* () {
    return make(yield* ExpenseSync);
  });

export const authCmd = <H>(make: (auth: Context.Service.Shape<typeof AuthService>) => H) =>
  Effect.gen(function* () {
    return make(yield* AuthService);
  });

export const authSyncCmd = <H>(
  make: (
    auth: Context.Service.Shape<typeof AuthService>,
    sync: Context.Service.Shape<typeof ExpenseSync>,
  ) => H,
) =>
  Effect.gen(function* () {
    return make(yield* AuthService, yield* ExpenseSync);
  });
