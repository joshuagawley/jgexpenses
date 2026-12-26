import type { HtmlTagDescriptor, Plugin } from "vite";

/** Files every first screen needs that the browser would otherwise find only after running the script. */
const STARTUP_FILES = [
  {
    pattern: /jgexpenses_core_wasm_bg-[^/]*\.wasm$/,
    attrs: { as: "fetch", type: "application/wasm" },
  },
  { pattern: /geist-latin-wght-normal-[^/]*\.woff2$/, attrs: { as: "font", type: "font/woff2" } },
] as const;

export const startupPreloadTags = (fileNames: readonly string[]): HtmlTagDescriptor[] =>
  STARTUP_FILES.map(({ pattern, attrs }) => {
    const file = fileNames.find((name) => pattern.test(name));
    if (file === undefined) throw new Error(`No built file matches ${pattern} to preload`);
    return {
      tag: "link",
      // `crossorigin` has to match how the page asks for the file, or it is downloaded twice.
      attrs: { rel: "preload", href: `/${file}`, ...attrs, crossorigin: "" },
      injectTo: "head",
    };
  });

export const startupPreloadPlugin = (): Plugin => ({
  name: "jgexpenses-startup-preload",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (_html, { bundle }) =>
      bundle === undefined || process.env.STORYBOOK === "true"
        ? []
        : startupPreloadTags(Object.keys(bundle)),
  },
});
