import { Effect, Ref } from "effect";
import { makeErrorReporter, toSyncError } from "#/services/expenseSync/errors.ts";
import type { InputOf } from "#/services/expenseSync/inputs.ts";
import {
  computeInitials,
  ignoreWithWarning,
  storageKeysFor,
} from "#/services/expenseSync/mappers.ts";
import type { SyncRuntime } from "#/services/expenseSync/runtime.ts";
import type { SyncEngineOps } from "#/services/expenseSync/syncEngine.ts";

export const makeAccountOps = (rt: SyncRuntime, syncOps: SyncEngineOps) =>
  Effect.gen(function* () {
    const reportError = yield* makeErrorReporter((payload) =>
      rt.authedApi.Diagnostics.reportClientError({ payload }),
    );

    const updateDisplayName = (input: InputOf<"updateDisplayName">) =>
      syncOps.runAndSnapshot(
        Effect.gen(function* () {
          const updated = yield* rt.authedApi.Auth.updateMe({
            payload: { display_name: input.displayName },
          }).pipe(Effect.mapError(toSyncError));
          const profile = {
            userId: updated.user_id,
            displayName: updated.display_name,
            email: updated.email,
            needsDisplayName: updated.needs_display_name,
          };
          yield* rt.auth.setProfile(profile);
          const initials = computeInitials(profile.displayName);
          yield* Ref.update(rt.stateRef, (s) => ({
            ...s,
            activeGroups: s.activeGroups.map((cfg) => ({
              ...cfg,
              members: cfg.members.map((m) =>
                m.userId === profile.userId ? { ...m, fullName: profile.displayName, initials } : m,
              ),
            })),
            snapshots: new Map(),
          }));
          yield* rt.persistGroupList(profile.userId);
        }),
      );

    const exportAccountData = syncOps.ensureInitialized.pipe(
      Effect.andThen(rt.authedApi.Auth.exportMe().pipe(Effect.mapError(toSyncError))),
    );

    const deleteAccount = Effect.gen(function* () {
      yield* syncOps.ensureInitialized;
      const uid = yield* rt.currentUserIdEffect;
      const { activeGroups } = yield* Ref.get(rt.stateRef);
      yield* rt.authedApi.Auth.deleteMe().pipe(Effect.mapError(toSyncError));
      const keys = storageKeysFor(uid);
      yield* Effect.all(
        [
          rt.kv.remove(keys.groupsList),
          rt.kv.remove(keys.bankInbox),
          rt.kv.remove(keys.bankDismissals),
          ...activeGroups.flatMap((g) => [
            rt.kv.remove(`${keys.groupPrefix}${g.groupId}`),
            rt.kv.remove(`${keys.unreadableGroupPrefix}${g.groupId}`),
          ]),
        ],
        { discard: true },
      ).pipe(ignoreWithWarning("Failed to clean up local account cache"));
      yield* rt.auth.clearSavedDevUser;
      yield* rt.auth.signOut;
      return yield* syncOps.resetAndReloadWorkspace;
    });

    return {
      reportError,
      updateDisplayName,
      exportAccountData,
      deleteAccount,
    };
  });
