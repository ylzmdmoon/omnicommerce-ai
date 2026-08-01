import { Inject, Injectable } from "@nestjs/common";
import type {
  AICommandResponse,
  AIOutputCandidateCommandResponse,
  ActivateAITaskDefinitionResponse,
  ApproveAIPromptVersionResponse,
  CreateAIPromptVersionRequest,
  CreateAITaskDefinitionRequest,
  ExecuteSyntheticAIRunRequest,
  ExecuteSyntheticAIRunResponse,
  TenantContext
} from "@omnicommerce/contracts";
import {
  activateAITaskDefinition,
  AIGovernanceExecutionError,
  AIGovernanceInvalidReferenceError,
  AIGovernanceValidationError,
  AITaskDefinitionKeyConflictError,
  approveAIPromptVersion,
  createAIPromptVersion,
  createAITaskDefinition,
  type CreateAIPromptVersionInput,
  type CreateAITaskDefinitionInput,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  OptimisticConcurrencyError,
  executeSyntheticAITask,
  transitionAIOutputCandidate,
  type TransitionAIOutputCandidateStatus
} from "@omnicommerce/database";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import {
  codedConflict,
  codedUnprocessable,
  concurrencyConflict,
  idempotencyConflict,
  idempotencyInProgress,
  invalidReference,
  validationFailed
} from "../platform/platform.problem.js";

@Injectable()
export class AIGovernanceService {
  constructor(
    @Inject(AuthPrismaService)
    private readonly prisma: AuthPrismaService
  ) {}

  async createTaskDefinition(
    tenant: TenantContext,
    idempotencyKey: string,
    input: CreateAITaskDefinitionRequest
  ): Promise<AICommandResponse> {
    const result = await this.run(() =>
      createAITaskDefinition(
        this.prisma,
        tenant,
        idempotencyKey,
        input as CreateAITaskDefinitionInput
      )
    );
    return {
      data: {
        id: result.id,
        resourceType: "AI_TASK_DEFINITION",
        key: result.key,
        version: result.aggregateVersion,
        status: result.status
      },
      meta: { correlationId: result.correlationId }
    };
  }

  async createPromptVersion(
    tenant: TenantContext,
    idempotencyKey: string,
    taskDefinitionId: string,
    input: CreateAIPromptVersionRequest
  ): Promise<AICommandResponse> {
    const result = await this.run(() =>
      createAIPromptVersion(
        this.prisma,
        tenant,
        idempotencyKey,
        {
          taskDefinitionId,
          ...input
        } as CreateAIPromptVersionInput
      )
    );
    return {
      data: {
        id: result.id,
        resourceType: "AI_PROMPT_VERSION",
        taskDefinitionId: result.taskDefinitionId,
        version: result.versionNo,
        status: result.status
      },
      meta: { correlationId: result.correlationId }
    };
  }

  async transitionCandidate(
    tenant: TenantContext,
    idempotencyKey: string,
    candidateId: string,
    status: TransitionAIOutputCandidateStatus,
    expectedVersion: number
  ): Promise<AIOutputCandidateCommandResponse> {
    const result = await this.run(() =>
      transitionAIOutputCandidate(this.prisma, tenant, idempotencyKey, {
        candidateId,
        status,
        expectedVersion
      })
    );
    return {
      data: {
        id: result.id,
        resourceType: "AI_OUTPUT_CANDIDATE",
        previousStatus:
          result.previousStatus as AIOutputCandidateCommandResponse["data"]["previousStatus"],
        status: result.status,
        version: result.aggregateVersion
      },
      meta: { correlationId: result.correlationId }
    };
  }

  async activateTaskDefinition(
    tenant: TenantContext,
    idempotencyKey: string,
    taskDefinitionId: string,
    expectedVersion: number
  ): Promise<ActivateAITaskDefinitionResponse> {
    const result = await this.run(() =>
      activateAITaskDefinition(this.prisma, tenant, idempotencyKey, {
        taskDefinitionId,
        expectedVersion
      })
    );
    return {
      data: {
        id: result.id,
        resourceType: "AI_TASK_DEFINITION",
        previousStatus: result.previousStatus,
        status: result.status,
        version: result.aggregateVersion
      },
      meta: { correlationId: result.correlationId }
    };
  }

  async approvePromptVersion(
    tenant: TenantContext,
    idempotencyKey: string,
    taskDefinitionId: string,
    promptVersionId: string,
    expectedVersion: number
  ): Promise<ApproveAIPromptVersionResponse> {
    const result = await this.run(() =>
      approveAIPromptVersion(this.prisma, tenant, idempotencyKey, {
        taskDefinitionId,
        promptVersionId,
        expectedVersion
      })
    );
    return {
      data: {
        id: result.id,
        taskDefinitionId: result.taskDefinitionId,
        resourceType: "AI_PROMPT_VERSION",
        previousStatus: result.previousStatus,
        status: result.status,
        version: result.aggregateVersion
      },
      meta: { correlationId: result.correlationId }
    };
  }

  async executeSyntheticRun(
    tenant: TenantContext,
    idempotencyKey: string,
    taskDefinitionId: string,
    input: ExecuteSyntheticAIRunRequest
  ): Promise<ExecuteSyntheticAIRunResponse> {
    const result = await this.run(() =>
      executeSyntheticAITask(this.prisma, tenant, idempotencyKey, {
        taskDefinitionId,
        ...input
      })
    );
    return {
      data: {
        runId: result.runId,
        runStatus: result.runStatus,
        runVersion: result.runVersion,
        contextSnapshotId: result.contextSnapshotId,
        candidate: result.candidate,
        usage: result.usage
      },
      meta: { correlationId: result.correlationId }
    };
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof AIGovernanceValidationError) {
        throw validationFailed(error.message);
      }
      if (error instanceof AIGovernanceInvalidReferenceError) {
        throw invalidReference(error.message);
      }
      if (error instanceof AIGovernanceExecutionError) {
        if (
          error.code === "AI_TASK_NOT_ACTIVE" ||
          error.code === "AI_PROMPT_NOT_APPROVED" ||
          error.code === "AI_MODEL_NOT_ACTIVE"
        ) {
          throw codedConflict(error.code, "AI execution state conflict", error.message);
        }
        throw codedUnprocessable(
          error.code,
          "AI synthetic execution rejected",
          error.message
        );
      }
      if (error instanceof AITaskDefinitionKeyConflictError) {
        throw codedConflict(
          "AI_TASK_KEY_CONFLICT",
          "AI Task Definition key conflict",
          error.message
        );
      }
      if (error instanceof OptimisticConcurrencyError) {
        throw concurrencyConflict();
      }
      if (error instanceof IdempotencyConflictError) {
        throw idempotencyConflict();
      }
      if (error instanceof IdempotencyInProgressError) {
        throw idempotencyInProgress();
      }
      throw error;
    }
  }
}
