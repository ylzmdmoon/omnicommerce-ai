import { createHash, randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type AIOutputCandidateStatus,
  type AIRiskLevel,
  type PrismaClient
} from "@prisma/client";

import { executeIdempotentKernelCommand } from "./platform-command.js";
import {
  canonicalJsonHash,
  OptimisticConcurrencyError
} from "./platform-kernel.js";

const TASK_KEY_PATTERN = /^[a-z][a-z0-9._-]{1,63}$/u;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const AI_DOMAIN = "AI_GOVERNANCE";
const AI_EVENT_SOURCE = "/omnicommerce/ai-governance";

export class AIGovernanceValidationError extends Error {
  readonly code = "VALIDATION_FAILED";

  constructor(message: string) {
    super(message);
    this.name = "AIGovernanceValidationError";
  }
}

export class AIGovernanceInvalidReferenceError extends Error {
  readonly code = "INVALID_REFERENCE";

  constructor(message: string) {
    super(message);
    this.name = "AIGovernanceInvalidReferenceError";
  }
}

export class AITaskDefinitionKeyConflictError extends Error {
  readonly code = "AI_TASK_KEY_CONFLICT";

  constructor() {
    super("An AI Task Definition with this key already exists.");
    this.name = "AITaskDefinitionKeyConflictError";
  }
}

export interface AICommandOptions {
  causationId?: string | null;
}

export interface CreateAITaskDefinitionInput {
  key: string;
  name: string;
  inputSchema: Prisma.InputJsonValue;
  outputSchema: Prisma.InputJsonValue;
  riskLevel: AIRiskLevel;
  allowedPurposes: string[];
}

export type CreateAITaskDefinitionResult = {
  id: string;
  key: string;
  status: "DRAFT";
  aggregateVersion: 1;
  correlationId: string;
};

export interface CreateAIPromptVersionInput {
  taskDefinitionId: string;
  templateContent: string;
  variableSchema: Prisma.InputJsonValue;
}

export type CreateAIPromptVersionResult = {
  id: string;
  taskDefinitionId: string;
  versionNo: number;
  status: "DRAFT";
  aggregateVersion: number;
  correlationId: string;
};

export type TransitionAIOutputCandidateStatus = Exclude<
  AIOutputCandidateStatus,
  "GENERATED"
>;

export interface TransitionAIOutputCandidateInput {
  candidateId: string;
  status: TransitionAIOutputCandidateStatus;
  expectedVersion: number;
}

export type TransitionAIOutputCandidateResult = {
  id: string;
  previousStatus: AIOutputCandidateStatus;
  status: TransitionAIOutputCandidateStatus;
  aggregateVersion: number;
  correlationId: string;
};

function assertIdempotencyKey(idempotencyKey: string): void {
  if (idempotencyKey.trim().length === 0 || idempotencyKey.length > 200) {
    throw new AIGovernanceValidationError(
      "Idempotency key must contain between 1 and 200 characters."
    );
  }
}

function assertUuid(value: string, field: string): void {
  if (!UUID_PATTERN.test(value)) {
    throw new AIGovernanceValidationError(`${field} must be a UUID.`);
  }
}

function normalizedTaskKey(value: string): string {
  const normalized = value.normalize("NFKC").trim().toLowerCase();
  if (!TASK_KEY_PATTERN.test(normalized)) {
    throw new AIGovernanceValidationError(
      "AI Task key must match ^[a-z][a-z0-9._-]{1,63}$ after normalization."
    );
  }
  return normalized;
}

function normalizedName(value: string): string {
  const normalized = value.normalize("NFKC").trim();
  if (normalized.length === 0 || normalized.length > 200) {
    throw new AIGovernanceValidationError(
      "AI Task name must contain between 1 and 200 characters."
    );
  }
  return normalized;
}

function assertJsonObject(
  value: Prisma.InputJsonValue,
  field: string
): void {
  if (value === null || Array.isArray(value) || typeof value !== "object") {
    throw new AIGovernanceValidationError(`${field} must be a JSON object.`);
  }
}

function normalizedPurposes(values: string[]): string[] {
  if (values.length === 0 || values.length > 100) {
    throw new AIGovernanceValidationError(
      "allowedPurposes must contain between 1 and 100 values."
    );
  }
  const normalized = values.map((value) => value.normalize("NFKC").trim());
  if (normalized.some((value) => value.length === 0 || value.length > 100)) {
    throw new AIGovernanceValidationError(
      "Each allowed purpose must contain between 1 and 100 characters."
    );
  }
  return [...new Set(normalized)];
}

function normalizedPrompt(value: string): string {
  const normalized = value
    .normalize("NFKC")
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .trim();
  if (normalized.length === 0 || normalized.length > 100_000) {
    throw new AIGovernanceValidationError(
      "Prompt template must contain between 1 and 100000 characters."
    );
  }
  return normalized;
}

function promptHash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function isUniqueConstraint(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

async function activeReviewer(
  transaction: Prisma.TransactionClient,
  tenant: TenantContext
): Promise<string> {
  if (tenant.actorId === null) {
    throw new AIGovernanceValidationError(
      "An authenticated reviewer is required for this Candidate transition."
    );
  }
  const member = await transaction.organizationMember.findFirst({
    where: {
      organizationId: tenant.organizationId,
      userId: tenant.actorId,
      status: "ACTIVE"
    },
    select: { id: true }
  });
  if (member === null) {
    throw new AIGovernanceInvalidReferenceError(
      "Reviewer is not an active member of the organization."
    );
  }
  return tenant.actorId;
}

export async function createAITaskDefinition(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateAITaskDefinitionInput,
  options: AICommandOptions = {}
): Promise<CreateAITaskDefinitionResult> {
  assertIdempotencyKey(idempotencyKey);
  assertJsonObject(input.inputSchema, "inputSchema");
  assertJsonObject(input.outputSchema, "outputSchema");
  const request = {
    key: normalizedTaskKey(input.key),
    name: normalizedName(input.name),
    inputSchema: input.inputSchema,
    outputSchema: input.outputSchema,
    riskLevel: input.riskLevel,
    allowedPurposes: normalizedPurposes(input.allowedPurposes)
  };
  const id = randomUUID();
  const response: CreateAITaskDefinitionResult = {
    id,
    key: request.key,
    status: "DRAFT",
    aggregateVersion: 1,
    correlationId: tenant.correlationId
  };

  try {
    return await executeIdempotentKernelCommand<CreateAITaskDefinitionResult>(prisma, {
      tenant,
      scope: "ai.task-definition.create",
      idempotencyKey,
      request,
      responseStatus: 201,
      ...(options.causationId === undefined
        ? {}
        : { causationId: options.causationId }),
      audit: {
        action: "AI_TASK_CREATED",
        resourceType: "AI_TASK_DEFINITION",
        resourceId: id,
        summary: {
          status: "DRAFT",
          aggregateVersion: 1
        }
      },
      revision: {
        entityType: "AI_TASK_DEFINITION",
        entityId: id,
        entityVersion: 1,
        payloadHash: canonicalJsonHash(request),
        changeSummary: {
          operation: "CREATE",
          status: "DRAFT",
          aggregateVersion: 1
        }
      },
      event: {
        source: AI_EVENT_SOURCE,
        type: "ai.task.created.v1",
        subject: `ai-task-definition/${id}`,
        aggregateType: "AI_TASK_DEFINITION",
        aggregateId: id,
        aggregateVersion: 1,
        classification: "INTERNAL",
        payload: {
          id,
          aggregateVersion: 1,
          status: "DRAFT",
          domain: AI_DOMAIN
        }
      },
      execute: async (transaction) => {
        await transaction.aITaskDefinition.create({
          data: {
            id,
            organizationId: tenant.organizationId,
            ...request
          }
        });
        return response;
      }
    });
  } catch (error) {
    if (isUniqueConstraint(error)) {
      throw new AITaskDefinitionKeyConflictError();
    }
    throw error;
  }
}

export async function createAIPromptVersion(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateAIPromptVersionInput,
  options: AICommandOptions = {}
): Promise<CreateAIPromptVersionResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.taskDefinitionId, "taskDefinitionId");
  assertJsonObject(input.variableSchema, "variableSchema");
  const templateContent = normalizedPrompt(input.templateContent);
  const templateHash = promptHash(templateContent);
  const id = randomUUID();
  const request = {
    taskDefinitionId: input.taskDefinitionId,
    templateContent,
    templateHash,
    variableSchema: input.variableSchema
  };

  try {
    return await executeIdempotentKernelCommand<CreateAIPromptVersionResult>(prisma, {
      tenant,
      scope: "ai.prompt-version.create",
      idempotencyKey,
      request,
      responseStatus: 201,
      ...(options.causationId === undefined
        ? {}
        : { causationId: options.causationId }),
      audit: {
        action: "AI_PROMPT_VERSION_CREATED",
        resourceType: "AI_PROMPT_VERSION",
        resourceId: id,
        summary: { status: "DRAFT" }
      },
      event: (response) => ({
        source: AI_EVENT_SOURCE,
        type: "ai.prompt.version.created.v1",
        subject: `ai-prompt-version/${id}`,
        aggregateType: "AI_PROMPT_VERSION",
        aggregateId: id,
        aggregateVersion: Number(response.aggregateVersion),
        classification: "CONFIDENTIAL",
        payload: {
          id,
          aggregateVersion: Number(response.aggregateVersion),
          status: "DRAFT",
          domain: AI_DOMAIN
        }
      }),
      execute: async (transaction) => {
        const lockedTasks = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "ai_task_definition"
          WHERE "organization_id" = ${tenant.organizationId}::uuid
            AND "id" = ${input.taskDefinitionId}::uuid
          FOR UPDATE
        `;
        if (lockedTasks.length !== 1) {
          throw new AIGovernanceInvalidReferenceError(
            "AI Task Definition was not found in the active organization."
          );
        }
        const latest = await transaction.aIPromptVersion.aggregate({
          where: {
            organizationId: tenant.organizationId,
            taskDefinitionId: input.taskDefinitionId
          },
          _max: { version: true }
        });
        const versionNo = (latest._max.version ?? 0) + 1;
        await transaction.aIPromptVersion.create({
          data: {
            id,
            organizationId: tenant.organizationId,
            taskDefinitionId: input.taskDefinitionId,
            version: versionNo,
            templateContent,
            templateHash,
            variableSchema: input.variableSchema
          }
        });
        return {
          id,
          taskDefinitionId: input.taskDefinitionId,
          versionNo,
          status: "DRAFT",
          aggregateVersion: versionNo,
          correlationId: tenant.correlationId
        };
      }
    });
  } catch (error) {
    if (isUniqueConstraint(error)) {
      throw new OptimisticConcurrencyError();
    }
    throw error;
  }
}

const PREVIOUS_STATUS: Record<
  TransitionAIOutputCandidateStatus,
  AIOutputCandidateStatus
> = {
  REVIEW_REQUIRED: "GENERATED",
  ACCEPTED: "REVIEW_REQUIRED",
  REJECTED: "REVIEW_REQUIRED",
  ARCHIVED: "ACCEPTED"
};

function targetStatus(value: string): TransitionAIOutputCandidateStatus {
  if (!Object.hasOwn(PREVIOUS_STATUS, value)) {
    throw new AIGovernanceValidationError(
      "AI Candidate target status is not an allowed transition."
    );
  }
  return value as TransitionAIOutputCandidateStatus;
}

export async function transitionAIOutputCandidate(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: TransitionAIOutputCandidateInput,
  options: AICommandOptions = {}
): Promise<TransitionAIOutputCandidateResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.candidateId, "candidateId");
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw new AIGovernanceValidationError(
      "expectedVersion must be a positive safe integer."
    );
  }
  const status = targetStatus(input.status);
  const previousStatus = PREVIOUS_STATUS[status];
  const aggregateVersion = input.expectedVersion + 1;
  const request = {
    candidateId: input.candidateId,
    status,
    expectedVersion: input.expectedVersion
  };
  const response: TransitionAIOutputCandidateResult = {
    id: input.candidateId,
    previousStatus,
    status,
    aggregateVersion,
    correlationId: tenant.correlationId
  };
  let candidatePayloadHash: string | undefined;

  return executeIdempotentKernelCommand<TransitionAIOutputCandidateResult>(prisma, {
    tenant,
    scope: "ai.output-candidate.transition",
    idempotencyKey,
    request,
    responseStatus: 200,
    ...(options.causationId === undefined
      ? {}
      : { causationId: options.causationId }),
    audit: {
      action: "AI_CANDIDATE_STATUS_CHANGED",
      resourceType: "AI_OUTPUT_CANDIDATE",
      resourceId: input.candidateId,
      summary: {
        previousStatus,
        status,
        aggregateVersion
      }
    },
    revision: () => {
      if (candidatePayloadHash === undefined) {
        throw new Error(
          "AI Candidate payload hash was not loaded inside the command transaction."
        );
      }
      return {
        entityType: "AI_OUTPUT_CANDIDATE",
        entityId: input.candidateId,
        entityVersion: aggregateVersion,
        payloadHash: canonicalJsonHash({
          candidateId: input.candidateId,
          candidatePayloadHash,
          previousStatus,
          status,
          aggregateVersion
        }),
        changeSummary: {
          previousStatus,
          status,
          aggregateVersion
        }
      };
    },
    event: {
      source: AI_EVENT_SOURCE,
      type: "ai.candidate.status.changed.v1",
      subject: `ai-output-candidate/${input.candidateId}`,
      aggregateType: "AI_OUTPUT_CANDIDATE",
      aggregateId: input.candidateId,
      aggregateVersion,
      classification: "CONFIDENTIAL",
      payload: {
        id: input.candidateId,
        aggregateVersion,
        previousStatus,
        status,
        domain: AI_DOMAIN
      }
    },
    execute: async (transaction) => {
      const reviewerId =
        status === "ACCEPTED" || status === "REJECTED"
          ? await activeReviewer(transaction, tenant)
          : null;
      const now = new Date();
      const updated = await transaction.aIOutputCandidate.updateMany({
        where: {
          id: input.candidateId,
          organizationId: tenant.organizationId,
          status: previousStatus,
          rowVersion: input.expectedVersion
        },
        data: {
          status,
          rowVersion: { increment: 1 },
          ...(status === "ACCEPTED" || status === "REJECTED"
            ? { reviewedBy: reviewerId, reviewedAt: now }
            : {}),
          ...(status === "ARCHIVED" ? { archivedAt: now } : {})
        }
      });
      if (updated.count !== 1) {
        const candidate = await transaction.aIOutputCandidate.findFirst({
          where: {
            id: input.candidateId,
            organizationId: tenant.organizationId
          },
          select: { id: true }
        });
        if (candidate === null) {
          throw new AIGovernanceInvalidReferenceError(
            "AI Output Candidate was not found in the active organization."
          );
        }
        throw new OptimisticConcurrencyError();
      }
      const candidate = await transaction.aIOutputCandidate.findFirst({
        where: {
          id: input.candidateId,
          organizationId: tenant.organizationId
        },
        select: { payloadHash: true }
      });
      if (candidate === null) {
        throw new AIGovernanceInvalidReferenceError(
          "AI Output Candidate was not found in the active organization."
        );
      }
      candidatePayloadHash = candidate.payloadHash;
      return response;
    }
  });
}
