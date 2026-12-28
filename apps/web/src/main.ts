import "#/styles.css";
import { BrowserKeyValueStore, IndexedDb } from "@effect/platform-browser";
import { Router } from "@effect/ui";
import { BrowserHost, BrowserRouter } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { DevTools } from "effect/devtools";
import { FetchHttpClient } from "effect/http";
import {
  readSavedLastGroupId,
  readSavedShortcuts,
  readSavedTheme,
} from "#/commands/WorkspaceCommands.ts";
import { GroupLedger } from "#/components/GroupLedger.ts";
import { registerServiceWorker } from "#/pwa/registerSw.ts";
import { AppRoute } from "#/routes.ts";
import { adoptInvitePath } from "#/services/inviteLink.ts";
import { makeAtomRegistryLayer } from "#/state/appAtoms.ts";

const root = document.getElementById("app");
if (!root) {
  throw new Error("Missing #app mount root");
}

const browserKeyValueStoreLayer =
  typeof globalThis.window !== "undefined" && "indexedDB" in globalThis.window
    ? BrowserKeyValueStore.layerIndexedDb({ database: "jgexpenses" }).pipe(
        Layer.provide(IndexedDb.layerWindow),
        Layer.catchCause(() => BrowserKeyValueStore.layerLocalStorage),
      )
    : BrowserKeyValueStore.layerLocalStorage;

const atomRegistryLayer = Layer.unwrap(
  Effect.all({
    theme: readSavedTheme,
    shortcuts: readSavedShortcuts,
  }).pipe(Effect.map(makeAtomRegistryLayer)),
);

const initialProps = Effect.all({
  route: Router.props(AppRoute).pipe(Effect.map((p) => p.route)),
  initialTheme: readSavedTheme,
  initialShortcuts: readSavedShortcuts,
  initialLastUsedGroupId: readSavedLastGroupId,
});

// Streams spans to a local Effect DevTools server (ws://localhost:34437) in dev builds only.
const devToolsLayer = import.meta.env.DEV ? DevTools.layer() : Layer.empty;

const Main = BrowserHost.mount(GroupLedger, initialProps, root).pipe(
  Layer.provide(atomRegistryLayer),
  Layer.provide(BrowserRouter.layerHash({ routes: AppRoute })),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(browserKeyValueStoreLayer),
  Layer.provide(devToolsLayer),
);

adoptInvitePath();
Layer.launch(Main).pipe(Effect.runFork);
void registerServiceWorker();
