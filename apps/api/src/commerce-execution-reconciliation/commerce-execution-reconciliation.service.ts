import { Inject, Injectable } from "@nestjs/common";
import type {
  CommerceExecutionReconciliationCaseResource,
  CommerceExecutionReconciliationCaseResponse,
  CommerceExecutionReconciliationEvidenceCommandResponse,
  CommerceExecutionReconciliationEvidenceListResponse,
  CommerceExecutionReconciliationEvidenceResource,
  RecordCommerceExecutionReconciliationEvidenceRequest,
  ResolveCommerceExecutionReconciliationCaseRequest,
  TenantContext
} from "@omnicommerce/contracts";
import {
  getCommerceExecutionReconciliationCase,
  getCommerceExecutionReconciliationCaseForTicket,
  getCommerceExecutionReconciliationEvidence,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  listCommerceExecutionReconciliationEvidence,
  openCommerceExecutionReconciliationCase,
  OptimisticConcurrencyError,
  ReconciliationConflictError,
  ReconciliationNotFoundError,
  ReconciliationValidationError,
  recordCommerceExecutionReconciliationEvidence,
  resolveCommerceExecutionReconciliationCase
} from "@omnicommerce/database";
import type { CommerceExecutionReconciliationCase, CommerceExecutionReconciliationEvidence } from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import { codedConflict, concurrencyConflict, idempotencyConflict, idempotencyInProgress, resourceNotFound, validationFailed } from "../platform/platform.problem.js";

@Injectable()
export class CommerceExecutionReconciliationService {
  constructor(@Inject(AuthPrismaService) private readonly prisma: AuthPrismaService) {}

  async open(tenant: TenantContext, idempotencyKey: string, ticketId: string, expectedVersion: number): Promise<CommerceExecutionReconciliationCaseResponse> { const result = await this.database(() => openCommerceExecutionReconciliationCase(this.prisma, tenant, idempotencyKey, { ticketId, expectedVersion })); return caseResponse(tenant, await this.database(() => getCommerceExecutionReconciliationCase(this.prisma, tenant, result.caseId))); }
  async forTicket(tenant: TenantContext, ticketId: string): Promise<CommerceExecutionReconciliationCaseResponse> { return caseResponse(tenant, await this.database(() => getCommerceExecutionReconciliationCaseForTicket(this.prisma, tenant, ticketId))); }
  async reconciliationCase(tenant: TenantContext, caseId: string): Promise<CommerceExecutionReconciliationCaseResponse> { return caseResponse(tenant, await this.database(() => getCommerceExecutionReconciliationCase(this.prisma, tenant, caseId))); }

  async recordEvidence(tenant: TenantContext, idempotencyKey: string, caseId: string, expectedVersion: number, body: RecordCommerceExecutionReconciliationEvidenceRequest): Promise<CommerceExecutionReconciliationEvidenceCommandResponse> {
    const result = await this.database(() => recordCommerceExecutionReconciliationEvidence(this.prisma, tenant, idempotencyKey, { caseId, expectedVersion, ...body })); const evidenceId = result.evidenceId; if (evidenceId === null) throw new Error("Evidence command did not return its immutable Evidence id."); const evidence = await this.database(() => getCommerceExecutionReconciliationEvidence(this.prisma, tenant, evidenceId)); return { data: evidenceResource(evidence), meta: { correlationId: tenant.correlationId, caseVersion: result.aggregateVersion, evidenceSetHash: result.evidenceSetHash } };
  }
  async evidence(tenant: TenantContext, caseId: string): Promise<CommerceExecutionReconciliationEvidenceListResponse> { const value = await this.database(() => listCommerceExecutionReconciliationEvidence(this.prisma, tenant, caseId)); return { data: value.items.map(evidenceResource), meta: { correlationId: tenant.correlationId, caseVersion: value.caseVersion, evidenceSetHash: value.evidenceSetHash } }; }
  async resolve(tenant: TenantContext, idempotencyKey: string, caseId: string, expectedVersion: number, body: ResolveCommerceExecutionReconciliationCaseRequest): Promise<CommerceExecutionReconciliationCaseResponse> { const result = await this.database(() => resolveCommerceExecutionReconciliationCase(this.prisma, tenant, idempotencyKey, { caseId, expectedVersion, ...body })); return caseResponse(tenant, await this.database(() => getCommerceExecutionReconciliationCase(this.prisma, tenant, result.caseId))); }

  private async database<T>(operation: () => Promise<T>): Promise<T> { try { return await operation(); } catch (error) { if (error instanceof ReconciliationValidationError) throw validationFailed(error.message); if (error instanceof ReconciliationNotFoundError) throw resourceNotFound(error.message); if (error instanceof ReconciliationConflictError) throw codedConflict(error.code, "Execution reconciliation conflict", error.message); if (error instanceof OptimisticConcurrencyError) throw concurrencyConflict(); if (error instanceof IdempotencyConflictError) throw idempotencyConflict(); if (error instanceof IdempotencyInProgressError) throw idempotencyInProgress(); throw error; } }
}

function caseResource(value: CommerceExecutionReconciliationCase): CommerceExecutionReconciliationCaseResource { return { id: value.id, ticketId: value.ticketId, attemptId: value.attemptId, status: value.status, version: value.rowVersion, evidenceCount: value.evidenceCount, evidenceSetHash: value.evidenceSetHash, resolutionCode: value.resolutionCode, resolutionReason: value.resolutionReason, resolvedExternalReference: value.resolvedExternalReference, openedAt: value.openedAt.toISOString(), resolvedAt: value.resolvedAt?.toISOString() ?? null, contentHash: value.contentHash, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function evidenceResource(value: CommerceExecutionReconciliationEvidence): CommerceExecutionReconciliationEvidenceResource { return { id: value.id, caseId: value.caseId, sourceType: value.sourceType, observedOutcome: value.observedOutcome, observedAt: value.observedAt.toISOString(), externalReference: value.externalReference, sourceReference: value.sourceReference, summary: value.summary, version: 1, contentHash: value.contentHash, createdAt: value.createdAt.toISOString() }; }
function caseResponse(tenant: TenantContext, value: CommerceExecutionReconciliationCase): CommerceExecutionReconciliationCaseResponse { return { data: caseResource(value), meta: { correlationId: tenant.correlationId } }; }
