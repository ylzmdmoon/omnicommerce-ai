import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type CommerceAdapterDispatch,
  type CommerceExecutionAttempt,
  type CommerceExecutionReconciliationCase,
  type CommerceExecutionRetryAuthorization,
  type CommerceExecutionTicket,
  type CommerceExecutionTicketLineage,
  type PrismaClient
} from "@prisma/client";

import { commerceExecutionRetryAuthorizationContent } from "./commerce-execution-retry-authorization.js";
import { executeIdempotentKernelCommand } from "./platform-command.js";
import { canonicalJsonHash, OptimisticConcurrencyError } from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL_PATTERN = /[\p{Cc}]/u;
const EVENT_SOURCE = "/omnicommerce/commerce-execution-ticket-lineage";

export type ExecutionTicketLineageKind = "PRIMARY" | "SUCCESSOR";
export type ExecutionTicketLineageReleaseState = "RELEASED" | "HELD";
export interface ConsumeCommerceExecutionRetryAuthorizationInput {
  authorizationId: string;
  expectedVersion: number;
  consumptionReason: string;
}
export interface ConsumeCommerceExecutionRetryAuthorizationResult extends Prisma.InputJsonObject {
  authorizationId: string;
  status: "CONSUMED";
  aggregateVersion: number;
  contentHash: string;
  successorTicketId: string;
  ticketVersion: 1;
  lineageId: string;
  predecessorTicketId: string;
  rootTicketId: string;
  dispatchId: string;
  generation: number;
  kind: "SUCCESSOR";
  releaseState: "HELD";
}
export interface ReleaseCommerceExecutionSuccessorTicketInput {
  ticketId: string;
  expectedVersion: number;
  releaseReason: string;
}
export interface ReleaseCommerceExecutionSuccessorTicketResult extends Prisma.InputJsonObject {
  ticketId: string;
  lineageId: string;
  kind: "SUCCESSOR";
  releaseState: "RELEASED";
  generation: number;
  version: 2;
  releasedAt: string;
}

export class TicketLineageValidationError extends Error {
  constructor(message: string) { super(message); this.name = "TicketLineageValidationError"; }
}
export class TicketLineageNotFoundError extends Error {
  constructor(resource: string) { super(`${resource} was not found in the active organization.`); this.name = "TicketLineageNotFoundError"; }
}
export class TicketLineageConflictError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "TicketLineageConflictError"; }
}

function assertUuid(value: string, field: string): void {
  if (!UUID_PATTERN.test(value)) throw new TicketLineageValidationError(`${field} must be a UUID.`);
}
function assertVersion(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new TicketLineageValidationError("expectedVersion must be a positive safe integer.");
}
function assertIdempotencyKey(value: string): void {
  if (value.length < 1 || value.length > 128 || !/^[\x21-\x7e]+$/u.test(value)) throw new TicketLineageValidationError("Idempotency-Key must contain 1-128 safe characters.");
}
function normalizedReason(value: string, field: "consumptionReason" | "releaseReason"): string {
  const normalized = value.normalize("NFKC").trim();
  if (normalized.length < 1 || normalized.length > 2000 || CONTROL_PATTERN.test(normalized)) throw new TicketLineageValidationError(`${field} must contain 1-2000 normalized characters without control characters.`);
  return normalized;
}
function iso(value: Date | null): string | null { return value?.toISOString() ?? null; }

function ticketContent(value: Pick<CommerceExecutionTicket, "dispatchId" | "ticketKey" | "status" | "dispatchVersion" | "dispatchContentHash" | "dispatchManifestHash" | "queuedAt" | "cancelledAt" | "cancellationReason">): object {
  return { dispatchId: value.dispatchId, ticketKey: value.ticketKey, status: value.status, dispatchVersion: value.dispatchVersion, dispatchContentHash: value.dispatchContentHash, dispatchManifestHash: value.dispatchManifestHash, queuedAt: iso(value.queuedAt), cancelledAt: iso(value.cancelledAt), cancellationReason: value.cancellationReason };
}
function ticketPayloadHash(value: CommerceExecutionTicket): string {
  return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, ticketHash: value.ticketHash, ...ticketContent(value) });
}
export function commerceExecutionTicketLineageContent(value: Pick<CommerceExecutionTicketLineage, "ticketId" | "dispatchId" | "kind" | "rootTicketId" | "predecessorTicketId" | "retryAuthorizationId" | "generation" | "releaseState" | "rowVersion" | "releasedAt" | "releaseReason" | "releasedByMemberId">): object {
  const versionOne = { ticketId: value.ticketId, dispatchId: value.dispatchId, kind: value.kind, rootTicketId: value.rootTicketId, predecessorTicketId: value.predecessorTicketId, retryAuthorizationId: value.retryAuthorizationId, generation: value.generation, releaseState: value.releaseState };
  return value.rowVersion === 1 ? versionOne : { ...versionOne, releasedAt: iso(value.releasedAt), releaseReason: value.releaseReason, releasedByMemberId: value.releasedByMemberId };
}
export function commerceExecutionTicketLineagePayloadHash(value: CommerceExecutionTicketLineage): string {
  return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, contentHash: value.contentHash, ...commerceExecutionTicketLineageContent(value) });
}
function authorizationPayloadHash(value: CommerceExecutionRetryAuthorization): string {
  return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, contentHash: value.contentHash, ...commerceExecutionRetryAuthorizationContent(value) });
}

async function databaseNow(tx: Prisma.TransactionClient): Promise<Date> {
  const rows = await tx.$queryRaw<Array<{ now: Date }>>`SELECT date_trunc('milliseconds',transaction_timestamp()) AS now`;
  if (rows[0] === undefined) throw new Error("Database time was unavailable.");
  return rows[0].now;
}
async function lockAuthorization(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionRetryAuthorization | null> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_retry_authorization WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`;
  return rows.length === 1 ? tx.commerceExecutionRetryAuthorization.findFirst({ where: { organizationId, id } }) : null;
}
async function lockTicket(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionTicket | null> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_ticket WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`;
  return rows.length === 1 ? tx.commerceExecutionTicket.findFirst({ where: { organizationId, id } }) : null;
}
async function lockAttempt(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionAttempt | null> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_attempt WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`;
  return rows.length === 1 ? tx.commerceExecutionAttempt.findFirst({ where: { organizationId, id } }) : null;
}
async function lockCase(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionReconciliationCase | null> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_reconciliation_case WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`;
  return rows.length === 1 ? tx.commerceExecutionReconciliationCase.findFirst({ where: { organizationId, id } }) : null;
}
async function lockLineage(tx: Prisma.TransactionClient, organizationId: string, ticketId: string): Promise<CommerceExecutionTicketLineage | null> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_ticket_lineage WHERE organization_id=${organizationId}::uuid AND ticket_id=${ticketId}::uuid FOR UPDATE`;
  return rows.length === 1 ? tx.commerceExecutionTicketLineage.findFirst({ where: { organizationId, ticketId } }) : null;
}
async function lockDispatch(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceAdapterDispatch | null> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_adapter_dispatch WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`;
  return rows.length === 1 ? tx.commerceAdapterDispatch.findFirst({ where: { organizationId, id } }) : null;
}

export async function createPrimaryCommerceExecutionTicketLineage(tx: Prisma.TransactionClient, ticket: CommerceExecutionTicket, createdAt: Date): Promise<CommerceExecutionTicketLineage> {
  const draft = {
    id: randomUUID(), organizationId: ticket.organizationId, ticketId: ticket.id, dispatchId: ticket.dispatchId,
    kind: "PRIMARY" as const, rootTicketId: ticket.id, predecessorTicketId: null, retryAuthorizationId: null,
    generation: 0, releaseState: "RELEASED" as const, rowVersion: 1,
    releasedAt: null, releaseReason: null, releasedByMemberId: null, contentHash: "", createdAt
  } as CommerceExecutionTicketLineage;
  draft.contentHash = canonicalJsonHash(commerceExecutionTicketLineageContent(draft));
  return tx.commerceExecutionTicketLineage.create({ data: draft });
}

function safeSummary(authorization: CommerceExecutionRetryAuthorization, ticket: CommerceExecutionTicket, lineage: CommerceExecutionTicketLineage): Prisma.InputJsonObject {
  return { authorizationId: authorization.id, ticketId: ticket.id, predecessorTicketId: lineage.predecessorTicketId, rootTicketId: lineage.rootTicketId, dispatchId: ticket.dispatchId, generation: lineage.generation, kind: lineage.kind, releaseState: lineage.releaseState, status: authorization.status, aggregateVersion: authorization.rowVersion, contentHash: authorization.contentHash, safetyBasis: authorization.safetyBasis };
}
function events(authorization: CommerceExecutionRetryAuthorization, ticket: CommerceExecutionTicket, lineage: CommerceExecutionTicketLineage): Array<{ source: string; type: string; subject: string; aggregateType: string; aggregateId: string; aggregateVersion: number; classification: string; payload: Prisma.InputJsonObject }> {
  const payload = safeSummary(authorization, ticket, lineage);
  return [
    { source: EVENT_SOURCE, type: "commerce.execution.retry-authorization.consumed.v1", subject: `commerce-execution-retry-authorization/${authorization.id}`, aggregateType: "COMMERCE_EXECUTION_RETRY_AUTHORIZATION", aggregateId: authorization.id, aggregateVersion: authorization.rowVersion, classification: "RESTRICTED", payload },
    { source: EVENT_SOURCE, type: "commerce.execution.ticket.successor-created.v1", subject: `commerce-execution-ticket/${ticket.id}`, aggregateType: "COMMERCE_EXECUTION_TICKET", aggregateId: ticket.id, aggregateVersion: ticket.rowVersion, classification: "RESTRICTED", payload },
    { source: EVENT_SOURCE, type: "commerce.execution.ticket-lineage.created.v1", subject: `commerce-execution-ticket-lineage/${lineage.id}`, aggregateType: "COMMERCE_EXECUTION_TICKET_LINEAGE", aggregateId: lineage.id, aggregateVersion: 1, classification: "RESTRICTED", payload }
  ];
}

export async function consumeCommerceExecutionRetryAuthorization(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: ConsumeCommerceExecutionRetryAuthorizationInput): Promise<ConsumeCommerceExecutionRetryAuthorizationResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.authorizationId, "authorizationId");
  assertVersion(input.expectedVersion);
  const consumptionReason = normalizedReason(input.consumptionReason, "consumptionReason");
  const request = { authorizationId: input.authorizationId, expectedVersion: input.expectedVersion, consumptionReason };
  let authorization!: CommerceExecutionRetryAuthorization;
  let successor!: CommerceExecutionTicket;
  let lineage!: CommerceExecutionTicketLineage;

  return executeIdempotentKernelCommand<ConsumeCommerceExecutionRetryAuthorizationResult>(prisma, {
    tenant,
    scope: "commerce.execution.retry-authorization.consume",
    idempotencyKey,
    request,
    responseStatus: 200,
    audit: () => {
      const summary = safeSummary(authorization, successor, lineage);
      return [
        { action: "COMMERCE_EXECUTION_RETRY_AUTHORIZATION_CONSUMED", resourceType: "COMMERCE_EXECUTION_RETRY_AUTHORIZATION", resourceId: authorization.id, summary },
        { action: "COMMERCE_EXECUTION_SUCCESSOR_TICKET_CREATED", resourceType: "COMMERCE_EXECUTION_TICKET", resourceId: successor.id, summary },
        { action: "COMMERCE_EXECUTION_TICKET_LINEAGE_CREATED", resourceType: "COMMERCE_EXECUTION_TICKET_LINEAGE", resourceId: lineage.id, summary }
      ];
    },
    revision: () => [
      { entityType: "COMMERCE_EXECUTION_RETRY_AUTHORIZATION", entityId: authorization.id, entityVersion: authorization.rowVersion, payloadHash: authorizationPayloadHash(authorization), changeSummary: { operation: "CONSUME", status: authorization.status, safetyBasis: authorization.safetyBasis } },
      { entityType: "COMMERCE_EXECUTION_TICKET", entityId: successor.id, entityVersion: 1, payloadHash: ticketPayloadHash(successor), changeSummary: { operation: "SUCCESSOR_CREATE", status: successor.status } },
      { entityType: "COMMERCE_EXECUTION_TICKET_LINEAGE", entityId: lineage.id, entityVersion: 1, payloadHash: commerceExecutionTicketLineagePayloadHash(lineage), changeSummary: { operation: "SUCCESSOR_CREATE", kind: lineage.kind, releaseState: lineage.releaseState } }
    ],
    event: () => events(authorization, successor, lineage),
    execute: async (tx) => {
      const current = await lockAuthorization(tx, tenant.organizationId, input.authorizationId);
      if (current === null) throw new TicketLineageNotFoundError("Commerce Execution Retry Authorization");
      if (current.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      if (current.status !== "APPROVED" || current.safetyBasis !== "PARTNER_CONFIRMED_NOT_APPLIED") throw new TicketLineageConflictError("RETRY_AUTHORIZATION_NOT_APPROVED", "Only an APPROVED Retry Authorization with the server-governed safety basis can be consumed.");

      const predecessor = await lockTicket(tx, tenant.organizationId, current.ticketId);
      const attempt = await lockAttempt(tx, tenant.organizationId, current.attemptId);
      const reconciliation = await lockCase(tx, tenant.organizationId, current.reconciliationCaseId);
      const predecessorLineage = await lockLineage(tx, tenant.organizationId, current.ticketId);
      const dispatch = predecessor === null ? null : await lockDispatch(tx, tenant.organizationId, predecessor.dispatchId);
      if (predecessor === null || attempt === null || reconciliation === null || predecessorLineage === null || dispatch === null
        || predecessor.status !== "RECONCILED_FAILED" || attempt.status !== "UNKNOWN" || reconciliation.status !== "RESOLVED_FAILED"
        || attempt.ticketId !== predecessor.id || reconciliation.ticketId !== predecessor.id || reconciliation.attemptId !== attempt.id
        || predecessorLineage.ticketId !== predecessor.id || predecessorLineage.dispatchId !== predecessor.dispatchId
        || dispatch.status !== "QUEUED"
        || predecessor.dispatchVersion !== dispatch.rowVersion || predecessor.dispatchContentHash !== dispatch.dispatchContentHash || predecessor.dispatchManifestHash !== dispatch.dispatchManifestHash) {
        throw new TicketLineageConflictError("RETRY_AUTHORIZATION_SOURCE_INVALID", "Consumption requires the exact frozen RECONCILED_FAILED Ticket, UNKNOWN Attempt, RESOLVED_FAILED Case, Lineage, and Dispatch binding.");
      }

      const now = await databaseNow(tx);
      const successorId = randomUUID();
      const ticketDraft = {
        id: successorId, organizationId: tenant.organizationId, dispatchId: predecessor.dispatchId,
        ticketKey: `retry-${current.id}`, status: "QUEUED" as const, rowVersion: 1,
        dispatchVersion: predecessor.dispatchVersion, dispatchContentHash: predecessor.dispatchContentHash,
        dispatchManifestHash: predecessor.dispatchManifestHash, ticketHash: "", queuedAt: now,
        cancelledAt: null, cancellationReason: null, createdAt: now, updatedAt: now
      } as CommerceExecutionTicket;
      ticketDraft.ticketHash = canonicalJsonHash(ticketContent(ticketDraft));
      successor = await tx.commerceExecutionTicket.create({ data: {
        id: ticketDraft.id, organizationId: ticketDraft.organizationId, dispatchId: ticketDraft.dispatchId,
        ticketKey: ticketDraft.ticketKey, dispatchVersion: ticketDraft.dispatchVersion,
        dispatchContentHash: ticketDraft.dispatchContentHash, dispatchManifestHash: ticketDraft.dispatchManifestHash,
        ticketHash: ticketDraft.ticketHash, queuedAt: ticketDraft.queuedAt
      } });

      const lineageDraft = {
        id: randomUUID(), organizationId: tenant.organizationId, ticketId: successor.id, dispatchId: successor.dispatchId,
        kind: "SUCCESSOR" as const, rootTicketId: predecessorLineage.rootTicketId,
        predecessorTicketId: predecessor.id, retryAuthorizationId: current.id,
        generation: predecessorLineage.generation + 1, releaseState: "HELD" as const, rowVersion: 1,
        releasedAt: null, releaseReason: null, releasedByMemberId: null, contentHash: "", createdAt: now
      } as CommerceExecutionTicketLineage;
      lineageDraft.contentHash = canonicalJsonHash(commerceExecutionTicketLineageContent(lineageDraft));
      lineage = await tx.commerceExecutionTicketLineage.create({ data: lineageDraft });

      const authorizationDraft = {
        ...current, status: "CONSUMED" as const, rowVersion: current.rowVersion + 1,
        consumptionReason, successorTicketId: successor.id, consumedAt: now
      } as CommerceExecutionRetryAuthorization;
      authorizationDraft.contentHash = canonicalJsonHash(commerceExecutionRetryAuthorizationContent(authorizationDraft));
      authorization = await tx.commerceExecutionRetryAuthorization.update({ where: { id: current.id }, data: {
        status: "CONSUMED", consumptionReason, successorTicketId: successor.id, consumedAt: now,
        contentHash: authorizationDraft.contentHash, rowVersion: { increment: 1 }
      } });

      return {
        authorizationId: authorization.id, status: "CONSUMED", aggregateVersion: authorization.rowVersion,
        contentHash: authorization.contentHash, successorTicketId: successor.id, ticketVersion: 1,
        lineageId: lineage.id, predecessorTicketId: predecessor.id, rootTicketId: lineage.rootTicketId,
        dispatchId: lineage.dispatchId, generation: lineage.generation, kind: "SUCCESSOR", releaseState: "HELD"
      };
    }
  }).catch((error) => { throw mapTicketLineageDatabaseError(error); });
}

function releaseSummary(ticket: CommerceExecutionTicket, lineage: CommerceExecutionTicketLineage): Prisma.InputJsonObject {
  return {
    ticketId: ticket.id,
    lineageId: lineage.id,
    dispatchId: lineage.dispatchId,
    rootTicketId: lineage.rootTicketId,
    predecessorTicketId: lineage.predecessorTicketId,
    retryAuthorizationId: lineage.retryAuthorizationId,
    generation: lineage.generation,
    kind: lineage.kind,
    releaseState: lineage.releaseState,
    aggregateVersion: lineage.rowVersion,
    contentHash: lineage.contentHash
  };
}

async function activeActorMember(tx: Prisma.TransactionClient, tenant: TenantContext): Promise<string> {
  if (tenant.actorId === null) throw new TicketLineageValidationError("A human organization member is required to release a Successor.");
  const member = await tx.organizationMember.findFirst({ where: { organizationId: tenant.organizationId, userId: tenant.actorId, status: "ACTIVE" }, select: { id: true } });
  if (member === null) throw new TicketLineageConflictError("SUCCESSOR_RELEASE_ACTOR_INVALID", "The actor is not an ACTIVE organization member.");
  return member.id;
}

export async function releaseCommerceExecutionSuccessorTicket(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: ReleaseCommerceExecutionSuccessorTicketInput): Promise<ReleaseCommerceExecutionSuccessorTicketResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.ticketId, "ticketId");
  assertVersion(input.expectedVersion);
  const releaseReason = normalizedReason(input.releaseReason, "releaseReason");
  const request = { ticketId: input.ticketId, expectedVersion: input.expectedVersion, releaseReason };
  let ticket!: CommerceExecutionTicket;
  let lineage!: CommerceExecutionTicketLineage;

  return executeIdempotentKernelCommand<ReleaseCommerceExecutionSuccessorTicketResult>(prisma, {
    tenant,
    scope: "commerce.execution.ticket-lineage.release",
    idempotencyKey,
    request,
    responseStatus: 200,
    audit: () => ({ action: "COMMERCE_EXECUTION_SUCCESSOR_RELEASED", resourceType: "COMMERCE_EXECUTION_TICKET_LINEAGE", resourceId: lineage.id, summary: releaseSummary(ticket, lineage) }),
    revision: () => ({ entityType: "COMMERCE_EXECUTION_TICKET_LINEAGE", entityId: lineage.id, entityVersion: lineage.rowVersion, payloadHash: commerceExecutionTicketLineagePayloadHash(lineage), changeSummary: { operation: "SUCCESSOR_RELEASE", kind: lineage.kind, releaseState: lineage.releaseState } }),
    event: () => ({ source: EVENT_SOURCE, type: "commerce.execution.ticket-lineage.released.v1", subject: `commerce-execution-ticket-lineage/${lineage.id}`, aggregateType: "COMMERCE_EXECUTION_TICKET_LINEAGE", aggregateId: lineage.id, aggregateVersion: lineage.rowVersion, classification: "RESTRICTED", payload: releaseSummary(ticket, lineage) }),
    execute: async (tx) => {
      const currentTicket = await lockTicket(tx, tenant.organizationId, input.ticketId);
      if (currentTicket === null) throw new TicketLineageNotFoundError("Commerce Execution Ticket");
      ticket = currentTicket;
      const currentLineage = await lockLineage(tx, tenant.organizationId, ticket.id);
      if (currentLineage === null) throw new TicketLineageNotFoundError("Commerce Execution Ticket Lineage");
      if (currentLineage.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      if (ticket.status !== "QUEUED" || currentLineage.kind !== "SUCCESSOR" || currentLineage.releaseState !== "HELD" || currentLineage.ticketId !== ticket.id) {
        throw new TicketLineageConflictError("SUCCESSOR_RELEASE_NOT_HELD", "Only a QUEUED SUCCESSOR with a HELD Lineage can be released.");
      }
      if (currentLineage.retryAuthorizationId === null || currentLineage.predecessorTicketId === null) {
        throw new TicketLineageConflictError("SUCCESSOR_RELEASE_SOURCE_INVALID", "The governed Successor source binding is incomplete.");
      }

      const authorization = await lockAuthorization(tx, tenant.organizationId, currentLineage.retryAuthorizationId);
      const predecessor = await lockTicket(tx, tenant.organizationId, currentLineage.predecessorTicketId);
      const attempt = authorization === null ? null : await lockAttempt(tx, tenant.organizationId, authorization.attemptId);
      const reconciliation = authorization === null ? null : await lockCase(tx, tenant.organizationId, authorization.reconciliationCaseId);
      const dispatch = await lockDispatch(tx, tenant.organizationId, ticket.dispatchId);
      if (authorization === null || predecessor === null || attempt === null || reconciliation === null || dispatch === null
        || authorization.status !== "CONSUMED" || authorization.successorTicketId !== ticket.id || authorization.safetyBasis !== "PARTNER_CONFIRMED_NOT_APPLIED"
        || authorization.id !== currentLineage.retryAuthorizationId || authorization.ticketId !== predecessor.id || currentLineage.predecessorTicketId !== predecessor.id
        || predecessor.status !== "RECONCILED_FAILED" || predecessor.dispatchId !== ticket.dispatchId
        || attempt.status !== "UNKNOWN" || attempt.id !== authorization.attemptId || attempt.ticketId !== predecessor.id || attempt.dispatchId !== ticket.dispatchId
        || reconciliation.status !== "RESOLVED_FAILED" || reconciliation.id !== authorization.reconciliationCaseId || reconciliation.ticketId !== predecessor.id || reconciliation.attemptId !== attempt.id
        || dispatch.status !== "QUEUED" || currentLineage.dispatchId !== dispatch.id
        || ticket.dispatchVersion !== predecessor.dispatchVersion || ticket.dispatchContentHash !== predecessor.dispatchContentHash || ticket.dispatchManifestHash !== predecessor.dispatchManifestHash
        || ticket.dispatchVersion !== dispatch.rowVersion || ticket.dispatchContentHash !== dispatch.dispatchContentHash || ticket.dispatchManifestHash !== dispatch.dispatchManifestHash) {
        throw new TicketLineageConflictError("SUCCESSOR_RELEASE_SOURCE_INVALID", "Release requires the exact CONSUMED Authorization, RECONCILED_FAILED predecessor, UNKNOWN Attempt, RESOLVED_FAILED Case, and frozen Dispatch binding.");
      }

      const releasedByMemberId = await activeActorMember(tx, tenant);
      const releasedAt = await databaseNow(tx);
      const next = { ...currentLineage, releaseState: "RELEASED" as const, rowVersion: 2, releasedAt, releaseReason, releasedByMemberId } as CommerceExecutionTicketLineage;
      next.contentHash = canonicalJsonHash(commerceExecutionTicketLineageContent(next));
      const changed = await tx.commerceExecutionTicketLineage.updateMany({
        where: { id: currentLineage.id, organizationId: tenant.organizationId, kind: "SUCCESSOR", releaseState: "HELD", rowVersion: input.expectedVersion },
        data: { releaseState: "RELEASED", rowVersion: { increment: 1 }, releasedAt, releaseReason, releasedByMemberId, contentHash: next.contentHash }
      });
      if (changed.count !== 1) throw new OptimisticConcurrencyError();
      lineage = await tx.commerceExecutionTicketLineage.findFirstOrThrow({ where: { id: currentLineage.id, organizationId: tenant.organizationId } });
      return { ticketId: ticket.id, lineageId: lineage.id, kind: "SUCCESSOR", releaseState: "RELEASED", generation: lineage.generation, version: 2, releasedAt: lineage.releasedAt!.toISOString() };
    }
  }).catch((error) => { throw mapTicketLineageDatabaseError(error); });
}

export async function getCommerceExecutionTicketLineage(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<CommerceExecutionTicketLineage> {
  assertUuid(id, "lineageId");
  return withTenantTransaction(prisma, tenant, async (tx) => {
    const value = await tx.commerceExecutionTicketLineage.findFirst({ where: { organizationId: tenant.organizationId, id } });
    if (value === null) throw new TicketLineageNotFoundError("Commerce Execution Ticket Lineage");
    return value;
  });
}
export async function getCommerceExecutionTicketLineageForTicket(prisma: PrismaClient, tenant: TenantContext, ticketId: string): Promise<CommerceExecutionTicketLineage> {
  assertUuid(ticketId, "ticketId");
  return withTenantTransaction(prisma, tenant, async (tx) => {
    const value = await tx.commerceExecutionTicketLineage.findFirst({ where: { organizationId: tenant.organizationId, ticketId } });
    if (value === null) throw new TicketLineageNotFoundError("Commerce Execution Ticket Lineage");
    return value;
  });
}

export function mapTicketLineageDatabaseError(error: unknown): unknown {
  if (error instanceof TicketLineageValidationError || error instanceof TicketLineageNotFoundError || error instanceof TicketLineageConflictError || error instanceof OptimisticConcurrencyError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("VERSION_CONFLICT")) return new OptimisticConcurrencyError();
  if (message.includes("LINEAGE_RELEASE_SOURCE_INVALID")) return new TicketLineageConflictError("SUCCESSOR_RELEASE_SOURCE_INVALID", "The governed Successor release source is inconsistent.");
  if (message.includes("LINEAGE_RELEASE_TRANSITION_INVALID")) return new TicketLineageConflictError("SUCCESSOR_RELEASE_NOT_HELD", "Only the permanent HELD to RELEASED Successor transition is allowed.");
  if (message.includes("NOT_APPROVED") || message.includes("AUTHORIZATION_STATE_CONFLICT")) return new TicketLineageConflictError("RETRY_AUTHORIZATION_NOT_APPROVED", "Only an APPROVED Retry Authorization can be consumed.");
  if (message.includes("SOURCE_INVALID") || message.includes("LINEAGE_INVALID")) return new TicketLineageConflictError("RETRY_AUTHORIZATION_SOURCE_INVALID", "The governed execution lineage source is inconsistent.");
  if (message.includes("TICKET_LINEAGE_REQUIRED") || message.includes("SYNC_CONFLICT") || message.includes("CONSUMED_SUCCESSOR_REQUIRED")) return new TicketLineageConflictError("EXECUTION_TICKET_LINEAGE_CONFLICT", "Ticket Lineage and Authorization consumption are inconsistent.");
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return new TicketLineageConflictError("RETRY_AUTHORIZATION_ALREADY_CONSUMED", "The Retry Authorization or predecessor already owns its permanent Successor.");
  return error;
}
