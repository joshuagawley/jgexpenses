import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeAppHost } from "#/services/appHost.ts";

const sync = { method: "POST", path: "/v1/groups/g/sync", headers: {}, body: "{}" };

const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);

/** Sends a request to `server`, recording how it settles and the signal that aborts it. */
const send = async (request: object, server: () => Promise<Response>) => {
  let signal: AbortSignal | null | undefined;
  const fetch: typeof globalThis.fetch = (_url, init) => {
    signal = init?.signal;
    return server();
  };
  const host = await Effect.runPromise(
    makeAppHost.pipe(
      Effect.provide(Layer.merge(FetchHttpClient.layer, KeyValueStore.layerMemory)),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    ),
  );
  const answered = vi.fn();
  const failed = vi.fn();
  void host.http(JSON.stringify(request)).then((json) => answered(JSON.parse(json)), failed);
  await seconds(0);
  return { answered, failed, aborted: () => signal?.aborted };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("location", new URL("https://app.example/"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  { method: "GET", path: "/v1/groups", body: null, limit: 30 },
  { ...sync, limit: 30 },
  { ...sync, body: "x".repeat(500_000), limit: 80 },
  { method: "POST", path: "/v1/groups/g/recurring-expenses", body: "{}", limit: 60 },
  { method: "POST", path: "/v1/groups/g/receipts/r/reparse", body: null, limit: 60 },
  { method: "POST", path: "/v1/groups/g/expenses/e/receipt", body: "x".repeat(1e6), limit: 160 },
])("waits $limit s for $method $path to answer", async ({ limit, ...request }) => {
  const { answered, failed, aborted } = await send({ headers: {}, ...request }, () =>
    Effect.runPromise(Effect.never),
  );
  await seconds(limit - 1);
  expect(failed).not.toHaveBeenCalled();
  expect(aborted()).toBe(false);
  await seconds(2);
  expect(failed).toHaveBeenCalledOnce();
  expect(aborted()).toBe(true);
  expect(answered).not.toHaveBeenCalled();
});

it("reads a response for as long as more of it arrives", async () => {
  let chunks = 0;
  const body = new ReadableStream({
    async pull(controller) {
      await new Promise((resolve) => setTimeout(resolve, 20_000));
      controller.enqueue(new TextEncoder().encode("£").slice(chunks % 2, (chunks % 2) + 1));
      chunks += 1;
      if (chunks === 10) controller.close();
    },
  });
  const { answered, failed } = await send(sync, async () => new Response(body));
  await seconds(210);
  expect(failed).not.toHaveBeenCalled();
  expect(answered).toHaveBeenCalledExactlyOnceWith({ status: 200, body: "£££££" });
});

it("gives up on a response that stops arriving", async () => {
  const cancelled = vi.fn();
  const body = new ReadableStream({
    start: (controller) => controller.enqueue(new TextEncoder().encode('{"events":[')),
    cancel: cancelled,
  });
  const { answered, failed } = await send(sync, async () => new Response(body));
  await seconds(29);
  expect(failed).not.toHaveBeenCalled();
  await seconds(2);
  expect(failed).toHaveBeenCalledOnce();
  expect(cancelled).toHaveBeenCalledOnce();
  expect(answered).not.toHaveBeenCalled();
});

it("reads a response without a body as empty text", async () => {
  const { answered } = await send(
    { method: "DELETE", path: "/v1/me", headers: {}, body: null },
    async () => new Response(null, { status: 204 }),
  );
  expect(answered).toHaveBeenCalledExactlyOnceWith({ status: 204, body: "" });
});
