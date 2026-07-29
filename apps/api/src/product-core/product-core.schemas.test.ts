import { describe, expect, it } from "vitest";

import {
  createAttributeDefinitionSchema,
  createAttributeRequirementSchema,
  createExternalIdentifierSchema,
  createPartySchema,
  createProductVariantSchema
} from "./product-core.schemas.js";

describe("CW-004B HTTP schemas", () => {
  it("accepts a strict synthetic Party command", () => {
    expect(
      createPartySchema.parse({
        code: "OWNER",
        type: "LEGAL_ENTITY",
        name: "Synthetic owner"
      })
    ).toEqual({
      code: "OWNER",
      type: "LEGAL_ENTITY",
      name: "Synthetic owner"
    });
  });

  it("rejects client-supplied tenant identifiers", () => {
    expect(
      createPartySchema.safeParse({
        code: "OWNER",
        type: "LEGAL_ENTITY",
        name: "Synthetic owner",
        organizationId: "53570d4b-a2b6-4f0c-96f8-4d97056e565b"
      }).success
    ).toBe(false);
  });

  it("requires at least one explicit Variant axis", () => {
    expect(
      createProductVariantSchema.safeParse({
        modelId: "53570d4b-a2b6-4f0c-96f8-4d97056e565b",
        code: "MODEL.DEFAULT",
        name: "Synthetic default",
        axes: []
      }).success
    ).toBe(false);
  });

  it("accepts locked Attribute Definition value types", () => {
    expect(
      createAttributeDefinitionSchema.safeParse({
        key: "core.physical.net_weight",
        name: "Net weight",
        valueType: "MEASUREMENT",
        jsonSchema: {
          type: "object",
          required: ["value", "unit"]
        }
      }).success
    ).toBe(true);
  });

  it("enforces the locked recursive Requirement Condition AST", () => {
    const base = {
      schemaPackVersionId: "53570d4b-a2b6-4f0c-96f8-4d97056e565b",
      attributeDefinitionId: "4ac0dbce-daab-48cc-bc8d-a41cc60ca98d",
      attributeScope: "TENANT",
      level: "CONDITIONAL_REQUIRED"
    } as const;
    expect(
      createAttributeRequirementSchema.safeParse({
        ...base,
        condition: { op: "eq", attribute: "core.synthetic.value" }
      }).success
    ).toBe(false);
    expect(
      createAttributeRequirementSchema.safeParse({
        ...base,
        condition: {
          op: "eq",
          attribute: "core.synthetic.value",
          value: 0
        }
      }).success
    ).toBe(true);
    expect(
      createAttributeRequirementSchema.safeParse({
        ...base,
        condition: {
          op: "exists",
          attribute: "core.synthetic.value",
          value: "forbidden"
        }
      }).success
    ).toBe(false);
    expect(
      createAttributeRequirementSchema.safeParse({
        ...base,
        condition: { op: "in", attribute: "core.synthetic.value" }
      }).success
    ).toBe(false);
    expect(
      createAttributeRequirementSchema.safeParse({
        ...base,
        condition: {
          op: "exists",
          attribute: "core.synthetic.value",
          script: "forbidden()"
        }
      }).success
    ).toBe(false);
  });

  it("normalizes and validates External Identifier input", () => {
    expect(
      createExternalIdentifierSchema.parse({
        namespace: "  GTIN-14  ",
        value: "  01234567890123  ",
        subjectType: "TRADE_ITEM",
        subjectId: "53570d4b-a2b6-4f0c-96f8-4d97056e565b"
      })
    ).toMatchObject({
      namespace: "gtin-14",
      value: "01234567890123"
    });
    expect(
      createExternalIdentifierSchema.safeParse({
        namespace: "invalid namespace!",
        value: "synthetic",
        subjectType: "TRADE_ITEM",
        subjectId: "53570d4b-a2b6-4f0c-96f8-4d97056e565b"
      }).success
    ).toBe(false);
    expect(
      createExternalIdentifierSchema.safeParse({
        namespace: "gtin",
        value: "   ",
        subjectType: "TRADE_ITEM",
        subjectId: "53570d4b-a2b6-4f0c-96f8-4d97056e565b"
      }).success
    ).toBe(false);
  });
});
