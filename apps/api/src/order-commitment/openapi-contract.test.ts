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
const object = (value: unknown): Record<string, unknown> => z.record(z.string(), z.unknown()).parse(value);

const orderPaths = [
  "/api/v1/commerce-orders",
  "/api/v1/commerce-orders/{id}",
  "/api/v1/commerce-orders/{id}/lines",
  "/api/v1/commerce-order-lines/{lineId}",
  "/api/v1/commerce-order-lines/{lineId}/remove",
  "/api/v1/commerce-orders/{id}/ready",
  "/api/v1/commerce-orders/{id}/submit",
  "/api/v1/commerce-orders/{id}/commit",
  "/api/v1/commerce-orders/{id}/reject",
  "/api/v1/commerce-orders/{id}/cancel",
  "/api/v1/commerce-orders/{id}/capacity-reservations",
  "/api/v1/commerce-capacity-reservations/{id}"
] as const;

describe("CW-004F-C Order Commitment OpenAPI", () => {
  it("publishes exactly 14 operations with unique operationIds", () => {
    const operations = orderPaths.flatMap((path) => {
      expect(paths).toHaveProperty(path);
      return Object.values(object(paths[path])).filter((value) => typeof value === "object" && value !== null && "operationId" in value);
    }).map((value) => object(value).operationId);
    expect(operations).toHaveLength(14);
    expect(new Set(operations).size).toBe(14);
  });

  it("keeps every request strict, Tenant-neutral and execution-free", () => {
    for (const name of ["CreateCommerceOrderRequest", "UpdateCommerceOrderRequest", "AddCommerceOrderLineRequest", "UpdateCommerceOrderLineRequest", "RemoveCommerceOrderLineRequest", "CommerceOrderReasonRequest"]) {
      const schema = object(schemas[name]);
      expect(schema.additionalProperties).toBe(false);
      const properties = object(schema.properties);
      for (const forbidden of ["organizationId", "tenantId", "status", "rowVersion", "payment", "invoice", "inventory", "shipment", "externalOrderId", "externalPayload"]) expect(properties).not.toHaveProperty(forbidden);
    }
    expect(object(schemas.UpdateCommerceOrderRequest).minProperties).toBe(1);
    expect(object(schemas.UpdateCommerceOrderLineRequest).minProperties).toBe(2);
  });

  it("uses If-None-Match only for Order creation and strong If-Match for every other write", () => {
    const create = JSON.stringify(object(paths["/api/v1/commerce-orders"]).post);
    expect(create).toContain("#/components/parameters/IfNoneMatch");
    expect(create).not.toContain("#/components/parameters/IfMatch");
    for (const path of orderPaths) {
      const item = object(paths[path]);
      for (const method of ["post", "patch"]) {
        if (item[method] === undefined || (path === "/api/v1/commerce-orders" && method === "post")) continue;
        const value = JSON.stringify(item[method]);
        expect(value).toContain("#/components/parameters/IdempotencyKey");
        expect(value).toContain("#/components/parameters/IfMatch");
        for (const name of ["BadRequest", "Unauthorized", "Forbidden", "NotFound", "Conflict", "ValidationFailed"]) expect(value).toContain(`#/components/responses/${name}`);
      }
    }
  });

  it("declares string money and quantities while separating list and detail", () => {
    const line = object(object(schemas.AddCommerceOrderLineRequest).properties);
    expect(line.unitQuantity).toMatchObject({ type: "string" });
    expect(line.capacityQuantity).toMatchObject({ type: "string" });
    const summary = object(object(schemas.CommerceOrderResource).properties);
    expect(summary.totalAmountMinor).toMatchObject({ type: "string" });
    for (const hidden of ["orderPurpose", "reviewReason", "cancellationReason", "lines", "capacityReservations"]) expect(summary).not.toHaveProperty(hidden);
    const detail = JSON.stringify(schemas.CommerceOrderDetailResource);
    for (const required of ["orderPurpose", "reviewReason", "cancellationReason", "lines", "capacityReservations"]) expect(detail).toContain(required);
  });

  it("documents ETag and no-store without downstream execution capability", () => {
    for (const name of ["OrderCommandCreated", "OrderCommandOk", "OrderCollection", "OrderFound", "CapacityReservationCollection", "CapacityReservationFound"]) {
      const value = JSON.stringify(responses[name]);
      expect(value).toContain("ETag");
      expect(value).toContain("no-store");
    }
    const surface = JSON.stringify(orderPaths.map((path) => paths[path]));
    for (const forbidden of ["paymentIntent", "invoice", "shipment", "inventoryLedger", "externalDispatch", "marketplaceOrder"]) expect(surface).not.toContain(forbidden);
  });
});
