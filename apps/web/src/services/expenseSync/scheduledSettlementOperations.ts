import { Effect, Ref, type Schema } from "effect";
import type { UpdateScheduledSettlementRequest } from "#/api/generated.ts";
import { toSyncError, validatePositiveMinorAmount } from "#/services/expenseSync/errors.ts";
import { toScheduledSettlementInfo } from "#/services/expenseSync/mappers.ts";
import type { SyncRuntime } from "#/services/expenseSync/runtime.ts";
import type { SyncEngineOps } from "#/services/expenseSync/syncEngine.ts";
import type {
  RecurrenceFrequency,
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

  const listScheduledSettlements = (input: { readonly groupId: string }) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        rt.authedApi.Groups.listScheduledSettlements({
          params: { group_id: input.groupId },
        }).pipe(Effect.mapError(toSyncError)),
      ),
      Effect.map((res) => res.scheduled_settlements.map(toScheduledSettlementInfo)),
      Effect.tap((schedules) => syncActiveScheduleTracking(input.groupId, schedules)),
    );

  const createScheduledSettlement = (input: {
    readonly groupId: string;
    readonly fromUser: string;
    readonly toUser: string;
    readonly baseAmountMinor: number;
    readonly note: string | null;
    readonly frequency: RecurrenceFrequency;
    readonly startDate: string;
    readonly endDate: string | null;
  }) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(validatePositiveMinorAmount(input.baseAmountMinor)),
      Effect.flatMap((amountMinor) =>
        Effect.gen(function* () {
          const res = yield* rt.authedApi.Groups.createScheduledSettlement({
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
          }).pipe(Effect.mapError(toSyncError));
          const schedule = toScheduledSettlementInfo(res.scheduled_settlement);
          yield* applyScheduleStatusChange(input.groupId, schedule.id, schedule.status);
          if (res.materialized_count > 0) {
            yield* syncOps.syncOneGroup(input.groupId);
          }
          return {
            workspace: yield* rt.buildSnapshotOnly,
            schedule,
            materializedCount: res.materialized_count,
          };
        }),
      ),
    );

  const buildUpdateSchedulePayload = (
    input: {
      readonly fromUser?: string | undefined;
      readonly toUser?: string | undefined;
      readonly note?: string | undefined;
      readonly frequency?: RecurrenceFrequency | undefined;
      readonly startDate?: string | undefined;
      readonly endDate?: string | null | undefined;
      readonly clearEndDate?: boolean | undefined;
      readonly status?: ScheduledSettlementStatus | undefined;
    },
    amountMinor: number | undefined,
  ): UpdateScheduledSettlementRequest => {
    const entries: ReadonlyArray<readonly [string, Schema.Json | undefined]> = [
      ["from_user", input.fromUser],
      ["to_user", input.toUser],
      ["base_amount_minor", amountMinor],
      ["note", input.note],
      ["frequency", input.frequency],
      ["start_date", input.startDate],
      ["end_date", input.endDate],
      ["clear_end_date", input.clearEndDate],
      ["status", input.status],
    ];
    return Object.fromEntries(
      entries.filter((entry): entry is readonly [string, Schema.Json] => entry[1] !== undefined),
    );
  };

  const updateScheduledSettlement = (input: {
    readonly groupId: string;
    readonly scheduleId: string;
    readonly fromUser?: string | undefined;
    readonly toUser?: string | undefined;
    readonly baseAmountMinor?: number | undefined;
    readonly note?: string | undefined;
    readonly frequency?: RecurrenceFrequency | undefined;
    readonly startDate?: string | undefined;
    readonly endDate?: string | null | undefined;
    readonly clearEndDate?: boolean | undefined;
    readonly status?: ScheduledSettlementStatus | undefined;
  }) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        input.baseAmountMinor !== undefined
          ? Effect.map(validatePositiveMinorAmount(input.baseAmountMinor), Number)
          : Effect.succeed(undefined),
      ),
      Effect.flatMap((amountMinor) =>
        Effect.gen(function* () {
          const res = yield* rt.authedApi.Groups.updateScheduledSettlement({
            params: { group_id: input.groupId, schedule_id: input.scheduleId },
            payload: buildUpdateSchedulePayload(input, amountMinor),
          }).pipe(Effect.mapError(toSyncError));
          const schedule = toScheduledSettlementInfo(res.scheduled_settlement);
          yield* applyScheduleStatusChange(input.groupId, schedule.id, schedule.status);
          if (res.materialized_count > 0) {
            yield* syncOps.syncOneGroup(input.groupId);
          }
          return {
            workspace: yield* rt.buildSnapshotOnly,
            schedule,
            materializedCount: res.materialized_count,
          };
        }),
      ),
    );

  const deleteScheduledSettlement = (input: {
    readonly groupId: string;
    readonly scheduleId: string;
  }) =>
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
