import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const openApiPath = fileURLToPath(
  new URL("../../../../docs/specs/openapi-v1.yaml", import.meta.url)
);
const document = z.record(z.string(), z.unknown()).parse(
  load(readFileSync(openApiPath, "utf8"))
);
const paths = z.record(z.string(), z.unknown()).parse(document.paths);
const components = z.record(z.string(), z.unknown()).parse(document.components);
const schemas = z.record(z.string(), z.unknown()).parse(components.schemas);

function object(value: unknown): Record<string, unknown> {
  return z.record(z.string(), z.unknown()).parse(value);
}

describe("CW-004E-B Market OpenAPI contract", () => {
  it("publishes exactly the locked Market Foundation paths", () => {
    for (const path of [
      "/api/v1/countries",
      "/api/v1/countries/{id}",
      "/api/v1/markets",
      "/api/v1/markets/{id}",
      "/api/v1/markets/{id}/activate",
      "/api/v1/markets/{id}/segments",
      "/api/v1/markets/{id}/channels",
      "/api/v1/market-observations",
      "/api/v1/market-observations/{id}",
      "/api/v1/market-observations/{id}/supersede",
      "/api/v1/market-observations/{id}/publish"
    ]) {
      expect(paths).toHaveProperty(path);
    }
  });

  it("keeps every Market write request strict and excludes Tenant ownership", () => {
    for (const name of [
      "CreateMarketRequest",
      "CreateMarketSegmentRequest",
      "CreateMarketChannelRequest",
      "CreateMarketObservationRequest",
      "SupersedeMarketObservationRequest"
    ]) {
      const schema = object(schemas[name]);
      expect(schema.additionalProperties).toBe(false);
      expect(object(schema.properties)).not.toHaveProperty("organizationId");
      expect(object(schema.properties)).not.toHaveProperty("status");
      expect(object(schema.properties)).not.toHaveProperty("rowVersion");
    }
  });

  it("requires all observation provenance, geography, method, license, and time fields", () => {
    const schema = object(schemas.CreateMarketObservationRequest);
    expect(schema.required).toEqual(expect.arrayContaining([
      "marketId",
      "observationKey",
      "sourceType",
      "sourceReference",
      "sourceSnapshotHash",
      "metricKey",
      "metricValue",
      "unitCode",
      "geographyScope",
      "geographyCode",
      "method",
      "licenseType",
      "allowedUsage",
      "observedAt",
      "collectedAt"
    ]));
    expect(object(object(schema.properties).metricValue).type).toBe("string");
  });

  it("does not allow the supersede body to select Market or identity fields", () => {
    const properties = object(
      object(schemas.SupersedeMarketObservationRequest).properties
    );
    expect(properties).not.toHaveProperty("marketId");
    expect(properties).not.toHaveProperty("observationKey");
    expect(properties).not.toHaveProperty("supersedesObservationId");
  });

  it("requires Idempotency-Key for every POST operation", () => {
    for (const path of [
      "/api/v1/markets",
      "/api/v1/markets/{id}/activate",
      "/api/v1/markets/{id}/segments",
      "/api/v1/markets/{id}/channels",
      "/api/v1/market-observations",
      "/api/v1/market-observations/{id}/supersede",
      "/api/v1/market-observations/{id}/publish"
    ]) {
      expect(JSON.stringify(object(paths[path]).post)).toContain(
        "#/components/parameters/IdempotencyKey"
      );
    }
  });

  it("requires strong If-Match on activate, supersede, and publish", () => {
    for (const path of [
      "/api/v1/markets/{id}/activate",
      "/api/v1/market-observations/{id}/supersede",
      "/api/v1/market-observations/{id}/publish"
    ]) {
      expect(JSON.stringify(object(paths[path]).post)).toContain(
        "#/components/parameters/IfMatch"
      );
    }
  });

  it("documents ETag and no-store for command and read responses", () => {
    const responses = object(components.responses);
    for (const name of [
      "MarketCommandCreated",
      "MarketCommandOk",
      "CountryCollection",
      "CountryFound",
      "MarketCollection",
      "MarketFound",
      "MarketObservationCollection",
      "MarketObservationFound"
    ]) {
      const serialized = JSON.stringify(responses[name]);
      expect(serialized).toContain("ETag");
      expect(serialized).toContain("no-store");
    }
  });

  it("uses deterministic strong representation ETags for Country and collections", () => {
    const responses = object(components.responses);
    for (const name of [
      "CountryCollection",
      "CountryFound",
      "MarketCollection",
      "MarketSegmentCollection",
      "MarketChannelCollection",
      "MarketObservationCollection"
    ]) {
      const headers = object(object(responses[name]).headers);
      const schema = object(object(headers.ETag).schema);
      expect(schema).toMatchObject({
        type: "string",
        pattern: '^"sha256-[0-9a-f]{64}"$'
      });
      expect(schema).not.toHaveProperty("const");
    }
  });

  it("documents normalized UTC or IANA Market time zones", () => {
    const market = object(schemas.CreateMarketRequest);
    const timezone = object(object(market.properties).timezone);
    expect(timezone).toMatchObject({ type: "string", minLength: 1, maxLength: 100 });
    expect(timezone.description).toContain("IANA");
    expect(timezone.description).toContain("NFKC");
  });

  it("locks cursor pagination to limit 50 by default and 100 maximum", () => {
    const parameters = object(components.parameters);
    const pageLimit = object(object(parameters.PageLimit).schema);
    expect(pageLimit).toMatchObject({
      type: "integer",
      minimum: 1,
      maximum: 100,
      default: 50
    });
  });
});
