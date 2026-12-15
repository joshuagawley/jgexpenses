import { Command, UiSchema } from "@effect/ui";
import { Effect, Layer, Schema } from "effect";
import { AppRoute } from "../routes.ts";
import { ExpenseSync, WorkspaceSnapshot } from "../services/ExpenseSync.ts";

export const ThemePreference = Schema.Literals(["system", "light", "dark"]);
export type ThemePreference = typeof ThemePreference.Type;

export const THEME_STORAGE_KEY = "jgexpenses:theme";

export const readSavedTheme = (): ThemePreference => {
  if (typeof globalThis.window === "undefined") return "system";
  const saved = globalThis.window.localStorage?.getItem(THEME_STORAGE_KEY);
  if (saved === "light" || saved === "dark" || saved === "system") return saved;
  return "system";
};

export const GroupLedgerMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ChangedConnectivity: { online: Schema.Boolean },
  SelectedTheme: { theme: ThemePreference },
  SelectedEntry: { entryId: Schema.NullOr(Schema.String) },
  ToggledMobileBalancesSheet: { open: Schema.Boolean },
  OpenedAddModal: {},
  ClosedAddModal: {},
  SubmittedAddExpense: {
    groupId: Schema.String,
    paidBy: Schema.String,
    description: Schema.String,
    amountMinor: Schema.Number,
    currency: Schema.String,
  },
  RequestedSettleGroup: { groupId: Schema.String },
  DismissedSettleWarning: {},
  ConfirmedSettleAnyway: {},
  ClickedSplitBank: { bankId: Schema.String },
  ClosedSplitModal: {},
  SubmittedSplitBank: { bankId: Schema.String, groupId: Schema.String },
  ClickedDismissBank: { bankId: Schema.String },
  ClickedSync: {},
  PressedEscape: {},
  SucceededWorkspace: { workspace: WorkspaceSnapshot },
  FailedWorkspace: { reason: Schema.String },
});
export type GroupLedgerMsg = typeof GroupLedgerMessage.Type;

export class LoadWorkspace extends Command.Service<LoadWorkspace>()("ledger/LoadWorkspace", {
  success: GroupLedgerMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return () =>
        sync.loadWorkspace.pipe(
          Effect.match({
            onSuccess: (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class RecordOfflineExpense extends Command.Service<RecordOfflineExpense>()(
  "ledger/RecordOfflineExpense",
  {
    args: {
      groupId: Schema.String,
      paidBy: Schema.String,
      description: Schema.String,
      amountMinor: Schema.Number,
      currency: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) =>
        sync.recordExpense(args).pipe(
          Effect.match({
            onSuccess: (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class RecordSettlement extends Command.Service<RecordSettlement>()(
  "ledger/RecordSettlement",
  {
    args: {
      groupId: Schema.String,
      fromUserId: Schema.String,
      toUserId: Schema.String,
      amountMinor: Schema.Number,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) =>
        sync.recordSettlement(args).pipe(
          Effect.match({
            onSuccess: (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class SplitBankTx extends Command.Service<SplitBankTx>()("ledger/SplitBankTx", {
  args: {
    bankId: Schema.String,
    groupId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) =>
        sync.splitBankTransaction(args).pipe(
          Effect.match({
            onSuccess: (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class DismissBankTx extends Command.Service<DismissBankTx>()("ledger/DismissBankTx", {
  args: {
    bankId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) =>
        sync.dismissBankTransaction(args).pipe(
          Effect.match({
            onSuccess: (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class SyncGroup extends Command.Service<SyncGroup>()("ledger/SyncGroup", {
  args: {
    groupId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) =>
        sync.syncGroup(args).pipe(
          Effect.match({
            onSuccess: (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class SyncAllGroups extends Command.Service<SyncAllGroups>()("ledger/SyncAllGroups", {
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return () =>
        sync.syncAllGroups.pipe(
          Effect.match({
            onSuccess: (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class PersistTheme extends Command.Service<PersistTheme>()("ledger/PersistTheme", {
  args: {
    theme: ThemePreference,
  },
  success: Schema.Void,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.succeed((args: { readonly theme: ThemePreference }) =>
      Effect.sync(() => {
        if (typeof globalThis.window !== "undefined") {
          globalThis.window.localStorage?.setItem(THEME_STORAGE_KEY, args.theme);
        }
      }),
    ),
  );
}

export const LedgerCommandsLayer = Layer.mergeAll(
  LoadWorkspace.layer,
  RecordOfflineExpense.layer,
  RecordSettlement.layer,
  SplitBankTx.layer,
  DismissBankTx.layer,
  SyncGroup.layer,
  SyncAllGroups.layer,
  PersistTheme.layer,
).pipe(Layer.provide(ExpenseSync.layerWasm));
