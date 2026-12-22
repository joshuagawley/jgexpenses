import { Effect, Ref } from "effect";
import { type ExpenseSyncError, toSyncError } from "#/services/expenseSync/errors.ts";
import {
  ignoreWithWarning,
  storageKeysFor,
  toGroupConfig,
} from "#/services/expenseSync/mappers.ts";
import type { SyncRuntime } from "#/services/expenseSync/runtime.ts";
import type { SyncEngineOps } from "#/services/expenseSync/syncEngine.ts";
import type { GroupConfig, GroupInviteInfo } from "#/state/ledgerSelectors.ts";
import { WasmGroupClient } from "#/wasm/jgexpenses_core_wasm.js";

export const makeGroupOps = (rt: SyncRuntime, syncOps: SyncEngineOps) => {
  const upsertGroupLocally = (cfg: GroupConfig): Effect.Effect<void, ExpenseSyncError> =>
    Effect.gen(function* () {
      const current = yield* Ref.get(rt.stateRef);
      const newClient = current.clients.has(cfg.groupId)
        ? null
        : yield* rt.trySync(() => new WasmGroupClient(cfg.groupId, cfg.baseCurrency));
      yield* Ref.update(rt.stateRef, (s) => {
        const idx = s.activeGroups.findIndex((g) => g.groupId === cfg.groupId);
        const activeGroups =
          idx >= 0 ? s.activeGroups.map((g, i) => (i === idx ? cfg : g)) : [...s.activeGroups, cfg];
        const clients = new Map(s.clients);
        if (!clients.has(cfg.groupId) && newClient !== null) {
          clients.set(cfg.groupId, newClient);
        }
        return { ...s, activeGroups, clients };
      });
      const uid = yield* rt.currentUserIdEffect;
      yield* rt.persistGroupList(uid);
      yield* rt.withWasmLock(rt.saveGroup(uid, cfg.groupId));
    });

  const createGroup = (input: { readonly name: string; readonly baseCurrency: string }) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        Effect.gen(function* () {
          const uid = yield* rt.currentUserIdEffect;
          const created = yield* rt.authedApi.Groups.createGroup({
            payload: { name: input.name, base_currency: input.baseCurrency },
          }).pipe(Effect.mapError(toSyncError));
          const cfg = toGroupConfig(created, uid);
          yield* upsertGroupLocally(cfg);
          return { workspace: yield* rt.buildSnapshotOnly, groupId: cfg.groupId };
        }),
      ),
    );

  const removeGroupLocally = (groupId: string): Effect.Effect<void> =>
    Effect.gen(function* () {
      yield* Ref.update(rt.stateRef, (s) => {
        const activeGroups = s.activeGroups.filter((g) => g.groupId !== groupId);
        const clients = new Map(s.clients);
        clients.delete(groupId);
        const snapshots = new Map(s.snapshots);
        snapshots.delete(groupId);
        return { ...s, activeGroups, clients, snapshots };
      });
      const uid = yield* rt.currentUserIdEffect;
      yield* Effect.all(
        [
          rt.persistGroupList(uid),
          rt.kv
            .remove(`${storageKeysFor(uid).groupPrefix}${groupId}`)
            .pipe(ignoreWithWarning(`Failed to remove cached group ${groupId}`)),
        ],
        { discard: true },
      );
    });

  const renameGroup = (input: { readonly groupId: string; readonly name: string }) =>
    syncOps.runAndSnapshot(
      Effect.gen(function* () {
        const uid = yield* rt.currentUserIdEffect;
        const updated = yield* rt.authedApi.Groups.updateGroup({
          params: { group_id: input.groupId },
          payload: { name: input.name },
        }).pipe(Effect.mapError(toSyncError));
        yield* upsertGroupLocally(toGroupConfig(updated, uid));
      }),
    );

  const deleteGroup = (input: { readonly groupId: string }) =>
    syncOps.runAndSnapshot(
      Effect.gen(function* () {
        yield* rt.authedApi.Groups.deleteGroup({
          params: { group_id: input.groupId },
        }).pipe(Effect.mapError(toSyncError));
        yield* removeGroupLocally(input.groupId);
      }),
    );

  const removeMember = (input: { readonly groupId: string; readonly userId: string }) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        Effect.gen(function* () {
          const uid = yield* rt.currentUserIdEffect;
          const res = yield* rt.authedApi.Groups.removeGroupMember({
            params: { group_id: input.groupId, user_id: input.userId },
          }).pipe(Effect.mapError(toSyncError));
          const removedSelf = input.userId === uid;
          if (res.group_deleted || removedSelf || !res.group) {
            yield* removeGroupLocally(input.groupId);
          } else {
            yield* upsertGroupLocally(toGroupConfig(res.group, uid));
            yield* syncOps
              .syncOneGroup(input.groupId)
              .pipe(
                ignoreWithWarning(`Failed to sync group ${input.groupId} after member removal`),
              );
          }
          return {
            workspace: yield* rt.buildSnapshotOnly,
            removedSelf,
            groupDeleted: res.group_deleted,
          };
        }),
      ),
    );

  const listInvites = (input: { readonly groupId: string }) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        rt.authedApi.Groups.listGroupInvites({
          params: { group_id: input.groupId },
        }).pipe(Effect.mapError(toSyncError)),
      ),
      Effect.map((res) =>
        res.invites.map(
          (inv): GroupInviteInfo => ({
            code: inv.code,
            groupId: inv.group_id,
            expiresAt: inv.expires_at,
            useCount: inv.use_count,
          }),
        ),
      ),
    );

  const revokeInvite = (input: { readonly groupId: string; readonly code: string }) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        rt.authedApi.Groups.revokeGroupInvite({
          params: { group_id: input.groupId, code: input.code },
        }).pipe(Effect.mapError(toSyncError)),
      ),
      Effect.asVoid,
    );

  const createInvite = (input: { readonly groupId: string }) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        rt.authedApi.Groups.createGroupInvite({
          params: { group_id: input.groupId },
          payload: { expires_in_hours: 168 },
        }).pipe(Effect.mapError(toSyncError)),
      ),
      Effect.map(
        (inv): GroupInviteInfo => ({
          code: inv.code,
          groupId: inv.group_id,
          expiresAt: inv.expires_at,
          useCount: inv.use_count,
        }),
      ),
    );

  const addMemberByEmail = (input: { readonly groupId: string; readonly email: string }) =>
    syncOps.runAndSnapshot(
      Effect.gen(function* () {
        const uid = yield* rt.currentUserIdEffect;
        const updated = yield* rt.authedApi.Groups.addGroupMember({
          params: { group_id: input.groupId },
          payload: { email: input.email },
        }).pipe(Effect.mapError(toSyncError));
        yield* upsertGroupLocally(toGroupConfig(updated, uid));
      }),
    );

  const joinByInvite = (input: { readonly code: string }) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        Effect.gen(function* () {
          const uid = yield* rt.currentUserIdEffect;
          const joined = yield* rt.authedApi.Groups.joinGroupInvite({
            params: { code: input.code },
          }).pipe(Effect.mapError(toSyncError));
          const cfg = toGroupConfig(joined, uid);
          yield* upsertGroupLocally(cfg);
          yield* syncOps
            .syncOneGroup(cfg.groupId)
            .pipe(ignoreWithWarning(`Failed to sync newly joined group ${cfg.groupId}`));
          return { workspace: yield* rt.buildSnapshotOnly, groupId: cfg.groupId };
        }),
      ),
    );

  return {
    createGroup,
    renameGroup,
    deleteGroup,
    removeMember,
    listInvites,
    revokeInvite,
    createInvite,
    addMemberByEmail,
    joinByInvite,
  };
};
