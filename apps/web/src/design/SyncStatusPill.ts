import type { Html } from "@effect/ui/html";
import { TOUCH_TARGET_CLS } from "#/ui/index.ts";

export interface SyncStatusPillProps<M> {
  readonly pendingCount: number;
  /** Changes the server refused, which stay on this device until dismissed. */
  readonly failedCount?: number | undefined;
  readonly syncing: boolean;
  readonly online?: boolean;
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

const syncStatusLabel = <M>(props: SyncStatusPillProps<M>): string => {
  if (props.syncing) return "Syncing…";
  if (props.online === false) {
    return props.pendingCount > 0 ? `Offline · ${props.pendingCount} unsynced` : "Offline";
  }
  if (failedCount(props) > 0) return `${failedCount(props)} could not sync`;
  return props.pendingCount > 0 ? `${props.pendingCount} unsynced` : "Synced";
};

/**
 * Shared design-system primitive matching `SyncStatusPill` in `design/DESIGN.md`.
 * Uses semantic `sync.*` tokens to communicate online/offline outbox status honestly.
 */
export const SyncStatusPill = <M>(h: Html.H<M>, props: SyncStatusPillProps<M>) => {
  const isOffline = props.online === false;

  return h.button
    .attr("type", "button")
    .class(
      "rounded-pill border px-3 py-1.5 text-small font-semibold tabular-nums transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-50",
      TOUCH_TARGET_CLS,
      syncToneClass(props),
    )
    .disabled(props.syncing || isOffline)
    .on("click", props.onClick)
    .children(syncStatusLabel(props));
};
