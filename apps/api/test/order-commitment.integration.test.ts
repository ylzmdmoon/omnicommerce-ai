import { randomUUID } from "node:crypto";
import type { Server } from "node:http";

import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { AddCommerceOrderLineRequest, AuthTokenResponse, CommerceCapacityReservationListResponse, CommerceOrderCommandResponse, CommerceOrderListResponse, CommerceOrderResponse, CreateCommerceOrderRequest } from "@omnicommerce/contracts";
import { PrismaClient } from "@omnicommerce/database";
import { createApprovedPriceAndActiveCapacity, createCommercialTestFixture, type CommercialTestFixture } from "@omnicommerce/database/commercial-test-support";
import { createTemporaryPostgresDatabase, type TemporaryPostgresDatabase } from "@omnicommerce/database/test-support";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const originalDatabaseUrl = process.env.DATABASE_URL;
const originalMigrationDatabaseUrl = process.env.MIGRATION_DATABASE_URL;
const PASSWORD = "synthetic-password-123";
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
let partyId: string;
let source: { offerId: string; priceDefinitionId: string; capacityPlanId: string };
let fetchSpy: MockInstance;

const auth = (value = token): { Authorization: string } => ({ Authorization: `Bearer ${value}` });
const orderBody = (): CreateCommerceOrderRequest => ({ customerPartyId: partyId, customerReference: "HTTP-ORDER-1", orderPurpose: "Governed synthetic HTTP order commitment for integration validation.", currencyCode: "USD", ownerMemberId: fixture.memberId });
const lineBody = (): AddCommerceOrderLineRequest => ({ priceDefinitionId: source.priceDefinitionId, capacityPlanId: source.capacityPlanId, unitQuantity: "2", capacityQuantity: "3.500000" });
async function grant(key: string, organizationId = fixture.organizationId, role = roleId): Promise<void> { await prisma.rolePermission.upsert({ where: { organizationId_roleId_permissionKey: { organizationId, roleId: role, permissionKey: key } }, create: { organizationId, roleId: role, permissionKey: key }, update: {} }); }

describe("CW-004F-C Order Commitment HTTP", () => {
  beforeAll(async () => {
    database = await createTemporaryPostgresDatabase({ prefix: "cw004fc_api", ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl }) });
    process.env.DATABASE_URL = database.databaseUrl;
    process.env.MIGRATION_DATABASE_URL = database.databaseUrl;
    process.env.NODE_ENV = "test";
    process.env.AUTH_JWT_SECRET = "test-placeholder-secret-with-32-characters";
    process.env.AUTH_REFRESH_COOKIE_SECURE = "false";
    process.env.MINIO_APP_ACCESS_KEY ??= "omnicommerce-app";
    process.env.MINIO_APP_SECRET_KEY ??= "local-app-development-only";
    fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("External network access is prohibited in CW-004F-C tests."));
    const [appModule, passwordModule, healthModule] = await Promise.all([import("../src/app.module.js"), import("../src/auth/password.service.js"), import("../src/dependency-health.service.js")]);
    const module = await Test.createTestingModule({ imports: [appModule.AppModule] }).overrideProvider(healthModule.DependencyHealthService).useValue({ check: () => Promise.resolve({ database: "ok", redis: "ok", objectStorage: "ok" }) }).compile();
    app = module.createNestApplication(); await app.init(); server = app.getHttpServer() as Server;
    prisma = new PrismaClient({ datasourceUrl: database.databaseUrl }); await prisma.$connect();
    const country = await prisma.country.create({ data: { alpha2: "XQ", alpha3: "XXQ", numericCode: "987", name: "Synthetic Order HTTP Country" } });
    fixture = await createCommercialTestFixture(prisma, country.id, "cw004fchttp"); other = await createCommercialTestFixture(prisma, country.id, "cw004fcother");
    source = await createApprovedPriceAndActiveCapacity(prisma, fixture, { amountMinor: "1250", capacityLimit: "100" });
    const parties = await Promise.all([
      prisma.party.create({ data: { organizationId: fixture.organizationId, code: `CUSTOMER_${randomUUID().replaceAll("-", "").toUpperCase()}`, type: "LEGAL_ENTITY", name: "Synthetic HTTP customer" } }),
      prisma.party.create({ data: { organizationId: other.organizationId, code: `CUSTOMER_${randomUUID().replaceAll("-", "").toUpperCase()}`, type: "LEGAL_ENTITY", name: "Other synthetic customer" } })
    ]); partyId = parties[0].id;
    const hash = await app.get(passwordModule.PasswordService).hashPassword(PASSWORD);
    await prisma.userAccount.updateMany({ where: { id: { in: [fixture.userId, other.userId] } }, data: { passwordHash: hash } });
    const roles = await Promise.all([
      prisma.role.create({ data: { organizationId: fixture.organizationId, key: `cw004fc-${randomUUID()}`, name: "Order role" } }),
      prisma.role.create({ data: { organizationId: other.organizationId, key: `cw004fc-other-${randomUUID()}`, name: "Other order role" } })
    ]); roleId = roles[0].id; otherRoleId = roles[1].id;
    await Promise.all([
      prisma.memberRole.create({ data: { organizationId: fixture.organizationId, memberId: fixture.memberId, roleId } }),
      prisma.memberRole.create({ data: { organizationId: other.organizationId, memberId: other.memberId, roleId: otherRoleId } })
    ]);
    const users = await Promise.all([prisma.userAccount.findUniqueOrThrow({ where: { id: fixture.userId } }), prisma.userAccount.findUniqueOrThrow({ where: { id: other.userId } })]);
    token = ((await request(server).post("/api/v1/auth/login").send({ email: users[0].emailNormalized, password: PASSWORD, organizationId: fixture.organizationId }).expect(200)).body as AuthTokenResponse).data.accessToken;
    otherToken = ((await request(server).post("/api/v1/auth/login").send({ email: users[1].emailNormalized, password: PASSWORD, organizationId: other.organizationId }).expect(200)).body as AuthTokenResponse).data.accessToken;
  }, 120_000);

  afterAll(async () => {
    fetchSpy?.mockRestore();
    try { await app?.close(); await prisma?.$disconnect(); } finally {
      await database?.drop();
      if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = originalDatabaseUrl;
      if (originalMigrationDatabaseUrl === undefined) delete process.env.MIGRATION_DATABASE_URL; else process.env.MIGRATION_DATABASE_URL = originalMigrationDatabaseUrl;
    }
  }, 120_000);

  it("returns 401 and 403 before dedicated permissions", async () => {
    await request(server).get("/api/v1/commerce-orders").expect(401);
    await request(server).get("/api/v1/commerce-orders").set(auth()).expect(403);
    await request(server).post("/api/v1/commerce-orders").set(auth()).set("Idempotency-Key", randomUUID()).set("If-None-Match", "*").send(orderBody()).expect(403);
  });

  it("grants only the four dedicated Order and Reservation permissions", async () => {
    await Promise.all([grant("commerce-order:view"), grant("commerce-order:manage"), grant("commerce-order:review"), grant("commerce-capacity-reservation:view")]);
  });

  it("rejects missing create precondition, weak ETag and forbidden downstream fields", async () => {
    await request(server).post("/api/v1/commerce-orders").set(auth()).set("Idempotency-Key", randomUUID()).send(orderBody()).expect(422);
    await request(server).post("/api/v1/commerce-orders").set(auth()).set("Idempotency-Key", randomUUID()).set("If-None-Match", "*").send({ ...orderBody(), payment: { amount: "1" } }).expect(422);
    await request(server).patch(`/api/v1/commerce-orders/${randomUUID()}`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", 'W/"v1"').send({ customerReference: "REF" }).expect(422);
  });

  it("governs create, replay, DRAFT update, Line mutation, commit, Reservation and cancel", async () => {
    const beforeFetch = fetchSpy.mock.calls.length; const key = randomUUID();
    const created = await request(server).post("/api/v1/commerce-orders").set(auth()).set("Idempotency-Key", key).set("If-None-Match", "*").send({ ...orderBody(), currencyCode: " usd ", customerReference: "  HTTP-ORDER-1  " }).expect(201).expect("ETag", '"v1"').expect("Cache-Control", "no-store");
    const orderId = (created.body as CommerceOrderCommandResponse).data.orderId;
    const replay = await request(server).post("/api/v1/commerce-orders").set(auth()).set("Idempotency-Key", key).set("If-None-Match", "*").send(orderBody()).expect(201); expect(replay.body).toEqual(created.body);
    await request(server).post("/api/v1/commerce-orders").set(auth()).set("Idempotency-Key", key).set("If-None-Match", "*").send({ ...orderBody(), orderPurpose: "A materially different governed synthetic order commitment." }).expect(409);
    await request(server).patch(`/api/v1/commerce-orders/${orderId}`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({ customerReference: "HTTP-UPDATED" }).expect(200).expect("ETag", '"v2"');
    const added = await request(server).post(`/api/v1/commerce-orders/${orderId}/lines`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v2"').send(lineBody()).expect(201).expect("ETag", '"v3"');
    const lineId = (added.body as CommerceOrderCommandResponse).data.lineId!;
    await request(server).patch(`/api/v1/commerce-order-lines/${lineId}`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v3"').send({ lineExpectedVersion: 1, unitQuantity: "3", capacityQuantity: "4.250000" }).expect(200).expect("ETag", '"v4"');
    for (const [action, version, body] of [["ready", 4, {}], ["submit", 5, {}], ["commit", 6, { reason: "Human HTTP order commitment." }]] as const) await request(server).post(`/api/v1/commerce-orders/${orderId}/${action}`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", `"v${version}"`).send(body).expect(200);
    const detail = await request(server).get(`/api/v1/commerce-orders/${orderId}`).set(auth()).expect(200).expect("ETag", '"v7"'); const data = (detail.body as CommerceOrderResponse).data; expect(data.lines[0]).toMatchObject({ unitQuantity: "3", capacityQuantity: "4.25", unitAmountMinor: "1250", lineAmountMinor: "3750" });
    const reservations = await request(server).get(`/api/v1/commerce-orders/${orderId}/capacity-reservations`).set(auth()).expect(200); const reservation = (reservations.body as CommerceCapacityReservationListResponse).data[0]!; expect(reservation).toMatchObject({ reservedQuantity: "4.25", status: "ACTIVE" });
    await request(server).get(`/api/v1/commerce-capacity-reservations/${reservation.id}`).set(auth()).expect(200).expect("ETag", '"v1"');
    await request(server).post(`/api/v1/commerce-orders/${orderId}/cancel`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v7"').send({ reason: "Human HTTP cancellation." }).expect(200).expect("ETag", '"v8"');
    expect(fetchSpy.mock.calls).toHaveLength(beforeFetch);
  }, 60_000);

  it("removes a Line and rejects another Order without creating a Reservation", async () => {
    const created = await request(server).post("/api/v1/commerce-orders").set(auth()).set("Idempotency-Key", randomUUID()).set("If-None-Match", "*").send({ ...orderBody(), customerReference: "REJECT-ORDER" }).expect(201); const id = (created.body as CommerceOrderCommandResponse).data.orderId;
    const first = await request(server).post(`/api/v1/commerce-orders/${id}/lines`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send(lineBody()).expect(201); const lineId = (first.body as CommerceOrderCommandResponse).data.lineId!;
    await request(server).post(`/api/v1/commerce-order-lines/${lineId}/remove`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v2"').send({ lineExpectedVersion: 1 }).expect(200).expect("ETag", '"v3"');
    await request(server).post(`/api/v1/commerce-orders/${id}/lines`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v3"').send(lineBody()).expect(201).expect("ETag", '"v4"');
    await request(server).post(`/api/v1/commerce-orders/${id}/ready`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v4"').send({}).expect(200);
    await request(server).post(`/api/v1/commerce-orders/${id}/submit`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v5"').send({}).expect(200);
    await request(server).post(`/api/v1/commerce-orders/${id}/reject`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v6"').send({ reason: "Human HTTP rejection." }).expect(200).expect("ETag", '"v7"');
    expect(await prisma.commerceCapacityReservation.count({ where: { orderId: id } })).toBe(0);
  });

  it("redacts Order collections while retaining governed detail", async () => {
    const response = await request(server).get("/api/v1/commerce-orders").set(auth()).expect(200).expect("Cache-Control", "no-store");
    const item = (response.body as CommerceOrderListResponse).data[0]!;
    expect(typeof item.totalAmountMinor).toBe("string");
    for (const hidden of ["orderPurpose", "reviewReason", "cancellationReason", "lines", "capacityReservations", "sourceSnapshotHash"]) expect(item).not.toHaveProperty(hidden);
  });

  it("returns 404 across tenants and performs no external fetch", async () => {
    await Promise.all([grant("commerce-order:view", other.organizationId, otherRoleId), grant("commerce-capacity-reservation:view", other.organizationId, otherRoleId)]);
    const order = await prisma.commerceOrder.findFirstOrThrow({ where: { organizationId: fixture.organizationId } }); const reservation = await prisma.commerceCapacityReservation.findFirstOrThrow({ where: { organizationId: fixture.organizationId } });
    await request(server).get(`/api/v1/commerce-orders/${order.id}`).set(auth(otherToken)).expect(404);
    await request(server).get(`/api/v1/commerce-capacity-reservations/${reservation.id}`).set(auth(otherToken)).expect(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
