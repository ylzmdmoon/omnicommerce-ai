import { Inject, Injectable } from "@nestjs/common";
import type {
  ActivateOpportunityHypothesisRequest,
  AddOpportunitySupportLinkRequest,
  ConcludeOpportunityHypothesisRequest,
  CreateAIOpportunityCandidateRequest,
  CreateHumanOpportunityCandidateRequest,
  CreateOpportunityAssessmentRequest,
  OpportunityAssessmentListResponse,
  OpportunityAssessmentResource,
  OpportunityCandidateListResponse,
  OpportunityCandidateResource,
  OpportunityCandidateResponse,
  OpportunityCommandResponse,
  OpportunityHypothesisListResponse,
  OpportunityHypothesisDetailResource,
  OpportunityHypothesisResource,
  OpportunityHypothesisResponse,
  OpportunityReasonRequest,
  OpportunitySupportLinkListResponse,
  OpportunitySupportLinkResource,
  TenantContext
} from "@omnicommerce/contracts";
import {
  acceptOpportunityCandidate,
  activateOpportunityHypothesis,
  addOpportunitySupportLink,
  concludeOpportunityHypothesis,
  createAIOpportunityCandidate,
  createHumanOpportunityCandidate,
  createOpportunityAssessment,
  expireOpportunityCandidate,
  getOpportunityCandidate,
  getOpportunityHypothesis,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  listOpportunityAssessments,
  listOpportunityCandidates,
  listOpportunityHypotheses,
  listOpportunitySupportLinks,
  markOpportunityHypothesisReady,
  OpportunityConflictError,
  OpportunityInvalidReferenceError,
  OpportunityNotFoundError,
  OpportunityStateConflictError,
  OpportunityValidationError,
  OptimisticConcurrencyError,
  rejectOpportunityCandidate,
  retireOpportunityHypothesis,
  submitOpportunityCandidate,
  type OpportunityCommandResult
} from "@omnicommerce/database";
import type {
  OpportunityAssessment,
  OpportunityCandidate,
  OpportunityHypothesis,
  OpportunitySupportLink
} from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import {
  codedConflict,
  codedUnprocessable,
  concurrencyConflict,
  idempotencyConflict,
  idempotencyInProgress,
  invalidReference,
  resourceNotFound,
  validationFailed
} from "../platform/platform.problem.js";

interface PageQuery { limit: number; cursor?: string }

@Injectable()
export class OpportunityService {
  constructor(@Inject(AuthPrismaService) private readonly prisma: AuthPrismaService) {}

  async createHuman(tenant: TenantContext, key: string, input: CreateHumanOpportunityCandidateRequest): Promise<OpportunityCommandResponse> {
    return commandResponse(await this.run(() => createHumanOpportunityCandidate(this.prisma, tenant, key, input)));
  }

  async createAI(tenant: TenantContext, key: string, input: CreateAIOpportunityCandidateRequest): Promise<OpportunityCommandResponse> {
    return commandResponse(await this.run(() => createAIOpportunityCandidate(this.prisma, tenant, key, input)));
  }

  async candidates(tenant: TenantContext, page: PageQuery): Promise<OpportunityCandidateListResponse> {
    const result = await this.run(() => listOpportunityCandidates(this.prisma, tenant, page));
    return { data: result.items.map(candidateResource), meta: { correlationId: tenant.correlationId, nextCursor: result.nextCursor } };
  }

  async candidate(tenant: TenantContext, id: string): Promise<OpportunityCandidateResponse> {
    return { data: candidateResource(await this.run(() => getOpportunityCandidate(this.prisma, tenant, id))), meta: { correlationId: tenant.correlationId } };
  }

  async submit(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<OpportunityCommandResponse> {
    return commandResponse(await this.run(() => submitOpportunityCandidate(this.prisma, tenant, key, { id, expectedVersion })));
  }

  async accept(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: OpportunityReasonRequest): Promise<OpportunityCommandResponse> {
    return commandResponse(await this.run(() => acceptOpportunityCandidate(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason })));
  }

  async reject(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: OpportunityReasonRequest): Promise<OpportunityCommandResponse> {
    return commandResponse(await this.run(() => rejectOpportunityCandidate(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason })));
  }

  async expire(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: OpportunityReasonRequest): Promise<OpportunityCommandResponse> {
    return commandResponse(await this.run(() => expireOpportunityCandidate(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason })));
  }

  async hypotheses(tenant: TenantContext, page: PageQuery): Promise<OpportunityHypothesisListResponse> {
    const result = await this.run(() => listOpportunityHypotheses(this.prisma, tenant, page));
    return { data: result.items.map(hypothesisResource), meta: { correlationId: tenant.correlationId, nextCursor: result.nextCursor } };
  }

  async hypothesis(tenant: TenantContext, id: string): Promise<OpportunityHypothesisResponse> {
    return { data: hypothesisDetailResource(await this.run(() => getOpportunityHypothesis(this.prisma, tenant, id))), meta: { correlationId: tenant.correlationId } };
  }

  async supportLinks(tenant: TenantContext, id: string, page: PageQuery): Promise<OpportunitySupportLinkListResponse> {
    const result = await this.run(() => listOpportunitySupportLinks(this.prisma, tenant, id, page));
    return { data: result.items.map(supportResource), meta: { correlationId: tenant.correlationId, nextCursor: result.nextCursor } };
  }

  async addSupport(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: AddOpportunitySupportLinkRequest): Promise<OpportunityCommandResponse> {
    return commandResponse(await this.run(() => addOpportunitySupportLink(this.prisma, tenant, key, { id, expectedVersion, support: input })));
  }

  async assessments(tenant: TenantContext, id: string, page: PageQuery): Promise<OpportunityAssessmentListResponse> {
    const result = await this.run(() => listOpportunityAssessments(this.prisma, tenant, id, page));
    return { data: result.items.map(assessmentResource), meta: { correlationId: tenant.correlationId, nextCursor: result.nextCursor } };
  }

  async assess(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: CreateOpportunityAssessmentRequest): Promise<OpportunityCommandResponse> {
    return commandResponse(await this.run(() => createOpportunityAssessment(this.prisma, tenant, key, { id, expectedVersion, ...input })));
  }

  async ready(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<OpportunityCommandResponse> {
    return commandResponse(await this.run(() => markOpportunityHypothesisReady(this.prisma, tenant, key, { id, expectedVersion })));
  }

  async activate(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: ActivateOpportunityHypothesisRequest): Promise<OpportunityCommandResponse> {
    return commandResponse(await this.run(() => activateOpportunityHypothesis(this.prisma, tenant, key, { id, expectedVersion, ...input })));
  }

  async conclude(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: ConcludeOpportunityHypothesisRequest): Promise<OpportunityCommandResponse> {
    return commandResponse(await this.run(() => concludeOpportunityHypothesis(this.prisma, tenant, key, { id, expectedVersion, ...input })));
  }

  async retire(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: OpportunityReasonRequest): Promise<OpportunityCommandResponse> {
    return commandResponse(await this.run(() => retireOpportunityHypothesis(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason })));
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (error) {
      if (error instanceof OpportunityValidationError) {
        if (error.code === "VALIDATION_FAILED") throw validationFailed(error.message);
        throw codedUnprocessable(error.code, "Opportunity validation failed", error.message);
      }
      if (error instanceof OpportunityInvalidReferenceError) throw invalidReference(error.message);
      if (error instanceof OpportunityNotFoundError) throw resourceNotFound(error.message);
      if (error instanceof OpportunityConflictError) throw codedConflict(error.code, "Opportunity conflict", error.message);
      if (error instanceof OpportunityStateConflictError) throw codedConflict(error.code, "Opportunity state conflict", error.message);
      if (error instanceof OptimisticConcurrencyError) throw concurrencyConflict();
      if (error instanceof IdempotencyConflictError) throw idempotencyConflict();
      if (error instanceof IdempotencyInProgressError) throw idempotencyInProgress();
      throw error;
    }
  }
}

function commandResponse(result: OpportunityCommandResult): OpportunityCommandResponse {
  return { data: { id: result.id, resourceType: result.resourceType, status: result.status, version: result.aggregateVersion, ...(result.hypothesisId === undefined ? {} : { hypothesisId: result.hypothesisId }), ...(result.assessmentNo === undefined ? {} : { assessmentNo: result.assessmentNo }) }, meta: { correlationId: result.correlationId } };
}

function candidateResource(value: OpportunityCandidate): OpportunityCandidateResource {
  return { id: value.id, marketId: value.marketId, segmentId: value.segmentId, sourceType: value.sourceType, aiOutputCandidateId: value.aiOutputCandidateId, proposedOwnerMemberId: value.proposedOwnerMemberId, title: value.title, hypothesisStatement: value.hypothesisStatement, falsificationCriteria: value.falsificationCriteria, proposedSupportLinks: value.proposedSupportLinks as unknown as OpportunityCandidateResource["proposedSupportLinks"], status: value.status, reviewReason: value.reviewReason, reviewedByMemberId: value.reviewedByMemberId, reviewedAt: value.reviewedAt?.toISOString() ?? null, version: value.rowVersion, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() };
}

function hypothesisResource(value: OpportunityHypothesis): OpportunityHypothesisResource {
  return { id: value.id, candidateId: value.candidateId, marketId: value.marketId, segmentId: value.segmentId, ownerMemberId: value.ownerMemberId, title: value.title, hypothesisStatement: value.hypothesisStatement, falsificationCriteria: value.falsificationCriteria, status: value.status, version: value.rowVersion, activatedAt: value.activatedAt?.toISOString() ?? null, concludedAt: value.concludedAt?.toISOString() ?? null, retiredAt: value.retiredAt?.toISOString() ?? null, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() };
}

function hypothesisDetailResource(value: OpportunityHypothesis): OpportunityHypothesisDetailResource {
  return {
    ...hypothesisResource(value),
    activationReason: value.activationReason,
    conclusionReason: value.conclusionReason,
    retirementReason: value.retirementReason
  };
}

function supportResource(value: OpportunitySupportLink): OpportunitySupportLinkResource {
  return { id: value.id, hypothesisId: value.hypothesisId, sourceType: value.sourceType, sourceId: value.factRevisionId ?? value.evidenceRevisionId ?? value.marketObservationId ?? "", sourceVersion: value.sourceVersion, relation: value.relation, createdByMemberId: value.createdByMemberId, createdAt: value.createdAt.toISOString() };
}

function assessmentResource(value: OpportunityAssessment): OpportunityAssessmentResource {
  return { id: value.id, hypothesisId: value.hypothesisId, assessmentNo: value.assessmentNo, hypothesisVersion: value.hypothesisVersion, supportSnapshot: value.supportSnapshot as Record<string, unknown>, supportSnapshotHash: value.supportSnapshotHash, potentialScore: value.potentialScore, evidenceConfidenceScore: value.evidenceConfidenceScore, executionRiskScore: value.executionRiskScore, complianceBlocked: value.complianceBlocked, commercialThresholdMet: value.commercialThresholdMet, summary: value.summary, assessedByMemberId: value.assessedByMemberId, createdAt: value.createdAt.toISOString(), version: 1 };
}
