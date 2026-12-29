import { HtmlFiles } from "@effect/ui/html";
import { Context, Duration, Effect, Exit, Layer, Schema } from "effect";
import { messages } from "#/i18n/index.ts";
import { makeAppHost } from "#/services/appHost.ts";
import { type ExpenseSyncError, fromAppError, localError } from "#/services/expenseSync/errors.ts";
import type { InputOf } from "#/services/expenseSync/inputs.ts";
import { Outputs } from "#/services/expenseSync/outputs.ts";
import { loadLedgerCore } from "#/state/ledgerCore.ts";
import {
  AccountExportResponse,
  DayRate,
  GroupInviteInfo,
  ReceiptPreview,
  RecurringExpenseInfo,
  ScheduledSettlementInfo,
  SplitwisePreview,
  WorkspaceSnapshot,
} from "#/state/ledgerSelectors.ts";
import { shareWorkspace } from "#/state/shareWorkspace.ts";
import { check_upload, WasmApp } from "#/wasm/jgexpenses_core_wasm.js";

const bytesToBase64 = (bytes: Uint8Array): string => {
  const withNative = bytes as Uint8Array & { readonly toBase64?: () => string };
  if (typeof withNative.toBase64 === "function") {
    return withNative.toBase64();
  }
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(""));
};

const decodeWorkspaceJson = Schema.decodeUnknownEffect(Schema.fromJsonString(WorkspaceSnapshot));

/**
 * Typed access to the shared Rust app (`core/app-core`), which does the work. Operations and
 * inputs are named as they are there.
 */
const makeExpenseSync = Effect.gen(function* () {
  const host = yield* makeAppHost;
  const app = yield* Effect.cachedWithTTL(
    loadLedgerCore().pipe(
      Effect.map(() => new WasmApp(host, JSON.stringify(messages.labels))),
      Effect.mapError((e) =>
        localError(`WASM init failed: ${String(e)}`, messages.errors.appNotLoaded),
      ),
    ),
    (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
  );

  let shown: { readonly json: string; readonly workspace: WorkspaceSnapshot } | undefined;

  /** Keeps the objects of the last workspace that did not change, so views can skip them. */
  const decodeWorkspace = (json: string) => {
    if (shown?.json === json) return Effect.succeed(shown.workspace);
    return decodeWorkspaceJson(json).pipe(
      Effect.map((decoded) => {
        const workspace = shown === undefined ? decoded : shareWorkspace(shown.workspace, decoded);
        shown = { json, workspace };
        return workspace;
      }),
    );
  };

  const execute = <S extends Schema.Decoder<unknown>>(
    op: string,
    result: S,
    input: object = {},
  ): Effect.Effect<S["Type"], ExpenseSyncError> =>
    app.pipe(
      Effect.flatMap((wasm) =>
        Effect.tryPromise({
          try: () => wasm.execute(JSON.stringify({ ...input, op })),
          catch: fromAppError,
        }),
      ),
      Effect.flatMap((json) =>
        (Object.is(result, WorkspaceSnapshot)
          ? (decodeWorkspace(json) as Effect.Effect<S["Type"], Schema.SchemaError>)
          : Schema.decodeUnknownEffect(Schema.fromJsonString(result))(json)
        ).pipe(Effect.mapError((err) => localError(`Invalid local result: ${err.message}`))),
      ),
      Effect.tapError(({ reason }) =>
        reason._tag === "OperationError" && reason.kind === "LocalStateError"
          ? Effect.logWarning(`${op}: ${reason.detail}`)
          : Effect.void,
      ),
      Effect.withSpan(`ExpenseSync.${op}`),
    );

  /** An operation whose input is passed on as it is. */
  const operation =
    <Input extends object>() =>
    <S extends Schema.Decoder<unknown>>(op: string, result: S) =>
    (input: Input) =>
      execute(op, result, input);

  /** Reads a file once the app has agreed to its type and size. */
  const readFile = <A>(
    kind: string,
    file: File,
    read: (file: File) => Effect.Effect<A, HtmlFiles.FileReadError>,
  ) =>
    app.pipe(
      Effect.andThen(
        Effect.try({
          try: () => check_upload(kind, file.name, file.type, file.size),
          catch: fromAppError,
        }),
      ),
      Effect.andThen(
        read(file).pipe(
          Effect.mapError((e) =>
            localError(
              `Failed to read ${kind} file: ${String(e.cause)}`,
              messages.errors.unreadableFile,
            ),
          ),
        ),
      ),
    );

  return {
    loadWorkspace: execute("loadWorkspace", WorkspaceSnapshot),
    syncAllGroups: execute("syncAllGroups", WorkspaceSnapshot),
    refreshWorkspace: execute("refreshWorkspace", WorkspaceSnapshot),
    dismissFailedSync: operation<InputOf<"dismissFailedSync">>()(
      "dismissFailedSync",
      WorkspaceSnapshot,
    ),

    switchDevUser: operation<InputOf<"switchDevUser">>()("switchDevUser", WorkspaceSnapshot),
    sendEmailOtp: operation<InputOf<"sendEmailOtp">>()("sendEmailOtp", Schema.Null),
    verifyEmailOtp: operation<InputOf<"verifyEmailOtp">>()("verifyEmailOtp", WorkspaceSnapshot),
    signOut: execute("signOut", WorkspaceSnapshot),
    updateDisplayName: operation<InputOf<"updateDisplayName">>()(
      "updateDisplayName",
      WorkspaceSnapshot,
    ),
    exportAccountData: execute("exportAccountData", AccountExportResponse),
    deleteAccount: execute("deleteAccount", WorkspaceSnapshot),

    recordExpense: operation<InputOf<"recordExpense">>()("recordExpense", WorkspaceSnapshot),
    updateExpense: operation<InputOf<"updateExpense">>()("updateExpense", WorkspaceSnapshot),
    deleteExpense: operation<InputOf<"deleteExpense">>()("deleteExpense", WorkspaceSnapshot),
    loadDayRate: operation<InputOf<"loadDayRate">>()("loadDayRate", DayRate),
    recordSettlement: operation<InputOf<"recordSettlement">>()(
      "recordSettlement",
      WorkspaceSnapshot,
    ),
    updateSettlement: operation<InputOf<"updateSettlement">>()(
      "updateSettlement",
      WorkspaceSnapshot,
    ),
    deleteSettlement: operation<InputOf<"deleteSettlement">>()(
      "deleteSettlement",
      WorkspaceSnapshot,
    ),

    dismissBankTransaction: operation<InputOf<"bankRow">>()(
      "dismissBankTransaction",
      WorkspaceSnapshot,
    ),
    restoreBankTransaction: operation<InputOf<"bankRow">>()(
      "restoreBankTransaction",
      WorkspaceSnapshot,
    ),
    importBankStatement: ({ file }: InputOf<"file">) =>
      readFile("statement", file, (f) => HtmlFiles.readAsText(f)).pipe(
        Effect.flatMap((content) =>
          execute("importBankStatement", Outputs.bankStatementImported, {
            fileName: file.name,
            content,
          }),
        ),
      ),
    readSplitwiseFile: ({ file }: InputOf<"file">) =>
      readFile("splitwise", file, (f) => HtmlFiles.readAsText(f)),
    previewSplitwiseCsv: operation<InputOf<"previewSplitwiseCsv">>()(
      "previewSplitwise",
      SplitwisePreview,
    ),
    previewSplitwise: ({ groupId, file }: InputOf<"previewSplitwise">) =>
      readFile("splitwise", file, (f) => HtmlFiles.readAsText(f)).pipe(
        Effect.flatMap((csv) =>
          execute("previewSplitwise", SplitwisePreview, { groupId, csv }).pipe(
            Effect.map((preview) => ({ csv, preview })),
          ),
        ),
      ),
    importSplitwise: operation<InputOf<"importSplitwise">>()(
      "importSplitwise",
      Outputs.splitwiseImported,
    ),

    createGroup: operation<InputOf<"createGroup">>()("createGroup", Outputs.inGroup),
    renameGroup: operation<InputOf<"renameGroup">>()("renameGroup", WorkspaceSnapshot),
    deleteGroup: operation<InputOf<"group">>()("deleteGroup", WorkspaceSnapshot),
    removeMember: operation<InputOf<"removeMember">>()("removeMember", Outputs.memberRemoved),
    listInvites: operation<InputOf<"group">>()("listInvites", Schema.Array(GroupInviteInfo)),
    createInvite: operation<InputOf<"group">>()("createInvite", GroupInviteInfo),
    revokeInvite: operation<InputOf<"revokeInvite">>()("revokeInvite", Schema.Null),
    addMemberByEmail: operation<InputOf<"addMemberByEmail">>()(
      "addMemberByEmail",
      WorkspaceSnapshot,
    ),
    joinByInvite: operation<InputOf<"joinByInvite">>()("joinByInvite", Outputs.inGroup),

    listScheduledSettlements: operation<InputOf<"group">>()(
      "listScheduledSettlements",
      Schema.Array(ScheduledSettlementInfo),
    ),
    createScheduledSettlement: operation<InputOf<"createScheduledSettlement">>()(
      "createScheduledSettlement",
      Outputs.scheduledSettlementSaved,
    ),
    updateScheduledSettlement: operation<InputOf<"updateScheduledSettlement">>()(
      "updateScheduledSettlement",
      Outputs.scheduledSettlementSaved,
    ),
    deleteScheduledSettlement: operation<InputOf<"deleteScheduledSettlement">>()(
      "deleteScheduledSettlement",
      Outputs.scheduledSettlementDeleted,
    ),

    listRecurringExpenses: operation<InputOf<"group">>()(
      "listRecurringExpenses",
      Schema.Array(RecurringExpenseInfo),
    ),
    createRecurringExpense: operation<InputOf<"createRecurringExpense">>()(
      "createRecurringExpense",
      Outputs.recurringExpenseSaved,
    ),
    updateRecurringExpense: operation<InputOf<"updateRecurringExpense">>()(
      "updateRecurringExpense",
      Outputs.recurringExpenseSaved,
    ),
    deleteRecurringExpense: operation<InputOf<"deleteRecurringExpense">>()(
      "deleteRecurringExpense",
      Outputs.recurringExpenseDeleted,
    ),

    uploadReceipt: ({ file, ...ids }: InputOf<"uploadReceipt">) =>
      readFile("receipt", file, (f) => HtmlFiles.readAsBytes(f)).pipe(
        Effect.flatMap((bytes) =>
          execute("uploadReceipt", WorkspaceSnapshot, {
            ...ids,
            fileName: file.name,
            mimeType: file.type,
            dataBase64: bytesToBase64(bytes),
          }),
        ),
      ),
    reparseReceipt: operation<InputOf<"receipt">>()("reparseReceipt", WorkspaceSnapshot),
    loadReceiptImage: operation<InputOf<"receipt">>()("loadReceiptImage", ReceiptPreview),
    applyReceiptSplit: operation<InputOf<"applyReceiptSplit">>()(
      "applyReceiptSplit",
      WorkspaceSnapshot,
    ),
  };
});

export class ExpenseSync extends Context.Service<
  ExpenseSync,
  Effect.Success<typeof makeExpenseSync>
>()("app/ExpenseSync") {
  static readonly layerWasm = Layer.effect(ExpenseSync, makeExpenseSync);
}
