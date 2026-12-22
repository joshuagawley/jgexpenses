import { Effect, Ref } from "effect";
import {
  invalidLocalResult,
  localError,
  toSyncError,
  validatePositiveMinorAmount,
} from "#/services/expenseSync/errors.ts";
import type { InputOf } from "#/services/expenseSync/inputs.ts";
import {
  decodeSplitwiseImportSummary,
  decodeSplitwisePreview,
  wireDayRate,
} from "#/services/expenseSync/mappers.ts";
import type { SyncRuntime } from "#/services/expenseSync/runtime.ts";
import type { SyncEngineOps } from "#/services/expenseSync/syncEngine.ts";
import type { DayRate, SplitSpec } from "#/state/ledgerSelectors.ts";

export const makeLedgerOps = (rt: SyncRuntime, syncOps: SyncEngineOps) => {
  const removeBankRow = (bankId: string): Effect.Effect<void> =>
    Ref.update(rt.stateRef, (s) => ({
      ...s,
      bankInbox: s.bankInbox.filter((b) => b.id !== bankId),
    })).pipe(Effect.andThen(rt.currentUserIdEffect), Effect.flatMap(rt.persistBankInbox));

  const requireBankRow = (bankId: string) =>
    Ref.get(rt.stateRef).pipe(
      Effect.flatMap(({ bankInbox }) =>
        bankInbox.some((b) => b.id === bankId)
          ? Effect.void
          : Effect.fail(localError("Bank transaction not found")),
      ),
    );

  const recordExpense = (input: InputOf<"recordExpense">) =>
    syncOps.runAndSnapshot(
      Effect.gen(function* () {
        const amountMinor = yield* validatePositiveMinorAmount(input.amountMinor);
        if (input.bankId !== undefined) yield* requireBankRow(input.bankId);
        yield* rt.changeGroup(input.groupId, (client, uid, cfg) => {
          const split: SplitSpec = input.split ?? {
            mode: "equal",
            participants: cfg.members.map((m) => m.userId),
          };
          client.record_expense_json(
            uid,
            JSON.stringify({
              paid_by: input.paidBy,
              description: input.description,
              amount_minor: Number(amountMinor),
              currency_code: input.currency,
              split,
              occurred_on: input.occurredOn,
              day_rate: wireDayRate(input.dayRate),
              bank_tx_id: input.bankId,
            }),
          );
        });
        if (input.bankId !== undefined) yield* removeBankRow(input.bankId);
      }),
    );

  const updateExpense = (input: InputOf<"updateExpense">) =>
    syncOps.runAndSnapshot(
      validatePositiveMinorAmount(input.amountMinor).pipe(
        Effect.flatMap((amountMinor) =>
          rt.changeGroup(input.groupId, (client, uid) => {
            client.update_expense_json(
              uid,
              JSON.stringify({
                expense_id: input.expenseId,
                description: input.description,
                paid_by: input.paidBy,
                amount_minor: Number(amountMinor),
                currency_code: input.currency,
                split: input.split,
                occurred_on: input.occurredOn,
                day_rate: wireDayRate(input.dayRate),
              }),
            );
          }),
        ),
      ),
    );

  const loadDayRate = ({ from, to, date }: InputOf<"loadDayRate">) =>
    rt.authedApi["Exchange rates"].getFxRate({ params: { from, to, date } }).pipe(
      Effect.mapError(toSyncError),
      Effect.map((res): DayRate => ({ date, from, to, rate: res.rate, rateDate: res.rate_date })),
    );

  const deleteExpense = (input: InputOf<"deleteExpense">) =>
    syncOps.runAndSnapshot(
      rt.changeGroup(input.groupId, (client, uid) => {
        client.delete_expense(uid, input.expenseId);
      }),
    );

  const recordSettlement = (input: InputOf<"recordSettlement">) =>
    syncOps.runAndSnapshot(
      Effect.forEach(input.payments, (p) =>
        Effect.map(validatePositiveMinorAmount(p.amountMinor), (amount) => ({ ...p, amount })),
      ).pipe(
        Effect.flatMap((payments) =>
          rt.changeGroup(input.groupId, (client, uid) => {
            for (const p of payments) {
              client.record_settlement(uid, p.fromUserId, p.toUserId, p.amount);
            }
          }),
        ),
      ),
    );

  const updateSettlement = (input: InputOf<"updateSettlement">) =>
    syncOps.runAndSnapshot(
      validatePositiveMinorAmount(input.amountMinor).pipe(
        Effect.flatMap((amountMinor) =>
          rt.changeGroup(input.groupId, (client, uid) => {
            client.update_settlement(uid, input.settlementId, amountMinor);
          }),
        ),
      ),
    );

  const deleteSettlement = (input: InputOf<"deleteSettlement">) =>
    syncOps.runAndSnapshot(
      rt.changeGroup(input.groupId, (client, uid) => {
        client.delete_settlement(uid, input.settlementId);
      }),
    );

  const dismissBankTransaction = (input: InputOf<"bankRow">) =>
    syncOps.runAndSnapshot(
      Effect.gen(function* () {
        yield* removeBankRow(input.bankId);
        const uid = yield* rt.currentUserIdEffect;
        yield* syncOps.sendBankDismissals(uid, [input.bankId]);
      }),
    );

  const previewSplitwise = (input: InputOf<"previewSplitwise">) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        Effect.gen(function* () {
          const csv = yield* rt.readUploadText(input.file, "Splitwise export");
          const json = yield* rt.withWasmLock(
            rt
              .getGroupAndClient(input.groupId)
              .pipe(
                Effect.flatMap(({ client }) =>
                  rt.trySync(() => client.preview_splitwise_json(csv)),
                ),
              ),
          );
          const preview = yield* decodeSplitwisePreview(json).pipe(
            Effect.mapError(invalidLocalResult),
          );
          return { csv, preview };
        }),
      ),
    );

  const importSplitwise = (input: InputOf<"importSplitwise">) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        Effect.gen(function* () {
          const json = yield* rt.changeGroup(input.groupId, (client, uid) =>
            client.import_splitwise_json(
              uid,
              JSON.stringify({ csv: input.csv, member_ids: input.memberIds }),
            ),
          );
          const summary = yield* decodeSplitwiseImportSummary(json).pipe(
            Effect.mapError(invalidLocalResult),
          );
          return { workspace: yield* rt.buildSnapshotOnly, summary };
        }),
      ),
    );

  const importBankStatement = (input: InputOf<"file">) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        Effect.gen(function* () {
          const content = yield* rt.readUploadText(input.file, "Bank statement");
          const res = yield* rt.authedApi["Bank inbox"]
            .importBankStatement({
              payload: { filename: input.file.name || "statement.csv", content },
            })
            .pipe(Effect.mapError(toSyncError));
          const uid = yield* rt.currentUserIdEffect;
          yield* syncOps.replaceBankInbox(
            uid,
            res.transactions,
            yield* syncOps.sendBankDismissals(uid),
          );
          return {
            workspace: yield* rt.buildSnapshotOnly,
            bankName: res.bank_name,
            importedCount: res.imported_count,
            duplicateCount: res.duplicate_count,
            skippedCount: res.skipped_count,
          };
        }),
      ),
    );

  return {
    recordExpense,
    updateExpense,
    loadDayRate,
    deleteExpense,
    recordSettlement,
    updateSettlement,
    deleteSettlement,
    dismissBankTransaction,
    previewSplitwise,
    importSplitwise,
    importBankStatement,
  };
};
