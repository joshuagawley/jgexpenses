import "./styles.css";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { GroupLedger } from "./components/GroupLedger.ts";

const root = document.getElementById("app");
if (!root) {
  throw new Error("Missing #app mount root");
}

const Main = BrowserHost.mount(GroupLedger, { groupName: "Flat 4B (Offline Demo)" }, root).pipe(
  Layer.provide(FetchHttpClient.layer),
);

Layer.launch(Main).pipe(Effect.runFork);
