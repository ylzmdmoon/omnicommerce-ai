import { Inject, Injectable } from "@nestjs/common";
import type {
  CommerceExecutionRetryAuthorizationResource,
  CommerceExecutionRetryAuthorizationResponse,
  CommerceExecutionRetryEvidenceCommandResponse,
  CommerceExecutionRetryEvidenceListResponse,
  CommerceExecutionRetryEvidenceResource,
  RecordCommerceExecutionRetryEvidenceRequest,
  ReviewCommerceExecutionRetryAuthorizationRequest,
  RevokeCommerceExecutionRetryAuthorizationRequest,
  SubmitCommerceExecutionRetryAuthorizationRequest,
  TenantContext
} from "@omnicommerce/contracts";
import {
  getCommerceExecutionRetryAuthorization,
  getCommerceExecutionRetryAuthorizationForTicket,
  getCommerceExecutionRetryEvidence,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  listCommerceExecutionRetryEvidence,
  openCommerceExecutionRetryAuthorization,
  OptimisticConcurrencyError,
  recordCommerceExecutionRetryEvidence,
  RetryAuthorizationConflictError,
  RetryAuthorizationNotFoundError,
  RetryAuthorizationValidationError,
  reviewCommerceExecutionRetryAuthorization,
  revokeCommerceExecutionRetryAuthorization,
  submitCommerceExecutionRetryAuthorization
} from "@omnicommerce/database";
import type { CommerceExecutionRetryAuthorization, CommerceExecutionRetryEvidence } from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import { codedConflict, concurrencyConflict, idempotencyConflict, idempotencyInProgress, resourceNotFound, validationFailed } from "../platform/platform.problem.js";

@Injectable()
export class CommerceExecutionRetryAuthorizationService {
  constructor(@Inject(AuthPrismaService) private readonly prisma: AuthPrismaService) {}

  async open(tenant: TenantContext, idempotencyKey: string, ticketId: string, expectedVersion: number): Promise<CommerceExecutionRetryAuthorizationResponse> { const result = await this.database(() => openCommerceExecutionRetryAuthorization(this.prisma, tenant, idempotencyKey, { ticketId, expectedVersion })); return authorizationResponse(tenant, await this.database(() => getCommerceExecutionRetryAuthorization(this.prisma, tenant, result.authorizationId))); }
  async forTicket(tenant: TenantContext, ticketId: string): Promise<CommerceExecutionRetryAuthorizationResponse> { return authorizationResponse(tenant, await this.database(() => getCommerceExecutionRetryAuthorizationForTicket(this.prisma, tenant, ticketId))); }
  async authorization(tenant: TenantContext, authorizationId: string): Promise<CommerceExecutionRetryAuthorizationResponse> { return authorizationResponse(tenant, await this.database(() => getCommerceExecutionRetryAuthorization(this.prisma, tenant, authorizationId))); }
  async recordEvidence(tenant: TenantContext, idempotencyKey: string, authorizationId: string, expectedVersion: number, body: RecordCommerceExecutionRetryEvidenceRequest): Promise<CommerceExecutionRetryEvidenceCommandResponse> { const result = await this.database(() => recordCommerceExecutionRetryEvidence(this.prisma, tenant, idempotencyKey, { authorizationId, expectedVersion, ...body })); if (result.evidenceId === null) throw new Error("Retry Evidence command did not return its immutable Evidence id."); const evidence = await this.database(() => getCommerceExecutionRetryEvidence(this.prisma, tenant, result.evidenceId!)); return { data: evidenceResource(evidence), meta: { correlationId: tenant.correlationId, authorizationVersion: result.aggregateVersion, evidenceSetHash: result.evidenceSetHash } }; }
  async evidence(tenant: TenantContext, authorizationId: string): Promise<CommerceExecutionRetryEvidenceListResponse> { const value = await this.database(() => listCommerceExecutionRetryEvidence(this.prisma, tenant, authorizationId)); return { data: value.items.map(evidenceResource), meta: { correlationId: tenant.correlationId, authorizationVersion: value.authorizationVersion, evidenceSetHash: value.evidenceSetHash } }; }
  async submit(tenant: TenantContext, idempotencyKey: string, authorizationId: string, expectedVersion: number, body: SubmitCommerceExecutionRetryAuthorizationRequest): Promise<CommerceExecutionRetryAuthorizationResponse> { const result = await this.database(() => submitCommerceExecutionRetryAuthorization(this.prisma, tenant, idempotencyKey, { authorizationId, expectedVersion, ...body })); return authorizationResponse(tenant, await this.database(() => getCommerceExecutionRetryAuthorization(this.prisma, tenant, result.authorizationId))); }
  async review(tenant: TenantContext, idempotencyKey: string, authorizationId: string, expectedVersion: number, body: ReviewCommerceExecutionRetryAuthorizationRequest): Promise<CommerceExecutionRetryAuthorizationResponse> { const result = await this.database(() => reviewCommerceExecutionRetryAuthorization(this.prisma, tenant, idempotencyKey, { authorizationId, expectedVersion, ...body })); return authorizationResponse(tenant, await this.database(() => getCommerceExecutionRetryAuthorization(this.prisma, tenant, result.authorizationId))); }
  async revoke(tenant: TenantContext, idempotencyKey: string, authorizationId: string, expectedVersion: number, body: RevokeCommerceExecutionRetryAuthorizationRequest): Promise<CommerceExecutionRetryAuthorizationResponse> { const result = await this.database(() => revokeCommerceExecutionRetryAuthorization(this.prisma, tenant, idempotencyKey, { authorizationId, expectedVersion, ...body })); return authorizationResponse(tenant, await this.database(() => getCommerceExecutionRetryAuthorization(this.prisma, tenant, result.authorizationId))); }

  private async database<T>(operation: () => Promise<T>): Promise<T> { try { return await operation(); } catch (error) { if (error instanceof RetryAuthorizationValidationError) throw validationFailed(error.message); if (error instanceof RetryAuthorizationNotFoundError) throw resourceNotFound(error.message); if (error instanceof RetryAuthorizationConflictError) throw codedConflict(error.code, "Execution retry authorization conflict", error.message); if (error instanceof OptimisticConcurrencyError) throw concurrencyConflict(); if (error instanceof IdempotencyConflictError) throw idempotencyConflict(); if (error instanceof IdempotencyInProgressError) throw idempotencyInProgress(); throw error; } }
}

function authorizationResource(value: CommerceExecutionRetryAuthorization): CommerceExecutionRetryAuthorizationResource { return { id: value.id, ticketId: value.ticketId, attemptId: value.attemptId, reconciliationCaseId: value.reconciliationCaseId, status: value.status, version: value.rowVersion, evidenceCount: value.evidenceCount, evidenceSetHash: value.evidenceSetHash, safetyBasis: value.safetyBasis, submissionReason: value.submissionReason, reviewReason: value.reviewReason, revocationReason: value.revocationReason, consumptionReason: value.consumptionReason, successorTicketId: value.successorTicketId, openedAt: value.openedAt.toISOString(), submittedAt: value.submittedAt?.toISOString() ?? null, reviewedAt: value.reviewedAt?.toISOString() ?? null, revokedAt: value.revokedAt?.toISOString() ?? null, consumedAt: value.consumedAt?.toISOString() ?? null, contentHash: value.contentHash, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function evidenceResource(value: CommerceExecutionRetryEvidence): CommerceExecutionRetryEvidenceResource { return { id: value.id, retryAuthorizationId: value.retryAuthorizationId, sourceType: value.sourceType, safetyClaim: value.safetyClaim, observedAt: value.observedAt.toISOString(), externalReference: value.externalReference, sourceReference: value.sourceReference, summary: value.summary, version: 1, contentHash: value.contentHash, createdAt: value.createdAt.toISOString() }; }
function authorizationResponse(tenant: TenantContext, value: CommerceExecutionRetryAuthorization): CommerceExecutionRetryAuthorizationResponse { return { data: authorizationResource(value), meta: { correlationId: tenant.correlationId } }; }
