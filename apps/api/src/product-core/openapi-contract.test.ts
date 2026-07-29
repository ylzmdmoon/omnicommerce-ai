import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const requestSchemas = [
  "CreateFacilityRequest",
  "CreateBrandRequest",
  "CreateProductFamilyRequest",
  "CreateProductDesignRequest",
  "CreateProductDesignRevisionRequest",
  "CreateProductModelRequest",
  "CreateProductVariantRequest",
  "CreateTradeItemRequest",
  "CreateExternalIdentifierRequest",
  "CreateAttributeDefinitionRequest",
  "CreateSchemaPackRequest",
  "CreateSchemaPackVersionRequest",
  "CreateAttributeRequirementRequest"
] as const;

const endpointSchemas = {
  "/api/v1/facilities": "CreateFacilityRequest",
  "/api/v1/brands": "CreateBrandRequest",
  "/api/v1/product-families": "CreateProductFamilyRequest",
  "/api/v1/product-designs": "CreateProductDesignRequest",
  "/api/v1/product-design-revisions": "CreateProductDesignRevisionRequest",
  "/api/v1/product-models": "CreateProductModelRequest",
  "/api/v1/product-variants": "CreateProductVariantRequest",
  "/api/v1/trade-items": "CreateTradeItemRequest",
  "/api/v1/external-identifiers": "CreateExternalIdentifierRequest",
  "/api/v1/attribute-definitions": "CreateAttributeDefinitionRequest",
  "/api/v1/schema-packs": "CreateSchemaPackRequest",
  "/api/v1/schema-pack-versions": "CreateSchemaPackVersionRequest",
  "/api/v1/attribute-requirements": "CreateAttributeRequirementRequest"
} as const;

const schemaShape = z
  .object({
    additionalProperties: z.literal(false),
    required: z.array(z.string()).min(1),
    properties: z.record(z.string(), z.unknown())
  })
  .passthrough();

const openApiShape = z
  .object({
    paths: z.record(z.string(), z.unknown()),
    components: z.object({
      schemas: z.record(z.string(), z.unknown()),
      responses: z.record(z.string(), z.unknown())
    })
  })
  .passthrough();

const openApiPath = fileURLToPath(
  new URL("../../../../docs/specs/openapi-v1.yaml", import.meta.url)
);
const document = openApiShape.parse(load(readFileSync(openApiPath, "utf8")));

function objectValue(
  value: unknown,
  key: string
): Record<string, unknown> {
  const result = z.record(z.string(), z.unknown()).parse(value);
  return z.record(z.string(), z.unknown()).parse(result[key]);
}

describe("CW-004B OpenAPI request contracts", () => {
  it("parses all 13 strict Product Core request schemas", () => {
    for (const name of requestSchemas) {
      const schema = schemaShape.parse(document.components.schemas[name]);
      expect(schema.properties).not.toHaveProperty("organizationId");
    }
    expect(requestSchemas).toHaveLength(13);
    expect(document.components).not.toHaveProperty(
      "requestBodies.ProductCoreWrite"
    );
  });

  it("binds each Product Core endpoint to its strict request schema", () => {
    for (const [path, schemaName] of Object.entries(endpointSchemas)) {
      const operation = objectValue(document.paths[path], "post");
      const requestBody = objectValue(operation, "requestBody");
      const content = objectValue(requestBody, "content");
      const mediaType = objectValue(content, "application/json");
      const schema = objectValue(mediaType, "schema");
      expect(schema["$ref"]).toBe(
        `#/components/schemas/${schemaName}`
      );
    }
  });

  it("documents ETag and no-store for created and changed resources", () => {
    for (const responseName of [
      "ProductCoreCreated",
      "ProductCoreChanged"
    ]) {
      const response = objectValue(
        document.components.responses,
        responseName
      );
      const headers = objectValue(response, "headers");
      expect(headers).toHaveProperty("ETag");
      expect(headers).toHaveProperty("Cache-Control");
    }
  });
});
