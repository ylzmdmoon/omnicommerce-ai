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
  paths: Record<string, Record<string, Record<string, unknown>>>;
  components: {
    schemas: Record<string, Record<string, unknown>>;
    responses: Record<string, Record<string, unknown>>;
  };
};

const endpoints = new Map([
  ["/api/v1/ai/task-definitions", "createAITaskDefinition"],
  [
    "/api/v1/ai/task-definitions/{id}/prompt-versions",
    "createAIPromptVersion"
  ],
  ["/api/v1/ai/output-candidates/{id}/submit", "submitAIOutputCandidate"],
  ["/api/v1/ai/output-candidates/{id}/accept", "acceptAIOutputCandidate"],
  ["/api/v1/ai/output-candidates/{id}/reject", "rejectAIOutputCandidate"],
  ["/api/v1/ai/output-candidates/{id}/archive", "archiveAIOutputCandidate"]
]);

describe("CW-004E-A.3 OpenAPI contract", () => {
  it("defines exactly the six authorized AI Command operations", () => {
    const operationIds: string[] = [];
    for (const [path, operationId] of endpoints) {
      const operation = document.paths[path]?.["post"];
      expect(operation).toBeDefined();
      expect(operation?.["operationId"]).toBe(operationId);
      operationIds.push(String(operation?.["operationId"]));
    }
    expect(new Set(operationIds).size).toBe(6);
    expect(document.paths).not.toHaveProperty("/api/v1/ai/runs");
    expect(document.paths).not.toHaveProperty("/api/v1/ai/output-candidates");
  });

  it("uses strict request schemas without Tenant or actor fields", () => {
    for (const name of [
      "CreateAITaskDefinitionRequest",
      "CreateAIPromptVersionRequest"
    ]) {
      const schema = document.components.schemas[name];
      expect(schema?.["additionalProperties"]).toBe(false);
      const properties = schema?.["properties"] as Record<string, unknown>;
      for (const forbidden of ["organizationId", "tenantId", "actorId"]) {
        expect(properties).not.toHaveProperty(forbidden);
      }
    }
    const task = document.components.schemas["CreateAITaskDefinitionRequest"];
    expect(task?.["properties"]).not.toHaveProperty("description");
    expect(task?.["properties"]).not.toHaveProperty("taskType");
    const allowedPurposes = (
      task?.["properties"] as Record<string, Record<string, unknown>>
    )["allowedPurposes"];
    expect(allowedPurposes?.["uniqueItems"]).toBe(true);
  });

  it("keeps Candidate actions server-owned and requires both command headers", () => {
    for (const path of [...endpoints.keys()].slice(2)) {
      const operation = document.paths[path]?.["post"];
      const serialized = JSON.stringify(operation?.["parameters"]);
      expect(serialized).toContain("#/components/parameters/IdempotencyKey");
      expect(serialized).toContain("#/components/parameters/IfMatch");
      expect(JSON.stringify(operation?.["requestBody"])).toContain(
        "#/components/requestBodies/EmptyCommand"
      );
    }
  });

  it("documents version headers and stable authentication/error responses", () => {
    for (const name of ["AICommandCreated", "AICommandOk"]) {
      const response = document.components.responses[name];
      expect(response?.["headers"]).toHaveProperty("ETag");
      expect(response?.["headers"]).toHaveProperty("Cache-Control");
    }
    for (const path of endpoints.keys()) {
      const responses = document.paths[path]?.["post"]?.["responses"] as
        | Record<string, unknown>
        | undefined;
      expect(responses).toHaveProperty("401");
      expect(responses).toHaveProperty("403");
      expect(responses).toHaveProperty("409");
      expect(responses).toHaveProperty("422");
    }
  });
});
