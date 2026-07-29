import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  createAttributeRequirement,
  createExternalIdentifier,
  createParty,
  createProductVariant,
  ProductCoreValidationError
} from "./product-core.js";

const prisma = {} as PrismaClient;
const tenant: TenantContext = {
  organizationId: randomUUID(),
  actorId: null,
  correlationId: randomUUID()
};

describe("CW-004B Product Core validation", () => {
  it("rejects codes outside the locked normalized grammar", () => {
    expect(() =>
      createParty(prisma, tenant, randomUUID(), {
        code: "contains whitespace",
        type: "LEGAL_ENTITY",
        name: "Synthetic party"
      })
    ).toThrow(ProductCoreValidationError);
  });

  it("rejects duplicate variant axes before database access", async () => {
    const definitionId = randomUUID();
    await expect(
      createProductVariant(prisma, tenant, randomUUID(), {
        modelId: randomUUID(),
        code: "VARIANT",
        name: "Synthetic variant",
        axes: [
          {
            attributeDefinitionId: definitionId,
            attributeScope: "TENANT",
            value: "red"
          },
          {
            attributeDefinitionId: definitionId,
            attributeScope: "TENANT",
            value: "blue"
          }
        ]
      })
    ).rejects.toBeInstanceOf(ProductCoreValidationError);
  });

  it("requires a restricted AST for conditional requirements", () => {
    expect(() =>
      createAttributeRequirement(prisma, tenant, randomUUID(), {
        schemaPackVersionId: randomUUID(),
        attributeDefinitionId: randomUUID(),
        attributeScope: "TENANT",
        level: "CONDITIONAL_REQUIRED"
      })
    ).toThrow(ProductCoreValidationError);
  });

  it("rejects over-deep condition trees", () => {
    let condition: {
      op: "exists" | "not";
      attribute?: string;
      arg?: unknown;
    } = {
      op: "exists",
      attribute: "core.synthetic.value"
    };
    for (let index = 0; index < 10; index += 1) {
      condition = { op: "not", arg: condition };
    }
    expect(() =>
      createAttributeRequirement(prisma, tenant, randomUUID(), {
        schemaPackVersionId: randomUUID(),
        attributeDefinitionId: randomUUID(),
        attributeScope: "TENANT",
        level: "CONDITIONAL_REQUIRED",
        condition: condition as never
      })
    ).toThrow(ProductCoreValidationError);
  });

  it("rejects arbitrary condition fields and executable expressions", () => {
    expect(() =>
      createAttributeRequirement(prisma, tenant, randomUUID(), {
        schemaPackVersionId: randomUUID(),
        attributeDefinitionId: randomUUID(),
        attributeScope: "TENANT",
        level: "CONDITIONAL_REQUIRED",
        condition: {
          op: "exists",
          attribute: "core.synthetic.value",
          script: "fetch('https://example.invalid')"
        } as never
      })
    ).toThrow(ProductCoreValidationError);
  });

  it("requires comparison values and set values in condition ASTs", () => {
    expect(() =>
      createAttributeRequirement(prisma, tenant, randomUUID(), {
        schemaPackVersionId: randomUUID(),
        attributeDefinitionId: randomUUID(),
        attributeScope: "TENANT",
        level: "CONDITIONAL_REQUIRED",
        condition: {
          op: "eq",
          attribute: "core.synthetic.value"
        } as never
      })
    ).toThrow(ProductCoreValidationError);
    expect(() =>
      createAttributeRequirement(prisma, tenant, randomUUID(), {
        schemaPackVersionId: randomUUID(),
        attributeDefinitionId: randomUUID(),
        attributeScope: "TENANT",
        level: "CONDITIONAL_REQUIRED",
        condition: {
          op: "in",
          attribute: "core.synthetic.value"
        } as never
      })
    ).toThrow(ProductCoreValidationError);
  });

  it("rejects invalid External Identifier namespaces and blank values before database access", () => {
    expect(() =>
      createExternalIdentifier(prisma, tenant, randomUUID(), {
        namespace: "not valid!",
        value: "synthetic",
        subjectType: "TRADE_ITEM",
        subjectId: randomUUID()
      })
    ).toThrow(ProductCoreValidationError);
    expect(() =>
      createExternalIdentifier(prisma, tenant, randomUUID(), {
        namespace: "gtin",
        value: "   ",
        subjectType: "TRADE_ITEM",
        subjectId: randomUUID()
      })
    ).toThrow(ProductCoreValidationError);
  });
});
