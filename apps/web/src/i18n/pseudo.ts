import type { Messages } from "#/i18n/en.ts";

const PLAIN = "aceinouyAEINOUY";
const ACCENTED = "áçéíñóúýÁÉÍÑÓÚÝ";

const accent = (text: string): string =>
  text.replace(/[a-z]/gi, (letter) => ACCENTED[PLAIN.indexOf(letter)] ?? letter);

const valuesIn = (args: readonly unknown[]): readonly string[] =>
  args
    .flatMap((arg) => (typeof arg === "object" && arg !== null ? Object.values(arg) : [arg]))
    .map(String)
    .filter((value) => value !== "");

/** Accents and lengthens `text`, apart from `kept` values and names in braces. */
const disguise = (text: string, kept: readonly string[]): string => {
  const literals = kept.map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = text.split(new RegExp(`(${[...literals, "\\{\\w+\\}"].join("|")})`));
  // Many languages need a third more room than English.
  const padding = "~".repeat(Math.ceil(text.length / 3));
  return `[${parts.map((part, i) => (i % 2 === 1 ? part : accent(part))).join("")}${padding}]`;
};

const translate = (value: unknown): unknown => {
  if (typeof value === "string") return disguise(value, []);
  if (typeof value === "function") {
    return (...args: readonly unknown[]) => disguise(String(value(...args)), valuesIn(args));
  }
  return Object.fromEntries(
    Object.entries(value as object).map(([key, child]) => [key, translate(child)]),
  );
};

/**
 * A made-up language for finding text that is not in the language file, which stays plain, and
 * layouts that longer words break. Add `?pseudo` to the address in development.
 */
export const pseudo = (messages: Messages): Messages => translate(messages) as Messages;
