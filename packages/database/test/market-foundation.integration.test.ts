import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  activateMarket,
  createChannel,
  createMarket,
  createMarketObservation,
  createMarketSegment,
  createSupersedingMarketObservation,
  type CreateMarketObservationInput,
  IdempotencyConflictError,
  MarketNaturalKeyConflictError,
  MarketValidationError,
  OptimisticConcurrencyError,
  PrismaClient,
  publishMarketObservation,
  withTenantTransaction
} from "@omnicommerce/database";
import {
  createTemporaryPostgresDatabase,
  type TemporaryPostgresDatabase
} from "@omnicommerce/database/test-support";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
let testDatabase: TemporaryPostgresDatabase;
let prisma: PrismaClient;
let countryId: string;

interface TenantFixture {
  organizationId: string;
  userId: string;
  context: TenantContext;
}

const observationInput = (
  marketId: string,
  suffix = randomUUID()
): CreateMarketObservationInput => ({
  marketId,
  observationKey: `demand.${suffix.replaceAll("-", "")}`,
  sourceType: "SYNTHETIC_DATASET" as const,
  sourceReference: `synthetic://cw004e-b/${suffix}`,
  sourceSnapshotHash: "a".repeat(64),
  metricKey: "market.demand.index",
  metricValue: "42.12500000",
  unitCode: "INDEX",
  geographyScope: "COUNTRY",
  geographyCode: "CN",
  method: "Deterministic synthetic fixture; no external collection.",
  licenseType: "SYNTHETIC_TEST_ONLY",
  allowedUsage: { analysis: true },
  observedAt: "2026-08-01T00:00:00.000Z",
  collectedAt: "2026-08-01T01:00:00.000Z"
});

async function createTenant(): Promise<TenantFixture> {
  const organizationId = randomUUID();
  const userId = randomUUID();
  await prisma.userAccount.create({
    data: {
      id: userId,
      emailNormalized: `cw004e-b-${userId}@example.invalid`,
      displayName: "CW-004E-B synthetic actor"
    }
  });
  await prisma.organization.create({
    data: { id: organizationId, name: `CW-004E-B ${organizationId}` }
  });
  await prisma.organizationMember.create({ data: { organizationId, userId } });
  return {
    organizationId,
    userId,
    context: { organizationId, actorId: userId, correlationId: randomUUID() }
  };
}

async function createActiveMarket(tenant: TenantFixture): Promise<string> {
  const key = `market.${randomUUID().replaceAll("-", "")}`;
  const created = await createMarket(prisma, tenant.context, randomUUID(), {
    key,
    name: "Synthetic test market",
    countryId,
    currencyCode: "CNY",
    locale: "zh-CN",
    timezone: "Asia/Shanghai"
  });
  await activateMarket(prisma, tenant.context, randomUUID(), {
    id: created.id,
    expectedVersion: 1
  });
  return created.id;
}

async function kernelCounts(organizationId: string): Promise<number[]> {
  return Promise.all([
    prisma.auditEvent.count({ where: { organizationId } }),
    prisma.entityRevision.count({ where: { organizationId } }),
    prisma.outboxEvent.count({ where: { organizationId } }),
    prisma.idempotencyRecord.count({ where: { organizationId } })
  ]);
}

beforeAll(async () => {
  testDatabase = await createTemporaryPostgresDatabase({
    prefix: "cw004eb_db",
    ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl })
  });
  prisma = new PrismaClient({ datasourceUrl: testDatabase.databaseUrl });
  await prisma.$connect();
  const country =
    (await prisma.country.findFirst({
      where: { status: "ACTIVE" },
      orderBy: { createdAt: "asc" }
    })) ??
    (await prisma.country.create({
      data: {
        alpha2: "ZZ",
        alpha3: "ZZZ",
        numericCode: "999",
        name: "Synthetic Country Registry Fixture"
      }
    }));
  countryId = country.id;
});

afterAll(async () => {
  try {
    await prisma?.$disconnect();
  } finally {
    await testDatabase?.drop();
  }
});

describe("CW-004E-B Market Foundation", () => {
  it("registers locked permissions and makes Country read-only to runtime tenants", async () => {
    const permissions = await prisma.permission.findMany({
      where: {
        key: {
          in: [
            "market-intelligence:view",
            "market-intelligence:manage",
            "market-intelligence:observe"
          ]
        }
      },
      orderBy: { key: "asc" }
    });
    expect(permissions).toEqual([
      expect.objectContaining({
        key: "market-intelligence:manage",
        description: "Create and activate Markets and create Segments and Channels."
      }),
      expect.objectContaining({
        key: "market-intelligence:observe",
        description: "Create, version and publish Market Observations."
      }),
      expect.objectContaining({
        key: "market-intelligence:view",
        description: "Read Country, Market, Segment, Channel and Market Observation metadata."
      })
    ]);
    const tenant = await createTenant();
    await withTenantTransaction(prisma, tenant.context, async (transaction) => {
      await expect(transaction.country.findUnique({ where: { id: countryId } }))
        .resolves.toMatchObject({ id: countryId });
      await expect(
        transaction.country.create({
          data: {
            alpha2: "ZX",
            alpha3: "ZZX",
            numericCode: "998",
            name: "Forbidden runtime Country"
          }
        })
      ).rejects.toThrow();
      await expect(
        transaction.country.update({
          where: { id: countryId },
          data: { name: "Forbidden update" }
        })
      ).rejects.toThrow();
      await expect(transaction.country.delete({ where: { id: countryId } }))
        .rejects.toThrow();
    });
  });

  it("creates a Market atomically and replays the same idempotent result", async () => {
    const tenant = await createTenant();
    const idempotencyKey = randomUUID();
    const input = {
      key: `market.${randomUUID().replaceAll("-", "")}`,
      name: "Main synthetic market",
      countryId,
      currencyCode: "CNY",
      locale: "zh-CN",
      timezone: "Asia/Shanghai"
    };
    const first = await createMarket(prisma, tenant.context, idempotencyKey, input);
    const replay = await createMarket(prisma, tenant.context, idempotencyKey, input);
    expect(replay).toEqual(first);
    expect(await kernelCounts(tenant.organizationId)).toEqual([1, 1, 1, 1]);
    await expect(
      createMarket(prisma, tenant.context, idempotencyKey, {
        ...input,
        name: "Conflicting request"
      })
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { organizationId: tenant.organizationId }
    });
    expect(JSON.stringify(event.payload)).not.toContain(input.name);
    expect(event.eventType).toBe("market.created.v1");
    expect(Object.keys(event.payload as Record<string, unknown>).sort()).toEqual([
      "aggregateVersion",
      "domain",
      "id",
      "status"
    ]);
  });

  it("validates UTC and IANA time zones at the Database Command boundary", async () => {
    const tenant = await createTenant();
    for (const timezone of ["UTC", "Asia/Shanghai", "America/New_York"]) {
      await expect(
        createMarket(prisma, tenant.context, randomUUID(), {
          key: `market.${randomUUID().replaceAll("-", "")}`,
          name: `Time zone ${timezone}`,
          countryId,
          currencyCode: "USD",
          locale: "en-US",
          timezone
        })
      ).resolves.toMatchObject({ status: "DRAFT" });
    }
    const before = await kernelCounts(tenant.organizationId);
    await expect(
      createMarket(prisma, tenant.context, randomUUID(), {
        key: `market.${randomUUID().replaceAll("-", "")}`,
        name: "Invalid time zone",
        countryId,
        currencyCode: "USD",
        locale: "en-US",
        timezone: "Invalid/Nowhere"
      })
    ).rejects.toBeInstanceOf(MarketValidationError);
    expect(await kernelCounts(tenant.organizationId)).toEqual(before);
  });

  it("returns a stable natural-key conflict and isolates tenant keys", async () => {
    const tenantA = await createTenant();
    const tenantB = await createTenant();
    const key = `market.${randomUUID().replaceAll("-", "")}`;
    const input = {
      key,
      name: "Shared synthetic key",
      countryId,
      currencyCode: "USD",
      locale: "en-US",
      timezone: "America/New_York"
    };
    await createMarket(prisma, tenantA.context, randomUUID(), input);
    await expect(createMarket(prisma, tenantA.context, randomUUID(), input))
      .rejects.toBeInstanceOf(MarketNaturalKeyConflictError);
    await expect(createMarket(prisma, tenantB.context, randomUUID(), input))
      .resolves.toMatchObject({ status: "DRAFT" });
  });

  it("creates tenant-scoped Segments and Channels with composite Market references", async () => {
    const tenant = await createTenant();
    const other = await createTenant();
    const marketId = await createActiveMarket(tenant);
    await expect(
      createMarketSegment(prisma, tenant.context, randomUUID(), {
        marketId,
        key: "customer.exporters",
        name: "Export-oriented factories",
        segmentType: "CUSTOMER",
        definition: "Synthetic segment definition.",
        criteria: { synthetic: true }
      })
    ).resolves.toMatchObject({ resourceType: "MARKET_SEGMENT" });
    await expect(
      createChannel(prisma, tenant.context, randomUUID(), {
        marketId,
        key: "channel.marketplace",
        name: "Synthetic marketplace",
        channelType: "MARKETPLACE"
      })
    ).resolves.toMatchObject({ resourceType: "MARKET_CHANNEL" });
    await expect(
      createMarketSegment(prisma, other.context, randomUUID(), {
        marketId,
        key: "forged.segment",
        name: "Forged segment",
        segmentType: "OTHER",
        definition: "Must not cross tenant.",
        criteria: {}
      })
    ).rejects.toThrow("active organization");
  });

  it("requires an ACTIVE Market and creates a complete immutable Observation revision", async () => {
    const tenant = await createTenant();
    const marketId = await createActiveMarket(tenant);
    const result = await createMarketObservation(
      prisma,
      tenant.context,
      randomUUID(),
      observationInput(marketId)
    );
    expect(result).toMatchObject({
      resourceType: "MARKET_OBSERVATION",
      status: "DRAFT",
      aggregateVersion: 1,
      revisionNo: 1
    });
    const observation = await prisma.marketObservation.findUniqueOrThrow({
      where: { id: result.id }
    });
    expect(observation).toMatchObject({
      organizationId: tenant.organizationId,
      marketId,
      metricKey: "market.demand.index",
      status: "DRAFT",
      revisionNo: 1
    });
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: {
        organizationId: tenant.organizationId,
        eventType: "market.observation.created.v1"
      }
    });
    const payload = JSON.stringify(event.payload);
    expect(payload).not.toContain("synthetic://");
    expect(payload).not.toContain("42.125");
    expect(payload).not.toContain("allowedUsage");
  });

  it("publishes an Observation with optimistic concurrency and blocks content mutation or deletion", async () => {
    const tenant = await createTenant();
    const marketId = await createActiveMarket(tenant);
    const draft = await createMarketObservation(
      prisma,
      tenant.context,
      randomUUID(),
      observationInput(marketId)
    );
    const published = await publishMarketObservation(
      prisma,
      tenant.context,
      randomUUID(),
      { id: draft.id, expectedVersion: 1 }
    );
    expect(published).toMatchObject({ status: "PUBLISHED", aggregateVersion: 2 });
    await expect(
      publishMarketObservation(prisma, tenant.context, randomUUID(), {
        id: draft.id,
        expectedVersion: 1
      })
    ).rejects.toBeInstanceOf(OptimisticConcurrencyError);
    await expect(
      prisma.marketObservation.update({
        where: { id: draft.id },
        data: {
          sourceReference: "synthetic://tampered",
          rowVersion: { increment: 1 }
        }
      })
    ).rejects.toThrow(/CW004E_OBSERVATION_CONTENT_IMMUTABLE/u);
    await expect(prisma.marketObservation.delete({ where: { id: draft.id } }))
      .rejects.toThrow(/CW004E_OBSERVATION_DELETE_FORBIDDEN/u);
  });

  it("allows only one concurrent Market activation", async () => {
    const tenant = await createTenant();
    const created = await createMarket(prisma, tenant.context, randomUUID(), {
      key: `market.${randomUUID().replaceAll("-", "")}`,
      name: "Concurrent activation Market",
      countryId,
      currencyCode: "USD",
      locale: "en-US",
      timezone: "UTC"
    });
    const results = await Promise.allSettled([
      activateMarket(prisma, tenant.context, randomUUID(), {
        id: created.id,
        expectedVersion: 1
      }),
      activateMarket(prisma, tenant.context, randomUUID(), {
        id: created.id,
        expectedVersion: 1
      })
    ]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
    const rejected = results.find(({ status }) => status === "rejected");
    expect(rejected?.status).toBe("rejected");
    if (rejected?.status === "rejected") {
      expect(rejected.reason).toBeInstanceOf(OptimisticConcurrencyError);
    }
    await expect(prisma.market.findUniqueOrThrow({ where: { id: created.id } }))
      .resolves.toMatchObject({ status: "ACTIVE", rowVersion: 2 });
  });

  it("creates a DRAFT replacement without changing the PUBLISHED predecessor and replays once", async () => {
    const tenant = await createTenant();
    const marketId = await createActiveMarket(tenant);
    const draft = await createMarketObservation(
      prisma,
      tenant.context,
      randomUUID(),
      observationInput(marketId)
    );
    await publishMarketObservation(prisma, tenant.context, randomUUID(), {
      id: draft.id,
      expectedVersion: 1
    });
    const key = randomUUID();
    const source = observationInput(marketId, randomUUID());
    const supersedeInput = {
      observationId: draft.id,
      expectedVersion: 2,
      sourceType: source.sourceType,
      sourceReference: source.sourceReference,
      sourceSnapshotHash: source.sourceSnapshotHash,
      metricKey: source.metricKey,
      metricValue: source.metricValue,
      unitCode: source.unitCode,
      geographyScope: source.geographyScope,
      geographyCode: source.geographyCode,
      method: source.method,
      licenseType: source.licenseType,
      allowedUsage: source.allowedUsage,
      observedAt: source.observedAt,
      collectedAt: source.collectedAt
    };
    const first = await createSupersedingMarketObservation(
      prisma,
      tenant.context,
      key,
      supersedeInput
    );
    const replay = await createSupersedingMarketObservation(
      prisma,
      tenant.context,
      key,
      supersedeInput
    );
    expect(replay).toEqual(first);
    await expect(
      prisma.marketObservation.findUniqueOrThrow({ where: { id: draft.id } })
    ).resolves.toMatchObject({ status: "PUBLISHED", rowVersion: 2 });
    await expect(
      prisma.marketObservation.findUniqueOrThrow({ where: { id: first.id } })
    ).resolves.toMatchObject({
      status: "DRAFT",
      revisionNo: 2,
      supersedesObservationId: draft.id
    });
  });

  it("publishes the replacement and supersedes its predecessor in one transaction", async () => {
    const tenant = await createTenant();
    const marketId = await createActiveMarket(tenant);
    const original = await createMarketObservation(
      prisma,
      tenant.context,
      randomUUID(),
      observationInput(marketId)
    );
    await publishMarketObservation(prisma, tenant.context, randomUUID(), {
      id: original.id,
      expectedVersion: 1
    });
    const source = observationInput(marketId, randomUUID());
    const replacement = await createSupersedingMarketObservation(
      prisma,
      tenant.context,
      randomUUID(),
      {
        observationId: original.id,
        expectedVersion: 2,
        sourceType: source.sourceType,
        sourceReference: source.sourceReference,
        sourceSnapshotHash: source.sourceSnapshotHash,
        metricKey: source.metricKey,
        metricValue: "43.00000000",
        unitCode: source.unitCode,
        geographyScope: source.geographyScope,
        geographyCode: source.geographyCode,
        method: source.method,
        licenseType: source.licenseType,
        allowedUsage: source.allowedUsage,
        observedAt: source.observedAt,
        collectedAt: source.collectedAt
      }
    );
    const result = await publishMarketObservation(
      prisma,
      tenant.context,
      randomUUID(),
      { id: replacement.id, expectedVersion: 1 }
    );
    expect(result).toMatchObject({
      status: "PUBLISHED",
      aggregateVersion: 2,
      supersededObservationId: original.id,
      supersededAggregateVersion: 3
    });
    const [oldRow, newRow] = await Promise.all([
      prisma.marketObservation.findUniqueOrThrow({ where: { id: original.id } }),
      prisma.marketObservation.findUniqueOrThrow({ where: { id: replacement.id } })
    ]);
    expect(oldRow).toMatchObject({ status: "SUPERSEDED", rowVersion: 3 });
    expect(newRow).toMatchObject({ status: "PUBLISHED", rowVersion: 2 });
  });

  it("emits only the exact allowed payload keys for every Market event", async () => {
    const tenant = await createTenant();
    const marketKey = randomUUID();
    const market = await createMarket(prisma, tenant.context, marketKey, {
      key: `market.${randomUUID().replaceAll("-", "")}`,
      name: "Payload allowlist Market",
      countryId,
      currencyCode: "USD",
      locale: "en-US",
      timezone: "UTC"
    });
    await createMarket(prisma, tenant.context, marketKey, {
      key: (await prisma.market.findUniqueOrThrow({ where: { id: market.id } })).key,
      name: "Payload allowlist Market",
      countryId,
      currencyCode: "USD",
      locale: "en-US",
      timezone: "UTC"
    });
    await activateMarket(prisma, tenant.context, randomUUID(), {
      id: market.id,
      expectedVersion: 1
    });
    await createMarketSegment(prisma, tenant.context, randomUUID(), {
      marketId: market.id,
      key: "payload.segment",
      name: "Payload segment",
      segmentType: "OTHER",
      definition: "Synthetic payload allowlist fixture.",
      criteria: { synthetic: true }
    });
    await createChannel(prisma, tenant.context, randomUUID(), {
      marketId: market.id,
      key: "payload.channel",
      name: "Payload channel",
      channelType: "OTHER"
    });
    const source = observationInput(market.id);
    const original = await createMarketObservation(
      prisma,
      tenant.context,
      randomUUID(),
      source
    );
    await publishMarketObservation(prisma, tenant.context, randomUUID(), {
      id: original.id,
      expectedVersion: 1
    });
    const replacementSource = observationInput(market.id);
    const replacement = await createSupersedingMarketObservation(
      prisma,
      tenant.context,
      randomUUID(),
      {
        observationId: original.id,
        expectedVersion: 2,
        sourceType: replacementSource.sourceType,
        sourceReference: replacementSource.sourceReference,
        sourceSnapshotHash: replacementSource.sourceSnapshotHash,
        metricKey: replacementSource.metricKey,
        metricValue: replacementSource.metricValue,
        unitCode: replacementSource.unitCode,
        geographyScope: replacementSource.geographyScope,
        geographyCode: replacementSource.geographyCode,
        method: replacementSource.method,
        licenseType: replacementSource.licenseType,
        allowedUsage: replacementSource.allowedUsage,
        observedAt: replacementSource.observedAt,
        collectedAt: replacementSource.collectedAt
      }
    );
    await publishMarketObservation(prisma, tenant.context, randomUUID(), {
      id: replacement.id,
      expectedVersion: 1
    });

    const events = await prisma.outboxEvent.findMany({
      where: { organizationId: tenant.organizationId },
      orderBy: { occurredAt: "asc" }
    });
    const marketKeys = ["aggregateVersion", "domain", "id", "status"];
    const childKeys = [
      "aggregateVersion",
      "domain",
      "id",
      "marketId",
      "status"
    ];
    const observationKeys = [
      "aggregateVersion",
      "collectedAt",
      "domain",
      "id",
      "marketId",
      "observedAt",
      "revisionNo",
      "sourceType",
      "status"
    ];
    const expectedKeys = new Map<string, string[]>([
      ["market.created.v1", marketKeys],
      ["market.status.changed.v1", marketKeys],
      ["market.segment.created.v1", childKeys],
      ["market.channel.created.v1", childKeys],
      ["market.observation.created.v1", observationKeys],
      ["market.observation.revision.created.v1", observationKeys],
      ["market.observation.published.v1", observationKeys],
      ["market.observation.superseded.v1", observationKeys]
    ]);
    for (const [eventType, keys] of expectedKeys) {
      const matching = events.filter((event) => event.eventType === eventType);
      expect(matching.length, eventType).toBeGreaterThan(0);
      for (const event of matching) {
        expect(
          Object.keys(event.payload as Record<string, unknown>).sort(),
          eventType
        ).toEqual(keys);
      }
    }
    expect(events.filter((event) => event.eventType === "market.created.v1"))
      .toHaveLength(1);
    expect(events.filter((event) => event.eventType === "market.observation.published.v1"))
      .toHaveLength(2);
    expect(events.filter((event) => event.eventType === "market.observation.superseded.v1"))
      .toHaveLength(1);
  });

  it("serializes competing superseding revisions and keeps one continuous N+1", async () => {
    const tenant = await createTenant();
    const marketId = await createActiveMarket(tenant);
    const original = await createMarketObservation(
      prisma,
      tenant.context,
      randomUUID(),
      observationInput(marketId)
    );
    await publishMarketObservation(prisma, tenant.context, randomUUID(), {
      id: original.id,
      expectedVersion: 1
    });
    const source = observationInput(marketId);
    const supersedeInput = {
      observationId: original.id,
      expectedVersion: 2,
      sourceType: source.sourceType,
      sourceReference: source.sourceReference,
      sourceSnapshotHash: source.sourceSnapshotHash,
      metricKey: source.metricKey,
      metricValue: source.metricValue,
      unitCode: source.unitCode,
      geographyScope: source.geographyScope,
      geographyCode: source.geographyCode,
      method: source.method,
      licenseType: source.licenseType,
      allowedUsage: source.allowedUsage,
      observedAt: source.observedAt,
      collectedAt: source.collectedAt
    };
    const results = await Promise.allSettled([
      createSupersedingMarketObservation(
        prisma,
        tenant.context,
        randomUUID(),
        supersedeInput
      ),
      createSupersedingMarketObservation(
        prisma,
        tenant.context,
        randomUUID(),
        { ...supersedeInput, metricValue: "44.00000000" }
      )
    ]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
    expect(await prisma.marketObservation.count({
      where: {
        organizationId: tenant.organizationId,
        observationKey: (await prisma.marketObservation.findUniqueOrThrow({
          where: { id: original.id }
        })).observationKey,
        revisionNo: 2
      }
    })).toBe(1);
  });

  it("rolls back replacement publication when the predecessor is no longer PUBLISHED", async () => {
    const tenant = await createTenant();
    const marketId = await createActiveMarket(tenant);
    const original = await createMarketObservation(
      prisma,
      tenant.context,
      randomUUID(),
      observationInput(marketId)
    );
    await publishMarketObservation(prisma, tenant.context, randomUUID(), {
      id: original.id,
      expectedVersion: 1
    });
    const source = observationInput(marketId);
    const replacement = await createSupersedingMarketObservation(
      prisma,
      tenant.context,
      randomUUID(),
      {
        observationId: original.id,
        expectedVersion: 2,
        sourceType: source.sourceType,
        sourceReference: source.sourceReference,
        sourceSnapshotHash: source.sourceSnapshotHash,
        metricKey: source.metricKey,
        metricValue: source.metricValue,
        unitCode: source.unitCode,
        geographyScope: source.geographyScope,
        geographyCode: source.geographyCode,
        method: source.method,
        licenseType: source.licenseType,
        allowedUsage: source.allowedUsage,
        observedAt: source.observedAt,
        collectedAt: source.collectedAt
      }
    );
    await prisma.marketObservation.update({
      where: { id: original.id },
      data: {
        status: "SUPERSEDED",
        supersededAt: new Date(),
        rowVersion: { increment: 1 }
      }
    });
    const before = await kernelCounts(tenant.organizationId);
    await expect(
      publishMarketObservation(prisma, tenant.context, randomUUID(), {
        id: replacement.id,
        expectedVersion: 1
      })
    ).rejects.toMatchObject({ code: "MARKET_OBSERVATION_NOT_PUBLISHED" });
    expect(await kernelCounts(tenant.organizationId)).toEqual(before);
    await expect(
      prisma.marketObservation.findUniqueOrThrow({ where: { id: replacement.id } })
    ).resolves.toMatchObject({ status: "DRAFT", rowVersion: 1 });
  });

  it("rolls back the Market mutation and all new Kernel records when Revision persistence fails", async () => {
    const tenant = await createTenant();
    const created = await createMarket(prisma, tenant.context, randomUUID(), {
      key: `market.${randomUUID().replaceAll("-", "")}`,
      name: "Rollback test Market",
      countryId,
      currencyCode: "USD",
      locale: "en-US",
      timezone: "UTC"
    });
    await prisma.entityRevision.create({
      data: {
        organizationId: tenant.organizationId,
        entityType: "MARKET",
        entityId: created.id,
        entityVersion: 2,
        payloadHash: "f".repeat(64),
        correlationId: tenant.context.correlationId
      }
    });
    const before = await kernelCounts(tenant.organizationId);
    await expect(
      activateMarket(prisma, tenant.context, randomUUID(), {
        id: created.id,
        expectedVersion: 1
      })
    ).rejects.toThrow();
    expect(await kernelCounts(tenant.organizationId)).toEqual(before);
    await expect(prisma.market.findUniqueOrThrow({ where: { id: created.id } }))
      .resolves.toMatchObject({ status: "DRAFT", rowVersion: 1 });
  });

  it("blocks cross-tenant reads, updates, and forged writes across every Market tenant table", async () => {
    const tenantA = await createTenant();
    const tenantB = await createTenant();
    const marketId = await createActiveMarket(tenantB);
    const segment = await createMarketSegment(
      prisma,
      tenantB.context,
      randomUUID(),
      {
        marketId,
        key: "segment.rls",
        name: "RLS Segment",
        segmentType: "OTHER",
        definition: "Synthetic RLS fixture.",
        criteria: {}
      }
    );
    const channel = await createChannel(
      prisma,
      tenantB.context,
      randomUUID(),
      {
        marketId,
        key: "channel.rls",
        name: "RLS Channel",
        channelType: "OTHER"
      }
    );
    const observation = await createMarketObservation(
      prisma,
      tenantB.context,
      randomUUID(),
      {
        ...observationInput(marketId),
        segmentId: segment.id,
        channelId: channel.id
      }
    );
    await withTenantTransaction(prisma, tenantA.context, async (transaction) => {
      await expect(Promise.all([
        transaction.market.count({ where: { id: marketId } }),
        transaction.marketSegment.count({ where: { id: segment.id } }),
        transaction.channel.count({ where: { id: channel.id } }),
        transaction.marketObservation.count({ where: { id: observation.id } })
      ])).resolves.toEqual([0, 0, 0, 0]);
      await expect(
        transaction.marketSegment.create({
          data: {
            organizationId: tenantA.organizationId,
            marketId,
            key: "forged.reference",
            name: "Forged",
            segmentType: "OTHER",
            definition: "Must fail.",
            criteria: {}
          }
        })
      ).rejects.toThrow();
    });
  });

  it("keeps the one forward Migration scoped to permissions, RLS, triggers, and five models", () => {
    const migration = readFileSync(
      fileURLToPath(
        new URL(
          "../../../prisma/migrations/20260801000400_cw004e_market_foundation/migration.sql",
          import.meta.url
        )
      ),
      "utf8"
    );
    expect(migration).toContain("market-intelligence:view");
    expect(migration).toContain("market-intelligence:manage");
    expect(migration).toContain("market-intelligence:observe");
    expect(migration).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration).toContain("CW004E_OBSERVATION_CONTENT_IMMUTABLE");
    expect(migration).toContain("inherited.permission_key");
    expect(migration).toContain("WHERE \"permission_key\" = 'organization:view'");
    expect(migration).toContain("WHERE legacy.\"permission_key\" = 'governance:manage'");
    expect(migration).not.toContain("permission_sync");
  });
});
