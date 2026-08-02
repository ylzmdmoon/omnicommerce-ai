import { describe, expect, it } from "vitest";

import {
  createMarketObservationSchema,
  createMarketSchema,
  supersedeMarketObservationSchema
} from "./market-intelligence.schemas.js";

const validObservation = (): Record<string, unknown> => ({
  marketId: "b1800f1a-5f4f-4ec7-b5df-92f8fe320133",
  observationKey: "demand.synthetic",
  sourceType: "SYNTHETIC_DATASET",
  sourceReference: "synthetic://schema-test",
  sourceSnapshotHash: "a".repeat(64),
  metricKey: "market.demand.index",
  metricValue: "12.50000000",
  unitCode: "INDEX",
  geographyScope: "COUNTRY",
  geographyCode: "CN",
  method: "Synthetic deterministic method.",
  licenseType: "SYNTHETIC_TEST_ONLY",
  allowedUsage: { analysis: true },
  observedAt: "2026-08-01T00:00:00.000Z",
  collectedAt: "2026-08-01T01:00:00.000Z"
});

describe("CW-004E-B Market request schemas", () => {
  it("requires every locked Observation provenance and measurement field", () => {
    for (const field of [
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
    ]) {
      const value: Record<string, unknown> = validObservation();
      delete value[field];
      expect(createMarketObservationSchema.safeParse(value).success).toBe(false);
    }
  });

  it("rejects invalid hashes, numeric JSON metrics, and reversed times", () => {
    expect(createMarketObservationSchema.safeParse({
      ...validObservation(),
      sourceSnapshotHash: "A".repeat(64)
    }).success).toBe(false);
    expect(createMarketObservationSchema.safeParse({
      ...validObservation(),
      metricValue: 12.5
    }).success).toBe(false);
    expect(createMarketObservationSchema.safeParse({
      ...validObservation(),
      observedAt: "2026-08-01T02:00:00.000Z"
    }).success).toBe(false);
  });

  it("rejects client-owned Tenant, lifecycle, and supersession fields", () => {
    for (const field of [
      "organizationId",
      "tenantId",
      "actorId",
      "status",
      "rowVersion",
      "revisionNo",
      "publishedAt",
      "supersededAt"
    ]) {
      expect(createMarketObservationSchema.safeParse({
        ...validObservation(),
        [field]: "forbidden"
      }).success).toBe(false);
    }
    const supersede: Record<string, unknown> = validObservation();
    delete supersede.marketId;
    delete supersede.observationKey;
    expect(supersedeMarketObservationSchema.safeParse(supersede).success).toBe(true);
    expect(supersedeMarketObservationSchema.safeParse({
      ...supersede,
      observationKey: "forbidden"
    }).success).toBe(false);
    expect(supersedeMarketObservationSchema.safeParse({
      ...supersede,
      previousObservationId: randomUuid()
    }).success).toBe(false);
  });

  it("normalizes Market identity while keeping the body strict", () => {
    const parsed = createMarketSchema.parse({
      key: "  MARKET.CN  ",
      name: "  China Market  ",
      currencyCode: " cny ",
      locale: "zh-CN",
      timezone: " Asia/Shanghai "
    });
    expect(parsed).toMatchObject({
      key: "market.cn",
      name: "China Market",
      currencyCode: "CNY",
      timezone: "Asia/Shanghai"
    });
    expect(createMarketSchema.safeParse({
      ...parsed,
      organizationId: randomUuid()
    }).success).toBe(false);
  });

  it("accepts UTC and valid IANA time zones while rejecting unknown zones", () => {
    const base = {
      key: "market.timezone",
      name: "Time zone validation",
      currencyCode: "USD",
      locale: "en-US"
    };
    for (const timezone of ["UTC", "Asia/Shanghai", "America/New_York"]) {
      expect(createMarketSchema.safeParse({ ...base, timezone }).success).toBe(true);
    }
    expect(createMarketSchema.safeParse({
      ...base,
      timezone: "Invalid/Nowhere"
    }).success).toBe(false);
    expect(createMarketSchema.parse({
      ...base,
      timezone: "  Asia/Shanghai  "
    }).timezone).toBe("Asia/Shanghai");
  });
});

function randomUuid(): string {
  return "d9d82103-581f-46ae-a433-008db03323f1";
}
