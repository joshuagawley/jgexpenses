import { Effect, Queue, Stream } from "effect";

/** How long the page goes without input before background polling stops. */
export const IDLE_AFTER_MS = 5 * 60_000;

const INPUT_EVENTS = [
  "pointerdown",
  "pointermove",
  "touchstart",
  "touchmove",
  "wheel",
  "scroll",
  "keydown",
  "click",
  "focus",
] as const;

const listen = Stream.callback<boolean>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      let lastInput = Date.now();
      let idle = false;
      let timer: ReturnType<typeof setTimeout>;

      const check = () => {
        const remaining = lastInput + IDLE_AFTER_MS - Date.now();
        if (remaining > 0) {
          timer = setTimeout(check, remaining);
          return;
        }
        idle = true;
        Queue.offerUnsafe(queue, true);
      };
      const onInput = () => {
        lastInput = Date.now();
        if (!idle) return;
        idle = false;
        timer = setTimeout(check, IDLE_AFTER_MS);
        Queue.offerUnsafe(queue, false);
      };
      const onVisibility = () => {
        if (document.visibilityState === "visible") onInput();
      };

      timer = setTimeout(check, IDLE_AFTER_MS);
      // Capturing also hears scrolling inside the page, and input that a component stops.
      const options = { capture: true, passive: true };
      for (const name of INPUT_EVENTS) window.addEventListener(name, onInput, options);
      document.addEventListener("visibilitychange", onVisibility);
      return () => {
        clearTimeout(timer);
        for (const name of INPUT_EVENTS) window.removeEventListener(name, onInput, options);
        document.removeEventListener("visibilitychange", onVisibility);
      };
    }),
    (stop) => Effect.sync(stop),
  ),
);

/**
 * Sends `true` once the page has had no input for `IDLE_AFTER_MS`, and `false` at the next input.
 * Input in between only records the time, so a moving pointer costs no messages, timers or renders.
 */
export const idleChanges: Stream.Stream<boolean> = Stream.suspend(() =>
  // Component tests run without a browser, so without input to wait for.
  typeof window === "undefined" ? Stream.never : listen,
);
