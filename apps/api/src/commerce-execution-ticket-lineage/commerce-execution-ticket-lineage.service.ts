import { Inject, Injectable } from "@nestjs/common";
import type { CommerceExecutionRetryAuthorizationResource, CommerceExecutionRetryAuthorizationResponse, CommerceExecutionSuccessorReleaseResponse, CommerceExecutionTicketLineageResource, CommerceExecutionTicketLineageResponse, ConsumeCommerceExecutionRetryAuthorizationRequest, ReleaseCommerceExecutionSuccessorTicketRequest, TenantContext } from "@omnicommerce/contracts";
import {
  consumeCommerceExecutionRetryAuthorization,
  getCommerceExecutionRetryAuthorization,
  getCommerceExecutionTicketLineageForTicket,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  OptimisticConcurrencyError,
  releaseCommerceExecutionSuccessorTicket,
  TicketLineageConflictError,
  TicketLineageNotFoundError,
  TicketLineageValidationError
} from "@omnicommerce/database";
import type { CommerceExecutionRetryAuthorization, CommerceExecutionTicketLineage } from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import { codedConflict, concurrencyConflict, idempotencyConflict, idempotencyInProgress, resourceNotFound, validationFailed } from "../platform/platform.problem.js";

@Injectable()
export class CommerceExecutionTicketLineageService {
  constructor(@Inject(AuthPrismaService) private readonly prisma: AuthPrismaService) {}

  async consume(tenant: TenantContext, idempotencyKey: string, authorizationId: string, expectedVersion: number, body: ConsumeCommerceExecutionRetryAuthorizationRequest): Promise<CommerceExecutionRetryAuthorizationResponse> {
    const result = await this.database(() => consumeCommerceExecutionRetryAuthorization(this.prisma, tenant, idempotencyKey, { authorizationId, expectedVersion, ...body }));
    const value = await this.database(() => getCommerceExecutionRetryAuthorization(this.prisma, tenant, result.authorizationId));
    return { data: authorizationResource(value), meta: { correlationId: tenant.correlationId } };
  }

  async forTicket(tenant: TenantContext, ticketId: string): Promise<CommerceExecutionTicketLineageResponse> {
    const value = await this.database(() => getCommerceExecutionTicketLineageForTicket(this.prisma, tenant, ticketId));
    return { data: lineageResource(value), meta: { correlationId: tenant.correlationId } };
  }

  async release(tenant: TenantContext, idempotencyKey: string, ticketId: string, expectedVersion: number, body: ReleaseCommerceExecutionSuccessorTicketRequest): Promise<CommerceExecutionSuccessorReleaseResponse> {
    const result = await this.database(() => releaseCommerceExecutionSuccessorTicket(this.prisma, tenant, idempotencyKey, { ticketId, expectedVersion, ...body }));
    return { data: result, meta: { correlationId: tenant.correlationId } };
  }

  private async database<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (error) {
      if (error instanceof TicketLineageValidationError) throw validationFailed(error.message);
      if (error instanceof TicketLineageNotFoundError) throw resourceNotFound(error.message);
      if (error instanceof TicketLineageConflictError) throw codedConflict(error.code, "Execution ticket lineage conflict", error.message);
      if (error instanceof OptimisticConcurrencyError) throw concurrencyConflict();
      if (error instanceof IdempotencyConflictError) throw idempotencyConflict();
      if (error instanceof IdempotencyInProgressError) throw idempotencyInProgress();
      throw error;
    }
  }
}

function authorizationResource(value: CommerceExecutionRetryAuthorization): CommerceExecutionRetryAuthorizationResource {
  return { id: value.id, ticketId: value.ticketId, attemptId: value.attemptId, reconciliationCaseId: value.reconciliationCaseId, status: value.status, version: value.rowVersion, evidenceCount: value.evidenceCount, evidenceSetHash: value.evidenceSetHash, safetyBasis: value.safetyBasis, submissionReason: value.submissionReason, reviewReason: value.reviewReason, revocationReason: value.revocationReason, consumptionReason: value.consumptionReason, successorTicketId: value.successorTicketId, openedAt: value.openedAt.toISOString(), submittedAt: value.submittedAt?.toISOString() ?? null, reviewedAt: value.reviewedAt?.toISOString() ?? null, revokedAt: value.revokedAt?.toISOString() ?? null, consumedAt: value.consumedAt?.toISOString() ?? null, contentHash: value.contentHash, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() };
}
function lineageResource(value: CommerceExecutionTicketLineage): CommerceExecutionTicketLineageResource {
  return { id: value.id, ticketId: value.ticketId, dispatchId: value.dispatchId, kind: value.kind, rootTicketId: value.rootTicketId, predecessorTicketId: value.predecessorTicketId, retryAuthorizationId: value.retryAuthorizationId, generation: value.generation, releaseState: value.releaseState, version: value.rowVersion, releasedAt: value.releasedAt?.toISOString() ?? null, releasedByMemberId: value.releasedByMemberId, releaseReason: value.releaseReason, contentHash: value.contentHash, createdAt: value.createdAt.toISOString() };
}
