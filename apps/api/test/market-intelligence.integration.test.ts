import { randomUUID } from "node:crypto";
import type { Server } from "node:http";

import type { INestApplication } from "@nestjs/common";
import type {
  AuthTokenResponse,
  CountryListResponse,
  CountryResponse,
  CreateMarketObservationRequest,
  CreateMarketRequest,
  MarketCommandResponse,
  MarketListResponse,
  MarketObservationResponse,
  SupersedeMarketObservationRequest
} from "@omnicommerce/contracts";
import { PrismaClient } from "@omnicommerce/database";
import {
  createTemporaryPostgresDatabase,
  type TemporaryPostgresDatabase
} from "@omnicommerce/database/test-support";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";

const PASSWORD = "synthetic CW-004E-B HTTP password";
const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const originalDatabaseUrl = process.env.DATABASE_URL;
const originalMigrationDatabaseUrl = process.env.MIGRATION_DATABASE_URL;

describe("CW-004E-B Market Intelligence HTTP surface", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaClient;
  let accessToken: string;
  let organizationId: string;
  let otherOrganizationId: string;
  let roleId: string;
  let countryId: string;
  let fetchSpy: MockInstance<typeof fetch>;
  let testDatabase: TemporaryPostgresDatabase;

  const auth = (): { Authorization: string } => ({
    Authorization: `Bearer ${accessToken}`
  });

  const marketBody = (): CreateMarketRequest => ({
    key: `market.${randomUUID().replaceAll("-", "")}`,
    name: "Synthetic HTTP Market",
    countryId,
    currencyCode: "USD",
    locale: "en-US",
    timezone: "America/New_York"
  });

  const observationBody = (
    marketId: string
  ): CreateMarketObservationRequest => ({
    marketId,
    observationKey: `demand.${randomUUID().replaceAll("-", "")}`,
    sourceType: "SYNTHETIC_DATASET",
    sourceReference: `synthetic://http/${randomUUID()}`,
    sourceSnapshotHash: "c".repeat(64),
    metricKey: "market.demand.index",
    metricValue: "91.25000000",
    unitCode: "INDEX",
    geographyScope: "COUNTRY",
    geographyCode: "US",
    method: "Deterministic synthetic HTTP fixture.",
    licenseType: "SYNTHETIC_TEST_ONLY",
    allowedUsage: { analysis: true },
    observedAt: "2026-08-01T00:00:00.000Z",
    collectedAt: "2026-08-01T01:00:00.000Z"
  });

  async function grant(permissionKey: string): Promise<void> {
    await prisma.rolePermission.upsert({
      where: {
        organizationId_roleId_permissionKey: {
          organizationId,
          roleId,
          permissionKey
        }
      },
      create: { organizationId, roleId, permissionKey },
      update: {}
    });
  }

  async function createActiveMarket(): Promise<string> {
    const created = await request(server)
      .post("/api/v1/markets")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(marketBody())
      .expect(201);
    const id = (created.body as MarketCommandResponse).data.id;
    await request(server)
      .post(`/api/v1/markets/${id}/activate`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    return id;
  }

  beforeAll(async () => {
    testDatabase = await createTemporaryPostgresDatabase({
      prefix: "cw004eb_api",
      ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl })
    });
    process.env.DATABASE_URL = testDatabase.databaseUrl;
    process.env.MIGRATION_DATABASE_URL = testDatabase.databaseUrl;
    process.env.NODE_ENV = "test";
    process.env.MINIO_APP_ACCESS_KEY ??= "omnicommerce-app";
    process.env.MINIO_APP_SECRET_KEY ??= "local-app-development-only";
    process.env.AUTH_JWT_SECRET = "test-placeholder-secret-with-32-characters";
    process.env.AUTH_REFRESH_COOKIE_SECURE = "false";
    fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("External network access is prohibited in CW-004E-B tests.")
    );
    const [appModule, passwordModule, healthModule] = await Promise.all([
      import("../src/app.module.js"),
      import("../src/auth/password.service.js"),
      import("../src/dependency-health.service.js")
    ]);
    const module = await Test.createTestingModule({ imports: [appModule.AppModule] })
      .overrideProvider(healthModule.DependencyHealthService)
      .useValue({
        check: () => Promise.resolve({
          database: "ok",
          redis: "ok",
          objectStorage: "ok"
        })
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
    server = app.getHttpServer() as Server;
    prisma = new PrismaClient({ datasourceUrl: testDatabase.databaseUrl });
    await prisma.$connect();
    const [organization, otherOrganization] = await Promise.all([
      prisma.organization.create({
        data: { name: `CW-004E-B HTTP ${randomUUID()}` }
      }),
      prisma.organization.create({
        data: { name: `CW-004E-B HTTP other ${randomUUID()}` }
      })
    ]);
    organizationId = organization.id;
    otherOrganizationId = otherOrganization.id;
    const passwordHash = await app
      .get(passwordModule.PasswordService)
      .hashPassword(PASSWORD);
    const user = await prisma.userAccount.create({
      data: {
        emailNormalized: `cw004e-b-${randomUUID()}@example.invalid`,
        displayName: "CW-004E-B synthetic user",
        passwordHash
      }
    });
    const member = await prisma.organizationMember.create({
      data: { organizationId, userId: user.id }
    });
    const role = await prisma.role.create({
      data: {
        organizationId,
        key: `cw004e-b-${randomUUID()}`,
        name: "CW-004E-B HTTP role"
      }
    });
    roleId = role.id;
    await prisma.memberRole.create({
      data: { organizationId, memberId: member.id, roleId }
    });
    countryId = (await prisma.country.create({
      data: {
        alpha2: "ZZ",
        alpha3: "ZZZ",
        numericCode: "999",
        name: "CW-004E-B synthetic HTTP Country"
      }
    })).id;
    const login = await request(server)
      .post("/api/v1/auth/login")
      .send({
        email: user.emailNormalized,
        password: PASSWORD,
        organizationId
      })
      .expect(200);
    accessToken = (login.body as AuthTokenResponse).data.accessToken;
  });

  afterAll(async () => {
    fetchSpy?.mockRestore();
    try {
      await app?.close();
      await prisma?.$disconnect();
    } finally {
      await testDatabase?.drop();
      if (originalDatabaseUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = originalDatabaseUrl;
      }
      if (originalMigrationDatabaseUrl === undefined) {
        delete process.env.MIGRATION_DATABASE_URL;
      } else {
        process.env.MIGRATION_DATABASE_URL = originalMigrationDatabaseUrl;
      }
    }
  });

  it("requires authentication and the dedicated view permission", async () => {
    await request(server).get("/api/v1/countries").expect(401);
    await request(server).get("/api/v1/countries").set(auth()).expect(403);
    await grant("market-intelligence:view");
    const response = await request(server)
      .get("/api/v1/countries?limit=1")
      .set(auth())
      .expect(200);
    expect(response.headers.etag).toMatch(/^"sha256-[0-9a-f]{64}"$/u);
    expect(response.headers.etag).not.toBe('"v1"');
    expect(response.headers.etag).not.toMatch(/^W\//u);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect((response.body as CountryListResponse).data).toHaveLength(1);
    const country = await request(server)
      .get(`/api/v1/countries/${countryId}`)
      .set(auth())
      .expect(200);
    const repeatedCountry = await request(server)
      .get(`/api/v1/countries/${countryId}`)
      .set(auth())
      .expect(200);
    expect((country.body as CountryResponse).data.id).toBe(countryId);
    expect(repeatedCountry.headers.etag).toBe(country.headers.etag);
    expect(country.headers.etag).toMatch(/^"sha256-[0-9a-f]{64}"$/u);
  });

  it("requires manage permission, rejects Tenant injection, then creates and replays a Market", async () => {
    await request(server)
      .post("/api/v1/markets")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(marketBody())
      .expect(403);
    await grant("market-intelligence:manage");
    const invalidTimezone = await request(server)
      .post("/api/v1/markets")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({ ...marketBody(), timezone: "Invalid/Nowhere" })
      .expect(422);
    expect(invalidTimezone.body).toMatchObject({ code: "VALIDATION_FAILED" });
    await request(server)
      .post("/api/v1/markets")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({ ...marketBody(), organizationId: otherOrganizationId })
      .expect(422);
    const body = marketBody();
    const key = randomUUID();
    const first = await request(server)
      .post("/api/v1/markets")
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    const replay = await request(server)
      .post("/api/v1/markets")
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    expect(first.headers.etag).toBe('"v1"');
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(replay.body).toEqual(first.body);
    const conflict = await request(server)
      .post("/api/v1/markets")
      .set(auth())
      .set("Idempotency-Key", key)
      .send({ ...body, name: "Different request" })
      .expect(409);
    expect(conflict.body).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("enforces strong If-Match and optimistic concurrency on Market activation", async () => {
    const created = await request(server)
      .post("/api/v1/markets")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(marketBody())
      .expect(201);
    const id = (created.body as MarketCommandResponse).data.id;
    await request(server)
      .post(`/api/v1/markets/${id}/activate`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", 'W/"v1"')
      .send({})
      .expect(422);
    const activated = await request(server)
      .post(`/api/v1/markets/${id}/activate`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    expect(activated.headers.etag).toBe('"v2"');
    const stale = await request(server)
      .post(`/api/v1/markets/${id}/activate`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(409);
    expect(stale.body).toMatchObject({ code: "CONCURRENCY_CONFLICT" });
  });

  it("creates and lists tenant Segments and Channels without accepting path overrides", async () => {
    const marketId = await createActiveMarket();
    const segment = await request(server)
      .post(`/api/v1/markets/${marketId}/segments`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        key: "segment.export",
        name: "Export factories",
        segmentType: "CUSTOMER",
        definition: "Synthetic HTTP segment.",
        criteria: { synthetic: true }
      })
      .expect(201);
    const channel = await request(server)
      .post(`/api/v1/markets/${marketId}/channels`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        key: "channel.marketplace",
        name: "Synthetic marketplace",
        channelType: "MARKETPLACE"
      })
      .expect(201);
    expect((segment.body as MarketCommandResponse).data.resourceType).toBe(
      "MARKET_SEGMENT"
    );
    expect((channel.body as MarketCommandResponse).data.resourceType).toBe(
      "MARKET_CHANNEL"
    );
    await request(server)
      .post(`/api/v1/markets/${marketId}/segments`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        marketId: otherOrganizationId,
        key: "segment.injected",
        name: "Injected",
        segmentType: "OTHER",
        definition: "Must fail.",
        criteria: {}
      })
      .expect(422);
    await request(server)
      .get(`/api/v1/markets/${marketId}/segments?limit=100`)
      .set(auth())
      .expect(200);
    await request(server)
      .get(`/api/v1/markets/${marketId}/channels?limit=100`)
      .set(auth())
      .expect(200);
  });

  it("requires observe permission and validates the complete Observation contract", async () => {
    const marketId = await createActiveMarket();
    await request(server)
      .post("/api/v1/market-observations")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(observationBody(marketId))
      .expect(403);
    await grant("market-intelligence:observe");
    const invalid = await request(server)
      .post("/api/v1/market-observations")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({ ...observationBody(marketId), metricValue: 12.5 })
      .expect(422);
    expect(invalid.body).toMatchObject({ code: "VALIDATION_FAILED" });
    const created = await request(server)
      .post("/api/v1/market-observations")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(observationBody(marketId))
      .expect(201);
    expect(created.headers.etag).toBe('"v1"');
    expect(created.body).not.toHaveProperty("data.sourceReference");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("publishes and revises an Observation without overwriting history", async () => {
    const marketId = await createActiveMarket();
    const body = observationBody(marketId);
    const created = await request(server)
      .post("/api/v1/market-observations")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(body)
      .expect(201);
    const originalId = (created.body as MarketCommandResponse).data.id;
    const published = await request(server)
      .post(`/api/v1/market-observations/${originalId}/publish`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    expect(published.headers.etag).toBe('"v2"');
    const replacementSource = observationBody(marketId);
    const replacementBody: SupersedeMarketObservationRequest = {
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
    };
    const replacement = await request(server)
      .post(`/api/v1/market-observations/${originalId}/supersede`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v2"')
      .send({ ...replacementBody, metricValue: "92.00000000" })
      .expect(201);
    const replacementId = (replacement.body as MarketCommandResponse).data.id;
    expect((replacement.body as MarketCommandResponse).data).toMatchObject({
      revisionNo: 2,
      status: "DRAFT"
    });
    await request(server)
      .post(`/api/v1/market-observations/${replacementId}/publish`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    const [oldResponse, newResponse] = await Promise.all([
      request(server).get(`/api/v1/market-observations/${originalId}`).set(auth()),
      request(server).get(`/api/v1/market-observations/${replacementId}`).set(auth())
    ]);
    expect((oldResponse.body as MarketObservationResponse).data).toMatchObject({
      status: "SUPERSEDED",
      version: 3
    });
    expect((newResponse.body as MarketObservationResponse).data).toMatchObject({
      status: "PUBLISHED",
      version: 2,
      metricValue: "92"
    });
  });

  it("hides other-tenant resources and returns stable Problems", async () => {
    const otherMarket = await prisma.market.create({
      data: {
        organizationId: otherOrganizationId,
        key: `other.${randomUUID().replaceAll("-", "")}`,
        name: "Other tenant Market",
        countryId,
        currencyCode: "USD",
        locale: "en-US",
        timezone: "UTC"
      }
    });
    await request(server)
      .get(`/api/v1/markets/${otherMarket.id}`)
      .set(auth())
      .expect(404);
    const invalidReference = await request(server)
      .post("/api/v1/market-observations")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(observationBody(otherMarket.id))
      .expect(422);
    expect(invalidReference.body as Record<string, unknown>).toMatchObject({
      code: "INVALID_REFERENCE"
    });
  });

  it("paginates Markets with a stable opaque cursor", async () => {
    await createActiveMarket();
    await createActiveMarket();
    const first = await request(server)
      .get("/api/v1/markets?limit=1")
      .set(auth())
      .expect(200);
    const firstBody = first.body as MarketListResponse;
    expect(firstBody.data).toHaveLength(1);
    expect(firstBody.meta.nextCursor).toEqual(expect.any(String));
    expect(first.headers.etag).toMatch(/^"sha256-[0-9a-f]{64}"$/u);
    expect(first.headers.etag).not.toBe('"v1"');
    expect(first.headers.etag).not.toMatch(/^W\//u);
    const repeatedFirst = await request(server)
      .get("/api/v1/markets?limit=1")
      .set(auth())
      .expect(200);
    expect(repeatedFirst.headers.etag).toBe(first.headers.etag);
    const second = await request(server)
      .get(`/api/v1/markets?limit=1&cursor=${encodeURIComponent(firstBody.meta.nextCursor as string)}`)
      .set(auth())
      .expect(200);
    const secondBody = second.body as MarketListResponse;
    expect(secondBody.data).toHaveLength(1);
    expect(secondBody.data[0]?.id).not.toBe(firstBody.data[0]?.id);
    expect(second.headers.etag).not.toBe(first.headers.etag);

    const beforeChange = await request(server)
      .get("/api/v1/markets?limit=100")
      .set(auth())
      .expect(200);
    await createActiveMarket();
    const afterChange = await request(server)
      .get("/api/v1/markets?limit=100")
      .set(auth())
      .expect(200);
    expect(afterChange.headers.etag).not.toBe(beforeChange.headers.etag);
  });
});
