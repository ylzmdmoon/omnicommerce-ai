import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type CommerceExecutionAttempt,
  type CommerceExecutionReconciliationCase,
  type CommerceExecutionReconciliationEvidence,
  type CommerceExecutionTicket,
  type PrismaClient
} from "@prisma/client";

import { executeIdempotentKernelCommand } from "./platform-command.js";
import { canonicalJsonHash, OptimisticConcurrencyError } from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SOURCE_REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/u;
const CONTROL_PATTERN = /[\p{Cc}]/u;
const EVENT_SOURCE = "/omnicommerce/commerce-execution-reconciliation";

export type ReconciliationCaseStatus = "OPEN" | "RESOLVED_SUCCEEDED" | "RESOLVED_FAILED";
export type ReconciliationEvidenceSourceType = "PARTNER_PORTAL" | "PARTNER_SUPPORT" | "INTERNAL_SYSTEM" | "OPERATOR_OBSERVATION";
export type ReconciliationObservedOutcome = "SUCCEEDED" | "FAILED" | "NOT_FOUND" | "INDETERMINATE";
export type ReconciliationOutcome = "SUCCEEDED" | "FAILED";

export interface OpenCommerceExecutionReconciliationCaseInput { ticketId: string; expectedVersion: number }
export interface RecordCommerceExecutionReconciliationEvidenceInput {
  caseId: string;
  expectedVersion: number;
  sourceType: ReconciliationEvidenceSourceType;
  observedOutcome: ReconciliationObservedOutcome;
  observedAt: string;
  externalReference?: string | null;
  sourceReference: string;
  summary: string;
}
export interface ResolveCommerceExecutionReconciliationCaseInput {
  caseId: string;
  expectedVersion: number;
  outcome: ReconciliationOutcome;
  resolutionReason: string;
  resolvedExternalReference?: string | null;
}
export interface ReconciliationCommandResult extends Prisma.InputJsonObject {
  caseId: string;
  ticketId: string;
  attemptId: string;
  evidenceId: string | null;
  status: ReconciliationCaseStatus;
  aggregateVersion: number;
  ticketStatus: string;
  ticketVersion: number;
  evidenceSetHash: string;
  contentHash: string;
}
export interface ReconciliationEvidencePage {
  caseVersion: number;
  evidenceSetHash: string;
  items: CommerceExecutionReconciliationEvidence[];
}

export class ReconciliationValidationError extends Error { constructor(message: string) { super(message); this.name = "ReconciliationValidationError"; } }
export class ReconciliationNotFoundError extends Error { constructor(resource: string) { super(`${resource} was not found in the active organization.`); this.name = "ReconciliationNotFoundError"; } }
export class ReconciliationConflictError extends Error { constructor(readonly code: string, message: string) { super(message); this.name = "ReconciliationConflictError"; } }

function assertUuid(value: string, field: string): void { if (!UUID_PATTERN.test(value)) throw new ReconciliationValidationError(`${field} must be a UUID.`); }
function assertVersion(value: number): void { if (!Number.isSafeInteger(value) || value < 1) throw new ReconciliationValidationError("expectedVersion must be a positive safe integer."); }
function assertIdempotencyKey(value: string): void { if (value.length < 1 || value.length > 128 || !/^[\x21-\x7e]+$/u.test(value)) throw new ReconciliationValidationError("Idempotency-Key must contain 1-128 safe characters."); }
function normalizedText(value: string, field: string, maximum: number): string { const normalized = value.normalize("NFKC").trim(); if (normalized.length < 1 || normalized.length > maximum || CONTROL_PATTERN.test(normalized)) throw new ReconciliationValidationError(`${field} must contain 1-${maximum} normalized characters without control characters.`); return normalized; }
function externalReference(value: string | null | undefined, field: string): string | null { return value === null || value === undefined ? null : normalizedText(value, field, 200); }
function sourceReference(value: string): string { if (!SOURCE_REFERENCE_PATTERN.test(value) || /[?&=]/u.test(value) || CONTROL_PATTERN.test(value)) throw new ReconciliationValidationError("sourceReference must contain 1-256 safe opaque ASCII reference characters and no query-string delimiters."); return value; }
function observedAt(value: string): Date { const parsed = new Date(value); if (!/^\d{4}-\d{2}-\d{2}T/u.test(value) || Number.isNaN(parsed.getTime())) throw new ReconciliationValidationError("observedAt must be a valid ISO-8601 timestamp."); return parsed; }
function iso(value: Date | null): string | null { return value?.toISOString() ?? null; }

function caseContent(value: Pick<CommerceExecutionReconciliationCase, "ticketId" | "attemptId" | "status" | "evidenceCount" | "evidenceSetHash" | "resolutionCode" | "resolutionReason" | "resolvedExternalReference" | "openedAt" | "resolvedAt">): object {
  return { ticketId: value.ticketId, attemptId: value.attemptId, status: value.status, evidenceCount: value.evidenceCount, evidenceSetHash: value.evidenceSetHash, resolutionCode: value.resolutionCode, resolutionReason: value.resolutionReason, resolvedExternalReference: value.resolvedExternalReference, openedAt: iso(value.openedAt), resolvedAt: iso(value.resolvedAt) };
}
function casePayloadHash(value: CommerceExecutionReconciliationCase): string { return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, contentHash: value.contentHash, ...caseContent(value) }); }
function evidenceContent(value: Pick<CommerceExecutionReconciliationEvidence, "caseId" | "sourceType" | "observedOutcome" | "observedAt" | "externalReference" | "sourceReference" | "summary">): object {
  return { caseId: value.caseId, sourceType: value.sourceType, observedOutcome: value.observedOutcome, observedAt: iso(value.observedAt), externalReference: value.externalReference, sourceReference: value.sourceReference, summary: value.summary };
}
function evidencePayloadHash(value: CommerceExecutionReconciliationEvidence): string { return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, contentHash: value.contentHash, ...evidenceContent(value) }); }
export function canonicalCommerceExecutionReconciliationEvidenceSetHash(values: Array<Pick<CommerceExecutionReconciliationEvidence, "id" | "contentHash">>): string { return canonicalJsonHash([...values].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0).map(({ id, contentHash }) => ({ id, contentHash }))); }
function ticketContent(value: Pick<CommerceExecutionTicket, "dispatchId" | "ticketKey" | "status" | "dispatchVersion" | "dispatchContentHash" | "dispatchManifestHash" | "queuedAt" | "cancelledAt" | "cancellationReason">): object { return { dispatchId: value.dispatchId, ticketKey: value.ticketKey, status: value.status, dispatchVersion: value.dispatchVersion, dispatchContentHash: value.dispatchContentHash, dispatchManifestHash: value.dispatchManifestHash, queuedAt: iso(value.queuedAt), cancelledAt: iso(value.cancelledAt), cancellationReason: value.cancellationReason }; }
function ticketPayloadHash(value: CommerceExecutionTicket): string { return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, ticketHash: value.ticketHash, ...ticketContent(value) }); }

async function databaseNow(tx: Prisma.TransactionClient): Promise<Date> { const rows = await tx.$queryRaw<Array<{ now: Date }>>`SELECT transaction_timestamp() AS now`; const now = rows[0]?.now; if (now === undefined) throw new Error("Database time was unavailable."); return now; }
async function lockTicket(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionTicket | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_ticket WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`; return rows.length === 1 ? tx.commerceExecutionTicket.findFirst({ where: { organizationId, id } }) : null; }
async function lockAttempt(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionAttempt | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_attempt WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`; return rows.length === 1 ? tx.commerceExecutionAttempt.findFirst({ where: { organizationId, id } }) : null; }
async function lockCase(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionReconciliationCase | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_reconciliation_case WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`; return rows.length === 1 ? tx.commerceExecutionReconciliationCase.findFirst({ where: { organizationId, id } }) : null; }

function caseEvent(value: CommerceExecutionReconciliationCase, type: string): { source: string; type: string; subject: string; aggregateType: string; aggregateId: string; aggregateVersion: number; classification: string; payload: Prisma.InputJsonObject } {
  return { source: EVENT_SOURCE, type, subject: `commerce-execution-reconciliation-case/${value.id}`, aggregateType: "COMMERCE_EXECUTION_RECONCILIATION_CASE", aggregateId: value.id, aggregateVersion: value.rowVersion, classification: "RESTRICTED", payload: { caseId: value.id, ticketId: value.ticketId, attemptId: value.attemptId, status: value.status, aggregateVersion: value.rowVersion, contentHash: value.contentHash, resolutionCode: value.resolutionCode } };
}
function commandResult(value: CommerceExecutionReconciliationCase, ticket: CommerceExecutionTicket, evidenceId: string | null): ReconciliationCommandResult { return { caseId: value.id, ticketId: value.ticketId, attemptId: value.attemptId, evidenceId, status: value.status, aggregateVersion: value.rowVersion, ticketStatus: ticket.status, ticketVersion: ticket.rowVersion, evidenceSetHash: value.evidenceSetHash, contentHash: value.contentHash }; }

export async function openCommerceExecutionReconciliationCase(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: OpenCommerceExecutionReconciliationCaseInput): Promise<ReconciliationCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.ticketId, "ticketId"); assertVersion(input.expectedVersion); const request = { ...input }; let opened!: CommerceExecutionReconciliationCase; let ticket!: CommerceExecutionTicket;
  return executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.execution.reconciliation.open", idempotencyKey, request, responseStatus: 201,
    audit: () => ({ action: "COMMERCE_EXECUTION_RECONCILIATION_OPENED", resourceType: "COMMERCE_EXECUTION_RECONCILIATION_CASE", resourceId: opened.id, summary: { caseId: opened.id, ticketId: opened.ticketId, attemptId: opened.attemptId, status: opened.status, aggregateVersion: opened.rowVersion, contentHash: opened.contentHash } }),
    revision: () => ({ entityType: "COMMERCE_EXECUTION_RECONCILIATION_CASE", entityId: opened.id, entityVersion: opened.rowVersion, payloadHash: casePayloadHash(opened), changeSummary: { status: opened.status } }),
    event: () => caseEvent(opened, "commerce.execution.reconciliation.opened.v1"),
    execute: async (tx) => {
      const currentTicket = await lockTicket(tx, tenant.organizationId, input.ticketId); if (currentTicket === null) throw new ReconciliationNotFoundError("Commerce Execution Ticket"); if (currentTicket.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError(); if (currentTicket.status !== "UNKNOWN") throw new ReconciliationConflictError("RECONCILIATION_TICKET_NOT_UNKNOWN", "Only an UNKNOWN Execution Ticket can open a Reconciliation Case.");
      const existing = await tx.commerceExecutionReconciliationCase.findFirst({ where: { organizationId: tenant.organizationId, ticketId: currentTicket.id } }); if (existing !== null) throw new ReconciliationConflictError("RECONCILIATION_CASE_EXISTS", "This Execution Ticket already owns its permanent Reconciliation Case.");
      const foundAttempt = await tx.commerceExecutionAttempt.findFirst({ where: { organizationId: tenant.organizationId, ticketId: currentTicket.id } }); if (foundAttempt === null) throw new ReconciliationConflictError("RECONCILIATION_ATTEMPT_REQUIRED", "The UNKNOWN permanent Attempt was not found."); const attempt = await lockAttempt(tx, tenant.organizationId, foundAttempt.id); if (attempt === null || attempt.status !== "UNKNOWN" || attempt.ticketId !== currentTicket.id || attempt.networkStartedAt === null) throw new ReconciliationConflictError("RECONCILIATION_ATTEMPT_NOT_UNKNOWN", "The permanent Attempt must be UNKNOWN and bound to the Ticket.");
      const now = await databaseNow(tx); const emptyEvidenceSetHash = canonicalJsonHash([]); const draft = { id: randomUUID(), organizationId: tenant.organizationId, ticketId: currentTicket.id, attemptId: attempt.id, status: "OPEN" as const, rowVersion: 1, evidenceCount: 0, evidenceSetHash: emptyEvidenceSetHash, resolutionCode: null, resolutionReason: null, resolvedExternalReference: null, openedAt: now, resolvedAt: null, contentHash: "", createdAt: now, updatedAt: now } as CommerceExecutionReconciliationCase; draft.contentHash = canonicalJsonHash(caseContent(draft));
      opened = await tx.commerceExecutionReconciliationCase.create({ data: { id: draft.id, organizationId: draft.organizationId, ticketId: draft.ticketId, attemptId: draft.attemptId, evidenceSetHash: draft.evidenceSetHash, openedAt: draft.openedAt, contentHash: draft.contentHash } }); ticket = currentTicket; return commandResult(opened, ticket, null);
    }
  }).catch((error) => { throw mapReconciliationDatabaseError(error); });
}

export async function recordCommerceExecutionReconciliationEvidence(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: RecordCommerceExecutionReconciliationEvidenceInput): Promise<ReconciliationCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.caseId, "caseId"); assertVersion(input.expectedVersion); if (!["PARTNER_PORTAL","PARTNER_SUPPORT","INTERNAL_SYSTEM","OPERATOR_OBSERVATION"].includes(input.sourceType)) throw new ReconciliationValidationError("sourceType is not supported."); if (!["SUCCEEDED","FAILED","NOT_FOUND","INDETERMINATE"].includes(input.observedOutcome)) throw new ReconciliationValidationError("observedOutcome is not supported.");
  const normalized = { caseId: input.caseId, expectedVersion: input.expectedVersion, sourceType: input.sourceType, observedOutcome: input.observedOutcome, observedAt: observedAt(input.observedAt), externalReference: externalReference(input.externalReference, "externalReference"), sourceReference: sourceReference(input.sourceReference), summary: normalizedText(input.summary, "summary", 1000) }; const request = { ...normalized, observedAt: normalized.observedAt.toISOString() }; let evidence!: CommerceExecutionReconciliationEvidence; let reconciliation!: CommerceExecutionReconciliationCase; let ticket!: CommerceExecutionTicket;
  return executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.execution.reconciliation.evidence.record", idempotencyKey, request, responseStatus: 201,
    audit: () => ({ action: "COMMERCE_EXECUTION_RECONCILIATION_EVIDENCE_RECORDED", resourceType: "COMMERCE_EXECUTION_RECONCILIATION_EVIDENCE", resourceId: evidence.id, summary: { caseId: reconciliation.id, ticketId: reconciliation.ticketId, attemptId: reconciliation.attemptId, evidenceId: evidence.id, status: reconciliation.status, observedOutcome: evidence.observedOutcome, aggregateVersion: reconciliation.rowVersion, contentHash: evidence.contentHash } }),
    revision: () => [{ entityType: "COMMERCE_EXECUTION_RECONCILIATION_EVIDENCE", entityId: evidence.id, entityVersion: 1, payloadHash: evidencePayloadHash(evidence), changeSummary: { observedOutcome: evidence.observedOutcome } }, { entityType: "COMMERCE_EXECUTION_RECONCILIATION_CASE", entityId: reconciliation.id, entityVersion: reconciliation.rowVersion, payloadHash: casePayloadHash(reconciliation), changeSummary: { status: reconciliation.status } }],
    event: () => ({ source: EVENT_SOURCE, type: "commerce.execution.reconciliation.evidence-recorded.v1", subject: `commerce-execution-reconciliation-case/${reconciliation.id}`, aggregateType: "COMMERCE_EXECUTION_RECONCILIATION_CASE", aggregateId: reconciliation.id, aggregateVersion: reconciliation.rowVersion, classification: "RESTRICTED", payload: { caseId: reconciliation.id, ticketId: reconciliation.ticketId, attemptId: reconciliation.attemptId, evidenceId: evidence.id, status: reconciliation.status, observedOutcome: evidence.observedOutcome, aggregateVersion: reconciliation.rowVersion, contentHash: evidence.contentHash } }),
    execute: async (tx) => {
      const current = await lockCase(tx, tenant.organizationId, normalized.caseId); if (current === null) throw new ReconciliationNotFoundError("Commerce Execution Reconciliation Case"); if (current.rowVersion !== normalized.expectedVersion) throw new OptimisticConcurrencyError(); if (current.status !== "OPEN") throw new ReconciliationConflictError("RECONCILIATION_CASE_TERMINAL", "A resolved Reconciliation Case cannot accept more Evidence.");
      const attempt = await tx.commerceExecutionAttempt.findFirst({ where: { organizationId: tenant.organizationId, id: current.attemptId } }); if (attempt?.networkStartedAt === null || attempt?.networkStartedAt === undefined || normalized.observedAt < attempt.networkStartedAt) throw new ReconciliationValidationError("observedAt must be at or after the Attempt networkStartedAt timestamp.");
      const draft = { id: randomUUID(), organizationId: tenant.organizationId, caseId: current.id, sourceType: normalized.sourceType, observedOutcome: normalized.observedOutcome, observedAt: normalized.observedAt, externalReference: normalized.externalReference, sourceReference: normalized.sourceReference, summary: normalized.summary, rowVersion: 1, contentHash: "", createdAt: await databaseNow(tx) } as CommerceExecutionReconciliationEvidence; draft.contentHash = canonicalJsonHash(evidenceContent(draft)); evidence = await tx.commerceExecutionReconciliationEvidence.create({ data: { id: draft.id, organizationId: draft.organizationId, caseId: draft.caseId, sourceType: draft.sourceType, observedOutcome: draft.observedOutcome, observedAt: draft.observedAt, externalReference: draft.externalReference, sourceReference: draft.sourceReference, summary: draft.summary, contentHash: draft.contentHash } });
      const evidenceRows = await tx.commerceExecutionReconciliationEvidence.findMany({ where: { organizationId: tenant.organizationId, caseId: current.id }, select: { id: true, contentHash: true }, orderBy: { id: "asc" } }); const next = { ...current, rowVersion: current.rowVersion + 1, evidenceCount: evidenceRows.length, evidenceSetHash: canonicalCommerceExecutionReconciliationEvidenceSetHash(evidenceRows) } as CommerceExecutionReconciliationCase; next.contentHash = canonicalJsonHash(caseContent(next)); reconciliation = await tx.commerceExecutionReconciliationCase.update({ where: { id: current.id }, data: { evidenceCount: next.evidenceCount, evidenceSetHash: next.evidenceSetHash, contentHash: next.contentHash, rowVersion: { increment: 1 } } }); ticket = await tx.commerceExecutionTicket.findFirstOrThrow({ where: { organizationId: tenant.organizationId, id: current.ticketId } }); return commandResult(reconciliation, ticket, evidence.id);
    }
  }).catch((error) => { throw mapReconciliationDatabaseError(error); });
}

export async function resolveCommerceExecutionReconciliationCase(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: ResolveCommerceExecutionReconciliationCaseInput): Promise<ReconciliationCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.caseId, "caseId"); assertVersion(input.expectedVersion); if (!["SUCCEEDED","FAILED"].includes(input.outcome)) throw new ReconciliationValidationError("outcome must be SUCCEEDED or FAILED."); const normalized = { caseId: input.caseId, expectedVersion: input.expectedVersion, outcome: input.outcome, resolutionReason: normalizedText(input.resolutionReason, "resolutionReason", 2000), resolvedExternalReference: externalReference(input.resolvedExternalReference, "resolvedExternalReference") }; const request = { ...normalized }; let reconciliation!: CommerceExecutionReconciliationCase; let ticket!: CommerceExecutionTicket;
  return executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.execution.reconciliation.resolve", idempotencyKey, request, responseStatus: 200,
    audit: () => ({ action: "COMMERCE_EXECUTION_RECONCILIATION_RESOLVED", resourceType: "COMMERCE_EXECUTION_RECONCILIATION_CASE", resourceId: reconciliation.id, summary: { caseId: reconciliation.id, ticketId: reconciliation.ticketId, attemptId: reconciliation.attemptId, status: reconciliation.status, aggregateVersion: reconciliation.rowVersion, contentHash: reconciliation.contentHash, resolutionCode: reconciliation.resolutionCode } }),
    revision: () => [{ entityType: "COMMERCE_EXECUTION_RECONCILIATION_CASE", entityId: reconciliation.id, entityVersion: reconciliation.rowVersion, payloadHash: casePayloadHash(reconciliation), changeSummary: { status: reconciliation.status, resolutionCode: reconciliation.resolutionCode } }, { entityType: "COMMERCE_EXECUTION_TICKET", entityId: ticket.id, entityVersion: ticket.rowVersion, payloadHash: ticketPayloadHash(ticket), changeSummary: { status: ticket.status } }],
    event: () => caseEvent(reconciliation, "commerce.execution.reconciliation.resolved.v1"),
    execute: async (tx) => {
      const current = await lockCase(tx, tenant.organizationId, normalized.caseId); if (current === null) throw new ReconciliationNotFoundError("Commerce Execution Reconciliation Case"); if (current.rowVersion !== normalized.expectedVersion) throw new OptimisticConcurrencyError(); if (current.status !== "OPEN") throw new ReconciliationConflictError("RECONCILIATION_CASE_TERMINAL", "The Reconciliation Case is already permanently resolved.");
      const currentTicket = await lockTicket(tx, tenant.organizationId, current.ticketId); if (currentTicket === null) throw new ReconciliationNotFoundError("Commerce Execution Ticket"); const currentAttempt = await lockAttempt(tx, tenant.organizationId, current.attemptId); if (currentAttempt === null) throw new ReconciliationNotFoundError("Commerce Execution Attempt"); if (currentTicket.status !== "UNKNOWN" || currentAttempt.status !== "UNKNOWN" || currentAttempt.ticketId !== currentTicket.id || current.ticketId !== currentTicket.id || current.attemptId !== currentAttempt.id) throw new ReconciliationConflictError("RECONCILIATION_STATE_CONFLICT", "Case, Ticket, and permanent UNKNOWN Attempt are inconsistent.");
      const evidenceRows = await tx.commerceExecutionReconciliationEvidence.findMany({ where: { organizationId: tenant.organizationId, caseId: current.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }); if (!evidenceRows.some(({ observedOutcome }) => observedOutcome === normalized.outcome)) throw new ReconciliationConflictError("RECONCILIATION_EVIDENCE_INSUFFICIENT", `${normalized.outcome} resolution requires matching structured Evidence.`); if (normalized.resolvedExternalReference !== null && !evidenceRows.some(({ externalReference: candidate }) => candidate === normalized.resolvedExternalReference)) throw new ReconciliationConflictError("RECONCILIATION_EXTERNAL_REFERENCE_MISMATCH", "resolvedExternalReference must exactly match recorded Evidence."); if (currentAttempt.networkStartedAt === null || evidenceRows.some(({ observedAt: value }) => value < currentAttempt.networkStartedAt!)) throw new ReconciliationConflictError("RECONCILIATION_EVIDENCE_TIME_INVALID", "All Evidence must be observed at or after networkStartedAt.");
      const now = await databaseNow(tx); const caseStatus = normalized.outcome === "SUCCEEDED" ? "RESOLVED_SUCCEEDED" : "RESOLVED_FAILED"; const resolutionCode = normalized.outcome === "SUCCEEDED" ? "CONFIRMED_SUCCEEDED" : "CONFIRMED_FAILED"; const nextCase = { ...current, status: caseStatus, rowVersion: current.rowVersion + 1, resolutionCode, resolutionReason: normalized.resolutionReason, resolvedExternalReference: normalized.resolvedExternalReference, resolvedAt: now } as CommerceExecutionReconciliationCase; nextCase.contentHash = canonicalJsonHash(caseContent(nextCase)); reconciliation = await tx.commerceExecutionReconciliationCase.update({ where: { id: current.id }, data: { status: caseStatus, resolutionCode, resolutionReason: normalized.resolutionReason, resolvedExternalReference: normalized.resolvedExternalReference, resolvedAt: now, contentHash: nextCase.contentHash, rowVersion: { increment: 1 } } });
      const ticketStatus = normalized.outcome === "SUCCEEDED" ? "RECONCILED_SUCCEEDED" : "RECONCILED_FAILED"; const nextTicket = { ...currentTicket, status: ticketStatus, rowVersion: currentTicket.rowVersion + 1 } as CommerceExecutionTicket; nextTicket.ticketHash = canonicalJsonHash(ticketContent(nextTicket)); ticket = await tx.commerceExecutionTicket.update({ where: { id: currentTicket.id }, data: { status: ticketStatus, ticketHash: nextTicket.ticketHash, rowVersion: { increment: 1 } } }); return commandResult(reconciliation, ticket, null);
    }
  }).catch((error) => { throw mapReconciliationDatabaseError(error); });
}

export async function getCommerceExecutionReconciliationCase(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<CommerceExecutionReconciliationCase> { assertUuid(id, "caseId"); return withTenantTransaction(prisma, tenant, async (tx) => { const value = await tx.commerceExecutionReconciliationCase.findFirst({ where: { organizationId: tenant.organizationId, id } }); if (value === null) throw new ReconciliationNotFoundError("Commerce Execution Reconciliation Case"); return value; }); }
export async function getCommerceExecutionReconciliationCaseForTicket(prisma: PrismaClient, tenant: TenantContext, ticketId: string): Promise<CommerceExecutionReconciliationCase> { assertUuid(ticketId, "ticketId"); return withTenantTransaction(prisma, tenant, async (tx) => { const value = await tx.commerceExecutionReconciliationCase.findFirst({ where: { organizationId: tenant.organizationId, ticketId } }); if (value === null) throw new ReconciliationNotFoundError("Commerce Execution Reconciliation Case"); return value; }); }
export async function getCommerceExecutionReconciliationEvidence(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<CommerceExecutionReconciliationEvidence> { assertUuid(id, "evidenceId"); return withTenantTransaction(prisma, tenant, async (tx) => { const value = await tx.commerceExecutionReconciliationEvidence.findFirst({ where: { organizationId: tenant.organizationId, id } }); if (value === null) throw new ReconciliationNotFoundError("Commerce Execution Reconciliation Evidence"); return value; }); }
export async function listCommerceExecutionReconciliationEvidence(prisma: PrismaClient, tenant: TenantContext, caseId: string): Promise<ReconciliationEvidencePage> { assertUuid(caseId, "caseId"); return withTenantTransaction(prisma, tenant, async (tx) => { const reconciliation = await tx.commerceExecutionReconciliationCase.findFirst({ where: { organizationId: tenant.organizationId, id: caseId } }); if (reconciliation === null) throw new ReconciliationNotFoundError("Commerce Execution Reconciliation Case"); const items = await tx.commerceExecutionReconciliationEvidence.findMany({ where: { organizationId: tenant.organizationId, caseId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }); return { caseVersion: reconciliation.rowVersion, evidenceSetHash: reconciliation.evidenceSetHash, items }; }); }

export function mapReconciliationDatabaseError(error: unknown): unknown {
  if (error instanceof ReconciliationValidationError || error instanceof ReconciliationNotFoundError || error instanceof ReconciliationConflictError || error instanceof OptimisticConcurrencyError) return error;
  const message = error instanceof Error ? error.message : String(error); if (message.includes("VERSION_CONFLICT")) return new OptimisticConcurrencyError(); if (message.includes("OBSERVED_AT_INVALID")) return new ReconciliationValidationError("observedAt must be at or after the Attempt networkStartedAt timestamp."); if (message.includes("CASE_TERMINAL") || message.includes("CASE_NOT_OPEN")) return new ReconciliationConflictError("RECONCILIATION_CASE_TERMINAL", "The Reconciliation Case is permanently resolved."); if (message.includes("EVIDENCE_REQUIRED")) return new ReconciliationConflictError("RECONCILIATION_EVIDENCE_INSUFFICIENT", "Matching terminal Evidence is required."); if (message.includes("REFERENCE_MISMATCH")) return new ReconciliationConflictError("RECONCILIATION_EXTERNAL_REFERENCE_MISMATCH", "resolvedExternalReference must exactly match recorded Evidence."); if (message.includes("SOURCE_INVALID") || message.includes("SYNC_CONFLICT") || message.includes("STATE_CONFLICT") || message.includes("ATTEMPT_CONFLICT") || message.includes("EVIDENCE_SET_CONFLICT") || message.includes("IMMUTABLE") || message.includes("FORBIDDEN")) return new ReconciliationConflictError("RECONCILIATION_STATE_CONFLICT", "The governed reconciliation state is inconsistent."); if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return new ReconciliationConflictError("RECONCILIATION_CASE_EXISTS", "This Ticket or Attempt already owns its permanent Reconciliation Case."); return error;
}
