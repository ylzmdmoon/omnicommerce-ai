import { describe, expect, it } from "vitest";

import { validatesLocalJsonSchema } from "./ai-json-schema.js";

describe("CW-004E-A.4 local JSON Schema validation", () => {
  it("validates deterministic local Draft-07 object schemas", () => {
    const schema = {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "string" } }
    };
    expect(validatesLocalJsonSchema(schema, { id: "synthetic" })).toBe(true);
    expect(validatesLocalJsonSchema(schema, { id: 1 })).toBe(false);
  });

  it("rejects every non-local reference without loading a network schema", () => {
    expect(
      validatesLocalJsonSchema(
        { $ref: "https://example.invalid/schema.json" },
        {}
      )
    ).toBe(false);
  });

  it("returns false for malformed schemas without leaking input content", () => {
    expect(validatesLocalJsonSchema({ type: "unknown" }, { secret: true })).toBe(
      false
    );
  });
});
