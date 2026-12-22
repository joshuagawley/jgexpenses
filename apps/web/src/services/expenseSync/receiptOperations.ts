import { Effect } from "effect";
import { ExpenseSyncError, LocalStateError, toSyncError } from "#/services/expenseSync/errors.ts";
import {
  bytesToBase64,
  MAX_RECEIPT_UPLOAD_BYTES,
  resolveReceiptContentType,
} from "#/services/expenseSync/mappers.ts";
import type { SyncRuntime } from "#/services/expenseSync/runtime.ts";
import type { SyncEngineOps } from "#/services/expenseSync/syncEngine.ts";
import type { ReceiptLineItem, ReceiptPreview } from "#/state/ledgerSelectors.ts";

export const makeReceiptOps = (rt: SyncRuntime, syncOps: SyncEngineOps) => {
  const uploadReceipt = (input: {
    readonly groupId: string;
    readonly expenseId: string;
    readonly file: File;
  }) =>
    syncOps.runAndSnapshot(
      Effect.gen(function* () {
        const contentType = resolveReceiptContentType(input.file);
        if (!contentType) {
          return yield* new ExpenseSyncError({
            reason: new LocalStateError({
              message: "Unsupported receipt format. Choose a JPEG, PNG, WebP, or text file.",
            }),
          });
        }
        if (input.file.size === 0 || input.file.size > MAX_RECEIPT_UPLOAD_BYTES) {
          return yield* new ExpenseSyncError({
            reason: new LocalStateError({
              message: "Receipt file must be between 1 byte and 8 MB.",
            }),
          });
        }
        const buffer = yield* Effect.tryPromise({
          try: () => input.file.arrayBuffer(),
          catch: (e) =>
            new ExpenseSyncError({
              reason: new LocalStateError({
                message: `Failed to read receipt file: ${String(e)}`,
                cause: e,
              }),
            }),
        });
        const dataBase64 = bytesToBase64(new Uint8Array(buffer));
        yield* rt.authedApi.Receipts.uploadReceipt({
          params: { group_id: input.groupId, expense_id: input.expenseId },
          payload: { content_type: contentType, data_base64: dataBase64 },
        }).pipe(Effect.mapError(toSyncError));
        yield* syncOps.syncOneGroup(input.groupId);
      }),
    );

  const reparseReceipt = (input: { readonly groupId: string; readonly receiptId: string }) =>
    syncOps.runAndSnapshot(
      Effect.gen(function* () {
        yield* rt.authedApi.Receipts.reparseReceipt({
          params: { group_id: input.groupId, receipt_id: input.receiptId },
        }).pipe(Effect.mapError(toSyncError));
        yield* syncOps.syncOneGroup(input.groupId);
      }),
    );

  const loadReceiptImage = (input: { readonly groupId: string; readonly receiptId: string }) =>
    syncOps.ensureInitialized.pipe(
      Effect.andThen(
        rt.authedApi.Receipts.getReceiptImage({
          params: { group_id: input.groupId, receipt_id: input.receiptId },
        }).pipe(
          Effect.mapError(toSyncError),
          Effect.map(
            (res): ReceiptPreview => ({
              receiptId: input.receiptId,
              contentType: res.content_type,
              dataBase64: res.data_base64,
            }),
          ),
        ),
      ),
    );

  const applyReceiptSplit = (input: {
    readonly groupId: string;
    readonly expenseId: string;
    readonly receiptId: string;
    readonly merchant: string | null;
    readonly items: readonly ReceiptLineItem[];
    readonly taxMinor: number;
    readonly tipMinor: number;
    readonly discountMinor: number;
  }) =>
    syncOps.runAndSnapshot(
      rt.changeGroup(input.groupId, (client, uid) => {
        client.apply_receipt_split_json(
          uid,
          JSON.stringify({
            expense_id: input.expenseId,
            receipt_id: input.receiptId,
            merchant: input.merchant,
            items: input.items.map((item) => ({
              name: item.name,
              total_minor: item.totalMinor,
              assigned_to: [...item.assignedTo],
            })),
            tax_minor: input.taxMinor,
            tip_minor: input.tipMinor,
            discount_minor: input.discountMinor,
            paid_by: null,
          }),
        );
      }),
    );

  return {
    uploadReceipt,
    reparseReceipt,
    loadReceiptImage,
    applyReceiptSplit,
  };
};
