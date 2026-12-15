import type { Html } from "@effect/ui/html";

export interface SyncStatusPillProps<M> {
  readonly pendingCount: number;
  readonly syncing: boolean;
  readonly online?: boolean;
  readonly hasError: boolean;
  readonly onClick: M;
}

/**
 * Shared design-system primitive matching `SyncStatusPill` in `design/DESIGN.md`.
 * Uses semantic `sync.*` tokens to communicate online/offline outbox status honestly.
 */
export const SyncStatusPill = <M>(h: Html.H<M>, props: SyncStatusPillProps<M>) => {
  const isOffline = props.online === false;
  const toneClass = props.hasError
    ? "border-sync-error-border bg-sync-error-bg text-sync-error"
    : isOffline || props.pendingCount > 0
      ? "border-sync-pending-border bg-sync-pending-bg text-sync-pending"
      : "border-sync-synced-border bg-sync-synced-bg text-sync-synced";

  const label = props.syncing
    ? "Syncing…"
    : isOffline
      ? props.pendingCount > 0
        ? `Offline · ${props.pendingCount} unsynced`
        : "Offline"
      : props.pendingCount > 0
        ? `${props.pendingCount} unsynced`
        : "Synced";

  return h.button
    .attr("type", "button")
    .class(
      "rounded-pill border px-3 py-1.5 text-small font-semibold tabular-nums transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-50",
      toneClass,
    )
    .disabled(props.syncing || isOffline)
    .on("click", props.onClick)
    .children(label);
};
