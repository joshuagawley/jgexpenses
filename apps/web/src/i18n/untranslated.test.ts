import { describe, expect, it } from "vitest";

const sources = import.meta.glob<string>(
  ["../**/*.ts", "!../**/*.test.ts", "!../i18n/**", "!../stories/**", "!../wasm/**", "!../pwa/**"],
  { query: "?raw", import: "default", eager: true },
);

/** The app's name, and examples that are the same in every language. */
const SAME_EVERYWHERE = /^(JGExpenses|\S+@example\.com|(GBP|EUR|USD) \(.\)|×)$/;

/** Places whose text the user sees, whatever it says. */
const SHOWN =
  /(?:\b(?:children|title|message|description|placeholder|error|(?:\w*[lL])abel):\s*|\.children\(\s*|"(?:aria-label|alt|placeholder|title)"(?:,|:)\s*)(?:"([^"\n]*)"|`([^`]*)`)/g;

/** Anything else that reads like a sentence. */
const SENTENCE = /"([A-Z][a-z’']* [a-z][^"\n]*)"|`([A-Z][a-z’']* [a-z][^`]*)`/g;

/** Field names and style classes, which share some property names with text. */
const IDENTIFIERS = /^[a-z][\w-]*( [a-z][\w-]*)*$/;

/** Failures described for logs and developers. */
const FOR_LOGS = /(?:Error|localError|logWarning)\(\s*$/;

const untranslated = (source: string): readonly string[] => {
  const code = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
  const found = [SHOWN, SENTENCE].flatMap((pattern) =>
    [...code.matchAll(pattern)]
      .filter((match) => !FOR_LOGS.test(code.slice(0, match.index)))
      .map((match) => match[1] ?? match[2] ?? "")
      .filter((text) => /\p{L}{2}/u.test(text.replace(/\$\{[^}]*\}/g, "")))
      .filter((text) => !SAME_EVERYWHERE.test(text) && !IDENTIFIERS.test(text)),
  );
  return [...new Set(found)];
};

describe("untranslated text", () => {
  it("is found where the user would see it", () => {
    expect(untranslated('Button(h, { children: "Save" })')).toEqual(["Save"]);
    expect(untranslated("h.p.children(`Hello there`)")).toEqual(["Hello there"]);
    expect(untranslated('return "Enter an amount.";')).toEqual(["Enter an amount."]);
    expect(untranslated('new Error("Missing the page")')).toEqual([]);
  });

  it("is nowhere in the app", () => {
    const found = Object.entries(sources).flatMap(([file, source]) =>
      untranslated(source).map((text) => `${file}: ${text}`),
    );
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    expect(found).toEqual([]);
  });
});
