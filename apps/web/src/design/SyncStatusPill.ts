import type { Html } from "@effect/ui/html";

export interface SyncStatusPillProps<M> {
  readonly pendingCount: number;
  readonly syncing: boolean;
  readonly hasError: boolean;
  readonly onClick: M;
}

/**
 * Shared design-system primitive matching `SyncStatusPill` in `design/DESIGN.md`.
 * Uses semantic `sync.*` tokens to communicate online/offline outbox status honestly.
 */
export const SyncStatusPill = <M>(h: Html.H<M>, props: SyncStatusPillProps<M>) => {
  const bgClass = props.hasError
    ? "bg-sync-error"
    : props.pendingCount > 0
      ? "bg-sync-pending"
      : "bg-sync-synced";

  const label = props.syncing
    ? "Syncing…"
    : props.pendingCount > 0
      ? `Sync (${props.pendingCount} offline)`
      : "Synced";

  return h.button
    .attr("type", "button")
    .class(
      "rounded-md px-4 py-2 text-sm font-medium text-text-primary transition-opacity hover:opacity-90 disabled:opacity-50",
      bgClass,
    )
    .disabled(props.syncing)
    .on("click", props.onClick)
    .children(label);
};
