import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type CommerceAdapterDispatch,
  type CommerceAdapterDispatchLine,
  type CommerceExecutionAttempt,
  type CommerceExecutionProfile,
  type CommerceExecutionReconciliationCase,
  type CommerceExecutionRetryAuthorization,
  type CommerceExecutionTicket,
  type CommerceExecutionTicketLineage,
  type PrismaClient
} from "@prisma/client";

import { executeIdempotentKernelCommand } from "./platform-command.js";
import { canonicalJsonHash, OptimisticConcurrencyError } from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const EVENT_SOURCE = "/omnicommerce/commerce-execution-runtime";

export type ExecutionAttemptStatus = "CLAIMED" | "IN_FLIGHT" | "SUCCEEDED" | "FAILED" | "UNKNOWN";
export type ExecutionTerminalStatus = "SUCCEEDED" | "FAILED" | "UNKNOWN";
export interface ClaimExecutionAttemptInput { ticketId: string; expectedVersion: number; leaseOwner: string; leaseDurationMs: number }
export interface AttemptLeaseInput { attemptId: string; leaseToken: string }
export interface FailExecutionPreflightInput extends AttemptLeaseInput { resultCode: string; requestBodyHash?: string | null; requestBytes?: number | null; resolvedAddress?: string | null; resolvedAddressFamily?: number | null }
export interface MarkExecutionInFlightInput extends AttemptLeaseInput { leaseDurationMs: number; requestBodyHash: string; requestBytes: number; resolvedAddress: string; resolvedAddressFamily: number }
export interface CompleteExecutionAttemptInput extends AttemptLeaseInput { status: ExecutionTerminalStatus; resultCode: string; responseStatusCode?: number | null; responseBodyHash?: string | null; responseBytes?: number | null; externalReference?: string | null }
export interface ExecutionAttemptCommandResult extends Prisma.InputJsonObject { attemptId: string; ticketId: string; status: ExecutionAttemptStatus; aggregateVersion: number; ticketVersion: number; action: "CLAIMED" | "RECLAIMED" | "IN_FLIGHT" | "COMPLETED" | "TERMINAL" }
export interface ExecutionContext {
  attempt: CommerceExecutionAttempt;
  ticket: CommerceExecutionTicket;
  dispatch: CommerceAdapterDispatch;
  lines: CommerceAdapterDispatchLine[];
  profile: CommerceExecutionProfile;
}
export interface SuccessorRetryExecutionContext {
  predecessorAttempt: CommerceExecutionAttempt & { networkStartedAt: Date; requestBodyHash: string; requestBytes: number };
  predecessorTicket: CommerceExecutionTicket;
  successorTicket: CommerceExecutionTicket;
  dispatch: CommerceAdapterDispatch;
  lines: CommerceAdapterDispatchLine[];
}

export class ExecutionRuntimeValidationError extends Error { constructor(message: string) { super(message); this.name = "ExecutionRuntimeValidationError"; } }
export class ExecutionRuntimeNotFoundError extends Error { constructor(resource: string) { super(`${resource} was not found in the active organization.`); this.name = "ExecutionRuntimeNotFoundError"; } }
export class ExecutionRuntimeConflictError extends Error { constructor(readonly code: string, message: string) { super(message); this.name = "ExecutionRuntimeConflictError"; } }

function assertUuid(value: string, field: string): void { if (!UUID_PATTERN.test(value)) throw new ExecutionRuntimeValidationError(`${field} must be a UUID.`); }
function assertVersion(value: number): void { if (!Number.isSafeInteger(value) || value < 1) throw new ExecutionRuntimeValidationError("expectedVersion must be a positive safe integer."); }
function assertIdempotencyKey(value: string): void { if (value.length < 1 || value.length > 128 || !/^[\x21-\x7e]+$/u.test(value)) throw new ExecutionRuntimeValidationError("Idempotency-Key must contain 1-128 safe characters."); }
function leaseDuration(value: number): number { if (!Number.isSafeInteger(value) || value < 15_000 || value > 60_000) throw new ExecutionRuntimeValidationError("leaseDurationMs must be an integer from 15000 to 60000."); return value; }
function leaseOwner(value: string): string { const normalized = value.normalize("NFKC").trim(); if (normalized.length < 1 || normalized.length > 200 || /[\r\n\0]/u.test(normalized)) throw new ExecutionRuntimeValidationError("leaseOwner must contain 1-200 safe characters."); return normalized; }
function resultCode(value: string): string { if (!/^[A-Z][A-Z0-9_]{0,99}$/u.test(value)) throw new ExecutionRuntimeValidationError("resultCode must be a stable uppercase machine code."); return value; }
function iso(value: Date | null): string | null { return value?.toISOString() ?? null; }

function ticketContent(value: Pick<CommerceExecutionTicket, "dispatchId" | "ticketKey" | "status" | "dispatchVersion" | "dispatchContentHash" | "dispatchManifestHash" | "queuedAt" | "cancelledAt" | "cancellationReason">): object { return { dispatchId: value.dispatchId, ticketKey: value.ticketKey, status: value.status, dispatchVersion: value.dispatchVersion, dispatchContentHash: value.dispatchContentHash, dispatchManifestHash: value.dispatchManifestHash, queuedAt: iso(value.queuedAt), cancelledAt: iso(value.cancelledAt), cancellationReason: value.cancellationReason }; }
function ticketPayloadHash(value: CommerceExecutionTicket): string { return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, ticketHash: value.ticketHash, ...ticketContent(value) }); }
function attemptContent(value: Pick<CommerceExecutionAttempt, "ticketId" | "dispatchId" | "executionProfileId" | "executionProfileVersion" | "executionProfileContentHash" | "status" | "requestBuilderKey" | "responseParserKey" | "requestBodyHash" | "requestBytes" | "resolvedAddress" | "resolvedAddressFamily" | "networkStartedAt" | "responseStatusCode" | "responseBodyHash" | "responseBytes" | "externalReference" | "resultCode" | "claimedAt" | "completedAt">): object {
  return { ticketId: value.ticketId, dispatchId: value.dispatchId, executionProfileId: value.executionProfileId, executionProfileVersion: value.executionProfileVersion, executionProfileContentHash: value.executionProfileContentHash, status: value.status, requestBuilderKey: value.requestBuilderKey, responseParserKey: value.responseParserKey, requestBodyHash: value.requestBodyHash, requestBytes: value.requestBytes, resolvedAddress: value.resolvedAddress, resolvedAddressFamily: value.resolvedAddressFamily, networkStartedAt: iso(value.networkStartedAt), responseStatusCode: value.responseStatusCode, responseBodyHash: value.responseBodyHash, responseBytes: value.responseBytes, externalReference: value.externalReference, resultCode: value.resultCode, claimedAt: iso(value.claimedAt), completedAt: iso(value.completedAt) };
}
function attemptPayloadHash(value: CommerceExecutionAttempt): string { return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, contentHash: value.contentHash, ...attemptContent(value) }); }
function attemptEvent(value: CommerceExecutionAttempt, type: string): { source: string; type: string; subject: string; aggregateType: string; aggregateId: string; aggregateVersion: number; classification: string; payload: Prisma.InputJsonObject } { return { source: EVENT_SOURCE, type, subject: `commerce-execution-attempt/${value.id}`, aggregateType: "COMMERCE_EXECUTION_ATTEMPT", aggregateId: value.id, aggregateVersion: value.rowVersion, classification: "RESTRICTED", payload: { id: value.id, ticketId: value.ticketId, dispatchId: value.dispatchId, executionProfileId: value.executionProfileId, status: value.status, aggregateVersion: value.rowVersion, contentHash: value.contentHash, resultCode: value.resultCode } }; }
function commandResult(value: CommerceExecutionAttempt, ticketVersion: number, action: ExecutionAttemptCommandResult["action"]): ExecutionAttemptCommandResult { return { attemptId: value.id, ticketId: value.ticketId, status: value.status, aggregateVersion: value.rowVersion, ticketVersion, action }; }

async function databaseNow(tx: Prisma.TransactionClient): Promise<Date> { const rows = await tx.$queryRaw<Array<{ now: Date }>>`SELECT transaction_timestamp() AS now`; const now = rows[0]?.now; if (now === undefined) throw new Error("Database time was unavailable."); return now; }
async function lockTicket(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionTicket | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_ticket WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`; return rows.length === 1 ? tx.commerceExecutionTicket.findFirst({ where: { organizationId, id } }) : null; }
async function lockAttempt(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionAttempt | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_attempt WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`; return rows.length === 1 ? tx.commerceExecutionAttempt.findFirst({ where: { organizationId, id } }) : null; }
async function lockDispatch(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceAdapterDispatch | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_adapter_dispatch WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`; return rows.length === 1 ? tx.commerceAdapterDispatch.findFirst({ where: { organizationId, id } }) : null; }
async function lockProfile(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionProfile | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_profile WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`; return rows.length === 1 ? tx.commerceExecutionProfile.findFirst({ where: { organizationId, id } }) : null; }
async function lockLineageForTicket(tx: Prisma.TransactionClient, organizationId: string, ticketId: string): Promise<CommerceExecutionTicketLineage | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_ticket_lineage WHERE organization_id=${organizationId}::uuid AND ticket_id=${ticketId}::uuid FOR SHARE`; return rows.length === 1 ? tx.commerceExecutionTicketLineage.findFirst({ where: { organizationId, id: rows[0]!.id } }) : null; }
async function shareLockTicket(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionTicket | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_ticket WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR SHARE`; return rows.length === 1 ? tx.commerceExecutionTicket.findFirst({ where: { organizationId, id } }) : null; }
async function shareLockAttempt(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionAttempt | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_attempt WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR SHARE`; return rows.length === 1 ? tx.commerceExecutionAttempt.findFirst({ where: { organizationId, id } }) : null; }
async function shareLockAuthorization(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionRetryAuthorization | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_retry_authorization WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR SHARE`; return rows.length === 1 ? tx.commerceExecutionRetryAuthorization.findFirst({ where: { organizationId, id } }) : null; }
async function shareLockCase(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionReconciliationCase | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_reconciliation_case WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR SHARE`; return rows.length === 1 ? tx.commerceExecutionReconciliationCase.findFirst({ where: { organizationId, id } }) : null; }
async function activeProfile(tx: Prisma.TransactionClient, organizationId: string, dispatch: CommerceAdapterDispatch): Promise<CommerceExecutionProfile> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_profile WHERE organization_id=${organizationId}::uuid AND target_key=${dispatch.targetKey} AND operation_key=${dispatch.operationKey} AND status='ACTIVE' FOR UPDATE`;
  if (rows.length !== 1 || rows[0] === undefined) throw new ExecutionRuntimeConflictError("EXECUTION_PROFILE_NOT_ACTIVE", "Exactly one ACTIVE Execution Profile is required.");
  const profile = await tx.commerceExecutionProfile.findFirst({ where: { organizationId, id: rows[0].id } });
  if (profile === null) throw new ExecutionRuntimeConflictError("EXECUTION_PROFILE_NOT_ACTIVE", "Exactly one ACTIVE Execution Profile is required.");
  return profile;
}

async function successorRetrySource(
  tx: Prisma.TransactionClient,
  organizationId: string,
  successorTicket: CommerceExecutionTicket,
  lineage: CommerceExecutionTicketLineage,
  dispatch: CommerceAdapterDispatch,
  requireQueued: boolean
): Promise<SuccessorRetryExecutionContext> {
  const authorization = lineage.retryAuthorizationId === null ? null : await shareLockAuthorization(tx, organizationId, lineage.retryAuthorizationId);
  const predecessorTicket = lineage.predecessorTicketId === null ? null : await shareLockTicket(tx, organizationId, lineage.predecessorTicketId);
  const predecessorAttempt = authorization === null ? null : await shareLockAttempt(tx, organizationId, authorization.attemptId);
  const reconciliation = authorization === null ? null : await shareLockCase(tx, organizationId, authorization.reconciliationCaseId);
  const predecessorLineage = predecessorTicket === null ? null : await lockLineageForTicket(tx, organizationId, predecessorTicket.id);
  if (
    lineage.kind !== "SUCCESSOR" || lineage.releaseState !== "RELEASED" || lineage.rowVersion !== 2
    || (requireQueued && successorTicket.status !== "QUEUED")
    || authorization === null || authorization.status !== "CONSUMED" || authorization.successorTicketId !== successorTicket.id
    || authorization.safetyBasis !== "PARTNER_CONFIRMED_NOT_APPLIED" || authorization.ticketId !== lineage.predecessorTicketId
    || predecessorTicket === null || predecessorTicket.status !== "RECONCILED_FAILED"
    || predecessorAttempt === null || predecessorAttempt.status !== "UNKNOWN" || predecessorAttempt.id !== authorization.attemptId
    || predecessorAttempt.ticketId !== predecessorTicket.id || predecessorAttempt.dispatchId !== dispatch.id
    || reconciliation === null || reconciliation.status !== "RESOLVED_FAILED" || reconciliation.id !== authorization.reconciliationCaseId
    || reconciliation.ticketId !== predecessorTicket.id || reconciliation.attemptId !== predecessorAttempt.id
    || predecessorLineage === null || predecessorLineage.ticketId !== predecessorTicket.id
    || predecessorLineage.dispatchId !== dispatch.id || predecessorLineage.rootTicketId !== lineage.rootTicketId
    || lineage.generation !== predecessorLineage.generation + 1
    || successorTicket.dispatchId !== dispatch.id || predecessorTicket.dispatchId !== dispatch.id || lineage.dispatchId !== dispatch.id
    || dispatch.status !== "QUEUED"
    || successorTicket.dispatchVersion !== predecessorTicket.dispatchVersion
    || successorTicket.dispatchContentHash !== predecessorTicket.dispatchContentHash
    || successorTicket.dispatchManifestHash !== predecessorTicket.dispatchManifestHash
    || successorTicket.dispatchVersion !== dispatch.rowVersion
    || successorTicket.dispatchContentHash !== dispatch.dispatchContentHash
    || successorTicket.dispatchManifestHash !== dispatch.dispatchManifestHash
  ) throw new ExecutionRuntimeConflictError("RETRY_EXECUTION_SOURCE_INVALID", "The governed Successor retry source graph is inconsistent.");
  if (predecessorAttempt.networkStartedAt === null || predecessorAttempt.requestBodyHash === null || predecessorAttempt.requestBytes === null) {
    throw new ExecutionRuntimeConflictError("RETRY_PREDECESSOR_EXECUTION_INCOMPLETE", "The predecessor Attempt never established a complete network-ambiguous request baseline.");
  }
  const lines = await tx.commerceAdapterDispatchLine.findMany({ where: { organizationId, dispatchId: dispatch.id, status: "ACTIVE" }, orderBy: [{ lineNo: "asc" }, { id: "asc" }] });
  return { predecessorAttempt: predecessorAttempt as SuccessorRetryExecutionContext["predecessorAttempt"], predecessorTicket, successorTicket, dispatch, lines };
}

async function successorActiveProfile(
  tx: Prisma.TransactionClient,
  organizationId: string,
  dispatch: CommerceAdapterDispatch,
  predecessorAttempt: CommerceExecutionAttempt
): Promise<CommerceExecutionProfile> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_profile WHERE organization_id=${organizationId}::uuid AND target_key=${dispatch.targetKey} AND operation_key=${dispatch.operationKey} AND status='ACTIVE' FOR UPDATE`;
  if (rows.length !== 1 || rows[0] === undefined) throw new ExecutionRuntimeConflictError("RETRY_EXECUTION_PROFILE_CHANGED", "The predecessor's exact frozen Execution Profile is no longer the sole ACTIVE Profile.");
  const profile = await tx.commerceExecutionProfile.findFirst({ where: { organizationId, id: rows[0].id } });
  if (profile === null
    || profile.id !== predecessorAttempt.executionProfileId
    || profile.rowVersion !== predecessorAttempt.executionProfileVersion
    || profile.contentHash !== predecessorAttempt.executionProfileContentHash
    || profile.requestBuilderKey !== predecessorAttempt.requestBuilderKey
    || profile.responseParserKey !== predecessorAttempt.responseParserKey) {
    throw new ExecutionRuntimeConflictError("RETRY_EXECUTION_PROFILE_CHANGED", "The ACTIVE Execution Profile does not match the predecessor Attempt's frozen identity.");
  }
  return profile;
}

export async function claimCommerceExecutionAttempt(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: ClaimExecutionAttemptInput): Promise<ExecutionAttemptCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.ticketId, "ticketId"); assertVersion(input.expectedVersion); const owner = leaseOwner(input.leaseOwner); const duration = leaseDuration(input.leaseDurationMs); const request = { ticketId: input.ticketId, expectedVersion: input.expectedVersion };
  let changedAttempt: CommerceExecutionAttempt | null = null; let changedTicket: CommerceExecutionTicket | null = null; let eventType = "commerce.execution.attempt.claimed.v1"; let action: ExecutionAttemptCommandResult["action"] = "CLAIMED";
  return executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.execution.runtime.execute-once", idempotencyKey, request, responseStatus: 200,
    audit: () => changedAttempt === null ? [] : [{ action: action === "COMPLETED" ? "COMMERCE_EXECUTION_ATTEMPT_COMPLETED" : "COMMERCE_EXECUTION_ATTEMPT_CLAIMED", resourceType: "COMMERCE_EXECUTION_ATTEMPT", resourceId: changedAttempt.id, summary: { ticketId: changedAttempt.ticketId, dispatchId: changedAttempt.dispatchId, status: changedAttempt.status, aggregateVersion: changedAttempt.rowVersion, resultCode: changedAttempt.resultCode } }],
    revision: () => [...(changedAttempt === null ? [] : [{ entityType: "COMMERCE_EXECUTION_ATTEMPT", entityId: changedAttempt.id, entityVersion: changedAttempt.rowVersion, payloadHash: attemptPayloadHash(changedAttempt), changeSummary: { operation: action, status: changedAttempt.status } }]), ...(changedTicket === null ? [] : [{ entityType: "COMMERCE_EXECUTION_TICKET", entityId: changedTicket.id, entityVersion: changedTicket.rowVersion, payloadHash: ticketPayloadHash(changedTicket), changeSummary: { status: changedTicket.status } }])],
    event: () => changedAttempt === null ? [] : [attemptEvent(changedAttempt, eventType)],
    execute: async (tx) => {
      const ticket = await lockTicket(tx, tenant.organizationId, input.ticketId); if (ticket === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Ticket");
      const lineage = await lockLineageForTicket(tx, tenant.organizationId, ticket.id);
      if (lineage === null || lineage.dispatchId !== ticket.dispatchId || lineage.releaseState !== "RELEASED") throw new ExecutionRuntimeConflictError("EXECUTION_TICKET_NOT_RELEASED", "Execution Ticket Lineage is missing or not RELEASED.");
      const dispatch = await lockDispatch(tx, tenant.organizationId, ticket.dispatchId); if (dispatch === null) throw new ExecutionRuntimeNotFoundError("Commerce Adapter Dispatch");
      const now = await databaseNow(tx); const existing = await tx.commerceExecutionAttempt.findFirst({ where: { organizationId: tenant.organizationId, ticketId: ticket.id } });
      if (existing !== null) {
        const attempt = await lockAttempt(tx, tenant.organizationId, existing.id); if (attempt === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Attempt");
        if (["SUCCEEDED", "FAILED", "UNKNOWN"].includes(attempt.status)) { action = "TERMINAL"; return commandResult(attempt, ticket.rowVersion, action); }
        if (attempt.leaseUntil >= now) throw new ExecutionRuntimeConflictError(attempt.status === "CLAIMED" ? "EXECUTION_ALREADY_CLAIMED" : "EXECUTION_ALREADY_IN_FLIGHT", "Execution is already owned by an active lease.");
        if (attempt.status === "IN_FLIGHT") {
          const completedAt = now; const next = { ...attempt, status: "UNKNOWN" as const, rowVersion: attempt.rowVersion + 1, resultCode: "IN_FLIGHT_LEASE_EXPIRED", completedAt } as CommerceExecutionAttempt; const contentHash = canonicalJsonHash(attemptContent(next));
          changedAttempt = await tx.commerceExecutionAttempt.update({ where: { id: attempt.id }, data: { status: "UNKNOWN", resultCode: next.resultCode, completedAt, contentHash, rowVersion: { increment: 1 } } });
          const nextTicket = { ...ticket, status: "UNKNOWN" as const, rowVersion: ticket.rowVersion + 1 } as CommerceExecutionTicket; const ticketHash = canonicalJsonHash(ticketContent(nextTicket));
          changedTicket = await tx.commerceExecutionTicket.update({ where: { id: ticket.id }, data: { status: "UNKNOWN", ticketHash, rowVersion: { increment: 1 } } }); action = "COMPLETED"; eventType = "commerce.execution.attempt.completed.v1"; return commandResult(changedAttempt, changedTicket.rowVersion, action);
        }
        const token = randomUUID(); const until = new Date(now.getTime() + duration); changedAttempt = await tx.commerceExecutionAttempt.update({ where: { id: attempt.id }, data: { leaseOwner: owner, leaseToken: token, leaseUntil: until, rowVersion: { increment: 1 } } }); action = "RECLAIMED"; return commandResult(changedAttempt, ticket.rowVersion, action);
      }
      if (ticket.status !== "QUEUED" || dispatch.status !== "QUEUED") throw new ExecutionRuntimeConflictError("EXECUTION_TICKET_NOT_QUEUED", "Only a QUEUED Execution Ticket can be claimed.");
      if (ticket.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      let profile: CommerceExecutionProfile;
      if (lineage.kind === "SUCCESSOR") {
        const source = await successorRetrySource(tx, tenant.organizationId, ticket, lineage, dispatch, true);
        profile = await successorActiveProfile(tx, tenant.organizationId, dispatch, source.predecessorAttempt);
      } else {
        profile = await activeProfile(tx, tenant.organizationId, dispatch);
      }
      const attemptId = randomUUID(); const token = randomUUID(); const until = new Date(now.getTime() + duration);
      const draft = { id: attemptId, organizationId: tenant.organizationId, ticketId: ticket.id, dispatchId: dispatch.id, executionProfileId: profile.id, executionProfileVersion: profile.rowVersion, executionProfileContentHash: profile.contentHash, status: "CLAIMED" as const, rowVersion: 1, leaseOwner: owner, leaseToken: token, leaseUntil: until, requestBuilderKey: profile.requestBuilderKey, responseParserKey: profile.responseParserKey, requestBodyHash: null, requestBytes: null, resolvedAddress: null, resolvedAddressFamily: null, networkStartedAt: null, responseStatusCode: null, responseBodyHash: null, responseBytes: null, externalReference: null, resultCode: null, claimedAt: now, completedAt: null, contentHash: "", createdAt: now, updatedAt: now } as CommerceExecutionAttempt; draft.contentHash = canonicalJsonHash(attemptContent(draft));
      changedAttempt = await tx.commerceExecutionAttempt.create({ data: { id: draft.id, organizationId: draft.organizationId, ticketId: draft.ticketId, dispatchId: draft.dispatchId, executionProfileId: draft.executionProfileId, executionProfileVersion: draft.executionProfileVersion, executionProfileContentHash: draft.executionProfileContentHash, leaseOwner: draft.leaseOwner, leaseToken: draft.leaseToken, leaseUntil: draft.leaseUntil, requestBuilderKey: draft.requestBuilderKey, responseParserKey: draft.responseParserKey, claimedAt: draft.claimedAt, contentHash: draft.contentHash } });
      const nextTicket = { ...ticket, status: "RUNNING" as const, rowVersion: ticket.rowVersion + 1 } as CommerceExecutionTicket; const ticketHash = canonicalJsonHash(ticketContent(nextTicket)); changedTicket = await tx.commerceExecutionTicket.update({ where: { id: ticket.id }, data: { status: "RUNNING", ticketHash, rowVersion: { increment: 1 } } });
      return commandResult(changedAttempt, changedTicket.rowVersion, action);
    }
  }).catch((error) => { throw mapExecutionRuntimeDatabaseError(error); });
}

export async function failCommerceExecutionPreflight(prisma: PrismaClient, tenant: TenantContext, input: FailExecutionPreflightInput): Promise<CommerceExecutionAttempt> {
  assertUuid(input.attemptId, "attemptId"); assertUuid(input.leaseToken, "leaseToken"); const code = resultCode(input.resultCode); const request = { ...input, resultCode: code };
  let attempt!: CommerceExecutionAttempt; let ticket!: CommerceExecutionTicket;
  const response = await executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.execution.runtime.preflight-failed", idempotencyKey: randomUUID(), request, responseStatus: 200,
    audit: () => ({ action: "COMMERCE_EXECUTION_ATTEMPT_COMPLETED", resourceType: "COMMERCE_EXECUTION_ATTEMPT", resourceId: attempt.id, summary: { ticketId: attempt.ticketId, dispatchId: attempt.dispatchId, status: attempt.status, aggregateVersion: attempt.rowVersion, resultCode: attempt.resultCode } }),
    revision: () => [{ entityType: "COMMERCE_EXECUTION_ATTEMPT", entityId: attempt.id, entityVersion: attempt.rowVersion, payloadHash: attemptPayloadHash(attempt), changeSummary: { operation: "PREFLIGHT_FAILED", status: attempt.status } }, { entityType: "COMMERCE_EXECUTION_TICKET", entityId: ticket.id, entityVersion: ticket.rowVersion, payloadHash: ticketPayloadHash(ticket), changeSummary: { status: ticket.status } }], event: () => attemptEvent(attempt, "commerce.execution.attempt.completed.v1"),
    execute: async (tx) => {
      const current = await lockAttempt(tx, tenant.organizationId, input.attemptId); if (current === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Attempt"); if (current.status !== "CLAIMED" || current.leaseToken !== input.leaseToken) throw new ExecutionRuntimeConflictError("EXECUTION_LEASE_LOST", "Execution Attempt lease is no longer owned by this execution."); const currentTicket = await lockTicket(tx, tenant.organizationId, current.ticketId); if (currentTicket === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Ticket"); const now = await databaseNow(tx);
      const next = { ...current, status: "FAILED" as const, rowVersion: current.rowVersion + 1, requestBodyHash: input.requestBodyHash ?? null, requestBytes: input.requestBytes ?? null, resolvedAddress: input.resolvedAddress ?? null, resolvedAddressFamily: input.resolvedAddressFamily ?? null, resultCode: code, completedAt: now } as CommerceExecutionAttempt; const contentHash = canonicalJsonHash(attemptContent(next)); attempt = await tx.commerceExecutionAttempt.update({ where: { id: current.id }, data: { status: "FAILED", requestBodyHash: next.requestBodyHash, requestBytes: next.requestBytes, resolvedAddress: next.resolvedAddress, resolvedAddressFamily: next.resolvedAddressFamily, resultCode: code, completedAt: now, contentHash, rowVersion: { increment: 1 } } });
      const nextTicket = { ...currentTicket, status: "FAILED" as const, rowVersion: currentTicket.rowVersion + 1 } as CommerceExecutionTicket; const ticketHash = canonicalJsonHash(ticketContent(nextTicket)); ticket = await tx.commerceExecutionTicket.update({ where: { id: currentTicket.id }, data: { status: "FAILED", ticketHash, rowVersion: { increment: 1 } } }); return commandResult(attempt, ticket.rowVersion, "COMPLETED");
    }
  }).catch((error) => { throw mapExecutionRuntimeDatabaseError(error); });
  return getCommerceExecutionAttempt(prisma, tenant, response.attemptId);
}

export async function markCommerceExecutionInFlight(prisma: PrismaClient, tenant: TenantContext, input: MarkExecutionInFlightInput): Promise<CommerceExecutionAttempt> {
  assertUuid(input.attemptId, "attemptId"); assertUuid(input.leaseToken, "leaseToken"); const duration = leaseDuration(input.leaseDurationMs); const request = { ...input, leaseDurationMs: duration }; let attempt!: CommerceExecutionAttempt;
  const response = await executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.execution.runtime.in-flight", idempotencyKey: randomUUID(), request, responseStatus: 200,
    audit: () => ({ action: "COMMERCE_EXECUTION_ATTEMPT_IN_FLIGHT", resourceType: "COMMERCE_EXECUTION_ATTEMPT", resourceId: attempt.id, summary: { ticketId: attempt.ticketId, dispatchId: attempt.dispatchId, status: attempt.status, aggregateVersion: attempt.rowVersion } }), revision: () => ({ entityType: "COMMERCE_EXECUTION_ATTEMPT", entityId: attempt.id, entityVersion: attempt.rowVersion, payloadHash: attemptPayloadHash(attempt), changeSummary: { operation: "IN_FLIGHT", status: attempt.status } }), event: () => attemptEvent(attempt, "commerce.execution.attempt.in-flight.v1"),
    execute: async (tx) => {
      const current = await lockAttempt(tx, tenant.organizationId, input.attemptId); if (current === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Attempt"); if (current.status !== "CLAIMED" || current.leaseToken !== input.leaseToken) throw new ExecutionRuntimeConflictError("EXECUTION_LEASE_LOST", "Execution Attempt lease is no longer owned by this execution."); const profile = await lockProfile(tx, tenant.organizationId, current.executionProfileId); if (profile === null || profile.status !== "ACTIVE" || profile.rowVersion !== current.executionProfileVersion || profile.contentHash !== current.executionProfileContentHash) throw new ExecutionRuntimeConflictError("PROFILE_NO_LONGER_ACTIVE", "The frozen Execution Profile is no longer ACTIVE."); const now = await databaseNow(tx); const next = { ...current, status: "IN_FLIGHT" as const, rowVersion: current.rowVersion + 1, requestBodyHash: input.requestBodyHash, requestBytes: input.requestBytes, resolvedAddress: input.resolvedAddress, resolvedAddressFamily: input.resolvedAddressFamily, networkStartedAt: now, leaseUntil: new Date(now.getTime() + duration) } as CommerceExecutionAttempt; const contentHash = canonicalJsonHash(attemptContent(next)); attempt = await tx.commerceExecutionAttempt.update({ where: { id: current.id }, data: { status: "IN_FLIGHT", requestBodyHash: input.requestBodyHash, requestBytes: input.requestBytes, resolvedAddress: input.resolvedAddress, resolvedAddressFamily: input.resolvedAddressFamily, networkStartedAt: now, leaseUntil: next.leaseUntil, contentHash, rowVersion: { increment: 1 } } }); return commandResult(attempt, 2, "IN_FLIGHT");
    }
  }).catch((error) => { throw mapExecutionRuntimeDatabaseError(error); }); return getCommerceExecutionAttempt(prisma, tenant, response.attemptId);
}

export async function completeCommerceExecutionAttempt(prisma: PrismaClient, tenant: TenantContext, input: CompleteExecutionAttemptInput): Promise<CommerceExecutionAttempt> {
  assertUuid(input.attemptId, "attemptId"); assertUuid(input.leaseToken, "leaseToken"); const code = resultCode(input.resultCode); if (!["SUCCEEDED", "FAILED", "UNKNOWN"].includes(input.status)) throw new ExecutionRuntimeValidationError("status must be terminal."); const request = { ...input, resultCode: code }; let attempt!: CommerceExecutionAttempt; let ticket!: CommerceExecutionTicket;
  const response = await executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.execution.runtime.complete", idempotencyKey: randomUUID(), request, responseStatus: 200,
    audit: () => ({ action: "COMMERCE_EXECUTION_ATTEMPT_COMPLETED", resourceType: "COMMERCE_EXECUTION_ATTEMPT", resourceId: attempt.id, summary: { ticketId: attempt.ticketId, dispatchId: attempt.dispatchId, status: attempt.status, aggregateVersion: attempt.rowVersion, resultCode: attempt.resultCode, responseStatusCode: attempt.responseStatusCode } }), revision: () => [{ entityType: "COMMERCE_EXECUTION_ATTEMPT", entityId: attempt.id, entityVersion: attempt.rowVersion, payloadHash: attemptPayloadHash(attempt), changeSummary: { operation: "COMPLETE", status: attempt.status, resultCode: attempt.resultCode } }, { entityType: "COMMERCE_EXECUTION_TICKET", entityId: ticket.id, entityVersion: ticket.rowVersion, payloadHash: ticketPayloadHash(ticket), changeSummary: { status: ticket.status } }], event: () => attemptEvent(attempt, "commerce.execution.attempt.completed.v1"),
    execute: async (tx) => {
      const current = await lockAttempt(tx, tenant.organizationId, input.attemptId); if (current === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Attempt"); if (current.status !== "IN_FLIGHT" || current.leaseToken !== input.leaseToken) throw new ExecutionRuntimeConflictError("EXECUTION_LEASE_LOST", "Execution Attempt lease is no longer owned by this execution."); const currentTicket = await lockTicket(tx, tenant.organizationId, current.ticketId); if (currentTicket === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Ticket"); const now = await databaseNow(tx);
      const next = { ...current, status: input.status, rowVersion: current.rowVersion + 1, responseStatusCode: input.responseStatusCode ?? null, responseBodyHash: input.responseBodyHash ?? null, responseBytes: input.responseBytes ?? null, externalReference: input.externalReference ?? null, resultCode: code, completedAt: now } as CommerceExecutionAttempt; const contentHash = canonicalJsonHash(attemptContent(next)); attempt = await tx.commerceExecutionAttempt.update({ where: { id: current.id }, data: { status: input.status, responseStatusCode: next.responseStatusCode, responseBodyHash: next.responseBodyHash, responseBytes: next.responseBytes, externalReference: next.externalReference, resultCode: code, completedAt: now, contentHash, rowVersion: { increment: 1 } } });
      const nextTicket = { ...currentTicket, status: input.status, rowVersion: currentTicket.rowVersion + 1 } as CommerceExecutionTicket; const ticketHash = canonicalJsonHash(ticketContent(nextTicket)); ticket = await tx.commerceExecutionTicket.update({ where: { id: currentTicket.id }, data: { status: input.status, ticketHash, rowVersion: { increment: 1 } } }); return commandResult(attempt, ticket.rowVersion, "COMPLETED");
    }
  }).catch((error) => { throw mapExecutionRuntimeDatabaseError(error); }); return getCommerceExecutionAttempt(prisma, tenant, response.attemptId);
}

export async function getCommerceExecutionAttempt(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<CommerceExecutionAttempt> { assertUuid(id, "attemptId"); return withTenantTransaction(prisma, tenant, async (tx) => { const attempt = await tx.commerceExecutionAttempt.findFirst({ where: { organizationId: tenant.organizationId, id } }); if (attempt === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Attempt"); return attempt; }); }
export async function getCommerceExecutionAttemptForTicket(prisma: PrismaClient, tenant: TenantContext, ticketId: string): Promise<CommerceExecutionAttempt> { assertUuid(ticketId, "ticketId"); return withTenantTransaction(prisma, tenant, async (tx) => { const ticket = await tx.commerceExecutionTicket.findFirst({ where: { organizationId: tenant.organizationId, id: ticketId }, select: { id: true } }); if (ticket === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Ticket"); const attempt = await tx.commerceExecutionAttempt.findFirst({ where: { organizationId: tenant.organizationId, ticketId } }); if (attempt === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Attempt"); return attempt; }); }
export async function loadCommerceExecutionContext(prisma: PrismaClient, tenant: TenantContext, attemptId: string): Promise<ExecutionContext> { assertUuid(attemptId, "attemptId"); return withTenantTransaction(prisma, tenant, async (tx) => { const attempt = await tx.commerceExecutionAttempt.findFirst({ where: { organizationId: tenant.organizationId, id: attemptId } }); if (attempt === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Attempt"); const ticket = await tx.commerceExecutionTicket.findFirst({ where: { organizationId: tenant.organizationId, id: attempt.ticketId } }); const dispatch = await tx.commerceAdapterDispatch.findFirst({ where: { organizationId: tenant.organizationId, id: attempt.dispatchId } }); const profile = await tx.commerceExecutionProfile.findFirst({ where: { organizationId: tenant.organizationId, id: attempt.executionProfileId } }); if (ticket === null || dispatch === null || profile === null) throw new ExecutionRuntimeConflictError("EXECUTION_CONTEXT_INVALID", "Frozen execution context is incomplete."); const lines = await tx.commerceAdapterDispatchLine.findMany({ where: { organizationId: tenant.organizationId, dispatchId: dispatch.id, status: "ACTIVE" }, orderBy: [{ lineNo: "asc" }, { id: "asc" }] }); return { attempt, ticket, dispatch, lines, profile }; }); }

export async function loadCommerceExecutionRetryPreclaimContext(prisma: PrismaClient, tenant: TenantContext, ticketId: string): Promise<SuccessorRetryExecutionContext | null> {
  assertUuid(ticketId, "ticketId");
  return withTenantTransaction(prisma, tenant, async (tx) => {
    const ticket = await tx.commerceExecutionTicket.findFirst({ where: { organizationId: tenant.organizationId, id: ticketId } });
    if (ticket === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Ticket");
    const existing = await tx.commerceExecutionAttempt.findFirst({ where: { organizationId: tenant.organizationId, ticketId } });
    if (existing !== null) return null;
    const lineage = await tx.commerceExecutionTicketLineage.findFirst({ where: { organizationId: tenant.organizationId, ticketId } });
    if (lineage === null || lineage.kind !== "SUCCESSOR" || lineage.releaseState !== "RELEASED") return null;
    const dispatch = await tx.commerceAdapterDispatch.findFirst({ where: { organizationId: tenant.organizationId, id: ticket.dispatchId } });
    if (dispatch === null) throw new ExecutionRuntimeConflictError("RETRY_EXECUTION_SOURCE_INVALID", "The Successor's frozen Dispatch is unavailable.");
    const source = await successorRetrySource(tx, tenant.organizationId, ticket, lineage, dispatch, true);
    await successorActiveProfile(tx, tenant.organizationId, dispatch, source.predecessorAttempt);
    return source;
  });
}

export async function loadCommerceExecutionRetryPostclaimContext(prisma: PrismaClient, tenant: TenantContext, attemptId: string): Promise<SuccessorRetryExecutionContext | null> {
  assertUuid(attemptId, "attemptId");
  return withTenantTransaction(prisma, tenant, async (tx) => {
    const attempt = await tx.commerceExecutionAttempt.findFirst({ where: { organizationId: tenant.organizationId, id: attemptId } });
    if (attempt === null) throw new ExecutionRuntimeNotFoundError("Commerce Execution Attempt");
    const successorTicket = await tx.commerceExecutionTicket.findFirst({ where: { organizationId: tenant.organizationId, id: attempt.ticketId } });
    const lineage = successorTicket === null ? null : await tx.commerceExecutionTicketLineage.findFirst({ where: { organizationId: tenant.organizationId, ticketId: successorTicket.id } });
    if (successorTicket === null || lineage === null) throw new ExecutionRuntimeConflictError("EXECUTION_CONTEXT_INVALID", "Frozen execution context is incomplete.");
    if (lineage.kind !== "SUCCESSOR") return null;
    const dispatch = await tx.commerceAdapterDispatch.findFirst({ where: { organizationId: tenant.organizationId, id: attempt.dispatchId } });
    if (dispatch === null || attempt.ticketId !== successorTicket.id || attempt.dispatchId !== successorTicket.dispatchId) throw new ExecutionRuntimeConflictError("RETRY_EXECUTION_SOURCE_INVALID", "The Successor Attempt binding is inconsistent.");
    const source = await successorRetrySource(tx, tenant.organizationId, successorTicket, lineage, dispatch, false);
    if (attempt.executionProfileId !== source.predecessorAttempt.executionProfileId
      || attempt.executionProfileVersion !== source.predecessorAttempt.executionProfileVersion
      || attempt.executionProfileContentHash !== source.predecessorAttempt.executionProfileContentHash
      || attempt.requestBuilderKey !== source.predecessorAttempt.requestBuilderKey
      || attempt.responseParserKey !== source.predecessorAttempt.responseParserKey) {
      throw new ExecutionRuntimeConflictError("RETRY_EXECUTION_PROFILE_CHANGED", "The Successor Attempt does not match the predecessor's frozen Profile identity.");
    }
    return source;
  });
}

export function mapExecutionRuntimeDatabaseError(error: unknown): unknown { const message = error instanceof Error ? error.message : String(error); if (error instanceof ExecutionRuntimeValidationError || error instanceof ExecutionRuntimeNotFoundError || error instanceof ExecutionRuntimeConflictError || error instanceof OptimisticConcurrencyError) return error; if (message.includes("CW004FD3B2C_RETRY_PROFILE_CHANGED")) return new ExecutionRuntimeConflictError("RETRY_EXECUTION_PROFILE_CHANGED", "The ACTIVE Execution Profile does not match the predecessor Attempt's frozen identity."); if (message.includes("CW004FD3B2C_PREDECESSOR_EXECUTION_INCOMPLETE")) return new ExecutionRuntimeConflictError("RETRY_PREDECESSOR_EXECUTION_INCOMPLETE", "The predecessor Attempt never established a complete network-ambiguous request baseline."); if (message.includes("CW004FD3B2C_RETRY_SOURCE_INVALID")) return new ExecutionRuntimeConflictError("RETRY_EXECUTION_SOURCE_INVALID", "The governed Successor retry source graph is inconsistent."); if (message.includes("VERSION_CONFLICT")) return new OptimisticConcurrencyError(); if (message.includes("PROFILE_NOT_ACTIVE")) return new ExecutionRuntimeConflictError("EXECUTION_PROFILE_NOT_ACTIVE", "Exactly one ACTIVE Execution Profile is required."); if (message.includes("STATE_CONFLICT") || message.includes("SYNC") || message.includes("ATTEMPT_REQUIRED") || message.includes("SOURCE_INVALID") || message.includes("IMMUTABLE")) return new ExecutionRuntimeConflictError("EXECUTION_STATE_CONFLICT", "The governed Execution Attempt state is inconsistent."); if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return new ExecutionRuntimeConflictError("EXECUTION_ATTEMPT_EXISTS", "This Execution Ticket already owns its permanent Attempt."); return error; }
