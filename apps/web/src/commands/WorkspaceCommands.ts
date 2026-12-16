import { Command, UiSchema } from "@effect/ui";
import { Effect, Layer, Option, Schema } from "effect";
import { AppRoute } from "../routes.ts";
import { AuthService } from "../services/AuthService.ts";
import { ExpenseSync, GroupInviteInfo, WorkspaceSnapshot } from "../services/ExpenseSync.ts";

export const ThemePreference = Schema.Literals(["system", "light", "dark"]);
export type ThemePreference = typeof ThemePreference.Type;

export const THEME_STORAGE_KEY = "jgexpenses:theme";

export const readSavedTheme = (): ThemePreference => {
  if (typeof globalThis.window === "undefined") return "system";
  const saved = globalThis.window.localStorage?.getItem(THEME_STORAGE_KEY);
  return Option.getOrElse(
    Schema.decodeUnknownOption(ThemePreference)(saved),
    () => "system" as const,
  );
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
  OpenedCreateGroupModal: {},
  ClosedCreateGroupModal: {},
  SubmittedCreateGroup: { name: Schema.String, baseCurrency: Schema.String },
  CreatedGroupSucceeded: { workspace: WorkspaceSnapshot, groupId: Schema.String },
  OpenedInviteModal: { groupId: Schema.String },
  ClosedInviteModal: {},
  RequestedCreateInvite: { groupId: Schema.String },
  CreatedInviteSucceeded: { invite: GroupInviteInfo },
  RequestedAddMemberByEmail: { groupId: Schema.String, email: Schema.String },
  RequestedJoinInvite: { code: Schema.String },
  JoinedGroupSucceeded: { workspace: WorkspaceSnapshot, groupId: Schema.String },
  SelectedDevUser: { userId: Schema.String },
  ClickedSignIn: {},
  RequestedSendEmailOtp: { email: Schema.String },
  SentEmailOtpSucceeded: { email: Schema.String },
  RequestedVerifyEmailOtp: { email: Schema.String, otp: Schema.String },
  ResetSignInEmail: {},
  ClickedSignOut: {},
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

export class CreateGroup extends Command.Service<CreateGroup>()("ledger/CreateGroup", {
  args: {
    name: Schema.String,
    baseCurrency: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) =>
        sync.createGroup(args).pipe(
          Effect.match({
            onSuccess: ({ workspace, groupId }) =>
              GroupLedgerMessage.CreatedGroupSucceeded({ workspace, groupId }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class CreateGroupInvite extends Command.Service<CreateGroupInvite>()(
  "ledger/CreateGroupInvite",
  {
    args: {
      groupId: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) =>
        sync.createInvite(args).pipe(
          Effect.match({
            onSuccess: (invite) => GroupLedgerMessage.CreatedInviteSucceeded({ invite }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class AddMemberByEmail extends Command.Service<AddMemberByEmail>()(
  "ledger/AddMemberByEmail",
  {
    args: {
      groupId: Schema.String,
      email: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) =>
        sync.addMemberByEmail(args).pipe(
          Effect.match({
            onSuccess: (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class JoinGroupByInvite extends Command.Service<JoinGroupByInvite>()(
  "ledger/JoinGroupByInvite",
  {
    args: {
      code: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sync = yield* ExpenseSync;
      return (args) =>
        sync.joinByInvite(args).pipe(
          Effect.match({
            onSuccess: ({ workspace, groupId }) =>
              GroupLedgerMessage.JoinedGroupSucceeded({ workspace, groupId }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class SwitchDevUser extends Command.Service<SwitchDevUser>()("ledger/SwitchDevUser", {
  args: {
    userId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const auth = yield* AuthService;
      const sync = yield* ExpenseSync;
      return (args) =>
        auth.switchDevUser(args.userId).pipe(
          Effect.flatMap(() => sync.resetAndReloadWorkspace),
          Effect.match({
            onSuccess: (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class SendEmailOtp extends Command.Service<SendEmailOtp>()("ledger/SendEmailOtp", {
  args: {
    email: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const auth = yield* AuthService;
      return (args) =>
        auth.sendEmailOtp(args.email).pipe(
          Effect.match({
            onSuccess: () => GroupLedgerMessage.SentEmailOtpSucceeded({ email: args.email.trim() }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class VerifyEmailOtp extends Command.Service<VerifyEmailOtp>()("ledger/VerifyEmailOtp", {
  args: {
    email: Schema.String,
    otp: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const auth = yield* AuthService;
      const sync = yield* ExpenseSync;
      return (args) =>
        auth.verifyEmailOtp(args.email, args.otp).pipe(
          Effect.mapError((err) => ({ reason: err.reason })),
          Effect.flatMap(() => sync.resetAndReloadWorkspace),
          Effect.match({
            onSuccess: (workspace) => GroupLedgerMessage.SucceededWorkspace({ workspace }),
            onFailure: (err) => GroupLedgerMessage.FailedWorkspace({ reason: err.reason }),
          }),
        );
    }),
  );
}

export class SignOut extends Command.Service<SignOut>()("ledger/SignOut", {
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const auth = yield* AuthService;
      const sync = yield* ExpenseSync;
      return () =>
        auth.signOut.pipe(
          Effect.flatMap(() => sync.resetAndReloadWorkspace),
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

const ServicesLayer = ExpenseSync.layerWasm.pipe(Layer.provideMerge(AuthService.layerLive));

export const LedgerCommandsLayer = Layer.mergeAll(
  LoadWorkspace.layer,
  RecordOfflineExpense.layer,
  RecordSettlement.layer,
  SplitBankTx.layer,
  DismissBankTx.layer,
  SyncGroup.layer,
  SyncAllGroups.layer,
  CreateGroup.layer,
  CreateGroupInvite.layer,
  AddMemberByEmail.layer,
  JoinGroupByInvite.layer,
  SwitchDevUser.layer,
  SendEmailOtp.layer,
  VerifyEmailOtp.layer,
  SignOut.layer,
  PersistTheme.layer,
).pipe(Layer.provide(ServicesLayer));
