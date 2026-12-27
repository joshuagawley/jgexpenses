import { readFile } from "node:fs/promises";
import { Effect } from "effect";
import { loadLedgerCore } from "#/state/ledgerCore.ts";

await Effect.runPromise(
  loadLedgerCore(
    await readFile(new URL("./src/wasm/jgexpenses_core_wasm_bg.wasm", import.meta.url)),
  ),
);
