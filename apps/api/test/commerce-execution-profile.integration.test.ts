import { randomUUID } from "node:crypto";
import type { Server } from "node:http";

import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { AuthTokenResponse, CommerceExecutionProfileCommandResponse, CommerceExecutionProfileListResponse, CommerceExecutionProfileResponse, CreateCommerceExecutionProfileRequest } from "@omnicommerce/contracts";
import { PrismaClient } from "@omnicommerce/database";
import { createCommercialTestFixture, type CommercialTestFixture } from "@omnicommerce/database/commercial-test-support";
import { createTemporaryPostgresDatabase, type TemporaryPostgresDatabase } from "@omnicommerce/database/test-support";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const originalDatabaseUrl = process.env.DATABASE_URL;
const originalMigrationDatabaseUrl = process.env.MIGRATION_DATABASE_URL;
const PASSWORD = "synthetic-execution-profile-password-123";
let database: TemporaryPostgresDatabase;
let app: INestApplication;
let server: Server;
let prisma: PrismaClient;
let fixture: CommercialTestFixture;
let other: CommercialTestFixture;
let roleId: string;
let otherRoleId: string;
let token: string;
let otherToken: string;
let fetchSpy: MockInstance;

const auth = (value = token): { Authorization: string } => ({ Authorization: `Bearer ${value}` });
const profileBody = (suffix = randomUUID().replaceAll("-", "")): CreateCommerceExecutionProfileRequest => ({ targetKey: `erp.${suffix}`, operationKey: "order.upsert", host: "api.partner.example", path: "/v1/orders", authMode: "BEARER_TOKEN", credentialRef: `partner.${suffix}`, requestBuilderKey: "order.v1", responseParserKey: "order.v1", ownerMemberId: fixture.memberId });
async function grant(key: string, organizationId = fixture.organizationId, role = roleId): Promise<void> { await prisma.rolePermission.upsert({ where: { organizationId_roleId_permissionKey: { organizationId, roleId: role, permissionKey: key } }, create: { organizationId, roleId: role, permissionKey: key }, update: {} }); }

describe("CW-004F-D2A Commerce Execution Profile HTTP", () => {
  beforeAll(async () => {
    database = await createTemporaryPostgresDatabase({ prefix: "cw004fd2api", ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl }) });
    process.env.DATABASE_URL = database.databaseUrl; process.env.MIGRATION_DATABASE_URL = database.databaseUrl; process.env.NODE_ENV = "test"; process.env.AUTH_JWT_SECRET = "test-placeholder-secret-with-32-characters"; process.env.AUTH_REFRESH_COOKIE_SECURE = "false"; process.env.MINIO_APP_ACCESS_KEY ??= "omnicommerce-app"; process.env.MINIO_APP_SECRET_KEY ??= "local-app-development-only";
    fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("External network access is prohibited in CW-004F-D2A tests."));
    const [appModule, passwordModule, healthModule] = await Promise.all([import("../src/app.module.js"), import("../src/auth/password.service.js"), import("../src/dependency-health.service.js")]);
    const module = await Test.createTestingModule({ imports: [appModule.AppModule] }).overrideProvider(healthModule.DependencyHealthService).useValue({ check: () => Promise.resolve({ database: "ok", redis: "ok", objectStorage: "ok" }) }).compile();
    app = module.createNestApplication(); await app.init(); server = app.getHttpServer() as Server; prisma = new PrismaClient({ datasourceUrl: database.databaseUrl }); await prisma.$connect();
    const country = await prisma.country.create({ data: { alpha2: "XY", alpha3: "XXY", numericCode: "987", name: "Synthetic Execution Profile HTTP Country" } });
    fixture = await createCommercialTestFixture(prisma, country.id, "cw004fd2http"); other = await createCommercialTestFixture(prisma, country.id, "cw004fd2other");
    const hash = await app.get(passwordModule.PasswordService).hashPassword(PASSWORD); await prisma.userAccount.updateMany({ where: { id: { in: [fixture.userId, other.userId] } }, data: { passwordHash: hash } });
    const roles = await Promise.all([prisma.role.create({ data: { organizationId: fixture.organizationId, key: `cw004fd2-${randomUUID()}`, name: "Execution Profile role" } }), prisma.role.create({ data: { organizationId: other.organizationId, key: `cw004fd2-other-${randomUUID()}`, name: "Other Execution Profile role" } })]); roleId = roles[0].id; otherRoleId = roles[1].id;
    await Promise.all([prisma.memberRole.create({ data: { organizationId: fixture.organizationId, memberId: fixture.memberId, roleId } }), prisma.memberRole.create({ data: { organizationId: other.organizationId, memberId: other.memberId, roleId: otherRoleId } })]);
    const users = await Promise.all([prisma.userAccount.findUniqueOrThrow({ where: { id: fixture.userId } }), prisma.userAccount.findUniqueOrThrow({ where: { id: other.userId } })]);
    token = ((await request(server).post("/api/v1/auth/login").send({ email: users[0].emailNormalized, password: PASSWORD, organizationId: fixture.organizationId }).expect(200)).body as AuthTokenResponse).data.accessToken;
    otherToken = ((await request(server).post("/api/v1/auth/login").send({ email: users[1].emailNormalized, password: PASSWORD, organizationId: other.organizationId }).expect(200)).body as AuthTokenResponse).data.accessToken;
  }, 180_000);

  afterAll(async () => {
    fetchSpy?.mockRestore();
    try { await app?.close(); await prisma?.$disconnect(); } finally { await database?.drop(); if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = originalDatabaseUrl; if (originalMigrationDatabaseUrl === undefined) delete process.env.MIGRATION_DATABASE_URL; else process.env.MIGRATION_DATABASE_URL = originalMigrationDatabaseUrl; }
  }, 120_000);

  it("returns 401 and 403 before dedicated permissions", async () => {
    await request(server).get("/api/v1/commerce-execution-profiles").expect(401);
    await request(server).get("/api/v1/commerce-execution-profiles").set(auth()).expect(403);
    await request(server).post("/api/v1/commerce-execution-profiles").set(auth()).set("Idempotency-Key", randomUUID()).set("If-None-Match", "*").send(profileBody()).expect(403);
  });

  it("grants exactly the three dedicated Execution Profile permissions", async () => {
    await Promise.all([grant("commerce-execution-config:view"), grant("commerce-execution-config:manage"), grant("commerce-execution-config:review")]);
  });

  it("enforces If-None-Match, strong If-Match and strict secret-free schemas", async () => {
    await request(server).post("/api/v1/commerce-execution-profiles").set(auth()).set("Idempotency-Key", randomUUID()).send(profileBody()).expect(422);
    for (const patch of [{ secret: "forbidden" }, { token: "forbidden" }, { authorization: "forbidden" }, { headers: { Authorization: "forbidden" } }, { port: 443 }]) await request(server).post("/api/v1/commerce-execution-profiles").set(auth()).set("Idempotency-Key", randomUUID()).set("If-None-Match", "*").send({ ...profileBody(), ...patch }).expect(422);
    await request(server).patch(`/api/v1/commerce-execution-profiles/${randomUUID()}`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", 'W/"v1"').send({ targetKey: "erp.secondary" }).expect(422);
  });

  it("rejects encoded path separators and controls with no Domain or Kernel residue", async () => {
    const counts = (): Promise<number[]> => Promise.all([
      prisma.commerceExecutionProfile.count({ where: { organizationId: fixture.organizationId } }),
      prisma.auditEvent.count({ where: { organizationId: fixture.organizationId } }),
      prisma.entityRevision.count({ where: { organizationId: fixture.organizationId } }),
      prisma.outboxEvent.count({ where: { organizationId: fixture.organizationId } }),
      prisma.idempotencyRecord.count({ where: { organizationId: fixture.organizationId } })
    ]);
    const before = await counts();
    for (const path of ["/v1%2f..%2fadmin", "/v1%252f..%252fadmin", "/v1%255c..%255cadmin", "/v1/%250d%250aheader"]) {
      await request(server).post("/api/v1/commerce-execution-profiles").set(auth()).set("Idempotency-Key", randomUUID()).set("If-None-Match", "*").send({ ...profileBody(), path }).expect(422);
    }
    expect(await counts()).toEqual(before);
  });

  it("rejects non-canonical IPv4 literal hosts with no Domain or Kernel residue", async () => {
    const counts = (): Promise<number[]> => Promise.all([
      prisma.commerceExecutionProfile.count({ where: { organizationId: fixture.organizationId } }),
      prisma.auditEvent.count({ where: { organizationId: fixture.organizationId } }),
      prisma.entityRevision.count({ where: { organizationId: fixture.organizationId } }),
      prisma.outboxEvent.count({ where: { organizationId: fixture.organizationId } }),
      prisma.idempotencyRecord.count({ where: { organizationId: fixture.organizationId } })
    ]);
    const before = await counts();
    for (const host of ["127.1", "2130706433", "0x7f000001"]) {
      await request(server).post("/api/v1/commerce-execution-profiles").set(auth()).set("Idempotency-Key", randomUUID()).set("If-None-Match", "*").send({ ...profileBody(), host }).expect(422);
    }
    expect(await counts()).toEqual(before);
  });

  it("governs Create, replay, Patch, READY, SUBMIT, ACTIVATE, reads and DISABLE without network", async () => {
    const suffix = randomUUID().replaceAll("-", ""); const key = randomUUID(); const input = profileBody(suffix); const beforeNetwork = fetchSpy.mock.calls.length;
    const created = await request(server).post("/api/v1/commerce-execution-profiles").set(auth()).set("Idempotency-Key", key).set("If-None-Match", "*").send({ ...input, targetKey: ` ERP.${suffix.toUpperCase()} `, host: " API.Partner.Example. ", credentialRef: ` PARTNER.${suffix.toUpperCase()} ` }).expect(201).expect("ETag", '"v1"').expect("Cache-Control", "no-store");
    const id = (created.body as CommerceExecutionProfileCommandResponse).data.id;
    const replay = await request(server).post("/api/v1/commerce-execution-profiles").set(auth()).set("Idempotency-Key", key).set("If-None-Match", "*").send(input).expect(201); expect(replay.body).toEqual(created.body);
    await request(server).patch(`/api/v1/commerce-execution-profiles/${id}`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({ path: "/v2/orders", requestTimeoutMs: 12_000 }).expect(200).expect("ETag", '"v2"');
    for (const [action, version, payload] of [["ready", 2, {}], ["submit", 3, {}], ["activate", 4, { reason: "Human HTTP activation of configuration only." }]] as const) await request(server).post(`/api/v1/commerce-execution-profiles/${id}/${action}`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", `"v${version}"`).send(payload).expect(200).expect("ETag", `"v${version + 1}"`);
    const detail = await request(server).get(`/api/v1/commerce-execution-profiles/${id}`).set(auth()).expect(200).expect("ETag", '"v5"').expect("Cache-Control", "no-store"); const resource = (detail.body as CommerceExecutionProfileResponse).data;
    expect(resource).toMatchObject({ id, status: "ACTIVE", credentialConfigured: true, host: "api.partner.example", port: 443, path: "/v2/orders" }); expect(resource).not.toHaveProperty("credentialRef");
    const list = await request(server).get("/api/v1/commerce-execution-profiles").set(auth()).expect(200).expect("Cache-Control", "no-store"); const item = (list.body as CommerceExecutionProfileListResponse).data.find((value) => value.id === id)!; expect(item.credentialConfigured).toBe(true); expect(item).not.toHaveProperty("credentialRef"); for (const hidden of ["host", "path", "reviewReason", "disableReason"]) expect(item).not.toHaveProperty(hidden);
    await request(server).post(`/api/v1/commerce-execution-profiles/${id}/disable`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v5"').send({ reason: "Disable the governed HTTP configuration." }).expect(200).expect("ETag", '"v6"');
    expect(fetchSpy.mock.calls).toHaveLength(beforeNetwork);
  }, 60_000);

  it("supports the REJECT review path without exposing its credential alias", async () => {
    const input = profileBody(); const created = await request(server).post("/api/v1/commerce-execution-profiles").set(auth()).set("Idempotency-Key", randomUUID()).set("If-None-Match", "*").send(input).expect(201); const id = (created.body as CommerceExecutionProfileCommandResponse).data.id;
    await request(server).post(`/api/v1/commerce-execution-profiles/${id}/ready`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({}).expect(200);
    await request(server).post(`/api/v1/commerce-execution-profiles/${id}/submit`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v2"').send({}).expect(200);
    await request(server).post(`/api/v1/commerce-execution-profiles/${id}/reject`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v3"').send({ reason: "Reject this HTTP configuration definition." }).expect(200).expect("ETag", '"v4"');
    const detail = await request(server).get(`/api/v1/commerce-execution-profiles/${id}`).set(auth()).expect(200); expect((detail.body as CommerceExecutionProfileResponse).data).not.toHaveProperty("credentialRef"); expect(JSON.stringify(detail.body)).not.toContain(input.credentialRef);
  });

  it("returns 404 across tenants and never calls external network", async () => {
    await grant("commerce-execution-config:view", other.organizationId, otherRoleId);
    const profile = await prisma.commerceExecutionProfile.findFirstOrThrow({ where: { organizationId: fixture.organizationId } });
    await request(server).get(`/api/v1/commerce-execution-profiles/${profile.id}`).set(auth(otherToken)).expect(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
