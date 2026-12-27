import { Schema } from "effect";
import { messages } from "#/i18n/index.ts";

/** Why something failed, as the core and the server say it: a `code`, and values for its text. */
export const Problem = Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Number]));
export type Problem = typeof Problem.Type;

const texts: Readonly<Record<string, string | ((values: never) => string)>> = messages.errors;

export const problemText = (problem: Problem): string => {
  const code = String(problem.code);
  const text = Object.hasOwn(texts, code) ? texts[code] : undefined;
  if (text === undefined) return messages.errors.unexpected;
  return typeof text === "string" ? text : text(problem as never);
};
