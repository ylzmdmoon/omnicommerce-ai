import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const document = z.record(z.string(), z.unknown()).parse(load(readFileSync(fileURLToPath(new URL("../../../../docs/specs/openapi-v1.yaml", import.meta.url)), "utf8")));
const paths = z.record(z.string(), z.unknown()).parse(document.paths);
const components = z.record(z.string(), z.unknown()).parse(document.components);
const schemas = z.record(z.string(), z.unknown()).parse(components.schemas);
const responses = z.record(z.string(), z.unknown()).parse(components.responses);
function object(value: unknown): Record<string, unknown> { return z.record(z.string(), z.unknown()).parse(value); }

const commercialPaths = [
  "/api/v1/commerce-catalog-items",
  "/api/v1/commerce-catalog-items/{id}",
  "/api/v1/commerce-catalog-items/{id}/submit",
  "/api/v1/commerce-catalog-items/{id}/activate",
  "/api/v1/commerce-catalog-items/{id}/reject",
  "/api/v1/commerce-catalog-items/{id}/retire",
  "/api/v1/commerce-offers",
  "/api/v1/commerce-offers/{id}",
  "/api/v1/commerce-offers/{id}/ready",
  "/api/v1/commerce-offers/{id}/submit",
  "/api/v1/commerce-offers/{id}/approve",
  "/api/v1/commerce-offers/{id}/reject",
  "/api/v1/commerce-offers/{id}/archive"
] as const;

describe("CW-004F-A Commercial Catalog OpenAPI contract", () => {
  it("publishes exactly 17 operations with unique operationIds", () => { for (const path of commercialPaths) expect(paths).toHaveProperty(path); const operations = commercialPaths.flatMap((path) => Object.values(object(paths[path])).filter((value) => typeof value === "object" && value !== null && "operationId" in value)).map((value) => object(value).operationId); expect(operations).toHaveLength(17); expect(new Set(operations).size).toBe(17); });

  it("keeps every write request strict, bounded and Tenant-neutral", () => { for (const name of ["CreateCommercialCatalogItemRequest", "UpdateCommercialCatalogItemRequest", "CreateCommercialOfferRequest", "UpdateCommercialOfferRequest", "CommercialReviewReasonRequest"]) { const schema = object(schemas[name]); expect(schema.additionalProperties).toBe(false); const properties = object(schema.properties); for (const forbidden of ["organizationId", "tenantId", "status", "rowVersion", "sourceSnapshotHash", "reviewedByMemberId", "createdAt", "updatedAt"]) expect(properties).not.toHaveProperty(forbidden); } expect(object(schemas.UpdateCommercialCatalogItemRequest).minProperties).toBe(1); expect(object(schemas.UpdateCommercialOfferRequest).minProperties).toBe(1); });

  it("requires idempotency and strong concurrency headers with complete write errors", () => { for (const path of commercialPaths) { const pathItem = object(paths[path]); for (const method of ["post", "patch"]) { const raw = pathItem[method]; if (raw === undefined) continue; const operation = JSON.stringify(raw); expect(operation).toContain("#/components/parameters/IdempotencyKey"); expect(operation).toContain("#/components/parameters/IfMatch"); for (const response of ["BadRequest", "Unauthorized", "Forbidden", "NotFound", "Conflict", "ValidationFailed"]) expect(operation).toContain(`#/components/responses/${response}`); } } });

  it("redacts collection resources while details expose governed content", () => { const catalogList = object(object(schemas.CommercialCatalogItemResource).properties); for (const hidden of ["description", "specificationSchema", "reviewReason"]) expect(catalogList).not.toHaveProperty(hidden); const catalogDetail = JSON.stringify(schemas.CommercialCatalogItemDetailResource); for (const full of ["description", "specificationSchema", "reviewReason"]) expect(catalogDetail).toContain(full); const offerList = object(object(schemas.CommercialOfferResource).properties); for (const hidden of ["scopeOfSupply", "serviceLevelTerms", "customerResponsibilities", "providerResponsibilities", "exclusions", "reviewReason"]) expect(offerList).not.toHaveProperty(hidden); const offerDetail = JSON.stringify(schemas.CommercialOfferDetailResource); for (const full of ["scopeOfSupply", "serviceLevelTerms", "customerResponsibilities", "providerResponsibilities", "exclusions", "reviewReason"]) expect(offerDetail).toContain(full); });

  it("documents ETag and no-store without downstream execution models", () => { for (const name of ["CommercialCommandCreated", "CommercialCommandOk", "CommercialCatalogCollection", "CommercialCatalogFound", "CommercialOfferCollection", "CommercialOfferFound"]) { const value = JSON.stringify(responses[name]); expect(value).toContain("ETag"); expect(value).toContain("no-store"); } const requestProperties = JSON.stringify([schemas.CreateCommercialCatalogItemRequest, schemas.UpdateCommercialCatalogItemRequest, schemas.CreateCommercialOfferRequest, schemas.UpdateCommercialOfferRequest]); for (const forbidden of ["price", "amount", "currency", "inventory", "order", "payment", "shipment", "listing"]) expect(requestProperties).not.toContain(JSON.stringify(forbidden)); });
});
