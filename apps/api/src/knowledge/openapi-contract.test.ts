import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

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
    requestBodies: Record<string, unknown>;
  };
};

const requestSchemas = [
  "CreateFactRequest",
  "CreateFactRevisionRequest",
  "CreateEvidenceRequest",
  "CreateEvidenceRevisionRequest",
  "CreateEvidenceDocumentLinkRequest",
  "CreateFactEvidenceLinkRequest",
  "CreateStewardshipAssignmentRequest",
  "CreateReviewDecisionRequest",
  "ResolveFactConflictRequest",
  "VerifyRevisionRequest",
  "ResolveDataQualityIssueRequest"
] as const;

describe("CW-004D OpenAPI contract", () => {
  it("parses strict knowledge and governance request schemas", () => {
    for (const name of requestSchemas) {
      const schema = document.components.schemas[name];
      expect(schema).toBeDefined();
      if (schema === undefined) {
        throw new Error(`Missing OpenAPI schema ${name}`);
      }
      if ("$ref" in schema) {
        expect(schema["$ref"]).toBe(
          "#/components/schemas/FactRevisionFields"
        );
      } else {
        expect(schema["additionalProperties"]).toBe(false);
        expect(schema["properties"]).not.toHaveProperty("organizationId");
      }
    }
    expect(document.components.requestBodies["EmptyCommand"]).toBeDefined();
  });

  it("defines all twelve strict typed-value alternatives", () => {
    const typed = document.components.schemas["FactTypedValue"] as {
      oneOf?: Array<{
        additionalProperties?: boolean;
        properties?: { valueType?: { const?: string } };
      }>;
    };
    expect(typed.oneOf).toHaveLength(12);
    expect(typed.oneOf?.every((item) => item.additionalProperties === false))
      .toBe(true);
    expect(
      typed.oneOf?.map((item) => item.properties?.valueType?.const)
    ).toEqual([
      "TEXT",
      "INTEGER",
      "DECIMAL",
      "BOOLEAN",
      "DATE",
      "DURATION",
      "ENUM",
      "MEASUREMENT",
      "RANGE",
      "LIST",
      "STRUCTURED_JSON",
      "REFERENCE"
    ]);
  });

  it("declares only the CW-004D endpoint surface", () => {
    for (const path of [
      "/api/v1/facts",
      "/api/v1/facts/{id}",
      "/api/v1/facts/{id}/revisions",
      "/api/v1/fact-revisions/{id}/submit",
      "/api/v1/facts/{id}/verify",
      "/api/v1/facts/{id}/resolve-conflict",
      "/api/v1/evidence",
      "/api/v1/evidence/{id}",
      "/api/v1/evidence/{id}/revisions",
      "/api/v1/evidence-revisions/{id}/document-links",
      "/api/v1/evidence-revisions/{id}/submit",
      "/api/v1/evidence-revisions/{id}/verify",
      "/api/v1/evidence-revisions/{id}/expire",
      "/api/v1/fact-revisions/{id}/evidence-links",
      "/api/v1/stewardship-assignments",
      "/api/v1/stewardship-assignments/{id}/revoke",
      "/api/v1/review-tasks",
      "/api/v1/review-tasks/{id}",
      "/api/v1/review-tasks/{id}/decisions",
      "/api/v1/data-quality-issues",
      "/api/v1/data-quality-issues/{id}/acknowledge",
      "/api/v1/data-quality-issues/{id}/resolve"
    ]) {
      expect(document.paths).toHaveProperty(path);
    }
    expect(document.paths).not.toHaveProperty("/api/v1/market-opportunities");
    expect(document.paths).not.toHaveProperty("/api/v1/ai-runs");
  });

  it("documents strong ETag and no-store command responses", () => {
    for (const name of ["KnowledgeCommandCreated", "KnowledgeCommandOk"]) {
      const response = document.components.responses[name] as {
        headers?: Record<string, unknown>;
      };
      expect(response.headers).toHaveProperty("ETag");
      expect(response.headers).toHaveProperty("Cache-Control");
    }
  });
});
