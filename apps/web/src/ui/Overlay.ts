import { type Component, View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { AlertDialog, Dialog } from "@effect/ui-kit";
import { messages } from "#/i18n/index.ts";
import { Button, type ButtonVariant } from "#/ui/Button.ts";
import { FOCUS_RING_CLS, type Size, TOUCH_TARGET_CLS, type UiChildren } from "#/ui/tokens.ts";

export type ModalSize = Size;
/** How the button that completes a dialog can look. */
type ActionVariant = Extract<ButtonVariant, "primary" | "danger">;

const modalWidthClass = (size: ModalSize): string => {
  switch (size) {
    case "sm":
      return "max-w-[400px]";
    case "md":
      return "max-w-[440px]";
    case "lg":
      return "max-w-[540px]";
  }
};

export const DIALOG_BACKDROP_CLS =
  "fixed inset-0 bg-surface-popover/45 backdrop-blur-[2px] frosted-backdrop";
export const DIALOG_VIEWPORT_CLS =
  "fixed inset-0 grid place-items-center py-4 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))]";
/** The popup scrolls itself, so a dialog taller than the window never runs out of reach. */
export const DIALOG_POPUP_CLS =
  "max-h-[calc(100dvh-2rem)] w-full scroll-pb-24 overflow-y-auto overscroll-contain rounded-lg border border-surface-border bg-surface-card p-6 text-text-primary shadow-xl";
/** Stays at the popup's bottom edge, past its padding, so its actions are always on screen. */
const DIALOG_FOOTER_CLS =
  "sticky -bottom-6 z-10 -mx-6 -mb-6 flex justify-end gap-2 border-t border-surface-hairline bg-surface-card px-6 py-4";

/** Asks before a form with something in it is closed. */
export interface DiscardPrompt<M> {
  readonly open: boolean;
  /** What would be lost, such as "expense". */
  /** E.g. messages.discard.expense */
  readonly title: string;
  readonly onKeep: M;
  readonly onDiscard: M;
}

export interface ModalDialogProps<M, C> {
  readonly open?: boolean | undefined;
  readonly onClose: M;
  readonly size?: ModalSize | undefined;
  readonly maxWidthClass?: string | undefined;
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly closeLabel?: string | undefined;
  readonly discard?: DiscardPrompt<M> | undefined;
  readonly children: (dialog: Component.Headless.Parts<typeof Dialog>) => C;
}

const renderDialogHeader = <M>(
  h: Html.H<M>,
  dialog: Component.Headless.Parts<typeof Dialog>,
  title: string | undefined,
  description: string | undefined,
  closeLabel: string | undefined,
) => {
  if (title === undefined && description === undefined) return false;

  const titleMargin = description !== undefined ? "mb-1" : "mb-4";

  const titleNode =
    title !== undefined &&
    (closeLabel !== undefined
      ? h.div
          .class("mb-4 flex items-center justify-between gap-3")
          .children(
            dialog.title(h.h3.class("text-body font-bold text-text-primary")).children(title),
            dialog
              .close(
                h.button
                  .attr("type", "button")
                  .class(
                    "rounded-sm text-small font-semibold text-text-link hover:underline",
                    FOCUS_RING_CLS,
                    TOUCH_TARGET_CLS,
                  ),
              )
              .children(closeLabel),
          )
      : dialog
          .title(h.h3.class("text-body font-bold text-text-primary", titleMargin))
          .children(title));

  const descNode =
    description !== undefined &&
    dialog
      .description(h.p.class("mb-4 text-body text-text-secondary tabular-nums"))
      .children(description);

  return [titleNode, descNode];
};

export const ModalDialog = <M, R = never>(
  h: Html.H<M>,
  props: ModalDialogProps<M, UiChildren<M, R>>,
) =>
  Dialog(h, {
    props: { open: props.open ?? true },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => props.onClose,
      Settled: () => undefined,
    },
    view: (dialog) =>
      dialog.portal(h.div)?.children(
        dialog.backdrop(h.div.class(DIALOG_BACKDROP_CLS)),
        dialog.viewport(h.div.class(DIALOG_VIEWPORT_CLS)).children(
          dialog
            .popup(
              h.div.class(
                DIALOG_POPUP_CLS,
                props.maxWidthClass ?? modalWidthClass(props.size ?? "sm"),
              ),
            )
            .children(
              renderDialogHeader(h, dialog, props.title, props.description, props.closeLabel),
              props.children(dialog),
              // Drawn in the popup, it is nested: it alone hears Escape and outside presses.
              props.discard?.open === true &&
                ConfirmDialog(h, {
                  nested: true,
                  title: props.discard.title,
                  description: messages.discard.warning,
                  cancelLabel: messages.discard.keepEditing,
                  confirmLabel: messages.discard.discard,
                  confirmVariant: "danger",
                  onCancel: props.discard.onKeep,
                  onConfirm: props.discard.onDiscard,
                }),
            ),
        ),
      ) ?? View.text(""),
  });

export interface DialogFooterProps<M> {
  readonly cancelLabel: string;
  readonly onCancel: M;
  readonly submitLabel: string;
  readonly onSubmitClick?: M | undefined;
  readonly submitDisabled?: boolean | undefined;
  readonly submitVariant?: ActionVariant | undefined;
  readonly marginTopClass?: string | undefined;
}

export const DialogFooter = <M>(h: Html.H<M>, props: DialogFooterProps<M>) => {
  const submitVariant = props.submitVariant ?? "primary";
  const submitBtn =
    props.onSubmitClick !== undefined
      ? Button(h, {
          variant: submitVariant,
          type: "button",
          disabled: props.submitDisabled,
          onPress: props.onSubmitClick,
          children: props.submitLabel,
        })
      : Button(h, {
          variant: submitVariant,
          type: "submit",
          disabled: props.submitDisabled,
          children: props.submitLabel,
        });

  return h.div.class(DIALOG_FOOTER_CLS, props.marginTopClass ?? "mt-5").children(
    Button(h, {
      variant: "secondary",
      type: "button",
      onPress: props.onCancel,
      children: props.cancelLabel,
    }),
    submitBtn,
  );
};

export interface ConfirmDialogProps<M> {
  /** Drawn over another dialog, which it also dims. */
  readonly nested?: boolean | undefined;
  readonly open?: boolean | undefined;
  readonly size?: ModalSize | undefined;
  readonly title: string;
  readonly description: string;
  readonly cancelLabel: string;
  readonly confirmLabel: string;
  readonly confirmVariant?: ActionVariant | undefined;
  readonly onCancel: M;
  readonly onConfirm: M;
}

export const ConfirmDialog = <M>(h: Html.H<M>, props: ConfirmDialogProps<M>) =>
  AlertDialog(h, {
    props: { open: props.open ?? true, forceRenderBackdrop: props.nested },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => props.onCancel,
      Settled: () => undefined,
    },
    view: (alertDialog) =>
      alertDialog.portal(h.div)?.children(
        alertDialog.backdrop(h.div.class(DIALOG_BACKDROP_CLS)),
        alertDialog.viewport(h.div.class(DIALOG_VIEWPORT_CLS)).children(
          alertDialog
            .popup(h.div.class(DIALOG_POPUP_CLS, modalWidthClass(props.size ?? "sm")))
            .children(
              alertDialog
                .title(h.h3.class("mb-2 text-body font-bold text-text-primary"))
                .children(props.title),
              alertDialog
                .description(h.p.class("mb-5 text-body text-text-secondary tabular-nums"))
                .children(props.description),
              h.div.class(DIALOG_FOOTER_CLS).children(
                Button(h, {
                  variant: "secondary",
                  element: alertDialog.initialFocus(alertDialog.close(h.button)),
                  children: props.cancelLabel,
                }),
                Button(h, {
                  variant: props.confirmVariant ?? "primary",
                  onPress: props.onConfirm,
                  children: props.confirmLabel,
                }),
              ),
            ),
        ),
      ) ?? View.text(""),
  });

export interface BottomSheetProps<M, C> {
  /** Names the sheet for screen readers; the content shows its own heading. */
  readonly title: string;
  readonly onClose: M;
  readonly children: C;
}

/** A modal dialog that rises from the bottom edge, for phones. */
export const BottomSheet = <M, R = never>(
  h: Html.H<M>,
  props: BottomSheetProps<M, UiChildren<M, R>>,
) =>
  Dialog(h, {
    key: "bottom-sheet",
    props: { open: true },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => props.onClose,
      Settled: () => undefined,
    },
    view: (dialog) =>
      dialog
        .portal(h.div)
        ?.children(
          dialog.backdrop(h.div.class("fixed inset-0 bg-surface-popover/40 frosted-backdrop")),
          dialog
            .viewport(h.div.class("fixed inset-0 flex items-end"))
            .children(
              dialog
                .popup(
                  h.div.class(
                    "max-h-[85dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl border-t border-surface-border bg-surface-card pt-2.5 pr-[max(1rem,env(safe-area-inset-right))] pb-[calc(2rem+env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] text-text-primary",
                  ),
                )
                .children(
                  h.div
                    .attr("aria-hidden", "true")
                    .class("mx-auto mb-1 h-1 w-9 rounded-pill bg-surface-border"),
                  h.div
                    .class("mb-1 flex justify-end")
                    .children(
                      dialog.title(h.h2.class("sr-only")).children(props.title),
                      dialog
                        .close(
                          h.button
                            .attr("type", "button")
                            .class(
                              "min-h-[44px] min-w-[44px] rounded-md px-2 text-small font-semibold text-text-link hover:underline",
                              FOCUS_RING_CLS,
                            ),
                        )
                        .children(messages.actions.close),
                    ),
                  props.children,
                ),
            ),
        ) ?? View.text(""),
  });
