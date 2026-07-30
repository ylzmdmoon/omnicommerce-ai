import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const requestSchemas = [
  "PrepareStorageObjectRequest",
  "CreateDigitalAssetRequest",
  "CreateAssetVersionRequest",
  "CreateAssetSubjectLinkRequest",
  "CreateDocumentRequest",
  "CreateDocumentVersionRequest",
  "CreateImportBatchRequest"
] as const;

const document = load(
  readFileSync(
    fileURLToPath(
      new URL("../../../../docs/specs/openapi-v1.yaml", import.meta.url)
    ),
    "utf8"
  )
) as {
  paths: Record<string, unknown>;
  components: {
    schemas: Record<string, Record<string, unknown>>;
    responses: Record<string, unknown>;
  };
};

describe("CW-004C OpenAPI contract", () => {
  it("parses all strict write request schemas without tenant override", () => {
    for (const name of requestSchemas) {
      const schema = document.components.schemas[name];
      expect(schema).toBeDefined();
      expect(schema?.["additionalProperties"]).toBe(false);
      expect(schema?.["properties"]).not.toHaveProperty("organizationId");
    }
    expect(requestSchemas).toHaveLength(7);
  });

  it("declares the complete 14-endpoint asset and import surface", () => {
    for (const path of [
      "/api/v1/storage-objects/prepare",
      "/api/v1/storage-objects/{id}/finalize",
      "/api/v1/storage-objects/{id}/download-url",
      "/api/v1/digital-assets",
      "/api/v1/digital-assets/{id}/versions",
      "/api/v1/asset-versions/{id}/subject-links",
      "/api/v1/documents",
      "/api/v1/documents/{id}/versions",
      "/api/v1/import-batches",
      "/api/v1/import-batches/{id}",
      "/api/v1/import-batches/{id}/rows",
      "/api/v1/import-batches/{id}/candidates",
      "/api/v1/import-batches/{id}/issues",
      "/api/v1/import-candidates/{id}/promote"
    ]) {
      expect(document.paths).toHaveProperty(path);
    }
  });

  it("documents ETag/no-store and eventual operation responses", () => {
    const created = document.components.responses["AssetCommandCreated"] as {
      headers?: Record<string, unknown>;
    };
    const accepted = document.components.responses[
      "AssetOperationAccepted"
    ] as { headers?: Record<string, unknown> };
    expect(created.headers).toHaveProperty("ETag");
    expect(created.headers).toHaveProperty("Cache-Control");
    expect(accepted.headers).toHaveProperty("ETag");
    expect(accepted.headers).toHaveProperty("Cache-Control");
    const importBatch = document.components.responses["ImportBatchFound"] as {
      headers?: Record<string, unknown>;
    };
    expect(importBatch.headers).toHaveProperty("ETag");
  });

  it("exposes durable import failure fields and finalize safety semantics", () => {
    const batch = document.components.schemas["ImportBatchResponse"] as {
      properties?: {
        data?: {
          required?: string[];
          properties?: Record<string, unknown>;
        };
      };
    };
    expect(batch.properties?.data?.required).toEqual(
      expect.arrayContaining(["failureCode", "failureSummary"])
    );
    expect(batch.properties?.data?.properties).toHaveProperty("failureCode");
    const finalize = document.paths[
      "/api/v1/storage-objects/{id}/finalize"
    ] as { post?: { description?: string } };
    expect(finalize.post?.description).toContain(
      "before object storage access"
    );
    const prepared = document.components.schemas[
      "PrepareStorageObjectResponse"
    ] as {
      properties?: {
        data?: { properties?: Record<string, unknown> };
      };
    };
    expect(prepared.properties?.data?.properties).toHaveProperty(
      "expiresAt"
    );
    expect(prepared.properties?.data?.properties).toHaveProperty(
      "expiresInSeconds"
    );
    const operation = document.components.schemas[
      "AssetOperationResponse"
    ] as {
      properties?: {
        data?: { properties?: Record<string, unknown> };
      };
    };
    expect(operation.properties?.data?.properties).toHaveProperty("etag");
    expect(operation.properties?.data?.properties).toHaveProperty(
      "uploadedAt"
    );
  });
});
