import { readFile } from "node:fs/promises";
import { loadLedgerCore } from "#/state/ledgerCore.ts";

await loadLedgerCore(
  await readFile(new URL("./src/wasm/jgexpenses_core_wasm_bg.wasm", import.meta.url)),
);
