export interface ServiceWorkerRegistrationLike {
  update(): Promise<unknown>;
}

export interface ServiceWorkerContainerLike {
  register(
    scriptURL: string,
    options?: { readonly scope?: string; readonly updateViaCache?: ServiceWorkerUpdateViaCache },
  ): Promise<ServiceWorkerRegistrationLike>;
}

export interface VisibilityDocumentLike {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: "visibilitychange", listener: () => void): void;
}

export interface OnlineNavigatorLike {
  readonly onLine: boolean;
}

export interface RegisterServiceWorkerOptions {
  readonly enabled?: boolean;
  readonly serviceWorker?: ServiceWorkerContainerLike | undefined;
  readonly doc?: VisibilityDocumentLike | undefined;
  readonly nav?: OnlineNavigatorLike | undefined;
}

export const registerServiceWorker = async (
  opts: RegisterServiceWorkerOptions = {},
): Promise<ServiceWorkerRegistrationLike | null> => {
  const enabled = opts.enabled ?? import.meta.env.PROD;
  const serviceWorker =
    opts.serviceWorker ??
    (typeof globalThis.navigator !== "undefined" ? globalThis.navigator.serviceWorker : undefined);
  const doc =
    opts.doc ?? (typeof globalThis.document !== "undefined" ? globalThis.document : undefined);
  const nav =
    opts.nav ?? (typeof globalThis.navigator !== "undefined" ? globalThis.navigator : undefined);

  if (!enabled || !serviceWorker) {
    return null;
  }

  try {
    const registration = await serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
    if (doc) {
      doc.addEventListener("visibilitychange", () => {
        if (doc.visibilityState === "visible" && nav?.onLine !== false) {
          void registration.update().catch(() => undefined);
        }
      });
    }
    return registration;
  } catch {
    return null;
  }
};
