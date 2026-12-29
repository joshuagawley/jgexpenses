import { Effect, Fiber, Stream } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDLE_AFTER_MS, idleChanges } from "#/state/userActivity.ts";

/** Moves the clock on, then lets the stream deliver what that caused. */
const advance = async (ms: number) => {
  vi.advanceTimersByTime(ms);
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};

describe("idleChanges", () => {
  let changes: boolean[];
  let stop: () => Promise<unknown>;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
    changes = [];
    const fiber = Effect.runFork(
      Stream.runForEach(idleChanges, (idle) => Effect.sync(() => changes.push(idle))),
    );
    stop = () => Effect.runPromise(Fiber.interrupt(fiber));
    await advance(0);
  });

  afterEach(async () => {
    await stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reports one idle spell and its end, however much input there is", async () => {
    for (let i = 0; i < 1_000; i++) {
      window.dispatchEvent(new Event("pointermove"));
      await advance(1_000);
    }
    expect(changes).toEqual([]);

    await advance(IDLE_AFTER_MS - 1_001);
    expect(changes).toEqual([]);
    await advance(1);
    expect(changes).toEqual([true]);
    await advance(IDLE_AFTER_MS * 3);
    expect(changes).toEqual([true]);

    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("keydown"));
    await advance(0);
    expect(changes).toEqual([true, false]);

    await advance(IDLE_AFTER_MS);
    expect(changes).toEqual([true, false, true]);
  });

  it("counts a return to the tab, but not leaving it", async () => {
    await advance(IDLE_AFTER_MS);
    Object.assign(document, { visibilityState: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    await advance(0);
    expect(changes).toEqual([true]);

    Object.assign(document, { visibilityState: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    await advance(0);
    expect(changes).toEqual([true, false]);
  });

  it("holds one timer while input arrives, and none once stopped", async () => {
    for (let i = 0; i < 100; i++) window.dispatchEvent(new Event("pointermove"));
    expect(vi.getTimerCount()).toBe(1);
    await stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
