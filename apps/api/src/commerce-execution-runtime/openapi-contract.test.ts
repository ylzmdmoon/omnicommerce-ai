import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const document = z.record(z.string(), z.unknown()).parse(load(readFileSync(fileURLToPath(new URL("../../../../docs/specs/openapi-v1.yaml", import.meta.url)), "utf8"))); const object = (value: unknown): Record<string, unknown> => z.record(z.string(), z.unknown()).parse(value); const paths = object(document.paths); const components = object(document.components); const schemas = object(components.schemas); const responses = object(components.responses);
const runtimePaths = ["/api/v1/commerce-execution-tickets/{id}/execute-once", "/api/v1/commerce-execution-attempts/{id}", "/api/v1/commerce-execution-tickets/{id}/attempt"] as const;

describe("CW-004F-D2B runtime OpenAPI", () => {
  it("publishes exactly three runtime operations with unique operationIds", () => { const ids = runtimePaths.flatMap((path) => Object.values(object(paths[path])).map((operation) => object(operation).operationId)); expect(ids).toHaveLength(3); expect(new Set(ids).size).toBe(3); });
  it("requires Idempotency-Key and strong If-Match only for execute-once", () => { const execute = JSON.stringify(object(paths[runtimePaths[0]]).post); expect(execute).toContain("#/components/parameters/IdempotencyKey"); expect(execute).toContain("#/components/parameters/IfMatch"); expect(execute).toContain("#/components/requestBodies/EmptyCommand"); for (const path of runtimePaths.slice(1)) { const read = JSON.stringify(object(paths[path]).get); expect(read).not.toContain("IdempotencyKey"); expect(read).not.toContain("IfMatch"); } });
  it("documents all eight ticket states and five immutable Attempt states", () => { const ticket = JSON.stringify(schemas.CommerceExecutionTicketResource); for (const state of ["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "UNKNOWN", "RECONCILED_SUCCEEDED", "RECONCILED_FAILED", "CANCELLED"]) expect(ticket).toContain(state); const attempt = JSON.stringify(schemas.CommerceExecutionAttemptResource); for (const state of ["CLAIMED", "IN_FLIGHT", "SUCCEEDED", "FAILED", "UNKNOWN"]) expect(attempt).toContain(state); });
  it("strictly redacts lease, address, credentials, headers and bodies", () => { const attempt = object(schemas.CommerceExecutionAttemptResource); expect(attempt.additionalProperties).toBe(false); const serialized = JSON.stringify(attempt).toLowerCase(); for (const forbidden of ["leaseowner", "leasetoken", "leaseuntil", "resolvedaddress", "credentialref", "authorization", "requestbody\"", "responsebody\""]) expect(serialized).not.toContain(forbidden); });
  it("uses versioned no-store responses and standard errors", () => { const found = JSON.stringify(responses.ExecutionAttemptFound); expect(found).toContain("ETag"); expect(found).toContain("no-store"); for (const path of runtimePaths) { const operation = JSON.stringify(Object.values(object(paths[path]))[0]); for (const name of ["Unauthorized", "Forbidden", "NotFound", "ValidationFailed"]) expect(operation).toContain(`#/components/responses/${name}`); } });
});
