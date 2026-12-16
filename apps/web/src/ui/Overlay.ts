import { type Component, View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { AlertDialog, Dialog } from "@effect/ui-kit";
import { Button } from "#/ui/Button.ts";
import type { UiChildren } from "#/ui/tokens.ts";

export type ModalSize = "sm" | "md" | "lg";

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

export const DIALOG_BACKDROP_CLS = "fixed inset-0 bg-surface-popover/45 backdrop-blur-[2px]";
export const DIALOG_VIEWPORT_CLS = "fixed inset-0 grid place-items-center p-4";
export const DIALOG_POPUP_CLS =
  "w-full rounded-lg border border-surface-border bg-surface-card p-6 text-text-primary shadow-xl";

export interface ModalDialogProps<M, C> {
  readonly open?: boolean | undefined;
  readonly onClose: M;
  readonly size?: ModalSize | undefined;
  readonly maxWidthClass?: string | undefined;
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly closeLabel?: string | undefined;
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
                  .class("text-small font-semibold text-text-link hover:underline"),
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
      dialog
        .portal(h.div)
        ?.children(
          dialog.backdrop(h.div.class(DIALOG_BACKDROP_CLS)),
          dialog
            .viewport(h.div.class(DIALOG_VIEWPORT_CLS))
            .children(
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
  readonly submitVariant?: "primary" | "danger" | undefined;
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

  return h.div.class("flex justify-end gap-2", props.marginTopClass ?? "mt-5").children(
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
  readonly open?: boolean | undefined;
  readonly size?: ModalSize | undefined;
  readonly title: string;
  readonly description: string;
  readonly cancelLabel: string;
  readonly confirmLabel: string;
  readonly confirmVariant?: "primary" | "danger" | undefined;
  readonly onCancel: M;
  readonly onConfirm: M;
}

export const ConfirmDialog = <M>(h: Html.H<M>, props: ConfirmDialogProps<M>) =>
  AlertDialog(h, {
    props: { open: props.open ?? true },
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
              h.div.class("flex justify-end gap-2").children(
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

export interface BottomSheetProps<C> {
  readonly className?: string | undefined;
  readonly children: C;
}

export const BottomSheet = <M, R = never>(
  h: Html.H<M>,
  props: BottomSheetProps<UiChildren<M, R>>,
) =>
  h.div
    .class(
      "fixed inset-0 z-40 flex items-end bg-surface-popover/40 lg:hidden",
      props.className ?? "",
    )
    .children(
      h.div
        .class("max-h-[80vh] w-full overflow-y-auto rounded-t-2xl bg-surface-card p-4 pb-8")
        .children(props.children),
    );
