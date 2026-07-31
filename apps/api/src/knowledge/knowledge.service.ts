import { Inject, Injectable } from "@nestjs/common";
import type {
  CreateEvidenceDocumentLinkInput,
  CreateEvidenceInput,
  CreateEvidenceRevisionInput,
  CreateFactEvidenceLinkInput,
  CreateFactInput,
  CreateFactRevisionInput,
  CreateReviewDecisionInput,
  CreateStewardshipAssignmentInput,
  KnowledgeCommandResponse,
  ResolveDataQualityIssueInput,
  ResolveFactConflictInput,
  TenantContext,
  VerifyRevisionInput
} from "@omnicommerce/contracts";
import {
  addEvidenceDocumentLink,
  addFactEvidenceLink,
  appendEvidenceRevision,
  appendFactRevision,
  changeDataQualityIssueStatus,
  createEvidence,
  createFact,
  createStewardshipAssignment,
  expireEvidenceRevision,
  FactConflictError,
  getEvidence,
  getFact,
  getReviewTask,
  IdempotencyConflictError,
  KnowledgeInvalidReferenceError,
  KnowledgeNotFoundError,
  KnowledgeStateConflictError,
  KnowledgeValidationError,
  listDataQualityIssues,
  listReviewTasks,
  OptimisticConcurrencyError,
  Prisma,
  recordReviewDecision,
  resolveFactConflict,
  revokeStewardshipAssignment,
  submitEvidenceRevision,
  submitFactRevision,
  verifyEvidenceRevision,
  verifyFact
} from "@omnicommerce/database";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import {
  codedConflict,
  codedUnprocessable,
  concurrencyConflict,
  idempotencyConflict,
  invalidReference,
  resourceConflict,
  resourceNotFound,
  resourceStateConflict,
  validationFailed
} from "../platform/platform.problem.js";

@Injectable()
export class KnowledgeService {
  constructor(
    @Inject(AuthPrismaService)
    private readonly prisma: AuthPrismaService
  ) {}

  createFact(
    tenant: TenantContext,
    key: string,
    input: CreateFactInput
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() => createFact(this.prisma, tenant, key, input));
  }

  fact(
    tenant: TenantContext,
    id: string
  ): Promise<{
    data: Awaited<ReturnType<typeof getFact>>;
    meta: { correlationId: string };
  }> {
    return this.run(async () => ({
      data: await getFact(this.prisma, tenant, id),
      meta: { correlationId: tenant.correlationId }
    }));
  }

  appendFactRevision(
    tenant: TenantContext,
    key: string,
    id: string,
    version: number,
    input: CreateFactRevisionInput
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      appendFactRevision(this.prisma, tenant, key, id, version, input)
    );
  }

  submitFact(
    tenant: TenantContext,
    key: string,
    id: string,
    version: number
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      submitFactRevision(this.prisma, tenant, key, id, version)
    );
  }

  verifyFact(
    tenant: TenantContext,
    key: string,
    id: string,
    version: number,
    input: VerifyRevisionInput
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      verifyFact(this.prisma, tenant, key, id, version, input)
    );
  }

  resolveFactConflict(
    tenant: TenantContext,
    key: string,
    id: string,
    version: number,
    input: ResolveFactConflictInput
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      resolveFactConflict(this.prisma, tenant, key, id, version, input)
    );
  }

  createEvidence(
    tenant: TenantContext,
    key: string,
    input: CreateEvidenceInput
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() => createEvidence(this.prisma, tenant, key, input));
  }

  evidence(
    tenant: TenantContext,
    id: string
  ): Promise<{
    data: Awaited<ReturnType<typeof getEvidence>>;
    meta: { correlationId: string };
  }> {
    return this.run(async () => ({
      data: await getEvidence(this.prisma, tenant, id),
      meta: { correlationId: tenant.correlationId }
    }));
  }

  appendEvidenceRevision(
    tenant: TenantContext,
    key: string,
    id: string,
    version: number,
    input: CreateEvidenceRevisionInput
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      appendEvidenceRevision(this.prisma, tenant, key, id, version, input)
    );
  }

  addDocumentLink(
    tenant: TenantContext,
    key: string,
    id: string,
    input: CreateEvidenceDocumentLinkInput
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      addEvidenceDocumentLink(this.prisma, tenant, key, id, input)
    );
  }

  submitEvidence(
    tenant: TenantContext,
    key: string,
    id: string,
    version: number
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      submitEvidenceRevision(this.prisma, tenant, key, id, version)
    );
  }

  verifyEvidence(
    tenant: TenantContext,
    key: string,
    id: string,
    version: number,
    input: VerifyRevisionInput
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      verifyEvidenceRevision(this.prisma, tenant, key, id, version, input)
    );
  }

  expireEvidence(
    tenant: TenantContext,
    key: string,
    id: string,
    version: number
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      expireEvidenceRevision(this.prisma, tenant, key, id, version)
    );
  }

  addFactEvidenceLink(
    tenant: TenantContext,
    key: string,
    id: string,
    input: CreateFactEvidenceLinkInput
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      addFactEvidenceLink(this.prisma, tenant, key, id, input)
    );
  }

  createStewardship(
    tenant: TenantContext,
    key: string,
    input: CreateStewardshipAssignmentInput
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      createStewardshipAssignment(this.prisma, tenant, key, input)
    );
  }

  revokeStewardship(
    tenant: TenantContext,
    key: string,
    id: string,
    version: number
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      revokeStewardshipAssignment(this.prisma, tenant, key, id, version)
    );
  }

  async reviewTasks(
    tenant: TenantContext
  ): Promise<{
    data: Awaited<ReturnType<typeof listReviewTasks>>;
    meta: { correlationId: string };
  }> {
    return {
      data: await this.run(() => listReviewTasks(this.prisma, tenant)),
      meta: { correlationId: tenant.correlationId }
    };
  }

  async reviewTask(
    tenant: TenantContext,
    id: string
  ): Promise<{
    data: Awaited<ReturnType<typeof getReviewTask>>;
    meta: { correlationId: string };
  }> {
    return {
      data: await this.run(() => getReviewTask(this.prisma, tenant, id)),
      meta: { correlationId: tenant.correlationId }
    };
  }

  reviewDecision(
    tenant: TenantContext,
    key: string,
    id: string,
    version: number,
    input: CreateReviewDecisionInput
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      recordReviewDecision(this.prisma, tenant, key, id, version, input)
    );
  }

  async issues(
    tenant: TenantContext
  ): Promise<{
    data: Awaited<ReturnType<typeof listDataQualityIssues>>;
    meta: { correlationId: string };
  }> {
    return {
      data: await this.run(() => listDataQualityIssues(this.prisma, tenant)),
      meta: { correlationId: tenant.correlationId }
    };
  }

  issueStatus(
    tenant: TenantContext,
    key: string,
    id: string,
    version: number,
    status: "ACKNOWLEDGED" | "RESOLVED",
    input?: ResolveDataQualityIssueInput
  ): Promise<KnowledgeCommandResponse> {
    return this.run(() =>
      changeDataQualityIssueStatus(
        this.prisma,
        tenant,
        key,
        id,
        version,
        status,
        input
      )
    );
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof KnowledgeValidationError) {
        if (error.code !== "VALIDATION_FAILED") {
          throw codedUnprocessable(
            error.code,
            "Knowledge validation failed",
            error.message
          );
        }
        throw validationFailed(error.message);
      }
      if (error instanceof KnowledgeInvalidReferenceError) {
        throw invalidReference(error.message);
      }
      if (error instanceof KnowledgeNotFoundError) {
        throw resourceNotFound(error.message);
      }
      if (error instanceof FactConflictError) {
        throw codedConflict(
          "FACT_CONFLICT",
          "Fact value conflict",
          error.message
        );
      }
      if (error instanceof KnowledgeStateConflictError) {
        throw codedConflict(error.code, "Resource state conflict", error.message);
      }
      if (error instanceof OptimisticConcurrencyError) {
        throw concurrencyConflict();
      }
      if (error instanceof IdempotencyConflictError) {
        throw idempotencyConflict();
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw resourceConflict("A knowledge or governance uniqueness constraint was violated.");
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2003"
      ) {
        throw invalidReference("A referenced resource is invalid.");
      }
      if (
        error instanceof Prisma.PrismaClientUnknownRequestError &&
        /CW004D_/u.test(error.message)
      ) {
        if (
          /IMMUTABLE|HISTORY|STATE_TRANSITION_FORBIDDEN|LINK_STATE_FORBIDDEN/u.test(
            error.message
          )
        ) {
          throw resourceStateConflict("The verified or historical resource is immutable.");
        }
        if (/CURRENT_REVISION_MISMATCH|INVALID_REFERENCE/u.test(error.message)) {
          throw invalidReference("A referenced resource is invalid.");
        }
        throw validationFailed("A database knowledge invariant was rejected.");
      }
      throw error;
    }
  }
}
