// Measures the colour pairs the clients draw against WCAG 2.1 AA, in both themes, and the colours for
// increased contrast against AAA.
import { readFileSync } from "node:fs";

const TEXT = 4.5;
const CONTROL = 3;
const MORE = 7;

const read = (name) => JSON.parse(readFileSync(new URL(`tokens/${name}.tokens.json`, import.meta.url), "utf8"));
const at = (tree, path) => path.split(".").reduce((node, key) => node?.[key], tree);

const base = read("base");
const light = read("semantic");
const { dark } = read("dark");
const { contrast: more } = read("contrast");

const hexOf = (theme, path) => {
  const value = at(theme, path)?.$value;
  if (value === undefined) throw new Error(`No colour token ${path}`);
  return value.startsWith("{") ? hexOf(base, value.slice(1, -1)) : value;
};

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const channel = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (one, other) => {
  const [lighter, darker] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
};

const SURFACES = ["surface.canvas", "surface.card", "surface.subtle"];
const TINTED_BGS = ["sync.syncedBg", "sync.pendingBg", "sync.errorBg", "bank.privateBg"];

/** What is drawn, on what, and the least contrast it needs. */
const PAIRS = [
  [
    ["text.primary", "text.secondary", "text.tertiary", "text.link"],
    SURFACES,
    TEXT,
  ],
  [["text.secondary"], TINTED_BGS, TEXT],
  [["money.credit", "money.debt", "money.neutral", "sync.pending", "sync.error"], SURFACES, TEXT],
  [["text.primary", "text.placeholder"], ["surface.input"], TEXT],
  [["text.primary"], ["action.secondaryBg"], TEXT],
  [["text.inverse"], ["action.primary", "action.primaryHover"], TEXT],
  [["sync.synced"], ["sync.syncedBg"], TEXT],
  [["sync.pending"], ["sync.pendingBg"], TEXT],
  [["sync.error"], ["sync.errorBg"], TEXT],
  [["bank.privateAccent"], ["bank.privateBg"], TEXT],
  [["surface.inputBorder"], ["surface.input", ...SURFACES], CONTROL],
  [["focus.ring"], SURFACES, CONTROL],
];

/** The popover is dark in both themes, so its content uses the dark theme's colours. */
const ON_POPOVER = ["text.primary", "text.secondary", "text.link", "money.credit", "money.debt"];

const measure = (foreground, background, needed, name) => ({
  name,
  needed,
  ratio: contrast(foreground, background),
});

const results = Object.entries({ light, dark }).flatMap(([themeName, theme]) => [
  ...PAIRS.flatMap(([foregrounds, backgrounds, needed]) =>
    foregrounds.flatMap((fg) =>
      backgrounds.map((bg) =>
        measure(hexOf(theme, fg), hexOf(theme, bg), needed, `${themeName}: ${fg} on ${bg}`),
      ),
    ),
  ),
  ...ON_POPOVER.map((fg) =>
    measure(
      hexOf(dark, fg),
      hexOf(theme, "surface.popover"),
      TEXT,
      `${themeName}: dark ${fg} on surface.popover`,
    ),
  ),
  ...["text.secondary", "text.link", "money.credit", "money.debt", "sync.pending", "sync.error"].flatMap((fg) =>
    SURFACES.map((bg) =>
      measure(
        hexOf(more[themeName], fg),
        hexOf(theme, bg),
        MORE,
        `${themeName}, increased contrast: ${fg} on ${bg}`,
      ),
    ),
  ),
  ...TINTED_BGS.map((bg) =>
    measure(
      hexOf(more[themeName], "text.secondary"),
      hexOf(theme, bg),
      MORE,
      `${themeName}, increased contrast: text.secondary on ${bg}`,
    ),
  ),
  ...["surface.canvas", "surface.card"].map((bg) =>
    measure(
      hexOf(more[themeName], "surface.border"),
      hexOf(theme, bg),
      MORE,
      `${themeName}, increased contrast: surface.border on ${bg}`,
    ),
  ),
  ...["surface.input", ...SURFACES].map((bg) =>
    measure(
      hexOf(more[themeName], "surface.inputBorder"),
      hexOf(theme, bg),
      MORE,
      `${themeName}, increased contrast: surface.inputBorder on ${bg}`,
    ),
  ),
  ...["action.secondaryBg", ...SURFACES].map((bg) =>
    measure(
      hexOf(more[themeName], "action.secondaryBorder"),
      hexOf(theme, bg),
      MORE,
      `${themeName}, increased contrast: action.secondaryBorder on ${bg}`,
    ),
  ),
  ...[
    ["sync.synced", "sync.syncedBg"],
    ["sync.pending", "sync.pendingBg"],
    ["sync.error", "sync.errorBg"],
    ["bank.privateAccent", "bank.privateBg"],
  ].map(([fg, bg]) =>
    measure(
      hexOf(more[themeName], fg),
      hexOf(theme, bg),
      MORE,
      `${themeName}, increased contrast: ${fg} on ${bg}`,
    ),
  ),
  measure(
    hexOf(theme, "text.inverse"),
    hexOf(more[themeName], "action.primary"),
    MORE,
    `${themeName}, increased contrast: text.inverse on action.primary`,
  ),
]);

const failures = results.filter(({ ratio, needed }) => ratio < needed);
for (const { name, ratio, needed } of failures) {
  console.error(`${name} is ${ratio.toFixed(2)}:1, and needs ${needed}:1`);
}
if (failures.length > 0) process.exit(1);

const lowest = results.reduce((a, b) => (b.ratio / b.needed < a.ratio / a.needed ? b : a));
console.log(`${results.length} colour pairs pass. Closest: ${lowest.name}, ${lowest.ratio.toFixed(2)}:1`);
