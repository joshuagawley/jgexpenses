import { Effect, Predicate, Record, Ref } from "effect";
import type {
  CreateScheduledSettlementResponse,
  UpdateScheduledSettlementResponse,
} from "#/api/generated.ts";
import { toSyncError, validatePositiveMinorAmount } from "#/services/expenseSync/errors.ts";
import type { InputOf } from "#/services/expenseSync/inputs.ts";
import { toScheduledSettlementInfo } from "#/services/expenseSync/mappers.ts";
import type { SyncRuntime } from "#/services/expenseSync/runtime.ts";
import type { SyncEngineOps } from "#/services/expenseSync/syncEngine.ts";
import type {
  ScheduledSettlementInfo,
  ScheduledSettlementStatus,
} from "#/state/ledgerSelectors.ts";

export const makeScheduledSettlementOps = (rt: SyncRuntime, syncOps: SyncEngineOps) => {
  const activeScheduleIdsByGroup = new Map<string, Set<string>>();

  const setGroupActiveScheduledCount = (groupId: string, count: number): Effect.Effect<void> =>
    Effect.gen(function* () {
      const uid = yield* rt.currentUserIdEffect;
      yield* Ref.update(rt.stateRef, (s) => {
        const snapshots = new Map(s.snapshots);
        snapshots.delete(groupId);
        return {
          ...s,
          activeGroups: s.activeGroups.map((cfg) =>
            cfg.groupId === groupId ? { ...cfg, activeScheduledCount: count } : cfg,
          ),
          snapshots,
        };
      });
      yield* rt.persistGroupList(uid);
    });

  const syncActiveScheduleTracking = (
    groupId: string,
    schedules: readonly ScheduledSettlementInfo[],
  ): Effect.Effect<void> => {
    const activeIds = new Set(schedules.filter((s) => s.status === "active").map((s) => s.id));
    activeScheduleIdsByGroup.set(groupId, activeIds);
    return setGroupActiveScheduledCount(groupId, activeIds.size);
  };

  const applyScheduleStatusChange = (
    groupId: string,
    scheduleId: string,
    status: ScheduledSettlementStatus | "deleted",
  ): Effect.Effect<void> => {
    const tracked = activeScheduleIdsByGroup.get(groupId);
    if (tracked) {
      if (status === "active") {
        tracked.add(scheduleId);
      } else {
        tracked.delete(scheduleId);
      }
      return setGroupActiveScheduledCount(groupId, tracked.size);
    }
    if (status === "active") {
      return Ref.get(rt.stateRef).pipe(
        Effect.flatMap((s) => {
          const current =
            s.activeGroups.find((g) => g.groupId === groupId)?.activeScheduledCount ?? 0;
          return setGroupActiveScheduledCount(groupId, current + 1);
        }),
      );
    }
    return Effect.void;
  };

  const listScheduledSettlements = (input: InputOf<"group">) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        rt.authedApi.Groups.listScheduledSettlements({
          params: { group_id: input.groupId },
        }).pipe(Effect.mapError(toSyncError)),
      ),
      Effect.map((res) => res.scheduled_settlements.map(toScheduledSettlementInfo)),
      Effect.tap((schedules) => syncActiveScheduleTracking(input.groupId, schedules)),
    );

  /** Records a saved schedule locally, pulling in any settlements it already produced. */
  const applySavedSchedule = (
    groupId: string,
    res: CreateScheduledSettlementResponse | UpdateScheduledSettlementResponse,
  ) =>
    Effect.gen(function* () {
      const schedule = toScheduledSettlementInfo(res.scheduled_settlement);
      yield* applyScheduleStatusChange(groupId, schedule.id, schedule.status);
      if (res.materialized_count > 0) {
        yield* syncOps.syncOneGroup(groupId);
      }
      return {
        workspace: yield* rt.buildSnapshotOnly,
        schedule,
        materializedCount: res.materialized_count,
      };
    });

  const createScheduledSettlement = (input: InputOf<"createScheduledSettlement">) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(validatePositiveMinorAmount(input.baseAmountMinor)),
      Effect.flatMap((amountMinor) =>
        rt.authedApi.Groups.createScheduledSettlement({
          params: { group_id: input.groupId },
          payload: {
            from_user: input.fromUser,
            to_user: input.toUser,
            base_amount_minor: Number(amountMinor),
            note: input.note,
            frequency: input.frequency,
            start_date: input.startDate,
            end_date: input.endDate,
          },
        }).pipe(Effect.mapError(toSyncError)),
      ),
      Effect.flatMap((res) => applySavedSchedule(input.groupId, res)),
    );

  const updateScheduledSettlement = (input: InputOf<"updateScheduledSettlement">) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        input.baseAmountMinor !== undefined
          ? Effect.map(validatePositiveMinorAmount(input.baseAmountMinor), Number)
          : Effect.succeed(undefined),
      ),
      Effect.flatMap((amountMinor) =>
        rt.authedApi.Groups.updateScheduledSettlement({
          params: { group_id: input.groupId, schedule_id: input.scheduleId },
          payload: Record.filter(
            {
              from_user: input.fromUser,
              to_user: input.toUser,
              base_amount_minor: amountMinor,
              note: input.note,
              frequency: input.frequency,
              start_date: input.startDate,
              end_date: input.endDate,
              clear_end_date: input.clearEndDate,
              status: input.status,
            },
            Predicate.isNotUndefined,
          ),
        }).pipe(Effect.mapError(toSyncError)),
      ),
      Effect.flatMap((res) => applySavedSchedule(input.groupId, res)),
    );

  const deleteScheduledSettlement = (input: InputOf<"deleteScheduledSettlement">) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        rt.authedApi.Groups.deleteScheduledSettlement({
          params: { group_id: input.groupId, schedule_id: input.scheduleId },
        }).pipe(Effect.mapError(toSyncError)),
      ),
      Effect.andThen(applyScheduleStatusChange(input.groupId, input.scheduleId, "deleted")),
      Effect.andThen(rt.buildSnapshotOnly),
      Effect.map((workspace) => ({
        workspace,
        scheduleId: input.scheduleId,
      })),
    );

  return {
    listScheduledSettlements,
    createScheduledSettlement,
    updateScheduledSettlement,
    deleteScheduledSettlement,
  };
};
