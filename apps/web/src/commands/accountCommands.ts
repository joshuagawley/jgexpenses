import { Command } from "@effect/ui";
import { Effect, Schema } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { ledgerCommand, succeeded } from "#/commands/commandHelpers.ts";
import {
  GroupLedgerMessage,
  saveShortcuts,
  saveTheme,
  ThemePreference,
} from "#/commands/messages.ts";
import { Inputs } from "#/services/expenseSync/inputs.ts";

export const SwitchDevUser = ledgerCommand(
  "SwitchDevUser",
  { userId: Schema.String },
  (sync, args) => sync.switchDevUser(args),
  succeeded,
);

export const SendEmailOtp = ledgerCommand(
  "SendEmailOtp",
  { email: Schema.String },
  (sync, args) => sync.sendEmailOtp(args),
  (_, { email }) => GroupLedgerMessage.SentEmailOtpSucceeded({ email: email.trim() }),
);

export const VerifyEmailOtp = ledgerCommand(
  "VerifyEmailOtp",
  { email: Schema.String, otp: Schema.String },
  (sync, args) => sync.verifyEmailOtp(args),
  succeeded,
);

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

export const UpdateDisplayName = ledgerCommand(
  "UpdateDisplayName",
  Inputs.updateDisplayName,
  (sync, args) => sync.updateDisplayName(args),
  succeeded,
);

export const ExportAccountData = ledgerCommand(
  "ExportAccountData",
  {},
  (sync) => sync.exportAccountData,
  (res) => {
    triggerJsonDownload(`jgexpenses-export-${res.exported_at.slice(0, 10)}.json`, res);
    return GroupLedgerMessage.ExportedAccountSucceeded({ exportedAt: res.exported_at });
  },
);

export const DeleteAccount = ledgerCommand(
  "DeleteAccount",
  {},
  (sync) => sync.deleteAccount,
  (workspace) => GroupLedgerMessage.DeletedAccountSucceeded({ workspace }),
);

export const SignOut = ledgerCommand("SignOut", {}, (sync) => sync.signOut, succeeded);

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

export class PersistShortcuts extends Command.Service<PersistShortcuts>()(
  "ledger/PersistShortcuts",
  {
    args: { enabled: Schema.Boolean },
    success: Schema.Void,
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore;
      return (args: { readonly enabled: boolean }) =>
        Effect.provideService(saveShortcuts(args.enabled), KeyValueStore.KeyValueStore, kv);
    }),
  );
}
