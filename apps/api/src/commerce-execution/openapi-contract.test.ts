import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const document = z.record(z.string(), z.unknown()).parse(load(readFileSync(fileURLToPath(new URL("../../../../docs/specs/openapi-v1.yaml", import.meta.url)), "utf8")));
const paths = z.record(z.string(), z.unknown()).parse(document.paths); const components = z.record(z.string(), z.unknown()).parse(document.components); const schemas = z.record(z.string(), z.unknown()).parse(components.schemas); const responses = z.record(z.string(), z.unknown()).parse(components.responses); const object = (value: unknown): Record<string, unknown> => z.record(z.string(), z.unknown()).parse(value);
const profilePaths = ["/api/v1/commerce-execution-profiles", "/api/v1/commerce-execution-profiles/{id}", "/api/v1/commerce-execution-profiles/{id}/ready", "/api/v1/commerce-execution-profiles/{id}/submit", "/api/v1/commerce-execution-profiles/{id}/activate", "/api/v1/commerce-execution-profiles/{id}/reject", "/api/v1/commerce-execution-profiles/{id}/disable"] as const;

describe("CW-004F-D2A Execution Profile OpenAPI", () => {
  it("publishes exactly nine operations with unique operationIds", () => {
    const operations = profilePaths.flatMap((path) => { expect(paths).toHaveProperty(path); return Object.values(object(paths[path])).filter((value) => typeof value === "object" && value !== null && "operationId" in value); }).map((value) => object(value).operationId);
    expect(operations).toHaveLength(9); expect(new Set(operations).size).toBe(9);
  });

  it("keeps requests strict, Tenant-neutral, 443-only and free of secrets or runtime fields", () => {
    for (const name of ["CreateCommerceExecutionProfileRequest", "UpdateCommerceExecutionProfileRequest", "CommerceExecutionProfileReasonRequest"]) {
      const schema = object(schemas[name]); expect(schema.additionalProperties).toBe(false); const properties = object(schema.properties);
      for (const forbidden of ["organizationId", "tenantId", "status", "rowVersion", "port", "secret", "token", "password", "authorization", "headers", "rawRequest", "rawResponse", "executionAttempt", "retryPolicy", "leaseOwner"]) expect(properties).not.toHaveProperty(forbidden);
    }
    expect(object(schemas.UpdateCommerceExecutionProfileRequest).minProperties).toBe(1);
  });

  it("uses If-None-Match only for creation and strong If-Match for every other write", () => {
    const create = JSON.stringify(object(paths["/api/v1/commerce-execution-profiles"]).post); expect(create).toContain("#/components/parameters/IfNoneMatch"); expect(create).not.toContain("#/components/parameters/IfMatch");
    for (const path of profilePaths) { const item = object(paths[path]); for (const method of ["post", "patch"]) { if (item[method] === undefined || (path === "/api/v1/commerce-execution-profiles" && method === "post")) continue; const operation = JSON.stringify(item[method]); expect(operation).toContain("#/components/parameters/IdempotencyKey"); expect(operation).toContain("#/components/parameters/IfMatch"); for (const name of ["BadRequest", "Unauthorized", "Forbidden", "NotFound", "Conflict", "ValidationFailed"]) expect(operation).toContain(`#/components/responses/${name}`); } }
  });

  it("redacts credentialRef from collection and detail while exposing only credentialConfigured", () => {
    const summary = JSON.stringify(schemas.CommerceExecutionProfileResource); const detail = JSON.stringify(schemas.CommerceExecutionProfileDetailResource);
    expect(summary).toContain("credentialConfigured"); expect(detail).toContain("#/components/schemas/CommerceExecutionProfileResource"); expect(summary).not.toContain("credentialRef"); expect(detail).not.toContain("credentialRef");
    for (const required of ["host", "port", "path", "requestBuilderKey", "responseParserKey", "requestTimeoutMs", "maxRequestBytes", "maxResponseBytes"]) expect(detail).toContain(required);
  });

  it("documents ETag/no-store and excludes network execution capability", () => {
    for (const name of ["ExecutionProfileCommandCreated", "ExecutionProfileCommandOk", "ExecutionProfileCollection", "ExecutionProfileFound"]) { const value = JSON.stringify(responses[name]); expect(value).toContain("ETag"); expect(value).toContain("no-store"); }
    const surface = JSON.stringify(profilePaths.map((path) => paths[path])); for (const forbidden of ["requestHeaders", "externalResponse", "executionAttempt", "retryPolicy", "leaseOwner", "webhook", "secretValue"]) expect(surface).not.toContain(forbidden);
  });
});
