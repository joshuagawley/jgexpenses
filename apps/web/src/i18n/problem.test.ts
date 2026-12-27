import { readFile } from "node:fs/promises";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { messages } from "#/i18n/index.ts";
import { problemText } from "#/i18n/problem.ts";

const ApiDocs = Schema.fromJsonString(
  Schema.Struct({
    components: Schema.Struct({
      schemas: Schema.Struct({
        Problem: Schema.Struct({
          oneOf: Schema.Array(
            Schema.Struct({
              properties: Schema.Record(
                Schema.String,
                Schema.Struct({
                  type: Schema.String,
                  enum: Schema.optional(Schema.Array(Schema.String)),
                }),
              ),
            }),
          ),
        }),
      }),
    }),
  }),
);

const docs = Schema.decodeUnknownSync(ApiDocs)(
  await readFile(new URL("../../openapi.json", import.meta.url), "utf8"),
);

/** Every problem the core and server know, with a recognisable value in each field. */
const problems = docs.components.schemas.Problem.oneOf.map(({ properties }) => {
  const values = Object.entries(properties).filter(([name]) => name !== "code");
  return {
    code: properties.code?.enum?.[0] ?? "",
    values: Object.fromEntries(
      values.map(([name, { type }], i) => [name, type === "integer" ? 40 + i : `<${name}>`]),
    ),
  };
});

describe("problemText", () => {
  it.each(problems)("words $code with its values", ({ code, values }) => {
    expect(Object.keys(messages.errors)).toContain(code);
    const text = problemText({ code, ...values });
    for (const value of Object.values(values)) expect(text).toContain(String(value));
    expect(text).not.toContain("undefined");
  });

  it("falls back for a code from a newer server", () => {
    expect(problemText({ code: "fromTheFuture" })).toBe(messages.errors.unexpected);
    expect(problemText({ code: "toString" })).toBe(messages.errors.unexpected);
  });
});
