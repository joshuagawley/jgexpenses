import "./styles.css";
import { BrowserKeyValueStore, IndexedDb } from "@effect/platform-browser";
import { Router } from "@effect/ui";
import { BrowserHost, BrowserRouter } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { readSavedTheme } from "./commands/WorkspaceCommands.ts";
import { GroupLedger } from "./components/GroupLedger.ts";
import { AppRoute } from "./routes.ts";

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

const initialProps = Effect.all({
  route: Router.props(AppRoute).pipe(Effect.map((p) => p.route)),
  initialTheme: readSavedTheme,
});

const Main = BrowserHost.mount(GroupLedger, initialProps, root).pipe(
  Layer.provide(BrowserRouter.layerHash({ routes: AppRoute })),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(browserKeyValueStoreLayer),
);

Layer.launch(Main).pipe(Effect.runFork);
