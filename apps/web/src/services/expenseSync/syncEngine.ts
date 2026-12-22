import { Duration, Effect, Exit, Option, Ref } from "effect";
import type { BankInboxItem } from "#/api/generated.ts";
import {
  decodeLocalSyncRequest,
  drainSyncPages,
  ExpenseSyncError,
  LocalStateError,
  toSyncError,
} from "#/services/expenseSync/errors.ts";
import {
  emptySyncState,
  ignoreWithWarning,
  storageKeysFor,
  toGroupConfig,
} from "#/services/expenseSync/mappers.ts";
import type { SyncRuntime } from "#/services/expenseSync/runtime.ts";

export const makeSyncEngineOps = (rt: SyncRuntime) =>
  Effect.gen(function* () {
    /** Sends dismissals the server has not confirmed and returns those still waiting. */
    const sendBankDismissals = (
      userId: string,
      added: readonly string[] = [],
    ): Effect.Effect<readonly string[]> =>
      rt.bankDismissalsMutex.withPermit(
        Effect.gen(function* () {
          const key = storageKeysFor(userId).bankDismissals;
          const save = (ids: readonly string[]) =>
            (ids.length > 0 ? rt.bankDismissalsStore.set(key, ids) : rt.kv.remove(key)).pipe(
              ignoreWithWarning("Failed to save bank dismissals"),
            );
          const saved = yield* rt.bankDismissalsStore.get(key).pipe(
            Effect.tapError((err) =>
              Effect.logWarning(`Failed to read bank dismissals: ${String(err)}`),
            ),
            Effect.orElseSucceed(() => Option.none()),
          );
          const queued = [...new Set([...Option.getOrElse(saved, () => []), ...added])];
          if (queued.length === 0) return [];
          if (added.length > 0) yield* save(queued);
          const waiting = yield* Effect.filter(queued, (id) =>
            rt.authedApi["Bank inbox"].dismissBankTransaction({ params: { tx_id: id } }).pipe(
              Effect.mapError(toSyncError),
              Effect.as(false),
              Effect.catch((err) =>
                Effect.as(
                  Effect.logWarning(`Failed to dismiss bank transaction ${id}: ${String(err)}`),
                  // A row the server no longer has needs no dismissing.
                  !(err.reason._tag === "ApiRejectedError" && err.reason.status === 404),
                ),
              ),
            ),
          );
          yield* save(waiting);
          return waiting;
        }),
      );

    const replaceBankInbox = (
      userId: string,
      rows: readonly BankInboxItem[],
      waitingDismissals: readonly string[],
    ): Effect.Effect<void> =>
      Ref.update(rt.stateRef, (s) => ({
        ...s,
        bankInbox: rows
          .filter((t) => !waitingDismissals.includes(t.id))
          .map((t) => ({
            id: t.id,
            isoDate: t.iso_date,
            merchant: t.merchant,
            bank: t.bank,
            amountMinor: t.amount_minor,
            currency: t.currency,
          })),
      })).pipe(Effect.andThen(rt.persistBankInbox(userId)));

    const refreshBankInboxFromServer: Effect.Effect<boolean> = Effect.gen(function* () {
      const uid = yield* rt.currentUserIdEffect;
      const waiting = yield* sendBankDismissals(uid);
      const { transactions } = yield* rt.authedApi["Bank inbox"]
        .listBankInbox()
        .pipe(Effect.mapError(toSyncError));
      yield* replaceBankInbox(uid, transactions, waiting);
      return true;
    }).pipe(
      Effect.tapError((err) => Effect.logWarning(`Failed to refresh bank inbox: ${String(err)}`)),
      Effect.orElseSucceed(() => false),
    );

    const syncOneGroup = (
      groupId: string,
      opts?: { readonly pullOnly?: boolean },
    ): Effect.Effect<void, ExpenseSyncError> =>
      rt.withGroupSyncLock(
        groupId,
        Effect.gen(function* () {
          const pullOnly = opts?.pullOnly === true;
          const { clients } = yield* Ref.get(rt.stateRef);
          const client = clients.get(groupId);
          if (!client) {
            return yield* new ExpenseSyncError({
              reason: new LocalStateError({ message: `Unknown group ${groupId}` }),
            });
          }
          const uid = yield* rt.currentUserIdEffect;
          const splitsBankRows = !pullOnly && client.pending_bank_tx_ids().length > 0;
          let dirty = false;
          yield* drainSyncPages(() =>
            Effect.gen(function* () {
              const { prevSeq, payload: decoded } = yield* rt.withWasmLock(
                rt
                  .trySync(() => ({
                    prevSeq: Number(client.last_seq()),
                    reqJson: client.build_sync_request_json(),
                  }))
                  .pipe(
                    Effect.flatMap(({ prevSeq, reqJson }) =>
                      decodeLocalSyncRequest(reqJson).pipe(
                        Effect.map((payload) => ({ prevSeq, payload })),
                      ),
                    ),
                  ),
              );
              const payload = pullOnly ? { ...decoded, commands: [], bank_links: {} } : decoded;
              const resp = yield* rt.syncApi.Groups.syncGroup({
                params: { group_id: groupId },
                payload,
              }).pipe(Effect.mapError(toSyncError));
              const nextSeq = yield* rt.withWasmLock(
                rt.trySync(() => {
                  client.apply_sync_response_json(JSON.stringify(resp));
                  return Number(client.last_seq());
                }),
              );
              dirty = true;
              return {
                hasMore: resp.has_more,
                advanced: nextSeq > prevSeq,
              };
            }),
          ).pipe(
            Effect.ensuring(
              Effect.suspend(() =>
                dirty ? rt.withWasmLock(rt.saveGroup(uid, groupId)) : Effect.void,
              ),
            ),
          );
          // Brings back any row whose split the server rejected.
          if (splitsBankRows) yield* refreshBankInboxFromServer;
        }),
      );

    const fetchServerGroups = rt.currentUserIdEffect.pipe(
      Effect.flatMap((uid) =>
        rt.authedApi.Groups.listGroups().pipe(
          Effect.mapError(toSyncError),
          Effect.map((payload) => payload.groups.map((g) => toGroupConfig(g, uid))),
        ),
      ),
    );

    const pullGroupsBehindServer = (opts?: {
      readonly pullOnly?: boolean;
    }): Effect.Effect<void, ExpenseSyncError> =>
      Effect.gen(function* () {
        const { activeGroups, clients } = yield* Ref.get(rt.stateRef);
        const behind = activeGroups.filter((cfg) => {
          const client = clients.get(cfg.groupId);
          return (
            client !== undefined && cfg.serverSeq > 0 && Number(client.last_seq()) < cfg.serverSeq
          );
        });
        yield* Effect.forEach(
          behind,
          (cfg) =>
            syncOneGroup(cfg.groupId, opts).pipe(
              Effect.catchIf(
                (err) => err.reason._tag !== "UnauthenticatedError",
                (err) =>
                  Effect.logWarning(
                    `Failed to pull updates for group ${cfg.groupId}: ${String(err)}`,
                  ),
              ),
            ),
          { concurrency: 6, discard: true },
        );
      });

    const bootstrapWorkspace: Effect.Effect<void, ExpenseSyncError> = Effect.gen(function* () {
      const [, session] = yield* Effect.all([rt.ensureWasmReady, rt.auth.bootstrap], {
        concurrency: "unbounded",
      });

      if (session.mode === "unauthenticated") {
        yield* Ref.set(rt.stateRef, emptySyncState);
        return;
      }

      const [serverGroupsOpt, serverInboxFetched] = yield* Effect.all(
        [fetchServerGroups.pipe(Effect.option), refreshBankInboxFromServer],
        { concurrency: "unbounded" },
      );
      const serverGroups = Option.isSome(serverGroupsOpt) ? serverGroupsOpt.value : null;

      yield* rt.hydrateLocalForUser(session.currentUser.userId, serverGroups, {
        skipBankInbox: serverInboxFetched,
      });

      if (serverGroups !== null) {
        yield* pullGroupsBehindServer();
      }
    });

    const [ensureInitialized, invalidateInitialized] = yield* Effect.cachedInvalidateWithTTL(
      bootstrapWorkspace,
      (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
    );

    const loadWorkspaceUnlocked = invalidateInitialized.pipe(
      Effect.andThen(ensureInitialized),
      Effect.andThen(rt.buildSnapshotOnly),
    );

    const resetAndReloadWorkspaceUnlocked = Ref.set(rt.stateRef, emptySyncState).pipe(
      Effect.andThen(loadWorkspaceUnlocked),
    );

    const runAndSnapshot = <A>(eff: Effect.Effect<A, ExpenseSyncError>) =>
      ensureInitialized.pipe(Effect.andThen(eff), Effect.andThen(rt.buildSnapshotOnly));

    const syncGroup = (input: { readonly groupId: string }) =>
      runAndSnapshot(syncOneGroup(input.groupId));

    const dismissFailedSync = (input: { readonly groupId: string; readonly eventId: string }) =>
      runAndSnapshot(
        rt.changeGroup(input.groupId, (client) => client.dismiss_failed(input.eventId)),
      );

    const syncAllGroups = runAndSnapshot(
      Effect.gen(function* () {
        const [serverGroupsOpt] = yield* Effect.all(
          [fetchServerGroups.pipe(Effect.option), refreshBankInboxFromServer],
          { concurrency: "unbounded" },
        );
        const serverGroups = Option.isSome(serverGroupsOpt) ? serverGroupsOpt.value : null;
        if (serverGroups !== null) {
          const uid = yield* rt.currentUserIdEffect;
          yield* rt.hydrateLocalForUser(uid, serverGroups, { skipBankInbox: true });
        }
        const { activeGroups, clients } = yield* Ref.get(rt.stateRef);
        const groupsToSync = activeGroups.filter((cfg) => {
          if (serverGroups === null) return true;
          const client = clients.get(cfg.groupId);
          if (!client) return false;
          return client.pending_count() > 0 || Number(client.last_seq()) < cfg.serverSeq;
        });
        yield* Effect.forEach(groupsToSync, (cfg) => syncOneGroup(cfg.groupId), {
          concurrency: 6,
          discard: true,
        });
      }),
    );

    const refreshWorkspace = runAndSnapshot(
      Effect.gen(function* () {
        const [serverGroups] = yield* Effect.all(
          [
            fetchServerGroups.pipe(
              Effect.catchIf(
                (err) => err.reason._tag !== "UnauthenticatedError",
                (err) =>
                  Effect.as(Effect.logWarning(`Failed to refresh groups: ${String(err)}`), null),
              ),
            ),
            refreshBankInboxFromServer,
          ],
          { concurrency: "unbounded" },
        );
        if (serverGroups !== null) {
          const uid = yield* rt.currentUserIdEffect;
          yield* rt.hydrateLocalForUser(uid, serverGroups, { skipBankInbox: true });
          yield* pullGroupsBehindServer({ pullOnly: true });
        }
      }),
    );

    return {
      sendBankDismissals,
      replaceBankInbox,
      syncOneGroup,
      ensureInitialized,
      loadWorkspaceUnlocked,
      resetAndReloadWorkspaceUnlocked,
      runAndSnapshot,
      syncGroup,
      dismissFailedSync,
      syncAllGroups,
      refreshWorkspace,
    };
  });

export type SyncEngineOps = Effect.Success<ReturnType<typeof makeSyncEngineOps>>;
