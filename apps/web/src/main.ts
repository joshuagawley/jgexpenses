import "./styles.css";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { GroupLedger } from "./components/GroupLedger.ts";

const root = document.getElementById("app");
if (!root) {
  throw new Error("Missing #app mount root");
}

const Main = BrowserHost.mount(GroupLedger, { groupName: "Flat 4B (Offline Demo)" }, root);

Layer.launch(Main).pipe(Effect.runFork);
