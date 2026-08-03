import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const document = z.record(z.string(), z.unknown()).parse(load(readFileSync(fileURLToPath(new URL("../../../../docs/specs/openapi-v1.yaml", import.meta.url)), "utf8")));
const paths = z.record(z.string(), z.unknown()).parse(document.paths); const components = z.record(z.string(), z.unknown()).parse(document.components); const schemas = z.record(z.string(), z.unknown()).parse(components.schemas);
function object(value: unknown): Record<string, unknown> { return z.record(z.string(), z.unknown()).parse(value); }
const commercePaths = ["/api/v1/commerce-intents", "/api/v1/commerce-intents/{id}", "/api/v1/commerce-intents/{id}/submit", "/api/v1/commerce-intents/{id}/approve", "/api/v1/commerce-intents/{id}/reject", "/api/v1/commerce-intents/{id}/archive", "/api/v1/commerce-adapter-requests", "/api/v1/commerce-adapter-requests/{id}", "/api/v1/commerce-adapter-requests/{id}/ready", "/api/v1/commerce-adapter-requests/{id}/submit", "/api/v1/commerce-adapter-requests/{id}/accept", "/api/v1/commerce-adapter-requests/{id}/reject", "/api/v1/commerce-adapter-requests/{id}/complete"] as const;

describe("CW-004E-E Commerce OpenAPI contract", () => {
  it("publishes all 15 operations with unique operationIds", () => { for (const path of commercePaths) expect(paths).toHaveProperty(path); const ids = commercePaths.flatMap((path) => Object.values(object(paths[path])).filter((value) => typeof value === "object" && value !== null && "operationId" in value).map((value) => object(value).operationId)); expect(ids).toHaveLength(15); expect(new Set(ids).size).toBe(15); });
  it("keeps write schemas strict and Tenant-neutral", () => { for (const name of ["CreateCommerceIntentRequest", "CreateCommerceAdapterRequest", "CommerceReasonRequest"]) { const schema = object(schemas[name]); expect(schema.additionalProperties).toBe(false); const properties = object(schema.properties); for (const forbidden of ["organizationId", "tenantId", "status", "rowVersion", "approvedByMemberId", "reviewedByMemberId"]) expect(properties).not.toHaveProperty(forbidden); } });
  it("documents enums, reason bounds and no-execution semantics", () => { expect(JSON.stringify(schemas)).toContain("PRODUCT_DISCOVERY"); expect(JSON.stringify(schemas)).toContain("ECOMMERCE"); expect(object(object(schemas.CommerceReasonRequest).properties).reason).toMatchObject({ minLength: 1, maxLength: 2000 }); expect(JSON.stringify(commercePaths.map((path) => paths[path]))).toContain("no adapter is executed"); });
  it("requires Idempotency-Key and If-Match on every POST", () => { for (const path of commercePaths) { const post = object(paths[path]).post; if (post !== undefined) { const value = JSON.stringify(post); expect(value).toContain("#/components/parameters/IdempotencyKey"); expect(value).toContain("#/components/parameters/IfMatch"); expect(value).toContain("Conflict"); expect(value).toContain("ValidationFailed"); } } });
});
