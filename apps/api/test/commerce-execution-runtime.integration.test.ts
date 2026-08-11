import { createHash, randomUUID } from "node:crypto";
import type { Server } from "node:http";

import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { AuthTokenResponse, CommerceExecutionAttemptResponse } from "@omnicommerce/contracts";
import {
  activateCommerceExecutionProfile,
  addCommerceAdapterDispatchLine,
  addCommerceOrderLine,
  approveCommerceAdapterDispatch,
  canonicalJsonHash,
  claimCommerceExecutionAttempt,
  commitCommerceOrder,
  completeCommerceExecutionAttempt,
  consumeCommerceExecutionRetryAuthorization,
  createCommerceAdapterDispatch,
  createCommerceExecutionProfile,
  createCommerceOrder,
  disableCommerceExecutionProfile,
  markCommerceAdapterDispatchReady,
  markCommerceExecutionInFlight,
  markCommerceExecutionProfileReady,
  markCommerceOrderReady,
  openCommerceExecutionReconciliationCase,
  openCommerceExecutionRetryAuthorization,
  PrismaClient,
  queueCommerceAdapterDispatch,
  recordCommerceExecutionReconciliationEvidence,
  recordCommerceExecutionRetryEvidence,
  releaseCommerceExecutionSuccessorTicket,
  resolveCommerceExecutionReconciliationCase,
  reviewCommerceExecutionRetryAuthorization,
  submitCommerceAdapterDispatch,
  submitCommerceExecutionProfile,
  submitCommerceExecutionRetryAuthorization,
  submitCommerceOrder
} from "@omnicommerce/database";
import { createApprovedPriceAndActiveCapacityForAdapter, createCommercialTestFixture, type CommercialTestFixture } from "@omnicommerce/database/commercial-test-support";
import { createTemporaryPostgresDatabase, type TemporaryPostgresDatabase } from "@omnicommerce/database/test-support";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ExecutionCredentialResolver } from "../src/commerce-execution-runtime/credential-resolver.js";
import type { ExecutionDnsResolver, ResolvedAddress } from "../src/commerce-execution-runtime/dns-policy.js";
import { ExecutionTransportError, type ExecutionHttpsRequest, type ExecutionHttpsTransport } from "../src/commerce-execution-runtime/https-transport.js";
import { assertRetryRequestSemantics } from "../src/commerce-execution-runtime/retry-equivalence.js";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL; const originalDatabaseUrl = process.env.DATABASE_URL; const originalMigrationDatabaseUrl = process.env.MIGRATION_DATABASE_URL;
const PASSWORD = "synthetic-runtime-password-123";
let database: TemporaryPostgresDatabase; let app: INestApplication; let server: Server; let prisma: PrismaClient; let fixture: CommercialTestFixture; let other: CommercialTestFixture; let roleId: string; let otherRoleId: string; let token: string; let otherToken: string; let source: { adapterRequestId: string; priceDefinitionId: string; capacityPlanId: string };
const fakeDns: ExecutionDnsResolver & { addresses: ResolvedAddress[] } = { addresses: [{ address: "8.8.8.8", family: 4 }], resolve() { return Promise.resolve(this.addresses); } };
const fakeCredential: ExecutionCredentialResolver & { calls: number } = { calls: 0, resolve() { this.calls += 1; return Promise.resolve("test-secret-never-persisted"); } };
const fakeTransport: ExecutionHttpsTransport & { calls: number; requests: Array<{ ticketId: string; body: Buffer }>; nextError: ExecutionTransportError | null; nextStatus: number; nextBody: Buffer } = { calls: 0, requests: [], nextError: null, nextStatus: 200, nextBody: Buffer.from('{"externalId":"ERP-123"}'), send(input: ExecutionHttpsRequest) { this.calls += 1; this.requests.push({ ticketId: input.ticketId, body: Buffer.from(input.body) }); if (this.nextError !== null) { const error = this.nextError; this.nextError = null; return Promise.reject(error); } return Promise.resolve({ statusCode: this.nextStatus, contentType: "application/json", contentEncoding: null, body: this.nextBody, complete: true }); } };
const auth = (value = token): { Authorization: string } => ({ Authorization: `Bearer ${value}` });
async function grant(key: string, organizationId = fixture.organizationId, role = roleId): Promise<void> { await prisma.rolePermission.upsert({ where: { organizationId_roleId_permissionKey: { organizationId, roleId: role, permissionKey: key } }, create: { organizationId, roleId: role, permissionKey: key }, update: {} }); }

async function queuedTicket(label: string): Promise<string> {
  const party = await prisma.party.create({ data: { organizationId: fixture.organizationId, code: `RUNTIME_${randomUUID().replaceAll("-", "").toUpperCase()}`, type: "LEGAL_ENTITY", name: `Synthetic ${label} customer` } }); const order = await createCommerceOrder(prisma, fixture.context, randomUUID(), { customerPartyId: party.id, customerReference: label, orderPurpose: `Create a governed committed Order for ${label} execution.`, currencyCode: "USD", ownerMemberId: fixture.memberId }); const line = await addCommerceOrderLine(prisma, fixture.context, randomUUID(), { orderId: order.id, expectedVersion: 1, priceDefinitionId: source.priceDefinitionId, capacityPlanId: source.capacityPlanId, unitQuantity: "1", capacityQuantity: "1" }); let state = await markCommerceOrderReady(prisma, fixture.context, randomUUID(), { id: order.id, expectedVersion: line.aggregateVersion }); state = await submitCommerceOrder(prisma, fixture.context, randomUUID(), { id: order.id, expectedVersion: state.aggregateVersion }); await commitCommerceOrder(prisma, fixture.context, randomUUID(), { id: order.id, expectedVersion: state.aggregateVersion, reason: "Commit the controlled runtime HTTP fixture." }); let dispatch = await createCommerceAdapterDispatch(prisma, fixture.context, randomUUID(), { orderId: order.id, adapterRequestId: source.adapterRequestId, dispatchKey: `runtime.${randomUUID().replaceAll("-", "")}`, operationKey: "order.upsert", targetKey: "erp.primary", dispatchParameters: {}, ownerMemberId: fixture.memberId }); const dispatchId = dispatch.id; dispatch = await addCommerceAdapterDispatchLine(prisma, fixture.context, randomUUID(), { dispatchId, expectedVersion: dispatch.aggregateVersion, orderLineId: line.lineId! }); dispatch = await markCommerceAdapterDispatchReady(prisma, fixture.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion }); dispatch = await submitCommerceAdapterDispatch(prisma, fixture.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion }); dispatch = await approveCommerceAdapterDispatch(prisma, fixture.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion, reason: "Approve one explicit HTTP execution." }); dispatch = await queueCommerceAdapterDispatch(prisma, fixture.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion }); return dispatch.ticketId!;
}

interface AmbiguousExecutionSource {
  ticketId: string;
  attemptId: string;
  request: { ticketId: string; body: Buffer } | null;
}

interface GovernedSuccessor {
  predecessorTicketId: string;
  predecessorAttemptId: string;
  caseId: string;
  authorizationId: string;
  successorTicketId: string;
  lineageId: string;
}

async function ambiguousPrimaryThroughHttp(label: string): Promise<AmbiguousExecutionSource> {
  await grant("commerce-execution-runtime:execute");
  const ticketId = await queuedTicket(label);
  const requestIndex = fakeTransport.requests.length;
  fakeTransport.nextStatus = 200;
  fakeTransport.nextBody = Buffer.from('{"externalId":"ERP-123"}');
  fakeTransport.nextError = new ExecutionTransportError("TRANSPORT_TIMEOUT");
  const result = await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({}).expect(200);
  const attempt = (result.body as CommerceExecutionAttemptResponse).data;
  expect(attempt).toMatchObject({ ticketId, status: "UNKNOWN", resultCode: "TRANSPORT_TIMEOUT", version: 3 });
  return { ticketId, attemptId: attempt.id, request: fakeTransport.requests[requestIndex] ?? null };
}

async function ambiguousPrimaryWithInvalidBaseline(label: string): Promise<AmbiguousExecutionSource> {
  const ticketId = await queuedTicket(label);
  const claim = await claimCommerceExecutionAttempt(prisma, fixture.context, randomUUID(), { ticketId, expectedVersion: 1, leaseOwner: `d3b2c-${label}`, leaseDurationMs: 15_000 });
  const attempt = await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: claim.attemptId } });
  const flight = await markCommerceExecutionInFlight(prisma, fixture.context, { attemptId: attempt.id, leaseToken: attempt.leaseToken, leaseDurationMs: 15_000, requestBodyHash: canonicalJsonHash({ deliberately: "not-the-builder-output", label }), requestBytes: 17, resolvedAddress: "8.8.8.8", resolvedAddressFamily: 4 });
  await completeCommerceExecutionAttempt(prisma, fixture.context, { attemptId: flight.id, leaseToken: flight.leaseToken, status: "UNKNOWN", resultCode: "TRANSPORT_TIMEOUT" });
  return { ticketId, attemptId: flight.id, request: null };
}

async function governSuccessor(sourceValue: AmbiguousExecutionSource, label: string, release = true): Promise<GovernedSuccessor> {
  const predecessorAttempt = await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: sourceValue.attemptId } });
  const openedCase = await openCommerceExecutionReconciliationCase(prisma, fixture.context, randomUUID(), { ticketId: sourceValue.ticketId, expectedVersion: 3 });
  await recordCommerceExecutionReconciliationEvidence(prisma, fixture.context, randomUUID(), { caseId: openedCase.caseId, expectedVersion: 1, sourceType: "PARTNER_SUPPORT", observedOutcome: "FAILED", observedAt: new Date(predecessorAttempt.networkStartedAt!.getTime() + 1).toISOString(), sourceReference: `support/${label}`, summary: "Partner support confirmed the ambiguous request failed." });
  await resolveCommerceExecutionReconciliationCase(prisma, fixture.context, randomUUID(), { caseId: openedCase.caseId, expectedVersion: 2, outcome: "FAILED", resolutionReason: "Governed Evidence confirms that the ambiguous operation failed." });
  const openedAuthorization = await openCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { ticketId: sourceValue.ticketId, expectedVersion: 4 });
  const reconciliation = await prisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where: { id: openedCase.caseId } });
  await recordCommerceExecutionRetryEvidence(prisma, fixture.context, randomUUID(), { authorizationId: openedAuthorization.authorizationId, expectedVersion: 1, sourceType: "PARTNER_PORTAL", safetyClaim: "REMOTE_CONFIRMED_NOT_APPLIED", observedAt: new Date(reconciliation.resolvedAt!.getTime() + 1).toISOString(), externalReference: `REMOTE-${label}`, sourceReference: `partner/${label}`, summary: "Partner confirms that no remote side effect was applied." });
  await submitCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: openedAuthorization.authorizationId, expectedVersion: 2, submissionReason: "Submit authoritative not-applied Evidence." });
  await reviewCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: openedAuthorization.authorizationId, expectedVersion: 3, decision: "APPROVE", reviewReason: "Authoritative Partner Evidence proves a retry is safe." });
  const consumed = await consumeCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: openedAuthorization.authorizationId, expectedVersion: 4, consumptionReason: `Create governed Successor ${label}.` });
  if (release) await releaseCommerceExecutionSuccessorTicket(prisma, fixture.context, randomUUID(), { ticketId: consumed.successorTicketId, expectedVersion: 1, releaseReason: `Release governed Successor ${label}.` });
  return { predecessorTicketId: sourceValue.ticketId, predecessorAttemptId: sourceValue.attemptId, caseId: openedCase.caseId, authorizationId: openedAuthorization.authorizationId, successorTicketId: consumed.successorTicketId, lineageId: consumed.lineageId };
}

function capturedRequest(value: { body: Buffer }): { body: Buffer; bodyHash: string; bytes: number } {
  return { body: value.body, bodyHash: createHash("sha256").update(value.body).digest("hex"), bytes: value.body.byteLength };
}

describe("CW-004F-D2B controlled execution HTTP", () => {
  beforeAll(async () => {
    database = await createTemporaryPostgresDatabase({ prefix: "cw004fd2bapi", ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl }) }); process.env.DATABASE_URL = database.databaseUrl; process.env.MIGRATION_DATABASE_URL = database.databaseUrl; process.env.NODE_ENV = "test"; process.env.AUTH_JWT_SECRET = "test-placeholder-secret-with-32-characters"; process.env.AUTH_REFRESH_COOKIE_SECURE = "false"; process.env.MINIO_APP_ACCESS_KEY ??= "omnicommerce-app"; process.env.MINIO_APP_SECRET_KEY ??= "local-app-development-only";
    const [appModule, passwordModule, healthModule, runtimeModule] = await Promise.all([import("../src/app.module.js"), import("../src/auth/password.service.js"), import("../src/dependency-health.service.js"), import("../src/commerce-execution-runtime/commerce-execution-runtime.service.js")]); const module = await Test.createTestingModule({ imports: [appModule.AppModule] }).overrideProvider(healthModule.DependencyHealthService).useValue({ check: () => Promise.resolve({ database: "ok", redis: "ok", objectStorage: "ok" }) }).overrideProvider(runtimeModule.EXECUTION_DNS_RESOLVER).useValue(fakeDns).overrideProvider(runtimeModule.EXECUTION_CREDENTIAL_RESOLVER).useValue(fakeCredential).overrideProvider(runtimeModule.EXECUTION_HTTPS_TRANSPORT).useValue(fakeTransport).compile(); app = module.createNestApplication(); await app.init(); server = app.getHttpServer() as Server; prisma = new PrismaClient({ datasourceUrl: database.databaseUrl }); await prisma.$connect(); const country = await prisma.country.create({ data: { alpha2: "XT", alpha3: "XXT", numericCode: "986", name: "Synthetic Runtime HTTP Country" } }); fixture = await createCommercialTestFixture(prisma, country.id, "cw004fd2bhttp"); other = await createCommercialTestFixture(prisma, country.id, "cw004fd2bother"); source = await createApprovedPriceAndActiveCapacityForAdapter(prisma, fixture);
    let profile = await createCommerceExecutionProfile(prisma, fixture.context, randomUUID(), { targetKey: "erp.primary", operationKey: "order.upsert", host: "api.partner.example", path: "/v1/orders", authMode: "NONE", credentialRef: null, requestBuilderKey: "commerce.dispatch.manifest.v1", responseParserKey: "generic.reference.v1", requestTimeoutMs: 1000, maxRequestBytes: 262144, maxResponseBytes: 1048576, ownerMemberId: fixture.memberId }); profile = await markCommerceExecutionProfileReady(prisma, fixture.context, randomUUID(), { id: profile.id, expectedVersion: profile.aggregateVersion }); profile = await submitCommerceExecutionProfile(prisma, fixture.context, randomUUID(), { id: profile.id, expectedVersion: profile.aggregateVersion }); await activateCommerceExecutionProfile(prisma, fixture.context, randomUUID(), { id: profile.id, expectedVersion: profile.aggregateVersion, reason: "Activate the deterministic HTTP runtime profile." });
    const hash = await app.get(passwordModule.PasswordService).hashPassword(PASSWORD); await prisma.userAccount.updateMany({ where: { id: { in: [fixture.userId, other.userId] } }, data: { passwordHash: hash } }); const roles = await Promise.all([prisma.role.create({ data: { organizationId: fixture.organizationId, key: `cw004fd2b-${randomUUID()}`, name: "Runtime role" } }), prisma.role.create({ data: { organizationId: other.organizationId, key: `cw004fd2b-other-${randomUUID()}`, name: "Other Runtime role" } })]); roleId = roles[0].id; otherRoleId = roles[1].id; await Promise.all([prisma.memberRole.create({ data: { organizationId: fixture.organizationId, memberId: fixture.memberId, roleId } }), prisma.memberRole.create({ data: { organizationId: other.organizationId, memberId: other.memberId, roleId: otherRoleId } })]); const users = await Promise.all([prisma.userAccount.findUniqueOrThrow({ where: { id: fixture.userId } }), prisma.userAccount.findUniqueOrThrow({ where: { id: other.userId } })]); token = ((await request(server).post("/api/v1/auth/login").send({ email: users[0].emailNormalized, password: PASSWORD, organizationId: fixture.organizationId }).expect(200)).body as AuthTokenResponse).data.accessToken; otherToken = ((await request(server).post("/api/v1/auth/login").send({ email: users[1].emailNormalized, password: PASSWORD, organizationId: other.organizationId }).expect(200)).body as AuthTokenResponse).data.accessToken;
  }, 180_000);
  afterAll(async () => { try { await app?.close(); await prisma?.$disconnect(); } finally { await database?.drop(); if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = originalDatabaseUrl; if (originalMigrationDatabaseUrl === undefined) delete process.env.MIGRATION_DATABASE_URL; else process.env.MIGRATION_DATABASE_URL = originalMigrationDatabaseUrl; } }, 120_000);

  it("requires authentication and dedicated runtime permissions", async () => { const ticketId = randomUUID(); await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({}).expect(401); await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({}).expect(403); await request(server).get(`/api/v1/commerce-execution-attempts/${randomUUID()}`).set(auth()).expect(403); });
  it("grants exactly the two dedicated runtime permissions", async () => { await Promise.all([grant("commerce-execution-runtime:view"), grant("commerce-execution-runtime:execute")]); });
  it("enforces Idempotency-Key, strong If-Match and an empty body", async () => { const ticketId = await queuedTicket("headers"); await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set(auth()).set("If-Match", '"v1"').send({}).expect(422); await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", 'W/"v1"').send({}).expect(422); await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({ retry: true }).expect(422); });
  it("executes once, returns SUCCEEDED, replays without resend and redacts internals", async () => { const ticketId = await queuedTicket("success"); const key = randomUUID(); const before = fakeTransport.calls; const first = await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set(auth()).set("Idempotency-Key", key).set("If-Match", '"v1"').send({}).expect(200).expect("ETag", '"v3"').expect("Cache-Control", "no-store"); const resource = (first.body as CommerceExecutionAttemptResponse).data; expect(resource).toMatchObject({ ticketId, status: "SUCCEEDED", resultCode: "REMOTE_SUCCESS", responseStatusCode: 200, externalReference: "ERP-123" }); for (const hidden of ["resolvedAddress", "leaseOwner", "leaseToken", "leaseUntil", "credentialRef", "requestBody", "responseBody"]) expect(resource).not.toHaveProperty(hidden); await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set(auth()).set("Idempotency-Key", key).set("If-Match", '"v1"').send({}).expect(200); expect(fakeTransport.calls).toBe(before + 1); await request(server).get(`/api/v1/commerce-execution-attempts/${resource.id}`).set(auth()).expect(200).expect("ETag", '"v3"'); await request(server).get(`/api/v1/commerce-execution-tickets/${ticketId}/attempt`).set(auth()).expect(200); expect(fakeCredential.calls).toBe(0); }, 120_000);
  it.each([[302, "REMOTE_REDIRECT"], [400, "REMOTE_4XX"], [500, "REMOTE_5XX"]] as const)("classifies complete HTTP %s once as FAILED / %s and never resends", async (remoteStatus, resultCode) => { const ticketId = await queuedTicket(`remote-${remoteStatus}`); fakeTransport.nextStatus = remoteStatus; fakeTransport.nextBody = Buffer.from("{}"); const before = fakeTransport.calls; const first = await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({}).expect(200).expect("ETag", '"v3"'); fakeTransport.nextStatus = 200; fakeTransport.nextBody = Buffer.from('{"externalId":"ERP-123"}'); const resource = (first.body as CommerceExecutionAttemptResponse).data; expect(resource).toMatchObject({ ticketId, status: "FAILED", resultCode, responseStatusCode: remoteStatus, externalReference: null }); expect(fakeTransport.calls).toBe(before + 1); expect(await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: ticketId } })).toMatchObject({ status: "FAILED", rowVersion: 3 }); expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId } })).toBe(1); const replay = await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v3"').send({}).expect(200).expect("ETag", '"v3"'); expect((replay.body as CommerceExecutionAttemptResponse).data).toMatchObject({ id: resource.id, status: "FAILED", resultCode }); expect(fakeTransport.calls).toBe(before + 1); expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId } })).toBe(1); }, 120_000);
  it("classifies a post-send transport failure as UNKNOWN and never resends", async () => { const ticketId = await queuedTicket("unknown"); fakeTransport.nextError = new ExecutionTransportError("TRANSPORT_TIMEOUT"); const before = fakeTransport.calls; const first = await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({}).expect(200); expect((first.body as CommerceExecutionAttemptResponse).data).toMatchObject({ status: "UNKNOWN", resultCode: "TRANSPORT_TIMEOUT" }); await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v3"').send({}).expect(200); expect(fakeTransport.calls).toBe(before + 1); }, 120_000);
  it("fails unsafe mixed DNS before transport", async () => { const ticketId = await queuedTicket("dns"); fakeDns.addresses = [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }]; const before = fakeTransport.calls; const result = await request(server).post(`/api/v1/commerce-execution-tickets/${ticketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({}).expect(200); expect((result.body as CommerceExecutionAttemptResponse).data).toMatchObject({ status: "FAILED", resultCode: "DNS_UNSAFE_ADDRESS", networkStartedAt: null }); expect(fakeTransport.calls).toBe(before); fakeDns.addresses = [{ address: "8.8.8.8", family: 4 }]; }, 120_000);
  it("returns tenant-scoped 404 with no hidden attempt data", async () => { await grant("commerce-execution-runtime:view", other.organizationId, otherRoleId); const attempt = await prisma.commerceExecutionAttempt.findFirstOrThrow({ where: { organizationId: fixture.organizationId } }); await request(server).get(`/api/v1/commerce-execution-attempts/${attempt.id}`).set(auth(otherToken)).expect(404); await request(server).get(`/api/v1/commerce-execution-tickets/${attempt.ticketId}/attempt`).set(auth(otherToken)).expect(404); });

  describe("CW-004F-D3B2C strict Successor retry execution HTTP", () => {
    it("keeps a HELD Successor fail-closed before Attempt creation or Transport", async () => {
      const sourceValue = await ambiguousPrimaryThroughHttp("d3b2c-held");
      const successor = await governSuccessor(sourceValue, "d3b2c-held", false);
      const before = fakeTransport.calls;
      await request(server).post(`/api/v1/commerce-execution-tickets/${successor.successorTicketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({}).expect(409).expect((responseValue) => expect((responseValue.body as { code: string }).code).toBe("EXECUTION_TICKET_NOT_RELEASED"));
      expect(fakeTransport.calls).toBe(before);
      expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: successor.successorTicketId } })).toBe(0);
    }, 180_000);

    it("executes generation 1 once with strict semantic equivalence and never resends on either replay form", async () => {
      const sourceValue = await ambiguousPrimaryThroughHttp("d3b2c-success");
      const successor = await governSuccessor(sourceValue, "d3b2c-success");
      const [primaryBefore, primaryAttemptBefore, caseBefore, authorizationBefore] = await Promise.all([
        prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: sourceValue.ticketId } }),
        prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: sourceValue.attemptId } }),
        prisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where: { id: successor.caseId } }),
        prisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: successor.authorizationId } })
      ]);
      const beforeTransport = fakeTransport.calls;
      const requestIndex = fakeTransport.requests.length;
      fakeTransport.nextError = null; fakeTransport.nextStatus = 200; fakeTransport.nextBody = Buffer.from('{"externalId":"RETRY-ERP-1"}');
      const key = randomUUID();
      const first = await request(server).post(`/api/v1/commerce-execution-tickets/${successor.successorTicketId}/execute-once`).set(auth()).set("Idempotency-Key", key).set("If-Match", '"v1"').send({}).expect(200).expect("ETag", '"v3"').expect("Cache-Control", "no-store");
      const resource = (first.body as CommerceExecutionAttemptResponse).data;
      expect(resource).toMatchObject({ ticketId: successor.successorTicketId, status: "SUCCEEDED", resultCode: "REMOTE_SUCCESS", externalReference: "RETRY-ERP-1", version: 3 });
      expect(fakeTransport.calls).toBe(beforeTransport + 1);
      const successorRequest = fakeTransport.requests[requestIndex]!;
      expect(successorRequest.ticketId).toBe(successor.successorTicketId);
      expect(sourceValue.request?.ticketId).toBe(sourceValue.ticketId);
      const primaryBuilt = capturedRequest(sourceValue.request!);
      const successorBuilt = capturedRequest(successorRequest);
      expect(primaryAttemptBefore.requestBodyHash).toBe(primaryBuilt.bodyHash);
      expect(primaryAttemptBefore.requestBytes).toBe(primaryBuilt.bytes);
      expect(resource.requestBodyHash).toBe(successorBuilt.bodyHash);
      expect(primaryBuilt.bodyHash).not.toBe(successorBuilt.bodyHash);
      expect(assertRetryRequestSemantics(primaryBuilt, successorBuilt, sourceValue.ticketId, successor.successorTicketId).normalizedSemanticHash).toMatch(/^[0-9a-f]{64}$/u);

      const afterFirst = {
        attempts: await prisma.commerceExecutionAttempt.count({ where: { ticketId: successor.successorTicketId } }),
        revisions: await prisma.entityRevision.count({ where: { entityId: { in: [successor.successorTicketId, resource.id] } } }),
        audits: await prisma.auditEvent.count({ where: { resourceId: { in: [successor.successorTicketId, resource.id] } } }),
        outbox: await prisma.outboxEvent.count({ where: { aggregateId: { in: [successor.successorTicketId, resource.id] } } })
      };
      await request(server).post(`/api/v1/commerce-execution-tickets/${successor.successorTicketId}/execute-once`).set(auth()).set("Idempotency-Key", key).set("If-Match", '"v1"').send({}).expect(200).expect("ETag", '"v3"');
      await request(server).post(`/api/v1/commerce-execution-tickets/${successor.successorTicketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({}).expect(200).expect("ETag", '"v3"');
      expect(fakeTransport.calls).toBe(beforeTransport + 1);
      expect({
        attempts: await prisma.commerceExecutionAttempt.count({ where: { ticketId: successor.successorTicketId } }),
        revisions: await prisma.entityRevision.count({ where: { entityId: { in: [successor.successorTicketId, resource.id] } } }),
        audits: await prisma.auditEvent.count({ where: { resourceId: { in: [successor.successorTicketId, resource.id] } } }),
        outbox: await prisma.outboxEvent.count({ where: { aggregateId: { in: [successor.successorTicketId, resource.id] } } })
      }).toEqual(afterFirst);
      expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: sourceValue.ticketId } })).toBe(1);
      expect(await prisma.commerceExecutionAttempt.count({ where: { dispatchId: primaryBefore.dispatchId } })).toBe(2);
      expect(await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: sourceValue.ticketId } })).toEqual(primaryBefore);
      expect(await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: sourceValue.attemptId } })).toEqual(primaryAttemptBefore);
      expect(await prisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where: { id: successor.caseId } })).toEqual(caseBefore);
      expect(await prisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: successor.authorizationId } })).toEqual(authorizationBefore);
    }, 240_000);

    it("fails a reconstructed predecessor baseline mismatch before Attempt or Transport", async () => {
      const sourceValue = await ambiguousPrimaryWithInvalidBaseline("d3b2c-baseline-mismatch");
      const successor = await governSuccessor(sourceValue, "d3b2c-baseline-mismatch");
      const before = fakeTransport.calls;
      await request(server).post(`/api/v1/commerce-execution-tickets/${successor.successorTicketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({}).expect(409).expect((responseValue) => expect((responseValue.body as { code: string }).code).toBe("RETRY_REQUEST_BASELINE_MISMATCH"));
      expect(fakeTransport.calls).toBe(before);
      expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: successor.successorTicketId } })).toBe(0);
      expect(await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: successor.successorTicketId } })).toMatchObject({ status: "QUEUED", rowVersion: 1 });
    }, 180_000);

    it("serializes same-key and different-key concurrent execute-once calls to at most one send", async () => {
      for (const sameKey of [true, false]) {
        const sourceValue = await ambiguousPrimaryThroughHttp(`d3b2c-concurrent-${sameKey ? "same" : "different"}`);
        const successor = await governSuccessor(sourceValue, `d3b2c-concurrent-${sameKey ? "same" : "different"}`);
        fakeTransport.nextError = null; fakeTransport.nextStatus = 200; fakeTransport.nextBody = Buffer.from('{"externalId":"RETRY-CONCURRENT"}');
        const before = fakeTransport.calls;
        const firstKey = randomUUID();
        const results = await Promise.all([firstKey, sameKey ? firstKey : randomUUID()].map((keyValue) => request(server).post(`/api/v1/commerce-execution-tickets/${successor.successorTicketId}/execute-once`).set(auth()).set("Idempotency-Key", keyValue).set("If-Match", '"v1"').send({})));
        expect(results.some(({ status }) => status === 200)).toBe(true);
        expect(results.every(({ status }) => status === 200 || status === 409)).toBe(true);
        expect(fakeTransport.calls).toBe(before + 1);
        expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: successor.successorTicketId } })).toBe(1);
      }
    }, 300_000);

    it("closes recursive recovery from ambiguous generation 1 through a RELEASED generation 2 without auto-executing it", async () => {
      const primary = await ambiguousPrimaryThroughHttp("d3b2c-generation2-root");
      const generationOne = await governSuccessor(primary, "d3b2c-generation1");
      const before = fakeTransport.calls;
      fakeTransport.nextError = new ExecutionTransportError("TRANSPORT_TIMEOUT");
      const generationOneResult = await request(server).post(`/api/v1/commerce-execution-tickets/${generationOne.successorTicketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({}).expect(200);
      const generationOneAttempt = (generationOneResult.body as CommerceExecutionAttemptResponse).data;
      expect(generationOneAttempt).toMatchObject({ status: "UNKNOWN", resultCode: "TRANSPORT_TIMEOUT", version: 3 });
      expect(generationOneAttempt.networkStartedAt).not.toBeNull();
      expect(generationOneAttempt.requestBodyHash).toMatch(/^[0-9a-f]{64}$/u);
      expect(fakeTransport.calls).toBe(before + 1);

      const generationTwo = await governSuccessor({ ticketId: generationOne.successorTicketId, attemptId: generationOneAttempt.id, request: fakeTransport.requests.at(-1)! }, "d3b2c-generation2");
      const lineage = await prisma.commerceExecutionTicketLineage.findUniqueOrThrow({ where: { id: generationTwo.lineageId } });
      expect(lineage).toMatchObject({ kind: "SUCCESSOR", generation: 2, rootTicketId: primary.ticketId, predecessorTicketId: generationOne.successorTicketId, releaseState: "RELEASED", rowVersion: 2 });
      expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: generationTwo.successorTicketId } })).toBe(0);
      expect(await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: generationTwo.successorTicketId } })).toMatchObject({ status: "QUEUED", rowVersion: 1 });
      expect(await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: generationOne.successorTicketId } })).toMatchObject({ status: "RECONCILED_FAILED", rowVersion: 4 });
      expect(await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: generationOneAttempt.id } })).toMatchObject({ status: "UNKNOWN", rowVersion: 3 });
      expect(await prisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where: { id: generationTwo.caseId } })).toMatchObject({ status: "RESOLVED_FAILED" });
      expect(await prisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: generationTwo.authorizationId } })).toMatchObject({ status: "CONSUMED", successorTicketId: generationTwo.successorTicketId });
      expect(await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: primary.ticketId } })).toMatchObject({ status: "RECONCILED_FAILED", rowVersion: 4 });
      expect(await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: primary.attemptId } })).toMatchObject({ status: "UNKNOWN", rowVersion: 3 });
      expect(fakeTransport.calls).toBe(before + 1);
    }, 300_000);

    it("blocks a different current ACTIVE Profile by exact identity before Attempt or Transport", async () => {
      const sourceValue = await ambiguousPrimaryThroughHttp("d3b2c-profile-drift");
      const successor = await governSuccessor(sourceValue, "d3b2c-profile-drift");
      const terminalSource = await ambiguousPrimaryThroughHttp("d3b2c-terminal-before-profile-drift");
      const terminalSuccessor = await governSuccessor(terminalSource, "d3b2c-terminal-before-profile-drift");
      fakeTransport.nextError = null; fakeTransport.nextStatus = 200; fakeTransport.nextBody = Buffer.from('{"externalId":"RETRY-BEFORE-DRIFT"}');
      const terminalKey = randomUUID();
      const terminalResult = await request(server).post(`/api/v1/commerce-execution-tickets/${terminalSuccessor.successorTicketId}/execute-once`).set(auth()).set("Idempotency-Key", terminalKey).set("If-Match", '"v1"').send({}).expect(200);
      expect((terminalResult.body as CommerceExecutionAttemptResponse).data).toMatchObject({ status: "SUCCEEDED", resultCode: "REMOTE_SUCCESS" });
      const predecessorAttempt = await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: sourceValue.attemptId } });
      const originalProfile = await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: predecessorAttempt.executionProfileId } });
      await disableCommerceExecutionProfile(prisma, fixture.context, randomUUID(), { id: originalProfile.id, expectedVersion: originalProfile.rowVersion, reason: "Replace the frozen Profile to prove strict identity fail-closed." });
      let replacement = await createCommerceExecutionProfile(prisma, fixture.context, randomUUID(), { targetKey: originalProfile.targetKey, operationKey: originalProfile.operationKey, host: originalProfile.host, path: originalProfile.path, authMode: originalProfile.authMode, credentialRef: originalProfile.credentialRef, requestBuilderKey: originalProfile.requestBuilderKey, responseParserKey: originalProfile.responseParserKey, requestTimeoutMs: originalProfile.requestTimeoutMs, maxRequestBytes: originalProfile.maxRequestBytes, maxResponseBytes: originalProfile.maxResponseBytes, ownerMemberId: fixture.memberId });
      replacement = await markCommerceExecutionProfileReady(prisma, fixture.context, randomUUID(), { id: replacement.id, expectedVersion: replacement.aggregateVersion });
      replacement = await submitCommerceExecutionProfile(prisma, fixture.context, randomUUID(), { id: replacement.id, expectedVersion: replacement.aggregateVersion });
      await activateCommerceExecutionProfile(prisma, fixture.context, randomUUID(), { id: replacement.id, expectedVersion: replacement.aggregateVersion, reason: "Activate a different Profile identity with the same outward configuration." });
      expect(replacement.id).not.toBe(originalProfile.id);
      const before = fakeTransport.calls;
      await request(server).post(`/api/v1/commerce-execution-tickets/${terminalSuccessor.successorTicketId}/execute-once`).set(auth()).set("Idempotency-Key", terminalKey).set("If-Match", '"v1"').send({}).expect(200);
      expect(fakeTransport.calls).toBe(before);
      await request(server).post(`/api/v1/commerce-execution-tickets/${successor.successorTicketId}/execute-once`).set(auth()).set("Idempotency-Key", randomUUID()).set("If-Match", '"v1"').send({}).expect(409).expect((responseValue) => expect((responseValue.body as { code: string }).code).toBe("RETRY_EXECUTION_PROFILE_CHANGED"));
      expect(fakeTransport.calls).toBe(before);
      expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: successor.successorTicketId } })).toBe(0);
    }, 240_000);
  });
});
