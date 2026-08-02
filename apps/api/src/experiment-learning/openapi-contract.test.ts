import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const document = z.record(z.string(), z.unknown()).parse(load(readFileSync(fileURLToPath(new URL("../../../../docs/specs/openapi-v1.yaml", import.meta.url)), "utf8")));
const paths = z.record(z.string(), z.unknown()).parse(document.paths);
const components = z.record(z.string(), z.unknown()).parse(document.components);
const schemas = z.record(z.string(), z.unknown()).parse(components.schemas);
function object(value: unknown): Record<string, unknown> { return z.record(z.string(), z.unknown()).parse(value); }

const experimentPaths = [
  "/api/v1/experiments",
  "/api/v1/experiments/{id}",
  "/api/v1/experiments/{id}/ready",
  "/api/v1/experiments/{id}/start",
  "/api/v1/experiments/{id}/complete",
  "/api/v1/experiments/{id}/cancel",
  "/api/v1/experiments/{id}/runs",
  "/api/v1/experiment-runs/{runId}",
  "/api/v1/experiment-runs/{runId}/start",
  "/api/v1/experiment-runs/{runId}/succeed",
  "/api/v1/experiment-runs/{runId}/fail",
  "/api/v1/experiment-runs/{runId}/cancel",
  "/api/v1/experiment-runs/{runId}/measurements",
  "/api/v1/experiments/{id}/learnings",
  "/api/v1/experiment-learnings/{learningId}",
  "/api/v1/experiment-learnings/{learningId}/submit",
  "/api/v1/experiment-learnings/{learningId}/accept",
  "/api/v1/experiment-learnings/{learningId}/reject"
] as const;

describe("CW-004E-D Experiment OpenAPI contract", () => {
  it("publishes all 23 operations with unique operationIds", () => {
    for (const path of experimentPaths) expect(paths).toHaveProperty(path);
    const operations = experimentPaths.flatMap((path) => Object.values(object(paths[path])).filter((value) => typeof value === "object" && value !== null && "operationId" in value)).map((value) => object(value).operationId);
    expect(operations).toHaveLength(23); expect(new Set(operations).size).toBe(23);
  });
  it("keeps every request strict and Tenant-neutral", () => {
    for (const name of ["CreateExperimentRequest", "UpdateExperimentRequest", "CreateExperimentRunRequest", "RecordExperimentMeasurementRequest", "CreateExperimentLearningRequest", "ExperimentReasonRequest"]) {
      const schema = object(schemas[name]); expect(schema.additionalProperties).toBe(false); const properties = object(schema.properties);
      for (const forbidden of ["organizationId", "tenantId", "status", "rowVersion", "runNo", "measurementNo", "learningNo", "payloadHash"]) expect(properties).not.toHaveProperty(forbidden);
    }
  });
  it("documents all locked state enums and reason limits", () => {
    expect(JSON.stringify(schemas)).toContain("SUPPORTS_HYPOTHESIS"); expect(JSON.stringify(schemas)).toContain("PENDING_REVIEW");
    expect(object(object(schemas.ExperimentReasonRequest).properties).reason).toMatchObject({ type: "string", minLength: 1, maxLength: 2000 });
  });
  it("requires Idempotency-Key and If-Match on every write", () => {
    for (const path of experimentPaths) { const pathItem = object(paths[path]); for (const method of ["post", "patch"]) { const operation = pathItem[method]; if (operation !== undefined) { const serialized = JSON.stringify(operation); expect(serialized).toContain("#/components/parameters/IdempotencyKey"); expect(serialized).toContain("#/components/parameters/IfMatch"); } } }
  });
  it("redacts list resources and exposes full detail resources", () => {
    const list = object(object(schemas.ExperimentResource).properties); const detail = object(object(schemas.ExperimentDetailResource).properties);
    for (const sensitive of ["objective", "method", "successCriteria", "failureCriteria", "measurementPlan", "cancellationReason"]) { expect(list).not.toHaveProperty(sensitive); expect(detail).toHaveProperty(sensitive); }
    const learningList = object(object(schemas.ExperimentLearningResource).properties); const learningDetail = object(object(schemas.ExperimentLearningDetailResource).properties);
    for (const sensitive of ["statement", "implication", "acceptanceReason", "rejectionReason", "experimentSnapshot"]) { expect(learningList).not.toHaveProperty(sensitive); expect(learningDetail).toHaveProperty(sensitive); }
  });
  it("documents ETag, no-store and non-automatic learning semantics", () => {
    const serialized = JSON.stringify(experimentPaths.map((path) => paths[path])); expect(serialized).toContain("ExperimentCommandOk"); expect(serialized).toContain("never mutates Hypothesis");
    const responses = object(components.responses); for (const name of ["ExperimentCommandCreated", "ExperimentCommandOk", "ExperimentCollection", "ExperimentFound", "ExperimentRunCollection", "ExperimentRunFound", "ExperimentMeasurementCollection", "ExperimentLearningCollection", "ExperimentLearningFound"]) { expect(JSON.stringify(responses[name])).toContain("ETag"); expect(JSON.stringify(responses[name])).toContain("no-store"); }
  });
});
