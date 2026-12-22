import { Command } from "@effect/ui";
import { Effect, Schema } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import {
  authCmd,
  authSyncCmd,
  matchSnapshot,
  matchWorkspace,
  syncCmd,
} from "#/commands/commandHelpers.ts";
import { GroupLedgerMessage, saveTheme, ThemePreference } from "#/commands/messages.ts";

export class SwitchDevUser extends Command.Service<SwitchDevUser>()("ledger/SwitchDevUser", {
  args: {
    userId: Schema.String,
  },
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    authSyncCmd(
      (auth, sync) => (args) =>
        matchSnapshot(
          auth.switchDevUser(args.userId).pipe(Effect.flatMap(() => sync.resetAndReloadWorkspace)),
        ),
    ),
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
    authCmd(
      (auth) => (args) =>
        matchWorkspace(auth.sendEmailOtp(args.email), () =>
          GroupLedgerMessage.SentEmailOtpSucceeded({ email: args.email.trim() }),
        ),
    ),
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
    authSyncCmd(
      (auth, sync) => (args) =>
        matchSnapshot(
          auth
            .verifyEmailOtp(args.email, args.otp)
            .pipe(Effect.flatMap(() => sync.resetAndReloadWorkspace)),
        ),
    ),
  );
}

const triggerJsonDownload = (filename: string, data: unknown): void => {
  if (typeof document === "undefined" || typeof URL.createObjectURL !== "function") return;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

export class UpdateDisplayName extends Command.Service<UpdateDisplayName>()(
  "ledger/UpdateDisplayName",
  {
    args: {
      displayName: Schema.String,
    },
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd((sync) => (args) => matchSnapshot(sync.updateDisplayName(args))),
  );
}

export class ExportAccountData extends Command.Service<ExportAccountData>()(
  "ledger/ExportAccountData",
  {
    success: GroupLedgerMessage,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => () =>
        matchWorkspace(sync.exportAccountData, (res) => {
          const dateTag = res.exported_at.slice(0, 10);
          triggerJsonDownload(`jgexpenses-export-${dateTag}.json`, res);
          return GroupLedgerMessage.ExportedAccountSucceeded({ exportedAt: res.exported_at });
        }),
    ),
  );
}

export class DeleteAccount extends Command.Service<DeleteAccount>()("ledger/DeleteAccount", {
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    syncCmd(
      (sync) => () =>
        matchWorkspace(sync.deleteAccount, (workspace) =>
          GroupLedgerMessage.DeletedAccountSucceeded({ workspace }),
        ),
    ),
  );
}

export class SignOut extends Command.Service<SignOut>()("ledger/SignOut", {
  success: GroupLedgerMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    authSyncCmd(
      (auth, sync) => () =>
        matchSnapshot(auth.signOut.pipe(Effect.flatMap(() => sync.resetAndReloadWorkspace))),
    ),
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
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore;
      return (args: { readonly theme: ThemePreference }) =>
        Effect.provideService(saveTheme(args.theme), KeyValueStore.KeyValueStore, kv);
    }),
  );
}
