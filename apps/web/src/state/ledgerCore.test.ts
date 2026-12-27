import { Effect, Exit, Fiber } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import { type LedgerCoreRuntime, loadLedgerCoreWith } from "#/state/ledgerCore.ts";

const makeRuntime = (overrides?: Partial<LedgerCoreRuntime>): LedgerCoreRuntime => ({
  wasmUrl: "/assets/core-123.wasm",
  init: () => Promise.resolve(undefined),
  fetchWasm: () =>
    Promise.resolve(
      new Response(new Uint8Array([0, 97, 115, 109]), {
        status: 200,
        headers: { "content-type": "application/wasm" },
      }),
    ),
  reloadPage: () => undefined,
  hasWindow: true,
  ...overrides,
});

const runWithTestEnv = <A, E>(
  effect: Effect.Effect<A, E, KeyValueStore.KeyValueStore>,
  adjustments: readonly ("250 millis" | "750 millis")[] = [],
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(effect);
      for (const delay of adjustments) {
        yield* TestClock.adjust(delay);
      }
      return yield* Fiber.join(fiber);
    }).pipe(Effect.provide(KeyValueStore.layerMemory), Effect.provide(TestClock.layer())),
  );

describe("loadLedgerCoreWith", () => {
  it("succeeds immediately on streaming init and clears stale-reload marker", async () => {
    const calls: string[] = [];

    await Effect.runPromise(
      Effect.gen(function* () {
        const kv = yield* KeyValueStore.KeyValueStore;
        yield* kv.set("jgexpenses:wasm-stale-reload", "/assets/core-123.wasm");
        yield* loadLedgerCoreWith(
          makeRuntime({
            init: (opts) => {
              calls.push(String(opts?.module_or_path));
              return Promise.resolve(undefined);
            },
          }),
        );
        expect(yield* kv.get("jgexpenses:wasm-stale-reload")).toBeUndefined();
      }).pipe(Effect.provide(KeyValueStore.layerMemory)),
    );

    expect(calls).toEqual(["/assets/core-123.wasm"]);
  });

  it("uses the request the page already started, and retries after 250ms if that failed", async () => {
    const earlyResponse = Promise.reject<Response>(new TypeError("offline"));
    // Match `vitePreloadPlugin`, which attaches a no-op catch so rejection isn't reported unhandled.
    earlyResponse.catch(() => undefined);
    const initArgs: unknown[] = [];

    await runWithTestEnv(
      loadLedgerCoreWith(
        makeRuntime({
          earlyResponse,
          init: async (opts) => {
            initArgs.push(opts?.module_or_path);
            await opts?.module_or_path;
          },
        }),
      ),
      ["250 millis"],
    );

    expect(initArgs[0]).toBe(earlyResponse);
    expect(initArgs[1]).toBeInstanceOf(ArrayBuffer);
  });

  it("falls back to reload-cached arrayBuffer fetch and retries after 750ms on failure", async () => {
    const initArgs: unknown[] = [];
    let fetches = 0;

    await runWithTestEnv(
      loadLedgerCoreWith(
        makeRuntime({
          init: (opts) => {
            initArgs.push(opts?.module_or_path);
            if (typeof opts?.module_or_path === "string") {
              return Promise.reject(new TypeError("WebAssembly.instantiateStreaming failed"));
            }
            return Promise.resolve(undefined);
          },
          fetchWasm: () => {
            fetches += 1;
            if (fetches === 1) {
              return Promise.resolve(
                new Response(null, { status: 503, statusText: "Unavailable" }),
              );
            }
            return Promise.resolve(
              new Response(new Uint8Array([0, 97, 115, 109]), {
                status: 200,
                headers: { "content-type": "application/wasm" },
              }),
            );
          },
        }),
      ),
      ["250 millis", "750 millis"],
    );

    expect(fetches).toBe(2);
    expect(initArgs).toHaveLength(2);
    expect(initArgs[0]).toBe("/assets/core-123.wasm");
    expect(initArgs[1]).toBeInstanceOf(ArrayBuffer);
  });

  it("reloads once when a stale deployment asset returns 404 or HTML and avoids reload loops", async () => {
    let reloads = 0;
    let fetches = 0;

    const runtime = makeRuntime({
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
      reloadPage: () => {
        reloads += 1;
      },
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const kv = yield* KeyValueStore.KeyValueStore;
        const firstFiber = yield* Effect.forkChild(loadLedgerCoreWith(runtime));
        yield* TestClock.adjust("250 millis");
        const firstExit = yield* Fiber.await(firstFiber);
        expect(Exit.isFailure(firstExit)).toBe(true);
        expect(reloads).toBe(1);
        expect(fetches).toBe(1);
        expect(yield* kv.get("jgexpenses:wasm-stale-reload")).toBe("/assets/core-123.wasm");

        // A second failure for the same asset URL must not loop reloads.
        const secondFiber = yield* Effect.forkChild(loadLedgerCoreWith(runtime));
        yield* TestClock.adjust("250 millis");
        const secondExit = yield* Fiber.await(secondFiber);
        expect(Exit.isFailure(secondExit)).toBe(true);
        expect(reloads).toBe(1);
        expect(fetches).toBe(2);
      }).pipe(Effect.provide(KeyValueStore.layerMemory), Effect.provide(TestClock.layer())),
    );
  });
});
