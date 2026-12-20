import type { Component, View } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";
import { Heading, Stack, Text, type UiChildren, type UiNode } from "#/ui/index.ts";

const HOST_TAG = "effect-ui-story-host";

let mountCounter = 0;
const nextKey = (): string => `story-${++mountCounter}`;

class EffectUiStoryHost extends HTMLElement {
  private mountFn: (() => () => void) | undefined;
  private disposeFn: (() => void) | undefined;
  private anchorPreventionAttached = false;
  preventAnchorNavigation = false;

  setMount(mountFn: () => () => void) {
    this.mountFn = mountFn;
  }

  connectedCallback() {
    if (this.preventAnchorNavigation && !this.anchorPreventionAttached) {
      this.anchorPreventionAttached = true;
      this.addEventListener("click", (event) => {
        const target = event.target;
        if (target instanceof Element && target.closest("a") !== null) {
          event.preventDefault();
        }
      });
    }
    if (this.disposeFn === undefined && this.mountFn !== undefined) {
      this.disposeFn = this.mountFn();
    }
  }

  disconnectedCallback() {
    queueMicrotask(() => {
      if (!this.isConnected && this.disposeFn !== undefined) {
        const dispose = this.disposeFn;
        this.disposeFn = undefined;
        dispose();
      }
    });
  }
}

if (typeof customElements !== "undefined" && !customElements.get(HOST_TAG)) {
  customElements.define(HOST_TAG, EffectUiStoryHost);
}

export interface MountStoryOptions<Events = unknown> {
  readonly onEmit?: ((event: Events) => void) | undefined;
  readonly preventAnchorNavigation?: boolean | undefined;
  readonly className?: string | undefined;
}

/**
 * Mounts an `@effect/ui` Html component inside a light-DOM custom element
 * that cleanly closes its Effect scope when Storybook unmounts the story.
 */
export const mountComponentStory = <
  Name extends string,
  Props,
  Model,
  Msg,
  Events,
  V extends View.Elements,
>(
  component: Component.Members<Name, Props, Model, Msg, Events, never, V, unknown> &
    BrowserHost.HtmlRoot<V>,
  props: Component.PropsInput<Props, never, never>,
  options?: MountStoryOptions<Events>,
): HTMLElement => {
  const host = document.createElement(HOST_TAG) as EffectUiStoryHost;
  host.style.display = "block";
  if (options?.className !== undefined) {
    host.className = options.className;
  }
  if (options?.preventAnchorNavigation) {
    host.preventAnchorNavigation = true;
  }

  host.setMount(() => {
    const scope = Scope.makeUnsafe();
    const mountOptions: BrowserHost.MountOptions<V, never, Events> = {
      head: false,
      key: nextKey(),
      ...(options?.onEmit !== undefined ? { onEmit: options.onEmit } : {}),
    };
    Effect.runFork(
      BrowserHost.mountEffect(component, props, host, mountOptions).pipe(Scope.provide(scope)),
    );
    return () => {
      Effect.runFork(Scope.close(scope, Exit.void));
    };
  });

  return host;
};

/**
 * Mounts a stateless `@effect/ui` view function inside a minimal wrapper component.
 */
export const mountViewStory = (
  view: (h: Html.H<never>) => UiChildren<never>,
  options?: Omit<MountStoryOptions<never>, "onEmit">,
): HTMLElement => {
  const Wrapper = Html.component({
    name: "StoryViewWrapper",
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) => h.div.class("contents").children(view(h)),
  });

  return mountComponentStory(Wrapper, {}, options);
};

export const storySection = <M, R = never>(
  h: Html.H<M>,
  title: string,
  content: UiChildren<M, R>,
  subtitle?: string,
) =>
  Stack(h, {
    as: "section",
    gap: "sm",
    children: [
      h.div.children(
        Heading(h, { level: 2, variant: "body", weight: "semibold", children: title }),
        subtitle !== undefined &&
          Text(h, { as: "p", variant: "small", tone: "secondary", children: subtitle }),
      ),
      h.div.class("contents").children(content),
    ],
  });

export const storyGrid = <M, R = never>(
  h: Html.H<M>,
  items: ReadonlyArray<UiNode<M, R>>,
  colsClass = "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
) => h.div.class("grid gap-4", colsClass).children(...items);
