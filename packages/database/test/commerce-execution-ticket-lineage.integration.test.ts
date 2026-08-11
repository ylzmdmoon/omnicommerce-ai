import { randomUUID } from "node:crypto";

import {
  activateCommerceExecutionProfile,
  addCommerceAdapterDispatchLine,
  addCommerceOrderLine,
  approveCommerceAdapterDispatch,
  canonicalJsonHash,
  claimCommerceExecutionAttempt,
  commerceExecutionRetryAuthorizationContent,
  commerceExecutionTicketLineageContent,
  commitCommerceOrder,
  completeCommerceExecutionAttempt,
  consumeCommerceExecutionRetryAuthorization,
  createCommerceAdapterDispatch,
  createCommerceExecutionProfile,
  createCommerceOrder,
  getCommerceAdapterDispatch,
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
  revokeCommerceExecutionRetryAuthorization,
  submitCommerceAdapterDispatch,
  submitCommerceExecutionProfile,
  submitCommerceExecutionRetryAuthorization,
  submitCommerceOrder
} from "@omnicommerce/database";
import { createApprovedPriceAndActiveCapacityForAdapter, createCommercialTestFixture, type CommercialTestFixture } from "@omnicommerce/database/commercial-test-support";
import { createTemporaryPostgresDatabase, type TemporaryPostgresDatabase } from "@omnicommerce/database/test-support";
import type { CommerceExecutionRetryAuthorization, CommerceExecutionTicket, CommerceExecutionTicketLineage, Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
let database: TemporaryPostgresDatabase;
let prisma: PrismaClient;
let fixture: CommercialTestFixture;
let other: CommercialTestFixture;
let source: { adapterRequestId: string; priceDefinitionId: string; capacityPlanId: string };

function iso(value: Date | null): string | null { return value?.toISOString() ?? null; }
function ticketContent(value: Pick<CommerceExecutionTicket, "dispatchId" | "ticketKey" | "status" | "dispatchVersion" | "dispatchContentHash" | "dispatchManifestHash" | "queuedAt" | "cancelledAt" | "cancellationReason">): object { return { dispatchId: value.dispatchId, ticketKey: value.ticketKey, status: value.status, dispatchVersion: value.dispatchVersion, dispatchContentHash: value.dispatchContentHash, dispatchManifestHash: value.dispatchManifestHash, queuedAt: iso(value.queuedAt), cancelledAt: iso(value.cancelledAt), cancellationReason: value.cancellationReason }; }
function ticketPayloadHash(value: CommerceExecutionTicket): string { return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, ticketHash: value.ticketHash, ...ticketContent(value) }); }
function lineagePayloadHash(value: CommerceExecutionTicketLineage): string { return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, contentHash: value.contentHash, ...commerceExecutionTicketLineageContent(value) }); }
function attemptContent(value: { ticketId: string; dispatchId: string; executionProfileId: string; executionProfileVersion: number; executionProfileContentHash: string; status: string; requestBuilderKey: string; responseParserKey: string; requestBodyHash: string | null; requestBytes: number | null; resolvedAddress: string | null; resolvedAddressFamily: number | null; networkStartedAt: Date | null; responseStatusCode: number | null; responseBodyHash: string | null; responseBytes: number | null; externalReference: string | null; resultCode: string | null; claimedAt: Date; completedAt: Date | null }): object { return { ticketId: value.ticketId, dispatchId: value.dispatchId, executionProfileId: value.executionProfileId, executionProfileVersion: value.executionProfileVersion, executionProfileContentHash: value.executionProfileContentHash, status: value.status, requestBuilderKey: value.requestBuilderKey, responseParserKey: value.responseParserKey, requestBodyHash: value.requestBodyHash, requestBytes: value.requestBytes, resolvedAddress: value.resolvedAddress, resolvedAddressFamily: value.resolvedAddressFamily, networkStartedAt: iso(value.networkStartedAt), responseStatusCode: value.responseStatusCode, responseBodyHash: value.responseBodyHash, responseBytes: value.responseBytes, externalReference: value.externalReference, resultCode: value.resultCode, claimedAt: iso(value.claimedAt), completedAt: iso(value.completedAt) }; }
function attemptPayloadHash(value: { id: string; rowVersion: number; contentHash: string } & Parameters<typeof attemptContent>[0]): string { return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, contentHash: value.contentHash, ...attemptContent(value) }); }
function acceptedLineageContent(value: { ticketId: string; dispatchId: string; kind: "PRIMARY" | "SUCCESSOR"; rootTicketId: string; predecessorTicketId: string | null; retryAuthorizationId: string | null; generation: number; releaseState: "RELEASED" | "HELD" }): object { return { ticketId: value.ticketId, dispatchId: value.dispatchId, kind: value.kind, rootTicketId: value.rootTicketId, predecessorTicketId: value.predecessorTicketId, retryAuthorizationId: value.retryAuthorizationId, generation: value.generation, releaseState: value.releaseState }; }
function acceptedLineagePayloadHash(value: { id: string; contentHash: string } & Parameters<typeof acceptedLineageContent>[0]): string { return canonicalJsonHash({ id: value.id, aggregateVersion: 1, contentHash: value.contentHash, ...acceptedLineageContent(value) }); }

async function insertMigration37QueuedTicket(client: PrismaClient, commercial: CommercialTestFixture, dispatchId: string): Promise<CommerceExecutionTicket> {
  return client.$transaction(async (tx) => {
    const queuedAt = new Date();
    const updated = await tx.$executeRaw`
      UPDATE "commerce_adapter_dispatch" AS dispatch
      SET "status"='QUEUED',
          "row_version"=dispatch."row_version"+1,
          "queued_at"=${queuedAt},
          "updated_at"=${queuedAt},
          "dispatch_content_hash"=cw004fa_jsonb_hash(
            cw004fd_dispatch_content(dispatch) || jsonb_build_object('status','QUEUED','queuedAt',cw004fb_timestamp_text(${queuedAt}::timestamptz))
          )
      WHERE dispatch."organization_id"=${commercial.organizationId}::uuid AND dispatch."id"=${dispatchId}::uuid
    `;
    expect(updated).toBe(1);
    const dispatch = await tx.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: dispatchId } });
    const ticketDraft = {
      id: randomUUID(), organizationId: commercial.organizationId, dispatchId,
      ticketKey: `dispatch-${dispatchId}`, status: "QUEUED" as const, rowVersion: 1,
      dispatchVersion: dispatch.rowVersion, dispatchContentHash: dispatch.dispatchContentHash,
      dispatchManifestHash: dispatch.dispatchManifestHash, ticketHash: "", queuedAt,
      cancelledAt: null, cancellationReason: null, createdAt: queuedAt, updatedAt: queuedAt
    } as CommerceExecutionTicket;
    ticketDraft.ticketHash = canonicalJsonHash(ticketContent(ticketDraft));
    const ticket = await tx.commerceExecutionTicket.create({ data: {
      id: ticketDraft.id, organizationId: ticketDraft.organizationId, dispatchId: ticketDraft.dispatchId,
      ticketKey: ticketDraft.ticketKey, dispatchVersion: ticketDraft.dispatchVersion,
      dispatchContentHash: ticketDraft.dispatchContentHash, dispatchManifestHash: ticketDraft.dispatchManifestHash,
      ticketHash: ticketDraft.ticketHash, queuedAt: ticketDraft.queuedAt
    } });
    const dispatchHash = (await tx.$queryRaw<Array<{ payloadHash: string }>>`
      SELECT cw004fd_dispatch_payload_hash(dispatch) AS "payloadHash"
      FROM "commerce_adapter_dispatch" dispatch
      WHERE dispatch."organization_id"=${commercial.organizationId}::uuid AND dispatch."id"=${dispatchId}::uuid
    `)[0]!.payloadHash;
    await tx.entityRevision.createMany({ data: [
      { organizationId: commercial.organizationId, entityType: "COMMERCE_ADAPTER_DISPATCH", entityId: dispatch.id, entityVersion: dispatch.rowVersion, payloadHash: dispatchHash, changeSummary: { operation: "MIGRATION_37_QUEUE_FIXTURE" }, actorId: commercial.context.actorId, correlationId: commercial.context.correlationId },
      { organizationId: commercial.organizationId, entityType: "COMMERCE_EXECUTION_TICKET", entityId: ticket.id, entityVersion: 1, payloadHash: ticketPayloadHash(ticket), changeSummary: { operation: "MIGRATION_37_QUEUE_FIXTURE" }, actorId: commercial.context.actorId, correlationId: commercial.context.correlationId }
    ] });
    return ticket;
  });
}

interface Migration38LineageRow {
  id: string; organizationId: string; ticketId: string; dispatchId: string; kind: "PRIMARY" | "SUCCESSOR"; rootTicketId: string;
  predecessorTicketId: string | null; retryAuthorizationId: string | null; generation: number; releaseState: "RELEASED" | "HELD"; contentHash: string; createdAt: Date;
}

async function insertMigration38QueuedPrimary(client: PrismaClient, commercial: CommercialTestFixture, dispatchId: string): Promise<{ ticket: CommerceExecutionTicket; lineage: Migration38LineageRow }> {
  return client.$transaction(async (tx) => {
    const queuedAt = (await tx.$queryRaw<Array<{ now: Date }>>`SELECT date_trunc('milliseconds',transaction_timestamp()) AS now`)[0]!.now;
    await tx.$executeRaw`
      UPDATE "commerce_adapter_dispatch" AS dispatch
      SET "status"='QUEUED',"row_version"=dispatch."row_version"+1,"queued_at"=${queuedAt},"updated_at"=${queuedAt},
        "dispatch_content_hash"=cw004fa_jsonb_hash(cw004fd_dispatch_content(dispatch) || jsonb_build_object('status','QUEUED','queuedAt',cw004fb_timestamp_text(${queuedAt}::timestamptz)))
      WHERE dispatch."organization_id"=${commercial.organizationId}::uuid AND dispatch."id"=${dispatchId}::uuid
    `;
    const dispatch = await tx.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: dispatchId } });
    const draft = { id: randomUUID(),organizationId: commercial.organizationId,dispatchId,ticketKey: `dispatch-${dispatchId}`,status: "QUEUED" as const,rowVersion: 1,dispatchVersion: dispatch.rowVersion,dispatchContentHash: dispatch.dispatchContentHash,dispatchManifestHash: dispatch.dispatchManifestHash,ticketHash: "",queuedAt,cancelledAt: null,cancellationReason: null,createdAt: queuedAt,updatedAt: queuedAt } as CommerceExecutionTicket;
    draft.ticketHash = canonicalJsonHash(ticketContent(draft));
    const ticket = await tx.commerceExecutionTicket.create({ data: { id: draft.id,organizationId: draft.organizationId,dispatchId:draft.dispatchId,ticketKey:draft.ticketKey,dispatchVersion:draft.dispatchVersion,dispatchContentHash:draft.dispatchContentHash,dispatchManifestHash:draft.dispatchManifestHash,ticketHash:draft.ticketHash,queuedAt } });
    const lineage: Migration38LineageRow = { id: randomUUID(),organizationId: commercial.organizationId,ticketId: ticket.id,dispatchId:ticket.dispatchId,kind:"PRIMARY",rootTicketId:ticket.id,predecessorTicketId:null,retryAuthorizationId:null,generation:0,releaseState:"RELEASED",contentHash:"",createdAt:queuedAt };
    lineage.contentHash = canonicalJsonHash(acceptedLineageContent(lineage));
    await tx.$executeRaw`INSERT INTO commerce_execution_ticket_lineage (id,organization_id,ticket_id,dispatch_id,kind,root_ticket_id,predecessor_ticket_id,retry_authorization_id,generation,release_state,content_hash,created_at) VALUES (${lineage.id}::uuid,${lineage.organizationId}::uuid,${lineage.ticketId}::uuid,${lineage.dispatchId}::uuid,${lineage.kind}::"CommerceExecutionTicketLineageKind",${lineage.rootTicketId}::uuid,NULL,NULL,0,${lineage.releaseState}::"CommerceExecutionTicketLineageReleaseState",${lineage.contentHash},${lineage.createdAt})`;
    const dispatchHash = (await tx.$queryRaw<Array<{ value: string }>>`SELECT cw004fd_dispatch_payload_hash(dispatch) value FROM commerce_adapter_dispatch dispatch WHERE id=${dispatch.id}::uuid`)[0]!.value;
    await tx.entityRevision.createMany({ data: [
      { organizationId: commercial.organizationId,entityType:"COMMERCE_ADAPTER_DISPATCH",entityId:dispatch.id,entityVersion:dispatch.rowVersion,payloadHash:dispatchHash,changeSummary:{ operation:"MIGRATION_38_QUEUE_FIXTURE" },actorId:commercial.context.actorId,correlationId:commercial.context.correlationId },
      { organizationId: commercial.organizationId,entityType:"COMMERCE_EXECUTION_TICKET",entityId:ticket.id,entityVersion:1,payloadHash:ticketPayloadHash(ticket),changeSummary:{ operation:"MIGRATION_38_QUEUE_FIXTURE" },actorId:commercial.context.actorId,correlationId:commercial.context.correlationId },
      { organizationId: commercial.organizationId,entityType:"COMMERCE_EXECUTION_TICKET_LINEAGE",entityId:lineage.id,entityVersion:1,payloadHash:acceptedLineagePayloadHash(lineage),changeSummary:{ operation:"PRIMARY_CREATE",kind:"PRIMARY",releaseState:"RELEASED" },actorId:commercial.context.actorId,correlationId:commercial.context.correlationId }
    ] });
    return { ticket,lineage };
  });
}

async function insertMigration38ClaimedAttempt(client: PrismaClient, commercial: CommercialTestFixture, ticket: CommerceExecutionTicket): Promise<{ id: string; leaseToken: string }> {
  return client.$transaction(async (tx) => {
    const profile = await tx.commerceExecutionProfile.findFirstOrThrow({ where: { organizationId: commercial.organizationId,status:"ACTIVE" } });
    const now = (await tx.$queryRaw<Array<{ now: Date }>>`SELECT transaction_timestamp() AS now`)[0]!.now;
    const attempt = { id:randomUUID(),organizationId:commercial.organizationId,ticketId:ticket.id,dispatchId:ticket.dispatchId,executionProfileId:profile.id,executionProfileVersion:profile.rowVersion,executionProfileContentHash:profile.contentHash,status:"CLAIMED",rowVersion:1,leaseOwner:"migration38-upgrade",leaseToken:randomUUID(),leaseUntil:new Date(now.getTime()+15000),requestBuilderKey:profile.requestBuilderKey,responseParserKey:profile.responseParserKey,requestBodyHash:null,requestBytes:null,resolvedAddress:null,resolvedAddressFamily:null,networkStartedAt:null,responseStatusCode:null,responseBodyHash:null,responseBytes:null,externalReference:null,resultCode:null,claimedAt:now,completedAt:null,contentHash:"",createdAt:now,updatedAt:now };
    attempt.contentHash = canonicalJsonHash(attemptContent(attempt));
    const created = await tx.commerceExecutionAttempt.create({ data: { id:attempt.id,organizationId:attempt.organizationId,ticketId:attempt.ticketId,dispatchId:attempt.dispatchId,executionProfileId:attempt.executionProfileId,executionProfileVersion:attempt.executionProfileVersion,executionProfileContentHash:attempt.executionProfileContentHash,leaseOwner:attempt.leaseOwner,leaseToken:attempt.leaseToken,leaseUntil:attempt.leaseUntil,requestBuilderKey:attempt.requestBuilderKey,responseParserKey:attempt.responseParserKey,claimedAt:attempt.claimedAt,contentHash:attempt.contentHash } });
    const runningDraft = { ...ticket,status:"RUNNING" as const,rowVersion:2 } as CommerceExecutionTicket;
    runningDraft.ticketHash = canonicalJsonHash(ticketContent(runningDraft));
    const running = await tx.commerceExecutionTicket.update({ where: { id:ticket.id },data:{ status:"RUNNING",rowVersion:{ increment:1 },ticketHash:runningDraft.ticketHash } });
    await tx.entityRevision.createMany({ data: [
      { organizationId:commercial.organizationId,entityType:"COMMERCE_EXECUTION_ATTEMPT",entityId:created.id,entityVersion:1,payloadHash:attemptPayloadHash(created),changeSummary:{ operation:"CLAIM",status:"CLAIMED" },actorId:commercial.context.actorId,correlationId:commercial.context.correlationId },
      { organizationId:commercial.organizationId,entityType:"COMMERCE_EXECUTION_TICKET",entityId:running.id,entityVersion:2,payloadHash:ticketPayloadHash(running),changeSummary:{ status:"RUNNING" },actorId:commercial.context.actorId,correlationId:commercial.context.correlationId }
    ] });
    return { id:created.id,leaseToken:created.leaseToken };
  });
}

async function consumeMigration38Authorization(client: PrismaClient, commercial: CommercialTestFixture, authorizationId: string, predecessorId: string): Promise<{ ticket: CommerceExecutionTicket; lineage: Migration38LineageRow }> {
  return client.$transaction(async (tx) => {
    const predecessor = await tx.commerceExecutionTicket.findUniqueOrThrow({ where: { id:predecessorId } });
    const authorization = await tx.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id:authorizationId } });
    const predecessorLineage = (await tx.$queryRaw<Array<Migration38LineageRow>>`SELECT id,"organization_id" "organizationId","ticket_id" "ticketId","dispatch_id" "dispatchId",kind,"root_ticket_id" "rootTicketId","predecessor_ticket_id" "predecessorTicketId","retry_authorization_id" "retryAuthorizationId",generation,"release_state" "releaseState","content_hash" "contentHash","created_at" "createdAt" FROM commerce_execution_ticket_lineage WHERE organization_id=${commercial.organizationId}::uuid AND ticket_id=${predecessorId}::uuid FOR UPDATE`)[0]!;
    const now = (await tx.$queryRaw<Array<{ now: Date }>>`SELECT date_trunc('milliseconds',transaction_timestamp()) AS now`)[0]!.now;
    const draft = { id:randomUUID(),organizationId:commercial.organizationId,dispatchId:predecessor.dispatchId,ticketKey:`retry-${authorization.id}`,status:"QUEUED" as const,rowVersion:1,dispatchVersion:predecessor.dispatchVersion,dispatchContentHash:predecessor.dispatchContentHash,dispatchManifestHash:predecessor.dispatchManifestHash,ticketHash:"",queuedAt:now,cancelledAt:null,cancellationReason:null,createdAt:now,updatedAt:now } as CommerceExecutionTicket;
    draft.ticketHash = canonicalJsonHash(ticketContent(draft));
    const ticket = await tx.commerceExecutionTicket.create({ data:{ id:draft.id,organizationId:draft.organizationId,dispatchId:draft.dispatchId,ticketKey:draft.ticketKey,dispatchVersion:draft.dispatchVersion,dispatchContentHash:draft.dispatchContentHash,dispatchManifestHash:draft.dispatchManifestHash,ticketHash:draft.ticketHash,queuedAt:now } });
    const lineage: Migration38LineageRow = { id:randomUUID(),organizationId:commercial.organizationId,ticketId:ticket.id,dispatchId:ticket.dispatchId,kind:"SUCCESSOR",rootTicketId:predecessorLineage.rootTicketId,predecessorTicketId:predecessor.id,retryAuthorizationId:authorization.id,generation:predecessorLineage.generation+1,releaseState:"HELD",contentHash:"",createdAt:now };
    lineage.contentHash = canonicalJsonHash(acceptedLineageContent(lineage));
    await tx.$executeRaw`INSERT INTO commerce_execution_ticket_lineage (id,organization_id,ticket_id,dispatch_id,kind,root_ticket_id,predecessor_ticket_id,retry_authorization_id,generation,release_state,content_hash,created_at) VALUES (${lineage.id}::uuid,${lineage.organizationId}::uuid,${lineage.ticketId}::uuid,${lineage.dispatchId}::uuid,${lineage.kind}::"CommerceExecutionTicketLineageKind",${lineage.rootTicketId}::uuid,${lineage.predecessorTicketId}::uuid,${lineage.retryAuthorizationId}::uuid,${lineage.generation},${lineage.releaseState}::"CommerceExecutionTicketLineageReleaseState",${lineage.contentHash},${lineage.createdAt})`;
    const authorizationDraft = { ...authorization,status:"CONSUMED" as const,rowVersion:authorization.rowVersion+1,consumptionReason:"Migration 38 accepted Successor fixture.",successorTicketId:ticket.id,consumedAt:now } as CommerceExecutionRetryAuthorization;
    authorizationDraft.contentHash = canonicalJsonHash(commerceExecutionRetryAuthorizationContent(authorizationDraft));
    const consumed = await tx.commerceExecutionRetryAuthorization.update({ where:{ id:authorization.id },data:{ status:"CONSUMED",rowVersion:{ increment:1 },consumptionReason:authorizationDraft.consumptionReason,successorTicketId:ticket.id,consumedAt:now,contentHash:authorizationDraft.contentHash } });
    await tx.entityRevision.createMany({ data:[
      { organizationId:commercial.organizationId,entityType:"COMMERCE_EXECUTION_TICKET",entityId:ticket.id,entityVersion:1,payloadHash:ticketPayloadHash(ticket),changeSummary:{ operation:"SUCCESSOR_CREATE",status:"QUEUED" },actorId:commercial.context.actorId,correlationId:commercial.context.correlationId },
      { organizationId:commercial.organizationId,entityType:"COMMERCE_EXECUTION_TICKET_LINEAGE",entityId:lineage.id,entityVersion:1,payloadHash:acceptedLineagePayloadHash(lineage),changeSummary:{ operation:"SUCCESSOR_CREATE",kind:"SUCCESSOR",releaseState:"HELD" },actorId:commercial.context.actorId,correlationId:commercial.context.correlationId },
      { organizationId:commercial.organizationId,entityType:"COMMERCE_EXECUTION_RETRY_AUTHORIZATION",entityId:consumed.id,entityVersion:consumed.rowVersion,payloadHash:canonicalJsonHash({ id:consumed.id,aggregateVersion:consumed.rowVersion,contentHash:consumed.contentHash,...commerceExecutionRetryAuthorizationContent(consumed) }),changeSummary:{ operation:"CONSUME",status:"CONSUMED",safetyBasis:consumed.safetyBasis },actorId:commercial.context.actorId,correlationId:commercial.context.correlationId }
    ] });
    return { ticket,lineage };
  });
}

async function queuedTicket(label: string): Promise<string> {
  const party = await prisma.party.create({ data: { organizationId: fixture.organizationId, code: `D3B2A_${randomUUID().replaceAll("-", "").toUpperCase()}`, type: "LEGAL_ENTITY", name: `Synthetic ${label} customer` } });
  const order = await createCommerceOrder(prisma, fixture.context, randomUUID(), { customerPartyId: party.id, customerReference: label, orderPurpose: `Create governed D3B2A fixture ${label}.`, currencyCode: "USD", ownerMemberId: fixture.memberId });
  const line = await addCommerceOrderLine(prisma, fixture.context, randomUUID(), { orderId: order.id, expectedVersion: 1, priceDefinitionId: source.priceDefinitionId, capacityPlanId: source.capacityPlanId, unitQuantity: "1", capacityQuantity: "1" });
  let orderState = await markCommerceOrderReady(prisma, fixture.context, randomUUID(), { id: order.id, expectedVersion: line.aggregateVersion });
  orderState = await submitCommerceOrder(prisma, fixture.context, randomUUID(), { id: order.id, expectedVersion: orderState.aggregateVersion });
  await commitCommerceOrder(prisma, fixture.context, randomUUID(), { id: order.id, expectedVersion: orderState.aggregateVersion, reason: "Commit D3B2A controlled fixture." });
  let dispatch = await createCommerceAdapterDispatch(prisma, fixture.context, randomUUID(), { orderId: order.id, adapterRequestId: source.adapterRequestId, dispatchKey: `retry.lineage.${randomUUID().replaceAll("-", "")}`, operationKey: "order.upsert", targetKey: "erp.retry.lineage", dispatchParameters: {}, ownerMemberId: fixture.memberId });
  const dispatchId = dispatch.id;
  dispatch = await addCommerceAdapterDispatchLine(prisma, fixture.context, randomUUID(), { dispatchId, expectedVersion: dispatch.aggregateVersion, orderLineId: line.lineId! });
  dispatch = await markCommerceAdapterDispatchReady(prisma, fixture.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion });
  dispatch = await submitCommerceAdapterDispatch(prisma, fixture.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion });
  dispatch = await approveCommerceAdapterDispatch(prisma, fixture.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion, reason: "Approve controlled D3B2A fixture." });
  dispatch = await queueCommerceAdapterDispatch(prisma, fixture.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion });
  return dispatch.ticketId!;
}

async function approvedAuthorization(label: string): Promise<{ authorizationId: string; ticketId: string; attemptId: string; caseId: string }> {
  const ticketId = await queuedTicket(label);
  const claim = await claimCommerceExecutionAttempt(prisma, fixture.context, randomUUID(), { ticketId, expectedVersion: 1, leaseOwner: `d3b2a-${label}`, leaseDurationMs: 15000 });
  const attempt = await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: claim.attemptId } });
  const flight = await markCommerceExecutionInFlight(prisma, fixture.context, { attemptId: attempt.id, leaseToken: attempt.leaseToken, leaseDurationMs: 15000, requestBodyHash: canonicalJsonHash({ label }), requestBytes: 32, resolvedAddress: "8.8.8.8", resolvedAddressFamily: 4 });
  await completeCommerceExecutionAttempt(prisma, fixture.context, { attemptId: flight.id, leaseToken: flight.leaseToken, status: "UNKNOWN", resultCode: "TRANSPORT_TIMEOUT" });
  const openedCase = await openCommerceExecutionReconciliationCase(prisma, fixture.context, randomUUID(), { ticketId, expectedVersion: 3 });
  await recordCommerceExecutionReconciliationEvidence(prisma, fixture.context, randomUUID(), { caseId: openedCase.caseId, expectedVersion: 1, sourceType: "PARTNER_SUPPORT", observedOutcome: "FAILED", observedAt: new Date(flight.networkStartedAt!.getTime() + 1).toISOString(), sourceReference: `support/${label}`, summary: "Partner support confirmed the original operation failed." });
  await resolveCommerceExecutionReconciliationCase(prisma, fixture.context, randomUUID(), { caseId: openedCase.caseId, expectedVersion: 2, outcome: "FAILED", resolutionReason: "Governed evidence resolves the original outcome as failed." });
  const opened = await openCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { ticketId, expectedVersion: 4 });
  const reconciliation = await prisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where: { id: openedCase.caseId } });
  await recordCommerceExecutionRetryEvidence(prisma, fixture.context, randomUUID(), { authorizationId: opened.authorizationId, expectedVersion: 1, sourceType: "PARTNER_PORTAL", safetyClaim: "REMOTE_CONFIRMED_NOT_APPLIED", observedAt: new Date(reconciliation.resolvedAt!.getTime() + 1).toISOString(), externalReference: `REMOTE-${label}`, sourceReference: `partner/${label}`, summary: "Partner confirms that the failed operation produced no remote side effect." });
  await submitCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: opened.authorizationId, expectedVersion: 2, submissionReason: "Submit authoritative safety Evidence." });
  await reviewCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: opened.authorizationId, expectedVersion: 3, decision: "APPROVE", reviewReason: "Partner Evidence proves safe successor eligibility." });
  return { authorizationId: opened.authorizationId, ticketId, attemptId: flight.id, caseId: openedCase.caseId };
}

async function heldSuccessor(label: string): Promise<{ authorizationId: string; predecessorTicketId: string; attemptId: string; caseId: string; successorTicketId: string; lineageId: string }> {
  const sourceValue = await approvedAuthorization(label);
  const consumed = await consumeCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: sourceValue.authorizationId, expectedVersion: 4, consumptionReason: `Create held Successor for ${label}.` });
  return { authorizationId: sourceValue.authorizationId, predecessorTicketId: sourceValue.ticketId, attemptId: sourceValue.attemptId, caseId: sourceValue.caseId, successorTicketId: consumed.successorTicketId, lineageId: consumed.lineageId };
}

interface DirectSuccessorOptions {
  consumeAuthorization?: boolean;
  includeLineage?: boolean;
  includeLineageRevision?: boolean;
  lineageOrganizationId?: string;
  lineageShape?: "PRIMARY" | "SUCCESSOR";
  rootTicketId?: string;
  predecessorTicketId?: string;
  retryAuthorizationId?: string;
  generation?: number;
  releaseState?: "RELEASED" | "HELD";
  lineageDispatchId?: string;
}

async function insertDirectSuccessor(value: { authorizationId: string; ticketId: string }, options: DirectSuccessorOptions = {}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const predecessor = await tx.commerceExecutionTicket.findUniqueOrThrow({ where: { id: value.ticketId } });
    const predecessorLineage = await tx.commerceExecutionTicketLineage.findFirstOrThrow({ where: { organizationId: fixture.organizationId, ticketId: value.ticketId } });
    const currentAuthorization = await tx.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: value.authorizationId } });
    const nowRows = await tx.$queryRaw<Array<{ now: Date }>>`SELECT date_trunc('milliseconds',transaction_timestamp()) AS now`;
    const now = nowRows[0]!.now;
    const ticket = { id: randomUUID(), organizationId: fixture.organizationId, dispatchId: predecessor.dispatchId, ticketKey: `retry-${value.authorizationId}`, status: "QUEUED" as const, rowVersion: 1, dispatchVersion: predecessor.dispatchVersion, dispatchContentHash: predecessor.dispatchContentHash, dispatchManifestHash: predecessor.dispatchManifestHash, ticketHash: "", queuedAt: now, cancelledAt: null, cancellationReason: null, createdAt: now, updatedAt: now } as CommerceExecutionTicket;
    ticket.ticketHash = canonicalJsonHash(ticketContent(ticket));
    const createdTicket = await tx.commerceExecutionTicket.create({ data: ticket });
    await tx.entityRevision.create({ data: { organizationId: fixture.organizationId, entityType: "COMMERCE_EXECUTION_TICKET", entityId: createdTicket.id, entityVersion: 1, payloadHash: ticketPayloadHash(createdTicket), changeSummary: { operation: "DIRECT_TEST" }, actorId: fixture.context.actorId, correlationId: fixture.context.correlationId } });

    if (options.includeLineage === false) return;
    const primary = options.lineageShape === "PRIMARY";
    const lineage = {
      id: randomUUID(), organizationId: options.lineageOrganizationId ?? fixture.organizationId,
      ticketId: ticket.id, dispatchId: options.lineageDispatchId ?? ticket.dispatchId,
      kind: primary ? "PRIMARY" as const : "SUCCESSOR" as const,
      rootTicketId: options.rootTicketId ?? (primary ? ticket.id : predecessorLineage.rootTicketId),
      predecessorTicketId: options.predecessorTicketId ?? (primary ? null : predecessor.id),
      retryAuthorizationId: options.retryAuthorizationId ?? (primary ? null : value.authorizationId),
      generation: options.generation ?? (primary ? 0 : predecessorLineage.generation + 1),
      releaseState: options.releaseState ?? (primary ? "RELEASED" as const : "HELD" as const),
      rowVersion: 1, releasedAt: null, releaseReason: null, releasedByMemberId: null,
      contentHash: "", createdAt: now
    } as CommerceExecutionTicketLineage;
    lineage.contentHash = canonicalJsonHash(commerceExecutionTicketLineageContent(lineage));
    const createdLineage = await tx.commerceExecutionTicketLineage.create({ data: lineage });

    if (options.consumeAuthorization === true) {
      const draft = { ...currentAuthorization, status: "CONSUMED" as const, rowVersion: currentAuthorization.rowVersion + 1, consumptionReason: "Direct synchronization proof.", successorTicketId: createdTicket.id, consumedAt: now } as CommerceExecutionRetryAuthorization;
      draft.contentHash = canonicalJsonHash(commerceExecutionRetryAuthorizationContent(draft));
      const authorization = await tx.commerceExecutionRetryAuthorization.update({ where: { id: currentAuthorization.id }, data: { status: "CONSUMED", consumptionReason: draft.consumptionReason, successorTicketId: createdTicket.id, consumedAt: now, contentHash: draft.contentHash, rowVersion: { increment: 1 } } });
      await tx.entityRevision.create({ data: { organizationId: fixture.organizationId, entityType: "COMMERCE_EXECUTION_RETRY_AUTHORIZATION", entityId: authorization.id, entityVersion: authorization.rowVersion, payloadHash: canonicalJsonHash({ id: authorization.id, aggregateVersion: authorization.rowVersion, contentHash: authorization.contentHash, ...commerceExecutionRetryAuthorizationContent(authorization) }), changeSummary: { operation: "DIRECT_TEST" }, actorId: fixture.context.actorId, correlationId: fixture.context.correlationId } });
    }
    if (options.includeLineageRevision !== false) await tx.entityRevision.create({ data: { organizationId: fixture.organizationId, entityType: "COMMERCE_EXECUTION_TICKET_LINEAGE", entityId: createdLineage.id, entityVersion: 1, payloadHash: lineagePayloadHash(createdLineage), changeSummary: { operation: "DIRECT_TEST" }, actorId: fixture.context.actorId, correlationId: fixture.context.correlationId } });
  });
}

async function directRelease(tx: Prisma.TransactionClient, current: CommerceExecutionTicketLineage, options: { includeRevision?: boolean; releasedByMemberId?: string; releaseReason?: string } = {}): Promise<CommerceExecutionTicketLineage> {
  const releasedAt = (await tx.$queryRaw<Array<{ now: Date }>>`SELECT date_trunc('milliseconds',transaction_timestamp()) AS now`)[0]!.now;
  const next = { ...current, releaseState: "RELEASED" as const, rowVersion: 2, releasedAt, releaseReason: options.releaseReason ?? "Direct database release guard proof.", releasedByMemberId: options.releasedByMemberId ?? fixture.memberId } as CommerceExecutionTicketLineage;
  next.contentHash = canonicalJsonHash(commerceExecutionTicketLineageContent(next));
  const updated = await tx.commerceExecutionTicketLineage.update({ where: { id: current.id }, data: { releaseState: "RELEASED", rowVersion: 2, releasedAt, releaseReason: next.releaseReason, releasedByMemberId: next.releasedByMemberId, contentHash: next.contentHash } });
  if (options.includeRevision !== false) await tx.entityRevision.create({ data: { organizationId: updated.organizationId, entityType: "COMMERCE_EXECUTION_TICKET_LINEAGE", entityId: updated.id, entityVersion: 2, payloadHash: lineagePayloadHash(updated), changeSummary: { operation: "DIRECT_RELEASE_PROOF" }, actorId: fixture.context.actorId, correlationId: fixture.context.correlationId } });
  return updated;
}

async function releasedSuccessor(label: string): Promise<Awaited<ReturnType<typeof heldSuccessor>>> {
  const value = await heldSuccessor(label);
  await releaseCommerceExecutionSuccessorTicket(prisma, fixture.context, randomUUID(), { ticketId: value.successorTicketId, expectedVersion: 1, releaseReason: `Release strict Successor retry fixture ${label}.` });
  return value;
}

async function insertDirectSuccessorAttempt(
  tx: Prisma.TransactionClient,
  successorTicketId: string,
  overrides: Partial<{
    organizationId: string;
    dispatchId: string;
    executionProfileId: string;
    executionProfileVersion: number;
    executionProfileContentHash: string;
    requestBuilderKey: string;
    responseParserKey: string;
  }> = {}
): Promise<void> {
  const ticket = await tx.commerceExecutionTicket.findUniqueOrThrow({ where: { id: successorTicketId } });
  const lineage = await tx.commerceExecutionTicketLineage.findFirstOrThrow({ where: { organizationId: ticket.organizationId, ticketId: ticket.id } });
  const authorization = await tx.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: lineage.retryAuthorizationId! } });
  const predecessorAttempt = await tx.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: authorization.attemptId } });
  const now = new Date();
  const draft = {
    id: randomUUID(), organizationId: overrides.organizationId ?? ticket.organizationId,
    ticketId: ticket.id, dispatchId: overrides.dispatchId ?? ticket.dispatchId,
    executionProfileId: overrides.executionProfileId ?? predecessorAttempt.executionProfileId,
    executionProfileVersion: overrides.executionProfileVersion ?? predecessorAttempt.executionProfileVersion,
    executionProfileContentHash: overrides.executionProfileContentHash ?? predecessorAttempt.executionProfileContentHash,
    status: "CLAIMED", rowVersion: 1, leaseOwner: "direct-d3b2c-guard", leaseToken: randomUUID(),
    leaseUntil: new Date(now.getTime() + 15_000),
    requestBuilderKey: overrides.requestBuilderKey ?? predecessorAttempt.requestBuilderKey,
    responseParserKey: overrides.responseParserKey ?? predecessorAttempt.responseParserKey,
    requestBodyHash: null, requestBytes: null, resolvedAddress: null, resolvedAddressFamily: null,
    networkStartedAt: null, responseStatusCode: null, responseBodyHash: null, responseBytes: null,
    externalReference: null, resultCode: null, claimedAt: now, completedAt: null,
    contentHash: "", createdAt: now, updatedAt: now
  };
  draft.contentHash = canonicalJsonHash(attemptContent(draft));
  await tx.commerceExecutionAttempt.create({ data: {
    id: draft.id, organizationId: draft.organizationId, ticketId: draft.ticketId, dispatchId: draft.dispatchId,
    executionProfileId: draft.executionProfileId, executionProfileVersion: draft.executionProfileVersion,
    executionProfileContentHash: draft.executionProfileContentHash, leaseOwner: draft.leaseOwner,
    leaseToken: draft.leaseToken, leaseUntil: draft.leaseUntil, requestBuilderKey: draft.requestBuilderKey,
    responseParserKey: draft.responseParserKey, claimedAt: draft.claimedAt, contentHash: draft.contentHash
  } });
}

beforeAll(async () => {
  database = await createTemporaryPostgresDatabase({ prefix: "cw4fd3b2adb", ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl }) });
  prisma = new PrismaClient({ datasourceUrl: database.databaseUrl });
  await prisma.$connect();
  const country = await prisma.country.create({ data: { alpha2: "XS", alpha3: "XXS", numericCode: "984", name: "Synthetic Successor Lineage Country" } });
  fixture = await createCommercialTestFixture(prisma, country.id, "cw004fd3b2a");
  other = await createCommercialTestFixture(prisma, country.id, "cw004fd3b2aother");
  source = await createApprovedPriceAndActiveCapacityForAdapter(prisma, fixture);
  let profile = await createCommerceExecutionProfile(prisma, fixture.context, randomUUID(), { targetKey: "erp.retry.lineage", operationKey: "order.upsert", host: "api.partner.example", path: "/v1/orders", authMode: "NONE", credentialRef: null, requestBuilderKey: "commerce.dispatch.manifest.v1", responseParserKey: "generic.reference.v1", requestTimeoutMs: 1000, maxRequestBytes: 262144, maxResponseBytes: 1048576, ownerMemberId: fixture.memberId });
  profile = await markCommerceExecutionProfileReady(prisma, fixture.context, randomUUID(), { id: profile.id, expectedVersion: profile.aggregateVersion });
  profile = await submitCommerceExecutionProfile(prisma, fixture.context, randomUUID(), { id: profile.id, expectedVersion: profile.aggregateVersion });
  await activateCommerceExecutionProfile(prisma, fixture.context, randomUUID(), { id: profile.id, expectedVersion: profile.aggregateVersion, reason: "Activate deterministic D3B2A fixture." });
}, 180_000);
afterAll(async () => { try { await prisma?.$disconnect(); } finally { await database?.drop(); } }, 120_000);

describe("CW-004F-D3B2A Successor Ticket Lineage database", () => {
  it("retains Migration 38 Lineage RLS/permission and per-dispatch uniqueness after Migration 39", async () => {
    expect((await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)[0]?.count).toBe(40n);
    expect(await prisma.permission.count({ where: { key: "commerce-execution-retry:consume" } })).toBe(1);
    expect((await prisma.$queryRaw<Array<{ enabled: boolean; forced: boolean }>>`SELECT relrowsecurity enabled,relforcerowsecurity forced FROM pg_class WHERE relname='commerce_execution_ticket_lineage'`)[0]).toEqual({ enabled: true, forced: true });
    const indexes = (await prisma.$queryRaw<Array<{ indexname: string }>>`SELECT indexname FROM pg_indexes WHERE tablename IN ('commerce_execution_ticket','commerce_execution_attempt')`).map(({ indexname }) => indexname);
    expect(indexes).not.toContain("commerce_execution_ticket_dispatch_id_key");
    expect(indexes).not.toContain("commerce_execution_ticket_org_dispatch_key");
    expect(indexes).not.toContain("commerce_execution_attempt_dispatch_id_key");
    expect(indexes).not.toContain("commerce_execution_attempt_org_dispatch_key");
    expect(indexes).toContain("commerce_execution_attempt_ticket_id_key");
    expect(indexes).toContain("commerce_execution_attempt_org_ticket_key");
  });

  it("upgrades a populated Migration 37 database and backfills one immutable Primary Lineage with its exact Revision", async () => {
    const upgradeDatabase = await createTemporaryPostgresDatabase({
      prefix: "d3b2aup",
      ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl }),
      migrateThrough: "20260810000100_cw004fd3b1_retry_authorization_foundation"
    });
    let upgradePrisma: PrismaClient | undefined = new PrismaClient({ datasourceUrl: upgradeDatabase.databaseUrl });
    try {
      await upgradePrisma.$connect();
      expect((await upgradePrisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)[0]!.count).toBe(37n);
      expect((await upgradePrisma.$queryRaw<Array<{ name: string | null }>>`SELECT to_regclass('public.commerce_execution_ticket_lineage')::text AS name`)[0]!.name).toBeNull();

      const country = await upgradePrisma.country.create({ data: { alpha2: "XM", alpha3: "XXM", numericCode: "981", name: "Synthetic Populated Upgrade Country" } });
      const commercial = await createCommercialTestFixture(upgradePrisma, country.id, "cw004fd3b2aupgrade");
      const approvedSource = await createApprovedPriceAndActiveCapacityForAdapter(upgradePrisma, commercial);
      const party = await upgradePrisma.party.create({ data: { organizationId: commercial.organizationId, code: `D3B2A_UPGRADE_${randomUUID().replaceAll("-", "").toUpperCase()}`, type: "LEGAL_ENTITY", name: "Synthetic populated upgrade customer" } });
      const order = await createCommerceOrder(upgradePrisma, commercial.context, randomUUID(), { customerPartyId: party.id, customerReference: "D3B2A-UPGRADE", orderPurpose: "Create a real Migration 37 historical Ticket.", currencyCode: "USD", ownerMemberId: commercial.memberId });
      const line = await addCommerceOrderLine(upgradePrisma, commercial.context, randomUUID(), { orderId: order.id, expectedVersion: 1, priceDefinitionId: approvedSource.priceDefinitionId, capacityPlanId: approvedSource.capacityPlanId, unitQuantity: "1", capacityQuantity: "1" });
      let orderState = await markCommerceOrderReady(upgradePrisma, commercial.context, randomUUID(), { id: order.id, expectedVersion: line.aggregateVersion });
      orderState = await submitCommerceOrder(upgradePrisma, commercial.context, randomUUID(), { id: order.id, expectedVersion: orderState.aggregateVersion });
      await commitCommerceOrder(upgradePrisma, commercial.context, randomUUID(), { id: order.id, expectedVersion: orderState.aggregateVersion, reason: "Commit the populated Migration upgrade fixture." });
      let dispatch = await createCommerceAdapterDispatch(upgradePrisma, commercial.context, randomUUID(), { orderId: order.id, adapterRequestId: approvedSource.adapterRequestId, dispatchKey: `migration.upgrade.${randomUUID().replaceAll("-", "")}`, operationKey: "order.upsert", targetKey: "erp.migration.upgrade", dispatchParameters: {}, ownerMemberId: commercial.memberId });
      const dispatchId = dispatch.id;
      dispatch = await addCommerceAdapterDispatchLine(upgradePrisma, commercial.context, randomUUID(), { dispatchId, expectedVersion: dispatch.aggregateVersion, orderLineId: line.lineId! });
      dispatch = await markCommerceAdapterDispatchReady(upgradePrisma, commercial.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion });
      dispatch = await submitCommerceAdapterDispatch(upgradePrisma, commercial.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion });
      dispatch = await approveCommerceAdapterDispatch(upgradePrisma, commercial.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion, reason: "Approve the historical Migration 37 queue fixture." });
      const historicalTicket = await insertMigration37QueuedTicket(upgradePrisma, commercial, dispatch.id);

      const ticketBefore = await upgradePrisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: historicalTicket.id } });
      const ticketRevisionsBefore = await upgradePrisma.entityRevision.findMany({ where: { organizationId: commercial.organizationId, entityType: "COMMERCE_EXECUTION_TICKET", entityId: historicalTicket.id }, orderBy: { entityVersion: "asc" } });
      const countsBefore = {
        tickets: await upgradePrisma.commerceExecutionTicket.count(),
        attempts: await upgradePrisma.commerceExecutionAttempt.count(),
        cases: await upgradePrisma.commerceExecutionReconciliationCase.count(),
        authorizations: await upgradePrisma.commerceExecutionRetryAuthorization.count()
      };
      expect(ticketBefore.status).toBe("QUEUED");
      expect(ticketRevisionsBefore).toHaveLength(1);
      expect(ticketRevisionsBefore[0]).toMatchObject({ entityVersion: 1, payloadHash: ticketPayloadHash(ticketBefore) });

      await upgradePrisma.$disconnect();
      upgradePrisma = undefined;
      await upgradeDatabase.deployMigrations("20260810000200_cw004fd3b2a_successor_ticket_lineage_foundation");
      upgradePrisma = new PrismaClient({ datasourceUrl: upgradeDatabase.databaseUrl });
      await upgradePrisma.$connect();

      expect((await upgradePrisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)[0]!.count).toBe(38n);
      const ticketAfter = await upgradePrisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: historicalTicket.id } });
      const lineage = (await upgradePrisma.$queryRaw<Array<{ id: string; organizationId: string; ticketId: string; dispatchId: string; kind: "PRIMARY"; rootTicketId: string; predecessorTicketId: string | null; retryAuthorizationId: string | null; generation: number; releaseState: "RELEASED"; contentHash: string; createdAt: Date }>>`
        SELECT id,"organization_id" AS "organizationId","ticket_id" AS "ticketId","dispatch_id" AS "dispatchId",kind,
          "root_ticket_id" AS "rootTicketId","predecessor_ticket_id" AS "predecessorTicketId","retry_authorization_id" AS "retryAuthorizationId",
          generation,"release_state" AS "releaseState","content_hash" AS "contentHash","created_at" AS "createdAt"
        FROM "commerce_execution_ticket_lineage"
        WHERE "organization_id"=${commercial.organizationId}::uuid AND "ticket_id"=${historicalTicket.id}::uuid
      `)[0]!;
      const ticketRevisionsAfter = await upgradePrisma.entityRevision.findMany({ where: { organizationId: commercial.organizationId, entityType: "COMMERCE_EXECUTION_TICKET", entityId: historicalTicket.id }, orderBy: { entityVersion: "asc" } });
      const lineageRevisions = await upgradePrisma.entityRevision.findMany({ where: { organizationId: commercial.organizationId, entityType: "COMMERCE_EXECUTION_TICKET_LINEAGE", entityId: lineage.id } });
      const databaseLineagePayloadHash = (await upgradePrisma.$queryRaw<Array<{ payloadHash: string }>>`
        SELECT cw004fd3b2a_lineage_payload_hash(lineage) AS "payloadHash"
        FROM "commerce_execution_ticket_lineage" lineage
        WHERE lineage."organization_id"=${commercial.organizationId}::uuid AND lineage."id"=${lineage.id}::uuid
      `)[0]!.payloadHash;
      const countsAfter = {
        tickets: await upgradePrisma.commerceExecutionTicket.count(),
        attempts: await upgradePrisma.commerceExecutionAttempt.count(),
        cases: await upgradePrisma.commerceExecutionReconciliationCase.count(),
        authorizations: await upgradePrisma.commerceExecutionRetryAuthorization.count(),
        lineages: await upgradePrisma.commerceExecutionTicketLineage.count(),
        lineageRevisions: await upgradePrisma.entityRevision.count({ where: { entityType: "COMMERCE_EXECUTION_TICKET_LINEAGE" } })
      };

      expect(ticketAfter).toEqual(ticketBefore);
      expect(ticketRevisionsAfter).toEqual(ticketRevisionsBefore);
      expect(countsBefore).toEqual({ tickets: 1, attempts: 0, cases: 0, authorizations: 0 });
      expect(countsAfter).toEqual({ ...countsBefore, lineages: 1, lineageRevisions: 1 });
      expect(lineage).toMatchObject({ id: ticketBefore.id, ticketId: ticketBefore.id, dispatchId: ticketBefore.dispatchId, kind: "PRIMARY", generation: 0, rootTicketId: ticketBefore.id, predecessorTicketId: null, retryAuthorizationId: null, releaseState: "RELEASED" });
      const acceptedVersionOneContent = { ticketId: lineage.ticketId, dispatchId: lineage.dispatchId, kind: lineage.kind, rootTicketId: lineage.rootTicketId, predecessorTicketId: lineage.predecessorTicketId, retryAuthorizationId: lineage.retryAuthorizationId, generation: lineage.generation, releaseState: lineage.releaseState };
      expect(lineage.contentHash).toBe(canonicalJsonHash(acceptedVersionOneContent));
      expect(lineageRevisions).toHaveLength(1);
      expect(lineageRevisions[0]!.id).toMatch(UUID_PATTERN);
      expect(lineageRevisions[0]).toMatchObject({ entityType: "COMMERCE_EXECUTION_TICKET_LINEAGE", entityId: lineage.id, entityVersion: 1, payloadHash: databaseLineagePayloadHash });
      expect(databaseLineagePayloadHash).toBe(canonicalJsonHash({ id: lineage.id, aggregateVersion: 1, contentHash: lineage.contentHash, ...acceptedVersionOneContent }));
    } finally {
      await upgradePrisma?.$disconnect();
      await upgradeDatabase.drop();
    }
  }, 240_000);

  it("queues one PRIMARY RELEASED Lineage atomically and replays without duplication", async () => {
    const ticketId = await queuedTicket("primary");
    const ticket = await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: ticketId } });
    const lineage = await prisma.commerceExecutionTicketLineage.findFirstOrThrow({ where: { organizationId: fixture.organizationId, ticketId } });
    expect(lineage).toMatchObject({ kind: "PRIMARY", generation: 0, rootTicketId: ticketId, predecessorTicketId: null, retryAuthorizationId: null, releaseState: "RELEASED", rowVersion: 1, releasedAt: null, releaseReason: null, releasedByMemberId: null, dispatchId: ticket.dispatchId });
    expect(await prisma.entityRevision.count({ where: { organizationId: fixture.organizationId, entityType: "COMMERCE_EXECUTION_TICKET_LINEAGE", entityId: lineage.id, entityVersion: 1 } })).toBe(1);
    expect((await getCommerceAdapterDispatch(prisma, fixture.context, ticket.dispatchId)).executionTicket?.id).toBe(ticketId);
  });

  it("consumes once into exactly one QUEUED HELD Successor and replays without any second business transition", async () => {
    const value = await approvedAuthorization("consume-replay");
    const originalTicket = await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: value.ticketId } });
    const originalAttempt = await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: value.attemptId } });
    const originalCase = await prisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where: { id: value.caseId } });
    const countsBefore = { tickets: await prisma.commerceExecutionTicket.count(), attempts: await prisma.commerceExecutionAttempt.count(), revisions: await prisma.entityRevision.count(), audits: await prisma.auditEvent.count(), outbox: await prisma.outboxEvent.count() };
    const key = randomUUID();
    const first = await consumeCommerceExecutionRetryAuthorization(prisma, fixture.context, key, { authorizationId: value.authorizationId, expectedVersion: 4, consumptionReason: "  Ｃｒｅａｔｅ one governed held successor.  " });
    const afterFirst = { tickets: await prisma.commerceExecutionTicket.count(), attempts: await prisma.commerceExecutionAttempt.count(), revisions: await prisma.entityRevision.count(), audits: await prisma.auditEvent.count(), outbox: await prisma.outboxEvent.count() };
    expect(await consumeCommerceExecutionRetryAuthorization(prisma, fixture.context, key, { authorizationId: value.authorizationId, expectedVersion: 4, consumptionReason: "  Ｃｒｅａｔｅ one governed held successor.  " })).toEqual(first);
    expect({ tickets: await prisma.commerceExecutionTicket.count(), attempts: await prisma.commerceExecutionAttempt.count(), revisions: await prisma.entityRevision.count(), audits: await prisma.auditEvent.count(), outbox: await prisma.outboxEvent.count() }).toEqual(afterFirst);
    expect(afterFirst.tickets - countsBefore.tickets).toBe(1);
    expect(afterFirst.attempts - countsBefore.attempts).toBe(0);
    expect(afterFirst.revisions - countsBefore.revisions).toBe(3);
    expect(afterFirst.audits - countsBefore.audits).toBe(3);
    expect(afterFirst.outbox - countsBefore.outbox).toBe(3);
    const authorization = await prisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: value.authorizationId } });
    const successor = await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: first.successorTicketId } });
    const lineage = await prisma.commerceExecutionTicketLineage.findFirstOrThrow({ where: { organizationId: fixture.organizationId, ticketId: successor.id } });
    expect(authorization).toMatchObject({ status: "CONSUMED", rowVersion: 5, consumptionReason: "Create one governed held successor.", successorTicketId: successor.id });
    expect(successor).toMatchObject({ status: "QUEUED", rowVersion: 1, dispatchId: originalTicket.dispatchId, dispatchVersion: originalTicket.dispatchVersion, dispatchContentHash: originalTicket.dispatchContentHash, dispatchManifestHash: originalTicket.dispatchManifestHash });
    expect(lineage).toMatchObject({ kind: "SUCCESSOR", releaseState: "HELD", rowVersion: 1, releasedAt: null, releaseReason: null, releasedByMemberId: null, predecessorTicketId: originalTicket.id, rootTicketId: originalTicket.id, retryAuthorizationId: authorization.id, generation: 1 });
    expect(await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: value.ticketId } })).toEqual(originalTicket);
    expect(await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: value.attemptId } })).toEqual(originalAttempt);
    expect(await prisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where: { id: value.caseId } })).toEqual(originalCase);
    expect((await getCommerceAdapterDispatch(prisma, fixture.context, originalTicket.dispatchId)).executionTicket?.id).toBe(originalTicket.id);
  }, 180_000);

  it("rejects HELD Successor Claim concurrently and direct Attempt insert while keeping zero Successor Attempts", async () => {
    const value = await approvedAuthorization("held-claim");
    const consumed = await consumeCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: value.authorizationId, expectedVersion: 4, consumptionReason: "Keep successor held for a later governed release phase." });
    const settled = await Promise.allSettled([1, 2, 3].map((index) => claimCommerceExecutionAttempt(prisma, fixture.context, randomUUID(), { ticketId: consumed.successorTicketId, expectedVersion: 1, leaseOwner: `held-${index}`, leaseDurationMs: 15000 })));
    expect(settled.every((result) => result.status === "rejected" && (result.reason as { code?: string }).code === "EXECUTION_TICKET_NOT_RELEASED")).toBe(true);
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: consumed.successorTicketId } })).toBe(0);
    const profileAttempt = await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: value.attemptId } });
    await expect(prisma.commerceExecutionAttempt.create({ data: { organizationId: fixture.organizationId, ticketId: consumed.successorTicketId, dispatchId: profileAttempt.dispatchId, executionProfileId: profileAttempt.executionProfileId, executionProfileVersion: profileAttempt.executionProfileVersion, executionProfileContentHash: profileAttempt.executionProfileContentHash, leaseOwner: "direct-held", leaseToken: randomUUID(), leaseUntil: new Date(Date.now() + 15000), requestBuilderKey: profileAttempt.requestBuilderKey, responseParserKey: profileAttempt.responseParserKey, claimedAt: new Date(), contentHash: "0".repeat(64) } })).rejects.toThrow(/ATTEMPT_SOURCE_INVALID/u);
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: consumed.successorTicketId } })).toBe(0);
  }, 180_000);

  it("serializes concurrent Consume to exactly one permanent Successor", async () => {
    const value = await approvedAuthorization("consume-race");
    const settled = await Promise.allSettled(["a", "b"].map((suffix) => consumeCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: value.authorizationId, expectedVersion: 4, consumptionReason: `Concurrent governed consumption ${suffix}.` })));
    expect(settled.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const authorization = await prisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: value.authorizationId } });
    expect(authorization.status).toBe("CONSUMED");
    expect(await prisma.commerceExecutionTicketLineage.count({ where: { retryAuthorizationId: value.authorizationId, kind: "SUCCESSOR" } })).toBe(1);
    expect(await prisma.commerceExecutionTicket.count({ where: { id: authorization.successorTicketId! } })).toBe(1);
  }, 180_000);

  it("serializes Consume versus Revoke to one legal winner", async () => {
    const value = await approvedAuthorization("consume-revoke-race");
    const settled = await Promise.allSettled([
      consumeCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: value.authorizationId, expectedVersion: 4, consumptionReason: "Concurrent consume contender." }),
      revokeCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: value.authorizationId, expectedVersion: 4, revocationReason: "Concurrent revoke contender." })
    ]);
    expect(settled.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const authorization = await prisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: value.authorizationId } });
    const successorCount = await prisma.commerceExecutionTicketLineage.count({ where: { retryAuthorizationId: value.authorizationId, kind: "SUCCESSOR" } });
    expect(authorization.status === "CONSUMED" ? successorCount === 1 && authorization.successorTicketId !== null : authorization.status === "REVOKED" && successorCount === 0 && authorization.successorTicketId === null).toBe(true);
  }, 180_000);

  it("blocks unsupported direct Lineage UPDATE and every DELETE", async () => {
    const value = await approvedAuthorization("db-bypass");
    const consumed = await consumeCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: value.authorizationId, expectedVersion: 4, consumptionReason: "Create immutable successor for bypass checks." });
    const lineage = await prisma.commerceExecutionTicketLineage.findFirstOrThrow({ where: { organizationId: fixture.organizationId, ticketId: consumed.successorTicketId } });
    await expect(prisma.commerceExecutionTicketLineage.update({ where: { id: lineage.id }, data: { releaseState: "RELEASED" } })).rejects.toThrow(/shape_check|UPDATE_FORBIDDEN|LINEAGE_RELEASE_TRANSITION_INVALID/u);
    await expect(prisma.commerceExecutionTicketLineage.delete({ where: { id: lineage.id } })).rejects.toThrow(/DELETE_FORBIDDEN/u);
  }, 180_000);

  it("rejects a second PRIMARY and forged SUCCESSOR release, root, generation, predecessor, dispatch, Authorization and tenant bindings", async () => {
    const value = await approvedAuthorization("forged-lineage-shapes");
    await expect(insertDirectSuccessor(value, { lineageShape: "PRIMARY" })).rejects.toBeDefined();
    await expect(insertDirectSuccessor(value, { releaseState: "RELEASED" })).rejects.toBeDefined();
    await expect(insertDirectSuccessor(value, { rootTicketId: randomUUID() })).rejects.toBeDefined();
    await expect(insertDirectSuccessor(value, { generation: 99 })).rejects.toBeDefined();
    await expect(insertDirectSuccessor(value, { predecessorTicketId: randomUUID() })).rejects.toBeDefined();
    await expect(insertDirectSuccessor(value, { lineageDispatchId: randomUUID() })).rejects.toBeDefined();
    await expect(insertDirectSuccessor(value, { retryAuthorizationId: randomUUID() })).rejects.toBeDefined();
    await expect(insertDirectSuccessor(value, { lineageOrganizationId: other.organizationId })).rejects.toBeDefined();
    expect(await prisma.commerceExecutionTicket.count({ where: { ticketKey: `retry-${value.authorizationId}` } })).toBe(0);
  }, 180_000);

  it("rejects every second Ticket without Lineage and every Lineage without its exact EntityRevision", async () => {
    const withoutLineage = await approvedAuthorization("missing-lineage");
    await expect(insertDirectSuccessor(withoutLineage, { includeLineage: false })).rejects.toThrow(/TICKET_LINEAGE_REQUIRED/u);
    const withoutRevision = await approvedAuthorization("missing-lineage-revision");
    await expect(insertDirectSuccessor(withoutRevision, { consumeAuthorization: true, includeLineageRevision: false })).rejects.toThrow(/LINEAGE_REVISION_INVALID/u);
    expect((await prisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: withoutRevision.authorizationId } })).status).toBe("APPROVED");
  }, 180_000);

  it("rejects Successor without terminal Authorization synchronization and CONSUMED without matching Successor", async () => {
    const unsynchronized = await approvedAuthorization("successor-unsynchronized");
    await expect(insertDirectSuccessor(unsynchronized)).rejects.toThrow(/SUCCESSOR_AUTHORIZATION_SYNC_CONFLICT/u);
    expect(await prisma.commerceExecutionTicketLineage.count({ where: { retryAuthorizationId: unsynchronized.authorizationId } })).toBe(0);
    const duplicate = await approvedAuthorization("duplicate-successor");
    await consumeCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: duplicate.authorizationId, expectedVersion: 4, consumptionReason: "Create the sole Successor for uniqueness proof." });
    await expect(insertDirectSuccessor(duplicate)).rejects.toBeDefined();
    expect(await prisma.commerceExecutionTicketLineage.count({ where: { retryAuthorizationId: duplicate.authorizationId } })).toBe(1);
    expect(await prisma.commerceExecutionTicketLineage.count({ where: { predecessorTicketId: duplicate.ticketId, kind: "SUCCESSOR" } })).toBe(1);
    const missing = await approvedAuthorization("consumed-without-successor");
    const current = await prisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: missing.authorizationId } });
    const draft = { ...current, status: "CONSUMED" as const, rowVersion: 5, consumptionReason: "Forged direct consumption.", successorTicketId: missing.ticketId, consumedAt: new Date() } as CommerceExecutionRetryAuthorization;
    draft.contentHash = canonicalJsonHash(commerceExecutionRetryAuthorizationContent(draft));
    await expect(prisma.$transaction(async (tx) => {
      const updated = await tx.commerceExecutionRetryAuthorization.update({ where: { id: current.id }, data: { status: "CONSUMED", consumptionReason: draft.consumptionReason, successorTicketId: draft.successorTicketId, consumedAt: draft.consumedAt, contentHash: draft.contentHash, rowVersion: { increment: 1 } } });
      await tx.entityRevision.create({ data: { organizationId: fixture.organizationId, entityType: "COMMERCE_EXECUTION_RETRY_AUTHORIZATION", entityId: updated.id, entityVersion: updated.rowVersion, payloadHash: canonicalJsonHash({ id: updated.id, aggregateVersion: updated.rowVersion, contentHash: updated.contentHash, ...commerceExecutionRetryAuthorizationContent(updated) }), changeSummary: { operation: "FORGED" }, actorId: fixture.context.actorId, correlationId: fixture.context.correlationId } });
    })).rejects.toThrow(/CONSUMED_SUCCESSOR_REQUIRED/u);
    expect((await prisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: current.id } })).status).toBe("APPROVED");
  }, 180_000);

  it("keeps Audit/Outbox on the safe allowlist and excludes all sensitive reasons", async () => {
    const value = await approvedAuthorization("safe-events");
    const result = await consumeCommerceExecutionRetryAuthorization(prisma, fixture.context, randomUUID(), { authorizationId: value.authorizationId, expectedVersion: 4, consumptionReason: "SECRET-CONSUMPTION-REASON" });
    const lineage = await prisma.commerceExecutionTicketLineage.findUniqueOrThrow({ where: { id: result.lineageId } });
    const audits = await prisma.auditEvent.findMany({ where: { action: { in: ["COMMERCE_EXECUTION_RETRY_AUTHORIZATION_CONSUMED", "COMMERCE_EXECUTION_SUCCESSOR_TICKET_CREATED", "COMMERCE_EXECUTION_TICKET_LINEAGE_CREATED"] }, resourceId: { in: [value.authorizationId, result.successorTicketId, result.lineageId] } }, select: { summary: true } });
    const outbox = await prisma.outboxEvent.findMany({ where: { eventType: { in: ["commerce.execution.retry-authorization.consumed.v1", "commerce.execution.ticket.successor-created.v1", "commerce.execution.ticket-lineage.created.v1"] }, aggregateId: { in: [value.authorizationId, result.successorTicketId, result.lineageId] } }, select: { payload: true } });
    const serialized = JSON.stringify({ audits, outbox });
    expect(serialized).not.toContain("SECRET-CONSUMPTION-REASON");
    const allowed = new Set(["authorizationId", "ticketId", "predecessorTicketId", "rootTicketId", "dispatchId", "generation", "kind", "releaseState", "status", "aggregateVersion", "contentHash", "safetyBasis"]);
    for (const row of [...audits.map(({ summary }) => summary), ...outbox.map(({ payload }) => payload)] as Array<Record<string, unknown>>) expect(Object.keys(row).every((key) => allowed.has(key))).toBe(true);
    expect(lineage.releaseState).toBe("HELD");
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: result.successorTicketId } })).toBe(0);
  }, 180_000);
});

describe("CW-004F-D3B2B governed Successor release database", () => {
  it("installs Migration 39 with versioned Lineage columns, RLS and the dedicated permission", async () => {
    expect((await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)[0]!.count).toBe(40n);
    expect(await prisma.permission.count({ where: { key: "commerce-execution-retry:release" } })).toBe(1);
    expect((await prisma.$queryRaw<Array<{ enabled: boolean; forced: boolean }>>`SELECT relrowsecurity enabled,relforcerowsecurity forced FROM pg_class WHERE relname='commerce_execution_ticket_lineage'`)[0]).toEqual({ enabled: true, forced: true });
    const columns = await prisma.$queryRaw<Array<{ columnName: string; isNullable: string; columnDefault: string | null }>>`
      SELECT column_name AS "columnName",is_nullable AS "isNullable",column_default AS "columnDefault"
      FROM information_schema.columns
      WHERE table_schema='public' AND table_name='commerce_execution_ticket_lineage'
        AND column_name IN ('row_version','released_at','release_reason','released_by_member_id')
      ORDER BY column_name
    `;
    expect(columns.map(({ columnName }) => columnName)).toEqual(["release_reason","released_at","released_by_member_id","row_version"]);
    expect(columns.find(({ columnName }) => columnName === "row_version")).toMatchObject({ isNullable: "NO", columnDefault: "1" });
  });

  it("upgrades populated Migration 38 PRIMARY RELEASED v1 and SUCCESSOR HELD v1 without hash, Revision or Ticket drift", async () => {
    const upgradeDatabase = await createTemporaryPostgresDatabase({ prefix:"d3b2bup",...(ownerUrl === undefined ? {} : { baseUrl:ownerUrl }),migrateThrough:"20260810000200_cw004fd3b2a_successor_ticket_lineage_foundation" });
    let upgradePrisma: PrismaClient | undefined = new PrismaClient({ datasourceUrl:upgradeDatabase.databaseUrl });
    try {
      await upgradePrisma.$connect();
      expect((await upgradePrisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)[0]!.count).toBe(38n);
      const country = await upgradePrisma.country.create({ data:{ alpha2:"XR",alpha3:"XXR",numericCode:"980",name:"Synthetic D3B2B Populated Upgrade Country" } });
      const commercial = await createCommercialTestFixture(upgradePrisma,country.id,"cw004fd3b2bup");
      const approvedSource = await createApprovedPriceAndActiveCapacityForAdapter(upgradePrisma,commercial);
      let profile = await createCommerceExecutionProfile(upgradePrisma,commercial.context,randomUUID(),{ targetKey:"erp.d3b2b.upgrade",operationKey:"order.upsert",host:"api.partner.example",path:"/v1/orders",authMode:"NONE",credentialRef:null,requestBuilderKey:"commerce.dispatch.manifest.v1",responseParserKey:"generic.reference.v1",requestTimeoutMs:1000,maxRequestBytes:262144,maxResponseBytes:1048576,ownerMemberId:commercial.memberId });
      profile = await markCommerceExecutionProfileReady(upgradePrisma,commercial.context,randomUUID(),{ id:profile.id,expectedVersion:profile.aggregateVersion });
      profile = await submitCommerceExecutionProfile(upgradePrisma,commercial.context,randomUUID(),{ id:profile.id,expectedVersion:profile.aggregateVersion });
      await activateCommerceExecutionProfile(upgradePrisma,commercial.context,randomUUID(),{ id:profile.id,expectedVersion:profile.aggregateVersion,reason:"Activate populated upgrade profile." });
      const party = await upgradePrisma.party.create({ data:{ organizationId:commercial.organizationId,code:`D3B2B_UP_${randomUUID().replaceAll("-","").toUpperCase()}`,type:"LEGAL_ENTITY",name:"Synthetic D3B2B upgrade customer" } });
      const order = await createCommerceOrder(upgradePrisma,commercial.context,randomUUID(),{ customerPartyId:party.id,customerReference:"D3B2B-UPGRADE",orderPurpose:"Create accepted Migration 38 PRIMARY and SUCCESSOR.",currencyCode:"USD",ownerMemberId:commercial.memberId });
      const line = await addCommerceOrderLine(upgradePrisma,commercial.context,randomUUID(),{ orderId:order.id,expectedVersion:1,priceDefinitionId:approvedSource.priceDefinitionId,capacityPlanId:approvedSource.capacityPlanId,unitQuantity:"1",capacityQuantity:"1" });
      let orderState = await markCommerceOrderReady(upgradePrisma,commercial.context,randomUUID(),{ id:order.id,expectedVersion:line.aggregateVersion });
      orderState = await submitCommerceOrder(upgradePrisma,commercial.context,randomUUID(),{ id:order.id,expectedVersion:orderState.aggregateVersion });
      await commitCommerceOrder(upgradePrisma,commercial.context,randomUUID(),{ id:order.id,expectedVersion:orderState.aggregateVersion,reason:"Commit D3B2B populated upgrade fixture." });
      let dispatch = await createCommerceAdapterDispatch(upgradePrisma,commercial.context,randomUUID(),{ orderId:order.id,adapterRequestId:approvedSource.adapterRequestId,dispatchKey:`d3b2b.upgrade.${randomUUID().replaceAll("-","")}`,operationKey:"order.upsert",targetKey:"erp.d3b2b.upgrade",dispatchParameters:{},ownerMemberId:commercial.memberId });
      const dispatchId = dispatch.id;
      dispatch = await addCommerceAdapterDispatchLine(upgradePrisma,commercial.context,randomUUID(),{ dispatchId,expectedVersion:dispatch.aggregateVersion,orderLineId:line.lineId! });
      dispatch = await markCommerceAdapterDispatchReady(upgradePrisma,commercial.context,randomUUID(),{ id:dispatchId,expectedVersion:dispatch.aggregateVersion });
      dispatch = await submitCommerceAdapterDispatch(upgradePrisma,commercial.context,randomUUID(),{ id:dispatchId,expectedVersion:dispatch.aggregateVersion });
      await approveCommerceAdapterDispatch(upgradePrisma,commercial.context,randomUUID(),{ id:dispatchId,expectedVersion:dispatch.aggregateVersion,reason:"Approve Migration 38 populated graph." });
      const primary = await insertMigration38QueuedPrimary(upgradePrisma,commercial,dispatchId);
      const claimed = await insertMigration38ClaimedAttempt(upgradePrisma,commercial,primary.ticket);
      const flight = await markCommerceExecutionInFlight(upgradePrisma,commercial.context,{ attemptId:claimed.id,leaseToken:claimed.leaseToken,leaseDurationMs:15000,requestBodyHash:canonicalJsonHash({ fixture:"d3b2b-upgrade" }),requestBytes:32,resolvedAddress:"8.8.8.8",resolvedAddressFamily:4 });
      await completeCommerceExecutionAttempt(upgradePrisma,commercial.context,{ attemptId:flight.id,leaseToken:flight.leaseToken,status:"UNKNOWN",resultCode:"TRANSPORT_TIMEOUT" });
      const openedCase = await openCommerceExecutionReconciliationCase(upgradePrisma,commercial.context,randomUUID(),{ ticketId:primary.ticket.id,expectedVersion:3 });
      await recordCommerceExecutionReconciliationEvidence(upgradePrisma,commercial.context,randomUUID(),{ caseId:openedCase.caseId,expectedVersion:1,sourceType:"PARTNER_SUPPORT",observedOutcome:"FAILED",observedAt:new Date(flight.networkStartedAt!.getTime()+1).toISOString(),sourceReference:"support/d3b2b-upgrade",summary:"Partner support confirmed failure for the migration fixture." });
      await resolveCommerceExecutionReconciliationCase(upgradePrisma,commercial.context,randomUUID(),{ caseId:openedCase.caseId,expectedVersion:2,outcome:"FAILED",resolutionReason:"Governed failed resolution for populated upgrade." });
      const openedAuthorization = await openCommerceExecutionRetryAuthorization(upgradePrisma,commercial.context,randomUUID(),{ ticketId:primary.ticket.id,expectedVersion:4 });
      const reconciliation = await upgradePrisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where:{ id:openedCase.caseId } });
      await recordCommerceExecutionRetryEvidence(upgradePrisma,commercial.context,randomUUID(),{ authorizationId:openedAuthorization.authorizationId,expectedVersion:1,sourceType:"PARTNER_PORTAL",safetyClaim:"REMOTE_CONFIRMED_NOT_APPLIED",observedAt:new Date(reconciliation.resolvedAt!.getTime()+1).toISOString(),sourceReference:"partner/d3b2b-upgrade",summary:"Partner confirms no remote side effect." });
      await submitCommerceExecutionRetryAuthorization(upgradePrisma,commercial.context,randomUUID(),{ authorizationId:openedAuthorization.authorizationId,expectedVersion:2,submissionReason:"Submit accepted upgrade Evidence." });
      await reviewCommerceExecutionRetryAuthorization(upgradePrisma,commercial.context,randomUUID(),{ authorizationId:openedAuthorization.authorizationId,expectedVersion:3,decision:"APPROVE",reviewReason:"Authoritative Partner Evidence is sufficient." });
      const successor = await consumeMigration38Authorization(upgradePrisma,commercial,openedAuthorization.authorizationId,primary.ticket.id);

      const lineagesBefore = await upgradePrisma.$queryRaw<Array<Migration38LineageRow>>`SELECT id,"organization_id" "organizationId","ticket_id" "ticketId","dispatch_id" "dispatchId",kind,"root_ticket_id" "rootTicketId","predecessor_ticket_id" "predecessorTicketId","retry_authorization_id" "retryAuthorizationId",generation,"release_state" "releaseState","content_hash" "contentHash","created_at" "createdAt" FROM commerce_execution_ticket_lineage WHERE organization_id=${commercial.organizationId}::uuid ORDER BY kind,id`;
      const ticketsBefore = await upgradePrisma.commerceExecutionTicket.findMany({ where:{ organizationId:commercial.organizationId },orderBy:{ id:"asc" } });
      const lineageRevisionsBefore = await upgradePrisma.entityRevision.findMany({ where:{ organizationId:commercial.organizationId,entityType:"COMMERCE_EXECUTION_TICKET_LINEAGE" },orderBy:[{ entityId:"asc" },{ entityVersion:"asc" }] });
      const [attemptBefore,caseBefore,authorizationBefore] = await Promise.all([upgradePrisma.commerceExecutionAttempt.findUniqueOrThrow({ where:{ id:flight.id } }),upgradePrisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where:{ id:openedCase.caseId } }),upgradePrisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where:{ id:openedAuthorization.authorizationId } })]);
      const countsBefore = { tickets:await upgradePrisma.commerceExecutionTicket.count(),attempts:await upgradePrisma.commerceExecutionAttempt.count(),cases:await upgradePrisma.commerceExecutionReconciliationCase.count(),authorizations:await upgradePrisma.commerceExecutionRetryAuthorization.count(),lineages:lineagesBefore.length,lineageRevisions:lineageRevisionsBefore.length };
      expect(countsBefore).toEqual({ tickets:2,attempts:1,cases:1,authorizations:1,lineages:2,lineageRevisions:2 });
      expect(lineagesBefore.map(({ kind,releaseState,generation }) => ({ kind,releaseState,generation }))).toEqual([{ kind:"PRIMARY",releaseState:"RELEASED",generation:0 },{ kind:"SUCCESSOR",releaseState:"HELD",generation:1 }]);
      expect(successor.lineage.releaseState).toBe("HELD");

      await upgradePrisma.$disconnect(); upgradePrisma=undefined;
      await upgradeDatabase.deployMigrations("20260810000300_cw004fd3b2b_governed_successor_release");
      upgradePrisma = new PrismaClient({ datasourceUrl:upgradeDatabase.databaseUrl }); await upgradePrisma.$connect();
      expect((await upgradePrisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)[0]!.count).toBe(39n);
      const lineagesAfter = await upgradePrisma.commerceExecutionTicketLineage.findMany({ where:{ organizationId:commercial.organizationId },orderBy:[{ kind:"asc" },{ id:"asc" }] });
      const ticketsAfter = await upgradePrisma.commerceExecutionTicket.findMany({ where:{ organizationId:commercial.organizationId },orderBy:{ id:"asc" } });
      const lineageRevisionsAfter = await upgradePrisma.entityRevision.findMany({ where:{ organizationId:commercial.organizationId,entityType:"COMMERCE_EXECUTION_TICKET_LINEAGE" },orderBy:[{ entityId:"asc" },{ entityVersion:"asc" }] });
      const [attemptAfter,caseAfter,authorizationAfter] = await Promise.all([upgradePrisma.commerceExecutionAttempt.findUniqueOrThrow({ where:{ id:flight.id } }),upgradePrisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where:{ id:openedCase.caseId } }),upgradePrisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where:{ id:openedAuthorization.authorizationId } })]);
      const countsAfter = { tickets:await upgradePrisma.commerceExecutionTicket.count(),attempts:await upgradePrisma.commerceExecutionAttempt.count(),cases:await upgradePrisma.commerceExecutionReconciliationCase.count(),authorizations:await upgradePrisma.commerceExecutionRetryAuthorization.count(),lineages:lineagesAfter.length,lineageRevisions:lineageRevisionsAfter.length };
      expect(countsAfter).toEqual(countsBefore);
      expect(ticketsAfter).toEqual(ticketsBefore);
      expect(lineageRevisionsAfter).toEqual(lineageRevisionsBefore);
      expect({ attemptAfter,caseAfter,authorizationAfter }).toEqual({ attemptAfter:attemptBefore,caseAfter:caseBefore,authorizationAfter:authorizationBefore });
      for (const before of lineagesBefore) {
        const after = lineagesAfter.find(({ id }) => id===before.id)!;
        expect(after).toMatchObject({ ...before,rowVersion:1,releasedAt:null,releaseReason:null,releasedByMemberId:null });
        expect(after.contentHash).toBe(before.contentHash);
        expect(lineageRevisionsAfter.find(({ entityId }) => entityId===before.id)?.payloadHash).toBe(acceptedLineagePayloadHash(before));
      }
    } finally { await upgradePrisma?.$disconnect(); await upgradeDatabase.drop(); }
  }, 300_000);

  it("releases exactly once, replays with stale version, preserves every source and creates one safe v2 transition", async () => {
    const value = await heldSuccessor("release-replay");
    const [predecessorBefore,attemptBefore,caseBefore,authorizationBefore,successorBefore,lineageBefore,lineageRevisionOne] = await Promise.all([
      prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: value.predecessorTicketId } }),
      prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: value.attemptId } }),
      prisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where: { id: value.caseId } }),
      prisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: value.authorizationId } }),
      prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: value.successorTicketId } }),
      prisma.commerceExecutionTicketLineage.findUniqueOrThrow({ where: { id: value.lineageId } }),
      prisma.entityRevision.findUniqueOrThrow({ where: { organizationId_entityType_entityId_entityVersion: { organizationId: fixture.organizationId, entityType: "COMMERCE_EXECUTION_TICKET_LINEAGE", entityId: value.lineageId, entityVersion: 1 } } })
    ]);
    expect(lineageBefore).toMatchObject({ kind: "SUCCESSOR", releaseState: "HELD", rowVersion: 1, releasedAt: null, releaseReason: null, releasedByMemberId: null });
    expect(lineageRevisionOne.payloadHash).toBe(lineagePayloadHash(lineageBefore));
    const countsBefore = { tickets: await prisma.commerceExecutionTicket.count(), attempts: await prisma.commerceExecutionAttempt.count(), lineages: await prisma.commerceExecutionTicketLineage.count(), revisions: await prisma.entityRevision.count(), audits: await prisma.auditEvent.count(), outbox: await prisma.outboxEvent.count() };
    const key = randomUUID();
    const input = { ticketId: value.successorTicketId, expectedVersion: 1, releaseReason: "  Ｒｅｌｅａｓｅ after explicit governance proof.  " };
    const first = await releaseCommerceExecutionSuccessorTicket(prisma, fixture.context, key, input);
    const afterFirst = { tickets: await prisma.commerceExecutionTicket.count(), attempts: await prisma.commerceExecutionAttempt.count(), lineages: await prisma.commerceExecutionTicketLineage.count(), revisions: await prisma.entityRevision.count(), audits: await prisma.auditEvent.count(), outbox: await prisma.outboxEvent.count() };
    expect(await releaseCommerceExecutionSuccessorTicket(prisma, fixture.context, key, input)).toEqual(first);
    expect({ tickets: await prisma.commerceExecutionTicket.count(), attempts: await prisma.commerceExecutionAttempt.count(), lineages: await prisma.commerceExecutionTicketLineage.count(), revisions: await prisma.entityRevision.count(), audits: await prisma.auditEvent.count(), outbox: await prisma.outboxEvent.count() }).toEqual(afterFirst);
    expect(afterFirst).toEqual({ tickets: countsBefore.tickets, attempts: countsBefore.attempts, lineages: countsBefore.lineages, revisions: countsBefore.revisions + 1, audits: countsBefore.audits + 1, outbox: countsBefore.outbox + 1 });

    const [predecessorAfter,attemptAfter,caseAfter,authorizationAfter,successorAfter,lineageAfter,lineageRevisions] = await Promise.all([
      prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: value.predecessorTicketId } }),
      prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: value.attemptId } }),
      prisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where: { id: value.caseId } }),
      prisma.commerceExecutionRetryAuthorization.findUniqueOrThrow({ where: { id: value.authorizationId } }),
      prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: value.successorTicketId } }),
      prisma.commerceExecutionTicketLineage.findUniqueOrThrow({ where: { id: value.lineageId } }),
      prisma.entityRevision.findMany({ where: { organizationId: fixture.organizationId, entityType: "COMMERCE_EXECUTION_TICKET_LINEAGE", entityId: value.lineageId }, orderBy: { entityVersion: "asc" } })
    ]);
    expect({ predecessorAfter,attemptAfter,caseAfter,authorizationAfter,successorAfter }).toEqual({ predecessorAfter: predecessorBefore,attemptAfter: attemptBefore,caseAfter: caseBefore,authorizationAfter: authorizationBefore,successorAfter: successorBefore });
    expect(predecessorAfter).toMatchObject({ status: "RECONCILED_FAILED", rowVersion: 4 });
    expect(attemptAfter).toMatchObject({ status: "UNKNOWN", rowVersion: 3 });
    expect(caseAfter).toMatchObject({ status: "RESOLVED_FAILED", rowVersion: 3 });
    expect(authorizationAfter).toMatchObject({ status: "CONSUMED", rowVersion: 5, safetyBasis: "PARTNER_CONFIRMED_NOT_APPLIED", successorTicketId: value.successorTicketId });
    expect(successorAfter).toMatchObject({ status: "QUEUED", rowVersion: 1 });
    expect(lineageAfter).toMatchObject({ kind: "SUCCESSOR", releaseState: "RELEASED", rowVersion: 2, releasedByMemberId: fixture.memberId, releaseReason: "Release after explicit governance proof." });
    expect(first).toEqual({ ticketId: value.successorTicketId, lineageId: value.lineageId, kind: "SUCCESSOR", releaseState: "RELEASED", generation: 1, version: 2, releasedAt: lineageAfter.releasedAt!.toISOString() });
    expect(lineageRevisions).toHaveLength(2);
    expect(lineageRevisions[0]).toEqual(lineageRevisionOne);
    expect(lineageRevisions[1]).toMatchObject({ entityVersion: 2, payloadHash: lineagePayloadHash(lineageAfter) });
    const databasePayloadHash = (await prisma.$queryRaw<Array<{ value: string }>>`SELECT cw004fd3b2a_lineage_payload_hash(lineage) value FROM commerce_execution_ticket_lineage lineage WHERE id=${lineageAfter.id}::uuid`)[0]!.value;
    expect(databasePayloadHash).toBe(lineagePayloadHash(lineageAfter));
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: value.successorTicketId } })).toBe(0);
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { action: "COMMERCE_EXECUTION_SUCCESSOR_RELEASED", resourceId: value.lineageId } });
    const outbox = await prisma.outboxEvent.findFirstOrThrow({ where: { eventType: "commerce.execution.ticket-lineage.released.v1", aggregateId: value.lineageId } });
    const serialized = JSON.stringify({ summary: audit.summary, payload: outbox.payload });
    expect(serialized).not.toContain("Release after explicit governance proof.");
    const allowed = new Set(["ticketId","lineageId","dispatchId","rootTicketId","predecessorTicketId","retryAuthorizationId","generation","kind","releaseState","aggregateVersion","contentHash"]);
    for (const payload of [audit.summary,outbox.payload] as Array<Record<string,string>>) expect(Object.keys(payload).every((keyName) => allowed.has(keyName))).toBe(true);
  }, 180_000);

  it("serializes concurrent Release to one transition and leaves the Successor Attempt-free", async () => {
    const value = await heldSuccessor("release-race");
    const settled = await Promise.allSettled([
      releaseCommerceExecutionSuccessorTicket(prisma, fixture.context, randomUUID(), { ticketId: value.successorTicketId, expectedVersion: 1, releaseReason: "Concurrent release contender A." }),
      releaseCommerceExecutionSuccessorTicket(prisma, fixture.context, randomUUID(), { ticketId: value.successorTicketId, expectedVersion: 1, releaseReason: "Concurrent release contender B." })
    ]);
    expect(settled.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const lineage = await prisma.commerceExecutionTicketLineage.findUniqueOrThrow({ where: { id: value.lineageId } });
    expect(lineage).toMatchObject({ releaseState: "RELEASED", rowVersion: 2 });
    expect(await prisma.entityRevision.count({ where: { organizationId: fixture.organizationId, entityType: "COMMERCE_EXECUTION_TICKET_LINEAGE", entityId: value.lineageId } })).toBe(2);
    expect(await prisma.auditEvent.count({ where: { action: "COMMERCE_EXECUTION_SUCCESSOR_RELEASED", resourceId: value.lineageId } })).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { eventType: "commerce.execution.ticket-lineage.released.v1", aggregateId: value.lineageId } })).toBe(1);
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: value.successorTicketId } })).toBe(0);
  }, 180_000);

  it("rejects non-human actors, second release and every direct mutation of PRIMARY or RELEASED history", async () => {
    const inactive = await heldSuccessor("actor-invalid");
    await expect(releaseCommerceExecutionSuccessorTicket(prisma, { ...fixture.context, actorId: randomUUID() }, randomUUID(), { ticketId: inactive.successorTicketId, expectedVersion: 1, releaseReason: "Actor is not a member." })).rejects.toMatchObject({ code: "SUCCESSOR_RELEASE_ACTOR_INVALID" });
    expect(await prisma.commerceExecutionTicketLineage.findUniqueOrThrow({ where: { id: inactive.lineageId } })).toMatchObject({ releaseState: "HELD", rowVersion: 1 });

    const released = await heldSuccessor("terminal-release");
    await releaseCommerceExecutionSuccessorTicket(prisma, fixture.context, randomUUID(), { ticketId: released.successorTicketId, expectedVersion: 1, releaseReason: "The permanent release transition." });
    await expect(releaseCommerceExecutionSuccessorTicket(prisma, fixture.context, randomUUID(), { ticketId: released.successorTicketId, expectedVersion: 2, releaseReason: "A forbidden second release." })).rejects.toMatchObject({ code: "SUCCESSOR_RELEASE_NOT_HELD" });
    await expect(prisma.commerceExecutionTicketLineage.update({ where: { id: released.lineageId }, data: { releaseState: "HELD", rowVersion: 1, releasedAt: null, releaseReason: null, releasedByMemberId: null } })).rejects.toBeDefined();
    const primary = await prisma.commerceExecutionTicketLineage.findFirstOrThrow({ where: { organizationId: fixture.organizationId, kind: "PRIMARY" } });
    await expect(prisma.commerceExecutionTicketLineage.update({ where: { id: primary.id }, data: { contentHash: "0".repeat(64) } })).rejects.toThrow(/LINEAGE_RELEASE_TRANSITION_INVALID/u);
  }, 180_000);

  it("fails closed on malformed direct Release, missing v2 Revision, identity mutation and cross-tenant actor", async () => {
    const malformed = await heldSuccessor("direct-malformed");
    const lineage = await prisma.commerceExecutionTicketLineage.findUniqueOrThrow({ where: { id: malformed.lineageId } });
    await expect(prisma.commerceExecutionTicketLineage.update({ where: { id: lineage.id }, data: { releaseState: "RELEASED" } })).rejects.toBeDefined();
    await expect(prisma.commerceExecutionTicketLineage.update({ where: { id: lineage.id }, data: { rowVersion: 2 } })).rejects.toBeDefined();
    const now = new Date();
    await expect(prisma.commerceExecutionTicketLineage.update({ where: { id: lineage.id }, data: { releaseState:"RELEASED",rowVersion:2,releasedAt:now,releaseReason:"Missing actor.",releasedByMemberId:null } })).rejects.toBeDefined();
    await expect(prisma.commerceExecutionTicketLineage.update({ where: { id: lineage.id }, data: { releaseState:"RELEASED",rowVersion:2,releasedAt:now,releaseReason:null,releasedByMemberId:fixture.memberId } })).rejects.toBeDefined();
    await expect(prisma.commerceExecutionTicketLineage.update({ where: { id: lineage.id }, data: { releaseState:"RELEASED",rowVersion:2,releasedAt:null,releaseReason:"Missing timestamp.",releasedByMemberId:fixture.memberId } })).rejects.toBeDefined();
    await expect(prisma.$transaction((tx) => directRelease(tx,lineage,{ includeRevision:true,releaseReason:"unsafe\nreason" }))).rejects.toBeDefined();
    await expect(prisma.$transaction((tx) => directRelease(tx, lineage, { includeRevision: false }))).rejects.toThrow(/LINEAGE_REVISION_INVALID/u);
    await expect(prisma.$transaction(async (tx) => { const changed = await directRelease(tx, lineage, { includeRevision: true }); await tx.commerceExecutionTicketLineage.update({ where: { id: changed.id }, data: { ticketId: malformed.predecessorTicketId } }); })).rejects.toBeDefined();
    await expect(prisma.$transaction((tx) => directRelease(tx, lineage, { includeRevision: true, releasedByMemberId: other.memberId }))).rejects.toBeDefined();
    expect(await prisma.commerceExecutionTicketLineage.findUniqueOrThrow({ where: { id: lineage.id } })).toEqual(lineage);
  }, 180_000);

  it("revalidates Authorization, predecessor, Attempt, Case and frozen Dispatch at the database boundary", async () => {
    const scenarios: Array<{ label: string; mutate: (tx: Prisma.TransactionClient, value: Awaited<ReturnType<typeof heldSuccessor>>) => Promise<void> }> = [
      { label: "authorization-state", mutate: async (tx,value): Promise<void> => { await tx.$executeRawUnsafe('ALTER TABLE "commerce_execution_retry_authorization" DISABLE TRIGGER USER'); await tx.commerceExecutionRetryAuthorization.update({ where: { id: value.authorizationId }, data: { status: "APPROVED", consumptionReason: null, successorTicketId: null, consumedAt: null } }); } },
      { label: "authorization-binding", mutate: async (tx,value): Promise<void> => { await tx.$executeRawUnsafe('ALTER TABLE "commerce_execution_retry_authorization" DISABLE TRIGGER USER'); await tx.commerceExecutionRetryAuthorization.update({ where: { id: value.authorizationId }, data: { successorTicketId: value.predecessorTicketId } }); } },
      { label: "predecessor-state", mutate: async (tx,value): Promise<void> => { await tx.$executeRawUnsafe('ALTER TABLE "commerce_execution_ticket" DISABLE TRIGGER USER'); await tx.commerceExecutionTicket.update({ where: { id: value.predecessorTicketId }, data: { status: "FAILED" } }); } },
      { label: "attempt-state", mutate: async (tx,value): Promise<void> => { await tx.$executeRawUnsafe('ALTER TABLE "commerce_execution_attempt" DISABLE TRIGGER USER'); await tx.commerceExecutionAttempt.update({ where: { id: value.attemptId }, data: { status: "FAILED" } }); } },
      { label: "case-state", mutate: async (tx,value): Promise<void> => { await tx.$executeRawUnsafe('ALTER TABLE "commerce_execution_reconciliation_case" DISABLE TRIGGER USER'); await tx.commerceExecutionReconciliationCase.update({ where: { id: value.caseId }, data: { status: "RESOLVED_SUCCEEDED", resolutionCode: "CONFIRMED_SUCCEEDED" } }); } },
      { label: "dispatch-snapshot", mutate: async (tx,value): Promise<void> => { await tx.$executeRawUnsafe('ALTER TABLE "commerce_adapter_dispatch" DISABLE TRIGGER USER'); const successor = await tx.commerceExecutionTicket.findUniqueOrThrow({ where: { id: value.successorTicketId } }); await tx.commerceAdapterDispatch.update({ where: { id: successor.dispatchId }, data: { rowVersion: { increment: 1 } } }); } }
    ];
    for (const scenario of scenarios) {
      const value = await heldSuccessor(`source-${scenario.label}`);
      const lineage = await prisma.commerceExecutionTicketLineage.findUniqueOrThrow({ where: { id: value.lineageId } });
      await expect(prisma.$transaction(async (tx) => { await scenario.mutate(tx,value); await directRelease(tx,lineage,{ includeRevision: true }); })).rejects.toThrow(/LINEAGE_RELEASE_SOURCE_INVALID/u);
      expect(await prisma.commerceExecutionTicketLineage.findUniqueOrThrow({ where: { id: value.lineageId } })).toEqual(lineage);
      expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: value.successorTicketId } })).toBe(0);
    }
  }, 300_000);

  it("keeps HELD Claim fail-closed and exposes RELEASED database eligibility without creating an Attempt", async () => {
    const value = await heldSuccessor("release-eligibility");
    await expect(claimCommerceExecutionAttempt(prisma, fixture.context, randomUUID(), { ticketId: value.successorTicketId, expectedVersion: 1, leaseOwner: "held-before-release", leaseDurationMs: 15000 })).rejects.toMatchObject({ code: "EXECUTION_TICKET_NOT_RELEASED" });
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: value.successorTicketId } })).toBe(0);
    await releaseCommerceExecutionSuccessorTicket(prisma, fixture.context, randomUUID(), { ticketId: value.successorTicketId, expectedVersion: 1, releaseReason: "Establish database eligibility without claiming." });
    const eligibility = (await prisma.$queryRaw<Array<{ eligible: boolean }>>`
      SELECT EXISTS(
        SELECT 1 FROM commerce_execution_ticket ticket
        JOIN commerce_execution_ticket_lineage lineage ON lineage.organization_id=ticket.organization_id AND lineage.ticket_id=ticket.id
        WHERE ticket.organization_id=${fixture.organizationId}::uuid AND ticket.id=${value.successorTicketId}::uuid
          AND ticket.status='QUEUED' AND lineage.kind='SUCCESSOR' AND lineage.release_state='RELEASED' AND lineage.row_version=2
      ) eligible
    `)[0]!.eligible;
    expect(eligibility).toBe(true);
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: value.successorTicketId } })).toBe(0);
  }, 180_000);
});

describe("CW-004F-D3B2C strict Successor retry execution database", () => {
  it("installs only Migration 40 and preserves the existing schema shape", async () => {
    expect((await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)[0]!.count).toBe(40n);
    const migration = await prisma.$queryRaw<Array<{ migrationName: string }>>`SELECT migration_name "migrationName" FROM "_prisma_migrations" WHERE migration_name='20260811000100_cw004fd3b2c_strict_successor_retry_execution' AND finished_at IS NOT NULL AND rolled_back_at IS NULL`;
    expect(migration).toEqual([{ migrationName: "20260811000100_cw004fd3b2c_strict_successor_retry_execution" }]);
  });

  it("upgrades a populated Migration 39 RELEASED Successor graph without changing any business row or Revision", async () => {
    const upgradeDatabase = await createTemporaryPostgresDatabase({ prefix: "d3b2c39up", ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl }), migrateThrough: "20260810000300_cw004fd3b2b_governed_successor_release" });
    let upgradePrisma: PrismaClient | undefined = new PrismaClient({ datasourceUrl: upgradeDatabase.databaseUrl });
    try {
      await upgradePrisma.$connect();
      expect((await upgradePrisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)[0]!.count).toBe(39n);
      const country = await upgradePrisma.country.create({ data: { alpha2: "XU", alpha3: "XXU", numericCode: "978", name: "Synthetic D3B2C Populated Upgrade Country" } });
      const commercial = await createCommercialTestFixture(upgradePrisma, country.id, "cw004fd3b2cup");
      const approvedSource = await createApprovedPriceAndActiveCapacityForAdapter(upgradePrisma, commercial);
      let profile = await createCommerceExecutionProfile(upgradePrisma, commercial.context, randomUUID(), { targetKey: "erp.d3b2c.upgrade", operationKey: "order.upsert", host: "api.partner.example", path: "/v1/orders", authMode: "NONE", credentialRef: null, requestBuilderKey: "commerce.dispatch.manifest.v1", responseParserKey: "generic.reference.v1", requestTimeoutMs: 1000, maxRequestBytes: 262144, maxResponseBytes: 1048576, ownerMemberId: commercial.memberId });
      profile = await markCommerceExecutionProfileReady(upgradePrisma, commercial.context, randomUUID(), { id: profile.id, expectedVersion: profile.aggregateVersion });
      profile = await submitCommerceExecutionProfile(upgradePrisma, commercial.context, randomUUID(), { id: profile.id, expectedVersion: profile.aggregateVersion });
      await activateCommerceExecutionProfile(upgradePrisma, commercial.context, randomUUID(), { id: profile.id, expectedVersion: profile.aggregateVersion, reason: "Activate Migration 39 populated fixture." });
      const party = await upgradePrisma.party.create({ data: { organizationId: commercial.organizationId, code: `D3B2C_UP_${randomUUID().replaceAll("-", "").toUpperCase()}`, type: "LEGAL_ENTITY", name: "Synthetic D3B2C upgrade customer" } });
      const order = await createCommerceOrder(upgradePrisma, commercial.context, randomUUID(), { customerPartyId: party.id, customerReference: "D3B2C-UPGRADE", orderPurpose: "Create a populated Migration 39 retry graph.", currencyCode: "USD", ownerMemberId: commercial.memberId });
      const line = await addCommerceOrderLine(upgradePrisma, commercial.context, randomUUID(), { orderId: order.id, expectedVersion: 1, priceDefinitionId: approvedSource.priceDefinitionId, capacityPlanId: approvedSource.capacityPlanId, unitQuantity: "1", capacityQuantity: "1" });
      let orderState = await markCommerceOrderReady(upgradePrisma, commercial.context, randomUUID(), { id: order.id, expectedVersion: line.aggregateVersion });
      orderState = await submitCommerceOrder(upgradePrisma, commercial.context, randomUUID(), { id: order.id, expectedVersion: orderState.aggregateVersion });
      await commitCommerceOrder(upgradePrisma, commercial.context, randomUUID(), { id: order.id, expectedVersion: orderState.aggregateVersion, reason: "Commit populated Migration 39 fixture." });
      let dispatch = await createCommerceAdapterDispatch(upgradePrisma, commercial.context, randomUUID(), { orderId: order.id, adapterRequestId: approvedSource.adapterRequestId, dispatchKey: `d3b2c.upgrade.${randomUUID().replaceAll("-", "")}`, operationKey: "order.upsert", targetKey: "erp.d3b2c.upgrade", dispatchParameters: {}, ownerMemberId: commercial.memberId });
      const dispatchId = dispatch.id;
      dispatch = await addCommerceAdapterDispatchLine(upgradePrisma, commercial.context, randomUUID(), { dispatchId, expectedVersion: dispatch.aggregateVersion, orderLineId: line.lineId! });
      dispatch = await markCommerceAdapterDispatchReady(upgradePrisma, commercial.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion });
      dispatch = await submitCommerceAdapterDispatch(upgradePrisma, commercial.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion });
      dispatch = await approveCommerceAdapterDispatch(upgradePrisma, commercial.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion, reason: "Approve populated Migration 39 fixture." });
      dispatch = await queueCommerceAdapterDispatch(upgradePrisma, commercial.context, randomUUID(), { id: dispatchId, expectedVersion: dispatch.aggregateVersion });
      const primaryTicketId = dispatch.ticketId!;
      const claim = await claimCommerceExecutionAttempt(upgradePrisma, commercial.context, randomUUID(), { ticketId: primaryTicketId, expectedVersion: 1, leaseOwner: "d3b2c-upgrade", leaseDurationMs: 15_000 });
      const claimed = await upgradePrisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: claim.attemptId } });
      const flight = await markCommerceExecutionInFlight(upgradePrisma, commercial.context, { attemptId: claimed.id, leaseToken: claimed.leaseToken, leaseDurationMs: 15_000, requestBodyHash: canonicalJsonHash({ fixture: "d3b2c-upgrade" }), requestBytes: 32, resolvedAddress: "8.8.8.8", resolvedAddressFamily: 4 });
      await completeCommerceExecutionAttempt(upgradePrisma, commercial.context, { attemptId: flight.id, leaseToken: flight.leaseToken, status: "UNKNOWN", resultCode: "TRANSPORT_TIMEOUT" });
      const openedCase = await openCommerceExecutionReconciliationCase(upgradePrisma, commercial.context, randomUUID(), { ticketId: primaryTicketId, expectedVersion: 3 });
      await recordCommerceExecutionReconciliationEvidence(upgradePrisma, commercial.context, randomUUID(), { caseId: openedCase.caseId, expectedVersion: 1, sourceType: "PARTNER_SUPPORT", observedOutcome: "FAILED", observedAt: new Date(flight.networkStartedAt!.getTime() + 1).toISOString(), sourceReference: "support/d3b2c-upgrade", summary: "Partner support confirmed the ambiguous execution failed." });
      await resolveCommerceExecutionReconciliationCase(upgradePrisma, commercial.context, randomUUID(), { caseId: openedCase.caseId, expectedVersion: 2, outcome: "FAILED", resolutionReason: "Resolve the populated upgrade source as failed." });
      const openedAuthorization = await openCommerceExecutionRetryAuthorization(upgradePrisma, commercial.context, randomUUID(), { ticketId: primaryTicketId, expectedVersion: 4 });
      const reconciliation = await upgradePrisma.commerceExecutionReconciliationCase.findUniqueOrThrow({ where: { id: openedCase.caseId } });
      await recordCommerceExecutionRetryEvidence(upgradePrisma, commercial.context, randomUUID(), { authorizationId: openedAuthorization.authorizationId, expectedVersion: 1, sourceType: "PARTNER_PORTAL", safetyClaim: "REMOTE_CONFIRMED_NOT_APPLIED", observedAt: new Date(reconciliation.resolvedAt!.getTime() + 1).toISOString(), sourceReference: "partner/d3b2c-upgrade", summary: "Partner confirms no remote side effect." });
      await submitCommerceExecutionRetryAuthorization(upgradePrisma, commercial.context, randomUUID(), { authorizationId: openedAuthorization.authorizationId, expectedVersion: 2, submissionReason: "Submit populated upgrade safety Evidence." });
      await reviewCommerceExecutionRetryAuthorization(upgradePrisma, commercial.context, randomUUID(), { authorizationId: openedAuthorization.authorizationId, expectedVersion: 3, decision: "APPROVE", reviewReason: "Authoritative Partner Evidence is sufficient." });
      const consumed = await consumeCommerceExecutionRetryAuthorization(upgradePrisma, commercial.context, randomUUID(), { authorizationId: openedAuthorization.authorizationId, expectedVersion: 4, consumptionReason: "Create populated Migration 39 Successor." });
      await releaseCommerceExecutionSuccessorTicket(upgradePrisma, commercial.context, randomUUID(), { ticketId: consumed.successorTicketId, expectedVersion: 1, releaseReason: "Release populated Migration 39 Successor." });
      expect(await upgradePrisma.commerceExecutionAttempt.count({ where: { ticketId: consumed.successorTicketId } })).toBe(0);

      const before = {
        tickets: await upgradePrisma.commerceExecutionTicket.findMany({ where: { organizationId: commercial.organizationId }, orderBy: { id: "asc" } }),
        attempts: await upgradePrisma.commerceExecutionAttempt.findMany({ where: { organizationId: commercial.organizationId }, orderBy: { id: "asc" } }),
        cases: await upgradePrisma.commerceExecutionReconciliationCase.findMany({ where: { organizationId: commercial.organizationId }, orderBy: { id: "asc" } }),
        authorizations: await upgradePrisma.commerceExecutionRetryAuthorization.findMany({ where: { organizationId: commercial.organizationId }, orderBy: { id: "asc" } }),
        lineages: await upgradePrisma.commerceExecutionTicketLineage.findMany({ where: { organizationId: commercial.organizationId }, orderBy: { id: "asc" } }),
        revisions: await upgradePrisma.entityRevision.findMany({ where: { organizationId: commercial.organizationId }, orderBy: [{ entityType: "asc" }, { entityId: "asc" }, { entityVersion: "asc" }] })
      };
      expect(before.tickets).toHaveLength(2);
      expect(before.attempts).toHaveLength(1);
      expect(before.cases).toHaveLength(1);
      expect(before.authorizations).toHaveLength(1);
      expect(before.lineages).toHaveLength(2);
      expect(before.lineages.find(({ ticketId }) => ticketId === consumed.successorTicketId)).toMatchObject({ kind: "SUCCESSOR", generation: 1, releaseState: "RELEASED", rowVersion: 2 });

      await upgradePrisma.$disconnect(); upgradePrisma = undefined;
      await upgradeDatabase.deployMigrations();
      upgradePrisma = new PrismaClient({ datasourceUrl: upgradeDatabase.databaseUrl }); await upgradePrisma.$connect();
      expect((await upgradePrisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)[0]!.count).toBe(40n);
      const after = {
        tickets: await upgradePrisma.commerceExecutionTicket.findMany({ where: { organizationId: commercial.organizationId }, orderBy: { id: "asc" } }),
        attempts: await upgradePrisma.commerceExecutionAttempt.findMany({ where: { organizationId: commercial.organizationId }, orderBy: { id: "asc" } }),
        cases: await upgradePrisma.commerceExecutionReconciliationCase.findMany({ where: { organizationId: commercial.organizationId }, orderBy: { id: "asc" } }),
        authorizations: await upgradePrisma.commerceExecutionRetryAuthorization.findMany({ where: { organizationId: commercial.organizationId }, orderBy: { id: "asc" } }),
        lineages: await upgradePrisma.commerceExecutionTicketLineage.findMany({ where: { organizationId: commercial.organizationId }, orderBy: { id: "asc" } }),
        revisions: await upgradePrisma.entityRevision.findMany({ where: { organizationId: commercial.organizationId }, orderBy: [{ entityType: "asc" }, { entityId: "asc" }, { entityVersion: "asc" }] })
      };
      expect(after).toEqual(before);
      expect(await upgradePrisma.commerceExecutionAttempt.count({ where: { ticketId: consumed.successorTicketId } })).toBe(0);
    } finally { await upgradePrisma?.$disconnect(); await upgradeDatabase.drop(); }
  }, 360_000);

  it("claims a RELEASED Successor only with the predecessor's exact frozen Profile identity", async () => {
    const accepted = await releasedSuccessor("d3b2c-exact-profile");
    const predecessorAttempt = await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: accepted.attemptId } });
    const claim = await claimCommerceExecutionAttempt(prisma, fixture.context, randomUUID(), { ticketId: accepted.successorTicketId, expectedVersion: 1, leaseOwner: "d3b2c-exact-profile", leaseDurationMs: 15_000 });
    expect(await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: claim.attemptId } })).toMatchObject({
      ticketId: accepted.successorTicketId,
      status: "CLAIMED",
      executionProfileId: predecessorAttempt.executionProfileId,
      executionProfileVersion: predecessorAttempt.executionProfileVersion,
      executionProfileContentHash: predecessorAttempt.executionProfileContentHash,
      requestBuilderKey: predecessorAttempt.requestBuilderKey,
      responseParserKey: predecessorAttempt.responseParserKey
    });
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: accepted.successorTicketId } })).toBe(1);
  }, 180_000);

  it("rejects direct Successor Attempt INSERT with every Profile identity mismatch before persistence", async () => {
    const scenarios = [
      { label: "id", overrides: { executionProfileId: randomUUID() } },
      { label: "version", overrides: { executionProfileVersion: 999 } },
      { label: "content-hash", overrides: { executionProfileContentHash: "f".repeat(64) } },
      { label: "builder", overrides: { requestBuilderKey: "other.builder.v1" } },
      { label: "parser", overrides: { responseParserKey: "other.parser.v1" } }
    ];
    for (const scenario of scenarios) {
      const value = await releasedSuccessor(`d3b2c-profile-${scenario.label}`);
      await expect(prisma.$transaction((tx) => insertDirectSuccessorAttempt(tx, value.successorTicketId, scenario.overrides))).rejects.toThrow(/CW004FD3B2C_RETRY_PROFILE_CHANGED/u);
      expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: value.successorTicketId } })).toBe(0);
    }
  }, 300_000);

  it("rejects direct bypass of the governed Successor source graph and frozen Dispatch", async () => {
    const scenarios: Array<{ label: string; mutate: (tx: Prisma.TransactionClient, value: Awaited<ReturnType<typeof releasedSuccessor>>) => Promise<void> }> = [
      { label: "authorization", mutate: async (tx, value): Promise<void> => { await tx.$executeRawUnsafe('ALTER TABLE "commerce_execution_retry_authorization" DISABLE TRIGGER USER'); await tx.commerceExecutionRetryAuthorization.update({ where: { id: value.authorizationId }, data: { status: "APPROVED", safetyBasis: "PARTNER_CONFIRMED_NOT_APPLIED", consumptionReason: null, successorTicketId: null, consumedAt: null } }); } },
      { label: "authorization-binding", mutate: async (tx, value): Promise<void> => { await tx.$executeRawUnsafe('ALTER TABLE "commerce_execution_retry_authorization" DISABLE TRIGGER USER'); await tx.commerceExecutionRetryAuthorization.update({ where: { id: value.authorizationId }, data: { successorTicketId: value.predecessorTicketId } }); } },
      { label: "predecessor", mutate: async (tx, value): Promise<void> => { await tx.$executeRawUnsafe('ALTER TABLE "commerce_execution_ticket" DISABLE TRIGGER USER'); await tx.commerceExecutionTicket.update({ where: { id: value.predecessorTicketId }, data: { status: "FAILED" } }); } },
      { label: "attempt", mutate: async (tx, value): Promise<void> => { await tx.$executeRawUnsafe("SET LOCAL session_replication_role='replica'"); await tx.commerceExecutionAttempt.update({ where: { id: value.attemptId }, data: { status: "FAILED" } }); await tx.$executeRawUnsafe("SET LOCAL session_replication_role='origin'"); } },
      { label: "case", mutate: async (tx, value): Promise<void> => { await tx.$executeRawUnsafe('ALTER TABLE "commerce_execution_reconciliation_case" DISABLE TRIGGER USER'); await tx.commerceExecutionReconciliationCase.update({ where: { id: value.caseId }, data: { status: "RESOLVED_SUCCEEDED", resolutionCode: "CONFIRMED_SUCCEEDED" } }); } },
      { label: "dispatch", mutate: async (tx, value): Promise<void> => { await tx.$executeRawUnsafe('ALTER TABLE "commerce_adapter_dispatch" DISABLE TRIGGER USER'); const successor = await tx.commerceExecutionTicket.findUniqueOrThrow({ where: { id: value.successorTicketId } }); await tx.commerceAdapterDispatch.update({ where: { id: successor.dispatchId }, data: { rowVersion: { increment: 1 } } }); } },
      { label: "predecessor-binding", mutate: async (tx, value): Promise<void> => { await tx.$executeRawUnsafe('ALTER TABLE "commerce_execution_ticket_lineage" DISABLE TRIGGER USER'); await tx.commerceExecutionTicketLineage.update({ where: { id: value.lineageId }, data: { predecessorTicketId: value.successorTicketId } }); } }
    ];
    for (const scenario of scenarios) {
      const value = await releasedSuccessor(`d3b2c-source-${scenario.label}`);
      let rejected: unknown;
      try { await prisma.$transaction(async (tx) => { await scenario.mutate(tx, value); await insertDirectSuccessorAttempt(tx, value.successorTicketId); }); }
      catch (error) { rejected = error; }
      expect(rejected, `bypass scenario ${scenario.label}`).toBeDefined();
      expect(String(rejected), `bypass scenario ${scenario.label}`).toMatch(/CW004FD3B2C_RETRY_SOURCE_INVALID/u);
      expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: value.successorTicketId } })).toBe(0);
    }
    const crossTenant = await releasedSuccessor("d3b2c-cross-tenant");
    await expect(prisma.$transaction((tx) => insertDirectSuccessorAttempt(tx, crossTenant.successorTicketId, { organizationId: other.organizationId }))).rejects.toBeDefined();
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: crossTenant.successorTicketId } })).toBe(0);

    const incomplete = await releasedSuccessor("d3b2c-incomplete-predecessor");
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role='replica'");
      await tx.commerceExecutionAttempt.update({ where: { id: incomplete.attemptId }, data: { requestBodyHash: null, requestBytes: null } });
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role='origin'");
      await insertDirectSuccessorAttempt(tx, incomplete.successorTicketId);
    })).rejects.toThrow(/CW004FD3B2C_PREDECESSOR_EXECUTION_INCOMPLETE/u);
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: incomplete.successorTicketId } })).toBe(0);
  }, 480_000);

  it("serializes concurrent Successor claims to one permanent Attempt", async () => {
    const sameKey = await releasedSuccessor("d3b2c-same-key-race");
    const key = randomUUID();
    const sameKeyResults = await Promise.allSettled([1, 2].map((index) => claimCommerceExecutionAttempt(prisma, fixture.context, key, { ticketId: sameKey.successorTicketId, expectedVersion: 1, leaseOwner: `d3b2c-same-${index}`, leaseDurationMs: 15_000 })));
    expect(sameKeyResults.filter(({ status }) => status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: sameKey.successorTicketId } })).toBe(1);

    const differentKeys = await releasedSuccessor("d3b2c-different-key-race");
    const results = await Promise.allSettled(["a", "b"].map((suffix) => claimCommerceExecutionAttempt(prisma, fixture.context, randomUUID(), { ticketId: differentKeys.successorTicketId, expectedVersion: 1, leaseOwner: `d3b2c-different-${suffix}`, leaseDurationMs: 15_000 })));
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: differentKeys.successorTicketId } })).toBe(1);
  }, 240_000);

  it("preserves CLAIMED reclaim and expired IN_FLIGHT to UNKNOWN recovery for Successors", async () => {
    const reclaimValue = await releasedSuccessor("d3b2c-reclaim");
    const first = await claimCommerceExecutionAttempt(prisma, fixture.context, randomUUID(), { ticketId: reclaimValue.successorTicketId, expectedVersion: 1, leaseOwner: "d3b2c-reclaim-first", leaseDurationMs: 15_000 });
    const firstAttempt = await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: first.attemptId } });
    await prisma.$executeRawUnsafe('ALTER TABLE "commerce_execution_attempt" DISABLE TRIGGER "commerce_execution_attempt_history_guard"');
    try { await prisma.commerceExecutionAttempt.update({ where: { id: first.attemptId }, data: { leaseUntil: firstAttempt.claimedAt } }); }
    finally { await prisma.$executeRawUnsafe('ALTER TABLE "commerce_execution_attempt" ENABLE TRIGGER "commerce_execution_attempt_history_guard"'); }
    const reclaimed = await claimCommerceExecutionAttempt(prisma, fixture.context, randomUUID(), { ticketId: reclaimValue.successorTicketId, expectedVersion: 2, leaseOwner: "d3b2c-reclaim-second", leaseDurationMs: 15_000 });
    expect(reclaimed).toMatchObject({ attemptId: first.attemptId, status: "CLAIMED", action: "RECLAIMED", aggregateVersion: 2 });
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: reclaimValue.successorTicketId } })).toBe(1);

    const ambiguousValue = await releasedSuccessor("d3b2c-in-flight-expiry");
    const claim = await claimCommerceExecutionAttempt(prisma, fixture.context, randomUUID(), { ticketId: ambiguousValue.successorTicketId, expectedVersion: 1, leaseOwner: "d3b2c-flight", leaseDurationMs: 15_000 });
    const claimed = await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: claim.attemptId } });
    const flight = await markCommerceExecutionInFlight(prisma, fixture.context, { attemptId: claimed.id, leaseToken: claimed.leaseToken, leaseDurationMs: 15_000, requestBodyHash: "c".repeat(64), requestBytes: 42, resolvedAddress: "8.8.8.8", resolvedAddressFamily: 4 });
    await prisma.$executeRawUnsafe('ALTER TABLE "commerce_execution_attempt" DISABLE TRIGGER "commerce_execution_attempt_history_guard"');
    try { await prisma.commerceExecutionAttempt.update({ where: { id: flight.id }, data: { leaseUntil: flight.claimedAt } }); }
    finally { await prisma.$executeRawUnsafe('ALTER TABLE "commerce_execution_attempt" ENABLE TRIGGER "commerce_execution_attempt_history_guard"'); }
    const recovered = await claimCommerceExecutionAttempt(prisma, fixture.context, randomUUID(), { ticketId: ambiguousValue.successorTicketId, expectedVersion: 2, leaseOwner: "d3b2c-recovery", leaseDurationMs: 15_000 });
    expect(recovered).toMatchObject({ attemptId: flight.id, status: "UNKNOWN", action: "COMPLETED" });
    expect(await prisma.commerceExecutionAttempt.findUniqueOrThrow({ where: { id: flight.id } })).toMatchObject({ status: "UNKNOWN", resultCode: "IN_FLIGHT_LEASE_EXPIRED" });
    expect(await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: ambiguousValue.successorTicketId } })).toMatchObject({ status: "UNKNOWN", rowVersion: 3 });
    expect(await prisma.commerceExecutionAttempt.count({ where: { ticketId: ambiguousValue.successorTicketId } })).toBe(1);
  }, 300_000);
});
