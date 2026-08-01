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

const syntheticEndpoints = new Map([
  ["/api/v1/ai/task-definitions/{id}/activate", "activateAITaskDefinition"],
  [
    "/api/v1/ai/task-definitions/{taskId}/prompt-versions/{promptId}/approve",
    "approveAIPromptVersion"
  ],
  [
    "/api/v1/ai/task-definitions/{id}/synthetic-runs",
    "executeSyntheticAIRun"
  ]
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

  it("defines the three A.4 operations with unique operationIds and headers", () => {
    const operationIds = new Set<string>();
    for (const operationId of [...endpoints.values(), ...syntheticEndpoints.values()]) {
      operationIds.add(operationId);
    }
    expect(operationIds.size).toBe(9);
    for (const [path, operationId] of syntheticEndpoints) {
      const operation = document.paths[path]?.["post"];
      expect(operation?.["operationId"]).toBe(operationId);
      const parameters = JSON.stringify(operation?.["parameters"]);
      expect(parameters).toContain("#/components/parameters/IdempotencyKey");
      const responses = operation?.["responses"] as Record<string, unknown>;
      expect(responses).toHaveProperty("401");
      expect(responses).toHaveProperty("403");
      expect(responses).toHaveProperty("409");
      expect(responses).toHaveProperty("422");
    }
    for (const path of [...syntheticEndpoints.keys()].slice(0, 2)) {
      expect(JSON.stringify(document.paths[path]?.["post"]?.["parameters"]))
        .toContain("#/components/parameters/IfMatch");
    }
  });

  it("keeps the Synthetic Run request strict, server-owned, and model-free", () => {
    const schema = document.components.schemas["ExecuteSyntheticAIRunRequest"];
    expect(schema?.["additionalProperties"]).toBe(false);
    expect(schema?.["required"]).toEqual([
      "promptVersionId",
      "purpose",
      "sourceType",
      "sourceId"
    ]);
    const properties = schema?.["properties"] as Record<string, unknown>;
    expect(properties["sourceType"]).toMatchObject({
      enum: [
        "BRAND",
        "FACILITY",
        "PRODUCT_FAMILY",
        "PRODUCT_MODEL",
        "PRODUCT_VARIANT",
        "TRADE_ITEM"
      ]
    });
    for (const forbidden of [
      "organizationId",
      "tenantId",
      "actorId",
      "modelRegistryId",
      "contextSnapshotId",
      "payload",
      "payloadHash",
      "executorType",
      "estimatedCost"
    ]) {
      expect(properties).not.toHaveProperty(forbidden);
    }
  });

  it("documents a redacted v3 Synthetic response and deterministic byte units", () => {
    const response = document.components.responses["AISyntheticRunCreated"];
    expect(response?.["headers"]).toHaveProperty("ETag");
    expect(response?.["headers"]).toHaveProperty("Cache-Control");
    const serialized = JSON.stringify(
      document.components.schemas["ExecuteSyntheticAIRunResponse"]
    );
    expect(serialized).toContain("canonical-JSON UTF-8 byte units");
    expect(serialized).not.toContain("candidatePayload");
    expect(serialized).not.toContain("payloadHash");
    expect(serialized).not.toContain("modelRegistryId");
  });
});
