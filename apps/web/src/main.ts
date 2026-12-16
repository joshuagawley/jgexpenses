import "./styles.css";
import { BrowserKeyValueStore, IndexedDb } from "@effect/platform-browser";
import { Router } from "@effect/ui";
import { BrowserHost, BrowserRouter } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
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

const Main = BrowserHost.mount(GroupLedger, Router.props(AppRoute), root).pipe(
  Layer.provide(BrowserRouter.layerHash({ routes: AppRoute })),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(browserKeyValueStoreLayer),
);

Layer.launch(Main).pipe(Effect.runFork);
