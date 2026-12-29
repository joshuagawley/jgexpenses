import type { Html } from "@effect/ui/html";
import { messages } from "#/i18n/index.ts";
import { TOUCH_TARGET_CLS } from "#/ui/index.ts";

export interface SyncStatusPillProps<M> {
  readonly pendingCount: number;
  /** Changes the server refused, which stay on this device until dismissed. */
  readonly failedCount?: number | undefined;
  readonly syncing: boolean;
  readonly online?: boolean;
  /** Background updates have stopped until the page is used again. */
  readonly paused?: boolean | undefined;
  readonly hasError: boolean;
  readonly onClick: M;
}

const failedCount = <M>(props: SyncStatusPillProps<M>): number => props.failedCount ?? 0;

const syncToneClass = <M>(props: SyncStatusPillProps<M>): string => {
  if (props.hasError || failedCount(props) > 0) {
    return "border-sync-error-border bg-sync-error-bg text-sync-error";
  }
  if (props.online === false || props.pendingCount > 0) {
    return "border-sync-pending-border bg-sync-pending-bg text-sync-pending";
  }
  return "border-sync-synced-border bg-sync-synced-bg text-sync-synced";
};

const syncDotClass = <M>(props: SyncStatusPillProps<M>): string => {
  if (props.hasError || failedCount(props) > 0) return "bg-sync-error";
  if (props.online === false || props.pendingCount > 0) return "bg-sync-pending";
  return "bg-sync-synced";
};

const syncStatusLabel = <M>(props: SyncStatusPillProps<M>): string => {
  if (props.syncing) return messages.sync.syncing;
  if (props.online === false) {
    return props.pendingCount > 0
      ? messages.sync.offlineUnsynced(props.pendingCount)
      : messages.sync.offline;
  }
  if (failedCount(props) > 0) return messages.sync.failed(failedCount(props));
  if (props.pendingCount > 0) return messages.sync.unsynced(props.pendingCount);
  return props.paused ? messages.sync.paused : messages.sync.synced;
};

/**
 * Shared design-system primitive matching `SyncStatusPill` in `design/DESIGN.md`.
 * Uses semantic `sync.*` tokens to communicate online/offline outbox status honestly.
 */
export const SyncStatusPill = <M>(h: Html.H<M>, props: SyncStatusPillProps<M>) => {
  const isOffline = props.online === false;
  const isDisabled = props.syncing || isOffline;
  const label = syncStatusLabel(props);

  return h.button
    .attr("type", "button")
    .attr("aria-busy", props.syncing ? "true" : undefined)
    .attr("aria-label", isDisabled ? label : messages.sync.pressToSync(label))
    .class(
      "inline-flex items-center gap-1.5 rounded-pill border px-3 py-1.5 text-small font-semibold tabular-nums transition-opacity enabled:hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
      TOUCH_TARGET_CLS,
      syncToneClass(props),
    )
    .disabled(isDisabled)
    .on("click", props.onClick)
    .children(
      h.span
        .attr("aria-hidden", "true")
        .class("h-1.5 w-1.5 shrink-0 rounded-full", syncDotClass(props)),
      h.span.attr("aria-live", props.paused ? "off" : "polite").children(label),
    );
};
