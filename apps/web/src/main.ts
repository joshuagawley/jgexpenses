import "./styles.css";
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

const Main = BrowserHost.mount(GroupLedger, Router.props(AppRoute), root).pipe(
  Layer.provide(BrowserRouter.layerHash({ routes: AppRoute })),
  Layer.provide(FetchHttpClient.layer),
);

Layer.launch(Main).pipe(Effect.runFork);
