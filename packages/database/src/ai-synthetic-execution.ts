import { randomUUID } from "node:crypto";

import type {
  AISyntheticSourceType,
  TenantContext
} from "@omnicommerce/contracts";
import {
  Prisma,
  type PrismaClient
} from "@prisma/client";

import {
  type AICommandOptions,
  AIGovernanceInvalidReferenceError,
  AIGovernanceValidationError
} from "./ai-governance-commands.js";
import { validatesLocalJsonSchema } from "./ai-json-schema.js";
import {
  executeDeterministicSyntheticTask,
  SYNTHETIC_MODEL_ID,
  SYNTHETIC_MODEL_KEY,
  SYNTHETIC_MODEL_VERSION,
  SYNTHETIC_PROVIDER_KEY,
  type SyntheticWhitelistedContext
} from "./ai-synthetic-executor.js";
import { executeIdempotentKernelCommand } from "./platform-command.js";
import {
  canonicalJsonHash,
  OptimisticConcurrencyError
} from "./platform-kernel.js";

const AI_DOMAIN = "AI_GOVERNANCE";
const AI_EVENT_SOURCE = "/omnicommerce/ai-governance";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SOURCE_TYPES = new Set<AISyntheticSourceType>([
  "BRAND",
  "FACILITY",
  "PRODUCT_FAMILY",
  "PRODUCT_MODEL",
  "PRODUCT_VARIANT",
  "TRADE_ITEM"
]);

export type AIGovernanceExecutionErrorCode =
  | "AI_TASK_NOT_ACTIVE"
  | "AI_PROMPT_NOT_APPROVED"
  | "AI_MODEL_NOT_ACTIVE"
  | "AI_PURPOSE_NOT_ALLOWED"
  | "AI_INPUT_SCHEMA_VALIDATION_FAILED"
  | "AI_OUTPUT_SCHEMA_VALIDATION_FAILED";

export class AIGovernanceExecutionError extends Error {
  constructor(
    readonly code: AIGovernanceExecutionErrorCode,
    message: string
  ) {
    super(message);
    this.name = "AIGovernanceExecutionError";
  }
}

export interface ActivateAITaskDefinitionInput {
  taskDefinitionId: string;
  expectedVersion: number;
}

export type ActivateAITaskDefinitionResult = {
  id: string;
  previousStatus: "DRAFT";
  status: "ACTIVE";
  aggregateVersion: number;
  correlationId: string;
};

export interface ApproveAIPromptVersionInput {
  taskDefinitionId: string;
  promptVersionId: string;
  expectedVersion: number;
}

export type ApproveAIPromptVersionResult = {
  id: string;
  taskDefinitionId: string;
  previousStatus: "DRAFT";
  status: "APPROVED";
  aggregateVersion: number;
  correlationId: string;
};

export interface ExecuteSyntheticAITaskInput {
  taskDefinitionId: string;
  promptVersionId: string;
  purpose: string;
  sourceType: AISyntheticSourceType;
  sourceId: string;
}

export type ExecuteSyntheticAITaskResult = {
  runId: string;
  runStatus: "COMPLETED";
  runVersion: 3;
  contextSnapshotId: string;
  candidate: {
    id: string;
    type: "SYNTHETIC_RESULT";
    status: "GENERATED";
    version: 1;
  };
  usage: {
    id: string;
    executorType: "SYNTHETIC_STUB";
    inputUnits: number;
    outputUnits: number;
    latencyMs: 0;
    estimatedCost: "0.000000";
    currency: "USD";
  };
  correlationId: string;
};

function assertIdempotencyKey(value: string): void {
  if (value.trim().length === 0 || value.length > 200) {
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

function assertExpectedVersion(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new AIGovernanceValidationError(
      "expectedVersion must be a positive safe integer."
    );
  }
}

function normalizePurpose(value: string): string {
  const normalized = value.normalize("NFKC").trim();
  if (normalized.length === 0 || normalized.length > 100) {
    throw new AIGovernanceValidationError(
      "purpose must contain between 1 and 100 characters."
    );
  }
  return normalized;
}

function sourceType(value: string): AISyntheticSourceType {
  if (!SOURCE_TYPES.has(value as AISyntheticSourceType)) {
    throw new AIGovernanceValidationError(
      "sourceType is not supported by the synthetic context boundary."
    );
  }
  return value as AISyntheticSourceType;
}

function allowsPurpose(value: Prisma.JsonValue, purpose: string): boolean {
  return (
    Array.isArray(value) &&
    value.some(
      (candidate) =>
        typeof candidate === "string" &&
        candidate.normalize("NFKC").trim() === purpose
    )
  );
}

async function loadSyntheticContext(
  transaction: Prisma.TransactionClient,
  organizationId: string,
  type: AISyntheticSourceType,
  id: string
): Promise<SyntheticWhitelistedContext> {
  switch (type) {
    case "BRAND": {
      const value = await transaction.brand.findFirst({
        where: { id, organizationId },
        select: { id: true, code: true, name: true, status: true, rowVersion: true }
      });
      if (value !== null) return { ...value, type };
      break;
    }
    case "FACILITY": {
      const value = await transaction.facility.findFirst({
        where: { id, organizationId },
        select: { id: true, code: true, name: true, status: true, rowVersion: true }
      });
      if (value !== null) return { ...value, type };
      break;
    }
    case "PRODUCT_FAMILY": {
      const value = await transaction.productFamily.findFirst({
        where: { id, organizationId },
        select: { id: true, code: true, name: true, status: true, rowVersion: true }
      });
      if (value !== null) return { ...value, type };
      break;
    }
    case "PRODUCT_MODEL": {
      const value = await transaction.productModel.findFirst({
        where: { id, organizationId },
        select: { id: true, code: true, name: true, status: true, rowVersion: true }
      });
      if (value !== null) return { ...value, type };
      break;
    }
    case "PRODUCT_VARIANT": {
      const value = await transaction.productVariant.findFirst({
        where: { id, organizationId },
        select: { id: true, code: true, name: true, status: true, rowVersion: true }
      });
      if (value !== null) return { ...value, type };
      break;
    }
    case "TRADE_ITEM": {
      const value = await transaction.tradeItem.findFirst({
        where: { id, organizationId },
        select: { id: true, code: true, status: true, rowVersion: true }
      });
      if (value !== null) return { ...value, type };
      break;
    }
  }
  throw new AIGovernanceInvalidReferenceError(
    "Synthetic context source was not found in the active organization."
  );
}

export async function activateAITaskDefinition(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: ActivateAITaskDefinitionInput,
  options: AICommandOptions = {}
): Promise<ActivateAITaskDefinitionResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.taskDefinitionId, "taskDefinitionId");
  assertExpectedVersion(input.expectedVersion);
  const aggregateVersion = input.expectedVersion + 1;
  const request = { ...input };
  let revisionPayloadHash: string | undefined;

  return executeIdempotentKernelCommand<ActivateAITaskDefinitionResult>(prisma, {
    tenant,
    scope: "ai.task-definition.activate",
    idempotencyKey,
    request,
    responseStatus: 200,
    ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
    audit: {
      action: "AI_TASK_STATUS_CHANGED",
      resourceType: "AI_TASK_DEFINITION",
      resourceId: input.taskDefinitionId,
      summary: { previousStatus: "DRAFT", status: "ACTIVE", aggregateVersion }
    },
    revision: () => {
      if (revisionPayloadHash === undefined) {
        throw new Error("AI Task revision context was not loaded in the transaction.");
      }
      return {
        entityType: "AI_TASK_DEFINITION",
        entityId: input.taskDefinitionId,
        entityVersion: aggregateVersion,
        payloadHash: revisionPayloadHash,
        changeSummary: {
          previousStatus: "DRAFT",
          status: "ACTIVE",
          aggregateVersion
        }
      };
    },
    event: {
      source: AI_EVENT_SOURCE,
      type: "ai.task.status.changed.v1",
      subject: `ai-task-definition/${input.taskDefinitionId}`,
      aggregateType: "AI_TASK_DEFINITION",
      aggregateId: input.taskDefinitionId,
      aggregateVersion,
      classification: "INTERNAL",
      payload: {
        id: input.taskDefinitionId,
        aggregateVersion,
        previousStatus: "DRAFT",
        status: "ACTIVE",
        domain: AI_DOMAIN
      }
    },
    execute: async (transaction) => {
      const updated = await transaction.aITaskDefinition.updateMany({
        where: {
          id: input.taskDefinitionId,
          organizationId: tenant.organizationId,
          status: "DRAFT",
          rowVersion: input.expectedVersion
        },
        data: { status: "ACTIVE", rowVersion: { increment: 1 } }
      });
      if (updated.count !== 1) {
        const exists = await transaction.aITaskDefinition.findFirst({
          where: { id: input.taskDefinitionId, organizationId: tenant.organizationId },
          select: { id: true }
        });
        if (exists === null) {
          throw new AIGovernanceInvalidReferenceError(
            "AI Task Definition was not found in the active organization."
          );
        }
        throw new OptimisticConcurrencyError();
      }
      const task = await transaction.aITaskDefinition.findFirstOrThrow({
        where: { id: input.taskDefinitionId, organizationId: tenant.organizationId },
        select: {
          key: true,
          name: true,
          inputSchema: true,
          outputSchema: true,
          riskLevel: true,
          allowedPurposes: true,
          status: true,
          rowVersion: true
        }
      });
      revisionPayloadHash = canonicalJsonHash(task);
      return {
        id: input.taskDefinitionId,
        previousStatus: "DRAFT",
        status: "ACTIVE",
        aggregateVersion,
        correlationId: tenant.correlationId
      };
    }
  });
}

export async function approveAIPromptVersion(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: ApproveAIPromptVersionInput,
  options: AICommandOptions = {}
): Promise<ApproveAIPromptVersionResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.taskDefinitionId, "taskDefinitionId");
  assertUuid(input.promptVersionId, "promptVersionId");
  assertExpectedVersion(input.expectedVersion);
  const aggregateVersion = input.expectedVersion + 1;
  const request = { ...input };

  return executeIdempotentKernelCommand<ApproveAIPromptVersionResult>(prisma, {
    tenant,
    scope: "ai.prompt-version.approve",
    idempotencyKey,
    request,
    responseStatus: 200,
    ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
    audit: {
      action: "AI_PROMPT_STATUS_CHANGED",
      resourceType: "AI_PROMPT_VERSION",
      resourceId: input.promptVersionId,
      summary: { previousStatus: "DRAFT", status: "APPROVED", aggregateVersion }
    },
    event: {
      source: AI_EVENT_SOURCE,
      type: "ai.prompt.status.changed.v1",
      subject: `ai-prompt-version/${input.promptVersionId}`,
      aggregateType: "AI_PROMPT_VERSION",
      aggregateId: input.promptVersionId,
      aggregateVersion,
      classification: "CONFIDENTIAL",
      payload: {
        id: input.promptVersionId,
        aggregateVersion,
        previousStatus: "DRAFT",
        status: "APPROVED",
        domain: AI_DOMAIN
      }
    },
    execute: async (transaction) => {
      const updated = await transaction.aIPromptVersion.updateMany({
        where: {
          id: input.promptVersionId,
          organizationId: tenant.organizationId,
          taskDefinitionId: input.taskDefinitionId,
          status: "DRAFT",
          rowVersion: input.expectedVersion
        },
        data: { status: "APPROVED", rowVersion: { increment: 1 } }
      });
      if (updated.count !== 1) {
        const exists = await transaction.aIPromptVersion.findFirst({
          where: {
            id: input.promptVersionId,
            organizationId: tenant.organizationId,
            taskDefinitionId: input.taskDefinitionId
          },
          select: { id: true }
        });
        if (exists === null) {
          throw new AIGovernanceInvalidReferenceError(
            "AI Prompt Version was not found for the Task in the active organization."
          );
        }
        throw new OptimisticConcurrencyError();
      }
      return {
        id: input.promptVersionId,
        taskDefinitionId: input.taskDefinitionId,
        previousStatus: "DRAFT",
        status: "APPROVED",
        aggregateVersion,
        correlationId: tenant.correlationId
      };
    }
  });
}

export async function executeSyntheticAITask(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: ExecuteSyntheticAITaskInput,
  options: AICommandOptions = {}
): Promise<ExecuteSyntheticAITaskResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.taskDefinitionId, "taskDefinitionId");
  assertUuid(input.promptVersionId, "promptVersionId");
  assertUuid(input.sourceId, "sourceId");
  const request = {
    taskDefinitionId: input.taskDefinitionId,
    promptVersionId: input.promptVersionId,
    purpose: normalizePurpose(input.purpose),
    sourceType: sourceType(input.sourceType),
    sourceId: input.sourceId
  };
  const runId = randomUUID();
  const candidateId = randomUUID();
  const usageId = randomUUID();
  let candidateRevisionHash: string | undefined;

  return executeIdempotentKernelCommand<ExecuteSyntheticAITaskResult>(prisma, {
    tenant,
    scope: "ai.synthetic-run.execute",
    idempotencyKey,
    request,
    responseStatus: 201,
    ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
    audit: (response) => [
      {
        action: "AI_RUN_COMPLETED",
        resourceType: "AI_RUN",
        resourceId: response.runId,
        summary: { status: response.runStatus, aggregateVersion: response.runVersion }
      },
      {
        action: "AI_CANDIDATE_CREATED",
        resourceType: "AI_OUTPUT_CANDIDATE",
        resourceId: response.candidate.id,
        summary: { status: response.candidate.status, aggregateVersion: 1 }
      }
    ],
    revision: (response) => {
      if (candidateRevisionHash === undefined) {
        throw new Error("Synthetic Candidate revision context was not loaded in the transaction.");
      }
      return {
        entityType: "AI_OUTPUT_CANDIDATE",
        entityId: response.candidate.id,
        entityVersion: 1,
        payloadHash: candidateRevisionHash,
        changeSummary: { operation: "CREATE", status: "GENERATED", aggregateVersion: 1 }
      };
    },
    event: (response) => [
      {
        source: AI_EVENT_SOURCE,
        type: "ai.run.completed.v1",
        subject: `ai-run/${response.runId}`,
        aggregateType: "AI_RUN",
        aggregateId: response.runId,
        aggregateVersion: response.runVersion,
        classification: "CONFIDENTIAL",
        payload: {
          runId: response.runId,
          candidateId: response.candidate.id,
          taskDefinitionId: request.taskDefinitionId,
          promptVersionId: request.promptVersionId,
          contextSnapshotId: response.contextSnapshotId,
          modelRegistryId: SYNTHETIC_MODEL_ID,
          aggregateVersion: response.runVersion,
          runStatus: response.runStatus,
          candidateStatus: response.candidate.status,
          domain: AI_DOMAIN
        }
      },
      {
        source: AI_EVENT_SOURCE,
        type: "ai.candidate.created.v1",
        subject: `ai-output-candidate/${response.candidate.id}`,
        aggregateType: "AI_OUTPUT_CANDIDATE",
        aggregateId: response.candidate.id,
        aggregateVersion: 1,
        classification: "CONFIDENTIAL",
        payload: {
          runId: response.runId,
          candidateId: response.candidate.id,
          taskDefinitionId: request.taskDefinitionId,
          promptVersionId: request.promptVersionId,
          contextSnapshotId: response.contextSnapshotId,
          modelRegistryId: SYNTHETIC_MODEL_ID,
          aggregateVersion: 1,
          runStatus: response.runStatus,
          candidateStatus: response.candidate.status,
          domain: AI_DOMAIN
        }
      }
    ],
    execute: async (transaction) => {
      const task = await transaction.aITaskDefinition.findFirst({
        where: { id: request.taskDefinitionId, organizationId: tenant.organizationId }
      });
      if (task === null) {
        throw new AIGovernanceInvalidReferenceError(
          "AI Task Definition was not found in the active organization."
        );
      }
      if (task.status !== "ACTIVE") {
        throw new AIGovernanceExecutionError(
          "AI_TASK_NOT_ACTIVE",
          "AI Task Definition must be ACTIVE for execution."
        );
      }
      const prompt = await transaction.aIPromptVersion.findFirst({
        where: {
          id: request.promptVersionId,
          organizationId: tenant.organizationId,
          taskDefinitionId: request.taskDefinitionId
        }
      });
      if (prompt === null) {
        throw new AIGovernanceInvalidReferenceError(
          "AI Prompt Version was not found for the Task in the active organization."
        );
      }
      if (prompt.status !== "APPROVED") {
        throw new AIGovernanceExecutionError(
          "AI_PROMPT_NOT_APPROVED",
          "AI Prompt Version must be APPROVED for execution."
        );
      }
      const model = await transaction.aIModelRegistry.findUnique({
        where: { id: SYNTHETIC_MODEL_ID }
      });
      const capabilities = model?.capabilities;
      if (
        model === null ||
        model.status !== "ACTIVE" ||
        model.providerKey !== SYNTHETIC_PROVIDER_KEY ||
        model.modelKey !== SYNTHETIC_MODEL_KEY ||
        model.modelVersion !== SYNTHETIC_MODEL_VERSION ||
        capabilities === null ||
        Array.isArray(capabilities) ||
        typeof capabilities !== "object" ||
        capabilities["executorType"] !== "SYNTHETIC_STUB" ||
        capabilities["deterministic"] !== true ||
        capabilities["networkAccess"] !== false ||
        capabilities["providerSdk"] !== false ||
        capabilities["externalTools"] !== false ||
        capabilities["costMode"] !== "ZERO"
      ) {
        throw new AIGovernanceExecutionError(
          "AI_MODEL_NOT_ACTIVE",
          "The fixed Synthetic Model Registry entry is not ACTIVE."
        );
      }
      if (!allowsPurpose(task.allowedPurposes, request.purpose)) {
        throw new AIGovernanceExecutionError(
          "AI_PURPOSE_NOT_ALLOWED",
          "The requested purpose is not allowed by the AI Task Definition."
        );
      }

      const context = await loadSyntheticContext(
        transaction,
        tenant.organizationId,
        request.sourceType,
        request.sourceId
      );
      if (!validatesLocalJsonSchema(task.inputSchema, context)) {
        throw new AIGovernanceExecutionError(
          "AI_INPUT_SCHEMA_VALIDATION_FAILED",
          "The server-built synthetic context does not satisfy the Task input schema."
        );
      }
      const snapshotHash = canonicalJsonHash(context);
      const snapshotLockKey = [
        tenant.organizationId,
        request.sourceType,
        request.sourceId,
        snapshotHash
      ].join(":");
      await transaction.$queryRaw<Array<{ locked: boolean }>>`
        SELECT TRUE AS "locked"
        FROM (
          SELECT pg_advisory_xact_lock(
            hashtextextended(${snapshotLockKey}, 0::bigint)
          )
        ) AS acquired
      `;
      const contextSnapshot = await transaction.aIContextSnapshot.upsert({
        where: {
          organizationId_sourceType_sourceId_snapshotHash: {
            organizationId: tenant.organizationId,
            sourceType: request.sourceType,
            sourceId: request.sourceId,
            snapshotHash
          }
        },
        update: {},
        create: {
          organizationId: tenant.organizationId,
          sourceType: request.sourceType,
          sourceId: request.sourceId,
          snapshotHash
        }
      });
      const requested = await transaction.aIRun.create({
        data: {
          id: runId,
          organizationId: tenant.organizationId,
          taskDefinitionId: request.taskDefinitionId,
          promptVersionId: request.promptVersionId,
          modelRegistryId: SYNTHETIC_MODEL_ID,
          contextSnapshotId: contextSnapshot.id,
          correlationId: tenant.correlationId
        }
      });
      const startedAt = new Date();
      const started = await transaction.aIRun.updateMany({
        where: { id: requested.id, organizationId: tenant.organizationId, status: "REQUESTED", rowVersion: 1 },
        data: { status: "RUNNING", startedAt, rowVersion: { increment: 1 } }
      });
      if (started.count !== 1) throw new OptimisticConcurrencyError();

      const execution = executeDeterministicSyntheticTask({
        taskKey: task.key,
        purpose: request.purpose,
        promptHash: prompt.templateHash,
        context,
        contextSnapshotHash: snapshotHash
      });
      if (!validatesLocalJsonSchema(task.outputSchema, execution.payload)) {
        throw new AIGovernanceExecutionError(
          "AI_OUTPUT_SCHEMA_VALIDATION_FAILED",
          "The synthetic Candidate does not satisfy the Task output schema."
        );
      }
      await transaction.aIOutputCandidate.create({
        data: {
          id: candidateId,
          organizationId: tenant.organizationId,
          runId,
          candidateType: "SYNTHETIC_RESULT",
          payload: execution.payload as Prisma.InputJsonObject,
          payloadHash: execution.payloadHash
        }
      });
      await transaction.aIUsageRecord.create({
        data: {
          id: usageId,
          organizationId: tenant.organizationId,
          runId,
          executorType: "SYNTHETIC_STUB",
          inputUnits: execution.inputUnits,
          outputUnits: execution.outputUnits,
          latencyMs: 0,
          estimatedCost: new Prisma.Decimal(0),
          currency: "USD"
        }
      });
      const completed = await transaction.aIRun.updateMany({
        where: { id: runId, organizationId: tenant.organizationId, status: "RUNNING", rowVersion: 2 },
        data: { status: "COMPLETED", completedAt: new Date(), rowVersion: { increment: 1 } }
      });
      if (completed.count !== 1) throw new OptimisticConcurrencyError();

      candidateRevisionHash = canonicalJsonHash({
        candidateId,
        candidatePayloadHash: execution.payloadHash,
        runId,
        taskDefinitionId: task.id,
        promptVersionId: prompt.id,
        contextSnapshotId: contextSnapshot.id,
        modelRegistryId: SYNTHETIC_MODEL_ID,
        status: "GENERATED",
        aggregateVersion: 1
      });
      return {
        runId,
        runStatus: "COMPLETED",
        runVersion: 3,
        contextSnapshotId: contextSnapshot.id,
        candidate: { id: candidateId, type: "SYNTHETIC_RESULT", status: "GENERATED", version: 1 },
        usage: {
          id: usageId,
          executorType: "SYNTHETIC_STUB",
          inputUnits: execution.inputUnits,
          outputUnits: execution.outputUnits,
          latencyMs: 0,
          estimatedCost: "0.000000",
          currency: "USD"
        },
        correlationId: tenant.correlationId
      };
    }
  });
}
