import { randomUUID } from "node:crypto";
import type { Server } from "node:http";

import type { INestApplication } from "@nestjs/common";
import type { AuthTokenResponse, CommercialCatalogItemResponse, CommercialCommandResponse, CommercialOfferResponse, CreateCommercialCatalogItemRequest, CreateCommercialOfferRequest } from "@omnicommerce/contracts";
import { PrismaClient } from "@omnicommerce/database";
import { createApprovedCommerceIntent, createCommercialTestFixture, createCompletedCommerceAdapter, type CommercialTestFixture } from "@omnicommerce/database/commercial-test-support";
import { createTemporaryPostgresDatabase, type TemporaryPostgresDatabase } from "@omnicommerce/database/test-support";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from "vitest";

const PASSWORD = "synthetic CW-004F-A HTTP password";
const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const originalDatabaseUrl = process.env.DATABASE_URL;
const originalMigrationDatabaseUrl = process.env.MIGRATION_DATABASE_URL;

describe("CW-004F-A Commercial Catalog HTTP surface", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaClient;
  let database: TemporaryPostgresDatabase;
  let fetchSpy: MockInstance<typeof fetch>;
  let fixture: CommercialTestFixture;
  let otherFixture: CommercialTestFixture;
  let roleId: string;
  let otherRoleId: string;
  let token: string;
  let otherToken: string;
  let intentId: string;
  let adapterId: string;
  let activeCatalogId: string;

  const auth = (value = token): Record<string, string> => ({ Authorization: `Bearer ${value}` });
  const catalogBody = (): CreateCommercialCatalogItemRequest => ({ sourceIntentId: intentId, sourceAdapterRequestId: adapterId, itemType: "PRODUCT", classificationKey: `synthetic.catalog.${randomUUID().replaceAll("-", "")}`, title: "Synthetic governed catalog item", description: "A synthetic internal catalog definition with no downstream execution capability.", specificationSchema: { type: "object", properties: { mode: { type: "string" } } }, ownerMemberId: fixture.memberId });
  const offerBody = (catalogItemId = activeCatalogId): CreateCommercialOfferRequest => ({ catalogItemId, offerType: "ONE_TIME", fulfillmentModel: "REMOTE_SERVICE", title: "Synthetic governed offer", summary: "A bounded internal offer definition without executable commercial operations.", scopeOfSupply: "Provide the governed synthetic service scope described by the active catalog item.", eligibilityCriteria: "Available only to synthetic subjects satisfying the governed qualification rules.", serviceLevelTerms: "Service levels are represented as non-executable terms for deterministic testing.", customerResponsibilities: "The synthetic customer supplies required non-sensitive test inputs and approvals.", providerResponsibilities: "The synthetic provider performs only the governed internal service definition.", exclusions: "No external execution, publication, financial commitment, or fulfillment occurs.", ownerMemberId: fixture.memberId });
  async function grant(key: string, organizationId = fixture.organizationId, role = roleId): Promise<void> { await prisma.rolePermission.upsert({ where: { organizationId_roleId_permissionKey: { organizationId, roleId: role, permissionKey: key } }, create: { organizationId, roleId: role, permissionKey: key }, update: {} }); }
  async function createCatalog(body = catalogBody()): Promise<{ id: string; version: number }> { const response = await request(server).post("/api/v1/commerce-catalog-items").set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v3"').send(body).expect(201); return { id: (response.body as CommercialCommandResponse).data.id, version: (response.body as CommercialCommandResponse).data.version }; }

  beforeAll(async () => {
    database = await createTemporaryPostgresDatabase({ prefix: "cw004fa_api", ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl }) });
    process.env.DATABASE_URL = database.databaseUrl; process.env.MIGRATION_DATABASE_URL = database.databaseUrl; process.env.NODE_ENV = "test"; process.env.AUTH_JWT_SECRET = "test-placeholder-secret-with-32-characters"; process.env.AUTH_REFRESH_COOKIE_SECURE = "false"; process.env.MINIO_APP_ACCESS_KEY ??= "omnicommerce-app"; process.env.MINIO_APP_SECRET_KEY ??= "local-app-development-only";
    fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("External network access is prohibited in CW-004F-A tests."));
    const [appModule, passwordModule, healthModule] = await Promise.all([import("../src/app.module.js"), import("../src/auth/password.service.js"), import("../src/dependency-health.service.js")]);
    const module = await Test.createTestingModule({ imports: [appModule.AppModule] }).overrideProvider(healthModule.DependencyHealthService).useValue({ check: () => Promise.resolve({ database: "ok", redis: "ok", objectStorage: "ok" }) }).compile();
    app = module.createNestApplication(); await app.init(); server = app.getHttpServer() as Server;
    prisma = new PrismaClient({ datasourceUrl: database.databaseUrl }); await prisma.$connect();
    const country = await prisma.country.create({ data: { alpha2: "XG", alpha3: "XXG", numericCode: "991", name: "Synthetic Catalog HTTP Country" } });
    fixture = await createCommercialTestFixture(prisma, country.id, "cw004fahttp"); otherFixture = await createCommercialTestFixture(prisma, country.id, "cw004faother");
    const hash = await app.get(passwordModule.PasswordService).hashPassword(PASSWORD); await prisma.userAccount.updateMany({ where: { id: { in: [fixture.userId, otherFixture.userId] } }, data: { passwordHash: hash } });
    const [role, otherRole] = await Promise.all([prisma.role.create({ data: { organizationId: fixture.organizationId, key: `cw004fa-${randomUUID()}`, name: "Catalog role" } }), prisma.role.create({ data: { organizationId: otherFixture.organizationId, key: `cw004fa-other-${randomUUID()}`, name: "Other role" } })]); roleId = role.id; otherRoleId = otherRole.id;
    await Promise.all([prisma.memberRole.create({ data: { organizationId: fixture.organizationId, memberId: fixture.memberId, roleId } }), prisma.memberRole.create({ data: { organizationId: otherFixture.organizationId, memberId: otherFixture.memberId, roleId: otherRoleId } })]);
    intentId = await createApprovedCommerceIntent(prisma, fixture); adapterId = await createCompletedCommerceAdapter(prisma, fixture, intentId);
    const [user, otherUser] = await Promise.all([prisma.userAccount.findUniqueOrThrow({ where: { id: fixture.userId } }), prisma.userAccount.findUniqueOrThrow({ where: { id: otherFixture.userId } })]);
    const login = await request(server).post("/api/v1/auth/login").send({ email: user.emailNormalized, password: PASSWORD, organizationId: fixture.organizationId }).expect(200); token = (login.body as AuthTokenResponse).data.accessToken;
    const otherLogin = await request(server).post("/api/v1/auth/login").send({ email: otherUser.emailNormalized, password: PASSWORD, organizationId: otherFixture.organizationId }).expect(200); otherToken = (otherLogin.body as AuthTokenResponse).data.accessToken;
  }, 120_000);

  afterAll(async () => { fetchSpy?.mockRestore(); try { await app?.close(); await prisma?.$disconnect(); } finally { await database?.drop(); if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = originalDatabaseUrl; if (originalMigrationDatabaseUrl === undefined) delete process.env.MIGRATION_DATABASE_URL; else process.env.MIGRATION_DATABASE_URL = originalMigrationDatabaseUrl; } }, 120_000);

  it("returns 401 unauthenticated and 403 without dedicated permissions", async () => { await request(server).get("/api/v1/commerce-catalog-items").expect(401); await request(server).get("/api/v1/commerce-catalog-items").set(auth()).expect(403); await request(server).post("/api/v1/commerce-catalog-items").set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v3"').send(catalogBody()).expect(403); });

  it("creates strict Catalog items with canonical replay, ETag and no network", async () => { await grant("commerce-catalog:view"); await grant("commerce-catalog:manage"); const body = catalogBody(); const key = randomUUID(); const beforeNetwork = fetchSpy.mock.calls.length; const first = await request(server).post("/api/v1/commerce-catalog-items").set(auth()).set("Idempotency-Key", key).set("If-Match", '"v3"').send({ ...body, title: `  ${body.title}  ` }).expect(201); expect(first.headers.etag).toBe('"v1"'); expect(first.headers["cache-control"]).toBe("no-store"); const replay = await request(server).post("/api/v1/commerce-catalog-items").set(auth()).set("Idempotency-Key", key).set("If-Match", '"v3"').send(body).expect(201); expect(replay.body).toEqual(first.body); await request(server).post("/api/v1/commerce-catalog-items").set(auth()).set("Idempotency-Key", key).set("If-Match", '"v3"').send({ ...body, title: "Different governed catalog title" }).expect(409); await request(server).post("/api/v1/commerce-catalog-items").set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", 'W/"v3"').send(body).expect(422); await request(server).post("/api/v1/commerce-catalog-items").set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v3"').send({ ...body, organizationId: fixture.organizationId }).expect(422); expect(fetchSpy.mock.calls).toHaveLength(beforeNetwork); });

  it("updates and reviews Catalog items while list responses stay redacted", async () => { await grant("commerce-catalog:review"); const created = await createCatalog(); await request(server).patch(`/api/v1/commerce-catalog-items/${created.id}`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({ title: "  Updated governed catalog title  " }).expect(200).expect("ETag", '"v2"'); await request(server).post(`/api/v1/commerce-catalog-items/${created.id}/submit`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v2"').send({}).expect(200); const active = await request(server).post(`/api/v1/commerce-catalog-items/${created.id}/activate`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v3"').send({ reason: "Human activation for governed offer definition." }).expect(200); expect(active.headers.etag).toBe('"v4"'); activeCatalogId = created.id; const list = await request(server).get("/api/v1/commerce-catalog-items").set(auth()).expect(200); const listed = (list.body as { data: Array<Record<string, unknown>> }).data.find(({ id }) => id === created.id)!; for (const hidden of ["description", "specificationSchema", "reviewReason"]) expect(listed).not.toHaveProperty(hidden); const detail = await request(server).get(`/api/v1/commerce-catalog-items/${created.id}`).set(auth()).expect(200); const data = (detail.body as CommercialCatalogItemResponse).data; expect(data).toMatchObject({ id: created.id, status: "ACTIVE", title: "Updated governed catalog title" }); expect(data).toHaveProperty("specificationSchema"); });

  it("runs the Offer lifecycle with strict updates, redacted lists and frozen snapshots", async () => { await grant("commerce-offer:view"); await grant("commerce-offer:manage"); await grant("commerce-offer:review"); const body = offerBody(); const created = await request(server).post("/api/v1/commerce-offers").set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v4"').send(body).expect(201); const id = (created.body as CommercialCommandResponse).data.id; expect(created.headers.etag).toBe('"v1"'); await request(server).patch(`/api/v1/commerce-offers/${id}`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({ summary: "  Updated governed synthetic offer summary with no execution side effects.  " }).expect(200).expect("ETag", '"v2"'); for (const [action, version, reason] of [["ready", 2, undefined], ["submit", 3, undefined], ["approve", 4, "Human approval of the internal offer definition."], ["archive", 5, undefined]] as const) await request(server).post(`/api/v1/commerce-offers/${id}/${action}`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", `"v${version}"`).send(reason === undefined ? {} : { reason }).expect(200); const list = await request(server).get("/api/v1/commerce-offers").set(auth()).expect(200); const listed = (list.body as { data: Array<Record<string, unknown>> }).data.find(({ id: value }) => value === id)!; for (const hidden of ["scopeOfSupply", "serviceLevelTerms", "customerResponsibilities", "providerResponsibilities", "exclusions", "reviewReason"]) expect(listed).not.toHaveProperty(hidden); const detail = await request(server).get(`/api/v1/commerce-offers/${id}`).set(auth()).expect(200); const data = (detail.body as CommercialOfferResponse).data; expect(data).toMatchObject({ id, status: "ARCHIVED", catalogItemId: activeCatalogId }); expect(data).toHaveProperty("scopeOfSupply"); expect(fetchSpy).not.toHaveBeenCalled(); });

  it("returns 404 across tenants and rejects Tenant or downstream field injection", async () => { await grant("commerce-catalog:view", otherFixture.organizationId, otherRoleId); await request(server).get(`/api/v1/commerce-catalog-items/${activeCatalogId}`).set(auth(otherToken)).expect(404); await request(server).post("/api/v1/commerce-offers").set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v4"').send({ ...offerBody(), organizationId: fixture.organizationId }).expect(422); for (const forbidden of ["price", "inventory", "order", "payment", "listing"]) await request(server).post("/api/v1/commerce-offers").set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v4"').send({ ...offerBody(), [forbidden]: "forbidden" }).expect(422); });
});
