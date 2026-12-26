import type { HtmlTagDescriptor, Plugin } from "vite";

const CORE = /jgexpenses_core_wasm_bg-[^/]*\.wasm$/;
const LATIN_FONT = /geist-latin-wght-normal-[^/]*\.woff2$/;

const builtUrl = (fileNames: readonly string[], pattern: RegExp): string => {
  const file = fileNames.find((name) => pattern.test(name));
  if (file === undefined) throw new Error(`No built file matches ${pattern} to preload`);
  return `/${file}`;
};

/**
 * Starts loading what every first screen needs, which the browser would otherwise find only
 * after running the main script.
 */
export const startupPreloadTags = (fileNames: readonly string[]): HtmlTagDescriptor[] => [
  {
    tag: "script",
    // Not a preload link: Safari does not share those with `fetch`, and downloads the core twice.
    // `loadLedgerCore` handles a failure, so it is not reported here as unhandled.
    children: `(globalThis.ledgerCoreResponse = fetch(${JSON.stringify(builtUrl(fileNames, CORE))})).catch(() => {});`,
    // Before the stylesheet, which scripts after it wait for.
    injectTo: "head-prepend",
  },
  {
    tag: "link",
    attrs: {
      rel: "preload",
      href: builtUrl(fileNames, LATIN_FONT),
      as: "font",
      type: "font/woff2",
      crossorigin: "",
    },
    injectTo: "head",
  },
];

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
