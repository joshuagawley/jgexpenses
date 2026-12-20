import initWasm from "#/wasm/jgexpenses_core_wasm.js";

let ready = false;

/** Loads the Rust ledger core. Its exports throw until this resolves. */
export const loadLedgerCore = async (wasm?: BufferSource): Promise<void> => {
  await initWasm(wasm && { module_or_path: wasm });
  ready = true;
};

export const ledgerCoreReady = (): boolean => ready;
