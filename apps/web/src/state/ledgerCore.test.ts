import { describe, expect, it } from "vitest";
import { type LedgerCoreLoadDeps, loadLedgerCoreWith } from "#/state/ledgerCore.ts";

const makeDeps = (overrides?: Partial<LedgerCoreLoadDeps>): LedgerCoreLoadDeps => ({
  wasmUrl: "/assets/core-123.wasm",
  init: () => Promise.resolve(undefined),
  fetchWasm: () =>
    Promise.resolve(
      new Response(new Uint8Array([0, 97, 115, 109]), {
        status: 200,
        headers: { "content-type": "application/wasm" },
      }),
    ),
  sleep: () => Promise.resolve(undefined),
  getStaleReloadUrl: () => null,
  setStaleReloadUrl: () => undefined,
  clearStaleReloadUrl: () => undefined,
  reloadPage: () => undefined,
  hasWindow: true,
  ...overrides,
});

describe("loadLedgerCoreWith", () => {
  it("succeeds immediately on streaming init and clears stale-reload marker", async () => {
    const calls: string[] = [];
    let cleared = false;

    await loadLedgerCoreWith(
      makeDeps({
        init: (opts) => {
          calls.push(String(opts?.module_or_path));
          return Promise.resolve(undefined);
        },
        clearStaleReloadUrl: () => {
          cleared = true;
        },
      }),
    );

    expect(calls).toEqual(["/assets/core-123.wasm"]);
    expect(cleared).toBe(true);
  });

  it("uses the request the page already started, and retries by itself if that failed", async () => {
    const earlyResponse = Promise.reject<Response>(new TypeError("offline"));
    const initArgs: unknown[] = [];

    await loadLedgerCoreWith(
      makeDeps({
        earlyResponse,
        init: async (opts) => {
          initArgs.push(opts?.module_or_path);
          await opts?.module_or_path;
        },
      }),
    );

    expect(initArgs[0]).toBe(earlyResponse);
    expect(initArgs[1]).toBeInstanceOf(ArrayBuffer);
  });

  it("falls back to reload-cached arrayBuffer fetch when streaming init fails", async () => {
    const initArgs: unknown[] = [];
    let fetches = 0;

    await loadLedgerCoreWith(
      makeDeps({
        init: (opts) => {
          initArgs.push(opts?.module_or_path);
          if (typeof opts?.module_or_path === "string") {
            return Promise.reject(new TypeError("WebAssembly.instantiateStreaming failed"));
          }
          return Promise.resolve(undefined);
        },
        fetchWasm: () => {
          fetches += 1;
          return Promise.resolve(
            new Response(new Uint8Array([0, 97, 115, 109]), {
              status: 200,
              headers: { "content-type": "application/wasm" },
            }),
          );
        },
      }),
    );

    expect(fetches).toBe(1);
    expect(initArgs).toHaveLength(2);
    expect(initArgs[0]).toBe("/assets/core-123.wasm");
    expect(initArgs[1]).toBeInstanceOf(ArrayBuffer);
  });

  it("reloads once when a stale deployment asset returns 404 or HTML and avoids reload loops", async () => {
    let storedUrl: string | null = null;
    let reloads = 0;
    let fetches = 0;

    const deps = makeDeps({
      init: () => Promise.reject(new Error("CompileError: expected magic word")),
      fetchWasm: () => {
        fetches += 1;
        return Promise.resolve(
          new Response("<!doctype html>", {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
        );
      },
      getStaleReloadUrl: () => storedUrl,
      setStaleReloadUrl: (url) => {
        storedUrl = url;
      },
      reloadPage: () => {
        reloads += 1;
      },
    });

    await expect(loadLedgerCoreWith(deps)).rejects.toThrow("App updated; reloading…");
    expect(reloads).toBe(1);
    expect(fetches).toBe(1);
    expect(storedUrl).toBe("/assets/core-123.wasm");

    // A second failure for the same asset URL must not loop reloads.
    await expect(loadLedgerCoreWith(deps)).rejects.toThrow("App updated; reloading…");
    expect(reloads).toBe(1);
  });
});
