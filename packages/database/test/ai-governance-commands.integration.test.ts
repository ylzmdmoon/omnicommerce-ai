import { createHash, randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  AIGovernanceInvalidReferenceError,
  AIGovernanceValidationError,
  AITaskDefinitionKeyConflictError,
  canonicalJsonHash,
  createAIPromptVersion,
  createAITaskDefinition,
  type CreateAITaskDefinitionInput,
  IdempotencyConflictError,
  OptimisticConcurrencyError,
  PrismaClient,
  transitionAIOutputCandidate,
  withTenantTransaction
} from "@omnicommerce/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerDatabaseUrl =
  process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const prisma =
  ownerDatabaseUrl === undefined
    ? new PrismaClient()
    : new PrismaClient({ datasourceUrl: ownerDatabaseUrl });
const organizationIds: string[] = [];
const userIds: string[] = [];
let modelRegistryId: string;

interface TenantFixture {
  context: TenantContext;
  organizationId: string;
  userId: string;
}

interface CandidateFixture {
  candidateId: string;
  payloadHash: string;
  taskDefinitionId: string;
}

async function createTenant(): Promise<TenantFixture> {
  const userId = randomUUID();
  const organizationId = randomUUID();
  await prisma.userAccount.create({
    data: {
      id: userId,
      emailNormalized: `cw004e-a21-${userId}@example.invalid`,
      displayName: "CW-004E-A.2.1 synthetic actor"
    }
  });
  await prisma.organization.create({
    data: {
      id: organizationId,
      name: `CW-004E-A.2.1 synthetic tenant ${organizationId}`
    }
  });
  await prisma.organizationMember.create({
    data: { organizationId, userId }
  });
  userIds.push(userId);
  organizationIds.push(organizationId);
  return {
    organizationId,
    userId,
    context: {
      organizationId,
      actorId: userId,
      correlationId: randomUUID()
    }
  };
}

function taskInput(
  key = `task.${randomUUID().replaceAll("-", "")}`
): CreateAITaskDefinitionInput {
  return {
    key,
    name: "Synthetic governed AI task",
    inputSchema: {
      type: "object",
      properties: { sourceId: { type: "string", format: "uuid" } }
    },
    outputSchema: {
      type: "object",
      properties: { summary: { type: "string" } }
    },
    riskLevel: "LOW" as const,
    allowedPurposes: ["DATABASE_TEST"]
  };
}

async function createDirectTask(tenant: TenantFixture): Promise<string> {
  const task = await withTenantTransaction(
    prisma,
    tenant.context,
    (transaction) =>
      transaction.aITaskDefinition.create({
        data: {
          organizationId: tenant.organizationId,
          ...taskInput()
        }
      })
  );
  return task.id;
}

async function createCandidate(
  tenant: TenantFixture,
  status: "GENERATED" | "REVIEW_REQUIRED" = "GENERATED",
  payload: object = { synthetic: true }
): Promise<CandidateFixture> {
  const payloadHash = canonicalJsonHash(payload);
  return withTenantTransaction(prisma, tenant.context, async (transaction) => {
    const task = await transaction.aITaskDefinition.create({
      data: {
        organizationId: tenant.organizationId,
        ...taskInput()
      }
    });
    const prompt = await transaction.aIPromptVersion.create({
      data: {
        organizationId: tenant.organizationId,
        taskDefinitionId: task.id,
        version: 1,
        templateContent: "Synthetic fixture prompt.",
        templateHash: "a".repeat(64),
        variableSchema: { type: "object" }
      }
    });
    const context = await transaction.aIContextSnapshot.create({
      data: {
        organizationId: tenant.organizationId,
        sourceType: "SYNTHETIC",
        sourceId: randomUUID(),
        snapshotHash: "b".repeat(64)
      }
    });
    const run = await transaction.aIRun.create({
      data: {
        organizationId: tenant.organizationId,
        taskDefinitionId: task.id,
        promptVersionId: prompt.id,
        modelRegistryId,
        contextSnapshotId: context.id,
        correlationId: tenant.context.correlationId
      }
    });
    const candidate = await transaction.aIOutputCandidate.create({
      data: {
        organizationId: tenant.organizationId,
        runId: run.id,
        candidateType: "SYNTHETIC_RESULT",
        payload,
        payloadHash
      }
    });
    if (status === "REVIEW_REQUIRED") {
      await transaction.aIOutputCandidate.update({
        where: { id: candidate.id },
        data: { status, rowVersion: 2 }
      });
    }
    return {
      candidateId: candidate.id,
      payloadHash,
      taskDefinitionId: task.id
    };
  });
}

async function kernelCounts(organizationId: string): Promise<number[]> {
  return Promise.all([
    prisma.auditEvent.count({ where: { organizationId } }),
    prisma.entityRevision.count({ where: { organizationId } }),
    prisma.outboxEvent.count({ where: { organizationId } }),
    prisma.idempotencyRecord.count({ where: { organizationId } })
  ]);
}

beforeAll(async () => {
  await prisma.$connect();
  const model = await prisma.aIModelRegistry.create({
    data: {
      providerKey: "synthetic",
      modelKey: `cw004e-a21-${randomUUID()}`,
      modelVersion: "v1",
      displayName: "CW-004E-A.2.1 synthetic model",
      capabilities: ["DATABASE_TEST"]
    }
  });
  modelRegistryId = model.id;
});

afterAll(async () => {
  const organizationId = { in: organizationIds };
  await prisma.outboxEvent.deleteMany({ where: { organizationId } });
  await prisma.entityRevision.deleteMany({ where: { organizationId } });
  await prisma.idempotencyRecord.deleteMany({ where: { organizationId } });
  await prisma.auditEvent.deleteMany({ where: { organizationId } });
  await prisma.aIOutputCandidate.deleteMany({ where: { organizationId } });
  await prisma.aIUsageRecord.deleteMany({ where: { organizationId } });
  await prisma.aIRun.deleteMany({ where: { organizationId } });
  await prisma.aIPromptVersion.deleteMany({ where: { organizationId } });
  await prisma.aIContextSnapshot.deleteMany({ where: { organizationId } });
  await prisma.aITaskDefinition.deleteMany({ where: { organizationId } });
  await prisma.organizationMember.deleteMany({ where: { organizationId } });
  await prisma.organization.deleteMany({ where: { id: organizationId } });
  await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
  if (modelRegistryId !== undefined) {
    await prisma.aIModelRegistry.delete({ where: { id: modelRegistryId } });
  }
  await prisma.$disconnect();
});

describe("CW-004E-A.2.1 AI Governance Command Foundation", () => {
  it("creates an AI Task with Audit, Revision, Outbox, and Idempotency atomically", async () => {
    const tenant = await createTenant();
    const input = taskInput();

    const result = await createAITaskDefinition(
      prisma,
      tenant.context,
      randomUUID(),
      input
    );

    await expect(
      prisma.aITaskDefinition.findUniqueOrThrow({ where: { id: result.id } })
    ).resolves.toMatchObject({
      organizationId: tenant.organizationId,
      key: input.key,
      name: input.name,
      status: "DRAFT",
      rowVersion: 1
    });
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual([
      1, 1, 1, 1
    ]);
    const audit = await prisma.auditEvent.findFirstOrThrow({
      where: { organizationId: tenant.organizationId }
    });
    expect(audit).toMatchObject({
      actorId: tenant.userId,
      action: "AI_TASK_CREATED",
      resourceType: "AI_TASK_DEFINITION",
      resourceId: result.id,
      summary: { status: "DRAFT", aggregateVersion: 1 }
    });
    const revision = await prisma.entityRevision.findFirstOrThrow({
      where: { organizationId: tenant.organizationId }
    });
    expect(revision).toMatchObject({
      entityType: "AI_TASK_DEFINITION",
      entityId: result.id,
      entityVersion: 1,
      payloadHash: canonicalJsonHash(input),
      changeSummary: {
        operation: "CREATE",
        status: "DRAFT",
        aggregateVersion: 1
      }
    });
    expect(JSON.stringify(audit.summary)).not.toContain(input.key);
    expect(JSON.stringify(revision.changeSummary)).not.toContain(input.key);
    await expect(
      prisma.outboxEvent.findFirstOrThrow({
        where: { organizationId: tenant.organizationId }
      })
    ).resolves.toMatchObject({
      eventType: "ai.task.created.v1",
      aggregateVersion: 1,
      payload: {
        id: result.id,
        aggregateVersion: 1,
        status: "DRAFT",
        domain: "AI_GOVERNANCE"
      }
    });
  });

  it("binds the Task Revision hash to every normalized Schema and governance field", async () => {
    const base = taskInput("task.revision-hash");
    const inputs = [
      base,
      { ...base, name: "Changed governed AI task" },
      { ...base, inputSchema: { type: "object", required: ["sourceId"] } },
      { ...base, outputSchema: { type: "object", required: ["summary"] } },
      { ...base, riskLevel: "HIGH" as const },
      { ...base, allowedPurposes: ["SECOND_DATABASE_TEST"] }
    ];
    const hashes: string[] = [];

    for (const input of inputs) {
      const tenant = await createTenant();
      const result = await createAITaskDefinition(
        prisma,
        tenant.context,
        randomUUID(),
        input
      );
      const revision = await prisma.entityRevision.findFirstOrThrow({
        where: {
          organizationId: tenant.organizationId,
          entityId: result.id
        }
      });
      expect(revision.payloadHash).toBe(canonicalJsonHash(input));
      hashes.push(revision.payloadHash);
    }

    expect(new Set(hashes).size).toBe(inputs.length);
  });

  it("replays Create AI Task for the same Idempotency Key and payload", async () => {
    const tenant = await createTenant();
    const key = randomUUID();
    const input = taskInput();

    const first = await createAITaskDefinition(prisma, tenant.context, key, input);
    const replay = await createAITaskDefinition(prisma, tenant.context, key, input);

    expect(replay).toEqual(first);
    await expect(
      prisma.aITaskDefinition.count({
        where: { organizationId: tenant.organizationId }
      })
    ).resolves.toBe(1);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual([
      1, 1, 1, 1
    ]);
  });

  it("rejects Create AI Task Idempotency Key reuse with a different payload", async () => {
    const tenant = await createTenant();
    const key = randomUUID();
    const input = taskInput();
    await createAITaskDefinition(prisma, tenant.context, key, input);

    await expect(
      createAITaskDefinition(prisma, tenant.context, key, {
        ...input,
        name: "Different governed task"
      })
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual([
      1, 1, 1, 1
    ]);
  });

  it("maps a duplicate tenant Task key to a stable domain conflict", async () => {
    const tenant = await createTenant();
    const input = taskInput();
    await createAITaskDefinition(
      prisma,
      tenant.context,
      randomUUID(),
      input
    );

    await expect(
      createAITaskDefinition(prisma, tenant.context, randomUUID(), {
        ...input,
        name: "A second task with the same key"
      })
    ).rejects.toBeInstanceOf(AITaskDefinitionKeyConflictError);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual([
      1, 1, 1, 1
    ]);
  });

  it("creates the next immutable Prompt Version atomically without EntityRevision", async () => {
    const tenant = await createTenant();
    const taskDefinitionId = await createDirectTask(tenant);
    const templateContent = "  Normalize\r\nthis synthetic prompt.  ";

    const result = await createAIPromptVersion(
      prisma,
      tenant.context,
      randomUUID(),
      {
        taskDefinitionId,
        templateContent,
        variableSchema: { type: "object" }
      }
    );

    const normalized = "Normalize\nthis synthetic prompt.";
    await expect(
      prisma.aIPromptVersion.findUniqueOrThrow({ where: { id: result.id } })
    ).resolves.toMatchObject({
      taskDefinitionId,
      version: 1,
      templateContent: normalized,
      templateHash: createHash("sha256")
        .update(normalized, "utf8")
        .digest("hex"),
      status: "DRAFT"
    });
    expect(result.versionNo).toBe(1);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual([
      1, 0, 1, 1
    ]);
  });

  it("replays Prompt creation without consuming another version number", async () => {
    const tenant = await createTenant();
    const taskDefinitionId = await createDirectTask(tenant);
    const key = randomUUID();
    const input = {
      taskDefinitionId,
      templateContent: "Synthetic immutable prompt.",
      variableSchema: { type: "object" }
    };

    const first = await createAIPromptVersion(prisma, tenant.context, key, input);
    const replay = await createAIPromptVersion(prisma, tenant.context, key, input);

    expect(replay).toEqual(first);
    await expect(
      prisma.aIPromptVersion.findMany({
        where: { organizationId: tenant.organizationId, taskDefinitionId },
        select: { version: true }
      })
    ).resolves.toEqual([{ version: 1 }]);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual([
      1, 0, 1, 1
    ]);
  });

  it("serializes concurrent Prompt creation into unique continuous versions", async () => {
    const tenant = await createTenant();
    const taskDefinitionId = await createDirectTask(tenant);

    const results = await Promise.all([
      createAIPromptVersion(prisma, tenant.context, randomUUID(), {
        taskDefinitionId,
        templateContent: "Concurrent prompt A.",
        variableSchema: { type: "object" }
      }),
      createAIPromptVersion(prisma, tenant.context, randomUUID(), {
        taskDefinitionId,
        templateContent: "Concurrent prompt B.",
        variableSchema: { type: "object" }
      })
    ]);

    expect(results.map(({ versionNo }) => versionNo).sort()).toEqual([1, 2]);
    await expect(
      prisma.aIPromptVersion.findMany({
        where: { organizationId: tenant.organizationId, taskDefinitionId },
        orderBy: { version: "asc" },
        select: { version: true }
      })
    ).resolves.toEqual([{ version: 1 }, { version: 2 }]);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual([
      2, 0, 2, 2
    ]);
  });

  it("rejects Candidate acceptance without an authenticated actor and leaves no residue", async () => {
    const tenant = await createTenant();
    const candidate = await createCandidate(tenant, "REVIEW_REQUIRED");
    const anonymousContext: TenantContext = {
      ...tenant.context,
      actorId: null
    };
    const beforeCandidate = await prisma.aIOutputCandidate.findUniqueOrThrow({
      where: { id: candidate.candidateId }
    });
    const beforeKernel = await kernelCounts(tenant.organizationId);

    await expect(
      transitionAIOutputCandidate(prisma, anonymousContext, randomUUID(), {
        candidateId: candidate.candidateId,
        status: "ACCEPTED",
        expectedVersion: 2
      })
    ).rejects.toBeInstanceOf(AIGovernanceValidationError);

    await expect(
      prisma.aIOutputCandidate.findUniqueOrThrow({
        where: { id: candidate.candidateId }
      })
    ).resolves.toEqual(beforeCandidate);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual(
      beforeKernel
    );
  });

  it("rejects Candidate acceptance by a user who is not a member of the active organization", async () => {
    const [tenant, foreignTenant] = await Promise.all([
      createTenant(),
      createTenant()
    ]);
    const candidate = await createCandidate(tenant, "REVIEW_REQUIRED");
    const foreignActorContext: TenantContext = {
      ...tenant.context,
      actorId: foreignTenant.userId
    };
    const beforeCandidate = await prisma.aIOutputCandidate.findUniqueOrThrow({
      where: { id: candidate.candidateId }
    });
    const beforeKernel = await kernelCounts(tenant.organizationId);

    await expect(
      transitionAIOutputCandidate(
        prisma,
        foreignActorContext,
        randomUUID(),
        {
          candidateId: candidate.candidateId,
          status: "ACCEPTED",
          expectedVersion: 2
        }
      )
    ).rejects.toBeInstanceOf(AIGovernanceInvalidReferenceError);

    await expect(
      prisma.aIOutputCandidate.findUniqueOrThrow({
        where: { id: candidate.candidateId }
      })
    ).resolves.toEqual(beforeCandidate);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual(
      beforeKernel
    );
  });

  it("rejects Candidate rejection by a non-ACTIVE organization member", async () => {
    const tenant = await createTenant();
    const candidate = await createCandidate(tenant, "REVIEW_REQUIRED");
    await prisma.organizationMember.update({
      where: {
        organizationId_userId: {
          organizationId: tenant.organizationId,
          userId: tenant.userId
        }
      },
      data: { status: "SUSPENDED" }
    });
    const beforeCandidate = await prisma.aIOutputCandidate.findUniqueOrThrow({
      where: { id: candidate.candidateId }
    });
    const beforeKernel = await kernelCounts(tenant.organizationId);

    await expect(
      transitionAIOutputCandidate(prisma, tenant.context, randomUUID(), {
        candidateId: candidate.candidateId,
        status: "REJECTED",
        expectedVersion: 2
      })
    ).rejects.toBeInstanceOf(AIGovernanceInvalidReferenceError);

    await expect(
      prisma.aIOutputCandidate.findUniqueOrThrow({
        where: { id: candidate.candidateId }
      })
    ).resolves.toEqual(beforeCandidate);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual(
      beforeKernel
    );
  });

  it("executes every allowed Candidate transition with exact version increments", async () => {
    const tenant = await createTenant();
    const accepted = await createCandidate(tenant);
    const rejected = await createCandidate(tenant);

    const reviewAccepted = await transitionAIOutputCandidate(
      prisma,
      tenant.context,
      randomUUID(),
      { candidateId: accepted.candidateId, status: "REVIEW_REQUIRED", expectedVersion: 1 }
    );
    const accept = await transitionAIOutputCandidate(
      prisma,
      tenant.context,
      randomUUID(),
      { candidateId: accepted.candidateId, status: "ACCEPTED", expectedVersion: 2 }
    );
    const archive = await transitionAIOutputCandidate(
      prisma,
      tenant.context,
      randomUUID(),
      { candidateId: accepted.candidateId, status: "ARCHIVED", expectedVersion: 3 }
    );
    await transitionAIOutputCandidate(
      prisma,
      tenant.context,
      randomUUID(),
      { candidateId: rejected.candidateId, status: "REVIEW_REQUIRED", expectedVersion: 1 }
    );
    const reject = await transitionAIOutputCandidate(
      prisma,
      tenant.context,
      randomUUID(),
      { candidateId: rejected.candidateId, status: "REJECTED", expectedVersion: 2 }
    );

    expect([reviewAccepted.aggregateVersion, accept.aggregateVersion, archive.aggregateVersion]).toEqual([
      2, 3, 4
    ]);
    expect(reject.aggregateVersion).toBe(3);
    const acceptedRecord = await prisma.aIOutputCandidate.findUniqueOrThrow({
      where: { id: accepted.candidateId }
    });
    expect(acceptedRecord).toMatchObject({
      status: "ARCHIVED",
      rowVersion: 4,
      reviewedBy: tenant.userId
    });
    expect(acceptedRecord.reviewedAt).toBeInstanceOf(Date);
    const rejectedRecord = await prisma.aIOutputCandidate.findUniqueOrThrow({
      where: { id: rejected.candidateId }
    });
    expect(rejectedRecord).toMatchObject({
      status: "REJECTED",
      rowVersion: 3,
      reviewedBy: tenant.userId
    });
    expect(rejectedRecord.reviewedAt).toBeInstanceOf(Date);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual([
      5, 5, 5, 5
    ]);
  });

  it("binds Candidate Revision hashes to each actual Candidate payload hash without disclosure", async () => {
    const tenant = await createTenant();
    const firstCandidate = await createCandidate(tenant, "GENERATED", {
      result: "first"
    });
    const secondCandidate = await createCandidate(tenant, "GENERATED", {
      result: "second"
    });

    const firstResponse = await transitionAIOutputCandidate(
      prisma,
      tenant.context,
      randomUUID(),
      {
        candidateId: firstCandidate.candidateId,
        status: "REVIEW_REQUIRED",
        expectedVersion: 1
      }
    );
    const secondResponse = await transitionAIOutputCandidate(
      prisma,
      tenant.context,
      randomUUID(),
      {
        candidateId: secondCandidate.candidateId,
        status: "REVIEW_REQUIRED",
        expectedVersion: 1
      }
    );
    const [firstRevision, secondRevision, audits, events, idempotency] =
      await Promise.all([
        prisma.entityRevision.findFirstOrThrow({
          where: {
            organizationId: tenant.organizationId,
            entityId: firstCandidate.candidateId,
            entityVersion: 2
          }
        }),
        prisma.entityRevision.findFirstOrThrow({
          where: {
            organizationId: tenant.organizationId,
            entityId: secondCandidate.candidateId,
            entityVersion: 2
          }
        }),
        prisma.auditEvent.findMany({
          where: { organizationId: tenant.organizationId },
          select: { summary: true }
        }),
        prisma.outboxEvent.findMany({
          where: { organizationId: tenant.organizationId },
          select: { payload: true }
        }),
        prisma.idempotencyRecord.findMany({
          where: { organizationId: tenant.organizationId },
          select: { responsePayload: true }
        })
      ]);

    expect(firstRevision.payloadHash).toBe(
      canonicalJsonHash({
        candidateId: firstCandidate.candidateId,
        candidatePayloadHash: firstCandidate.payloadHash,
        previousStatus: "GENERATED",
        status: "REVIEW_REQUIRED",
        aggregateVersion: 2
      })
    );
    expect(secondRevision.payloadHash).toBe(
      canonicalJsonHash({
        candidateId: secondCandidate.candidateId,
        candidatePayloadHash: secondCandidate.payloadHash,
        previousStatus: "GENERATED",
        status: "REVIEW_REQUIRED",
        aggregateVersion: 2
      })
    );
    expect(firstRevision.payloadHash).not.toBe(secondRevision.payloadHash);
    const publicRecords = JSON.stringify({
      firstResponse,
      secondResponse,
      audits,
      events,
      idempotency
    });
    expect(publicRecords).not.toContain(firstCandidate.payloadHash);
    expect(publicRecords).not.toContain(secondCandidate.payloadHash);
    expect(publicRecords).not.toContain("candidatePayloadHash");
  });

  it("replays a Candidate transition without duplicate Kernel records", async () => {
    const tenant = await createTenant();
    const candidate = await createCandidate(tenant);
    const key = randomUUID();
    const input = {
      candidateId: candidate.candidateId,
      status: "REVIEW_REQUIRED" as const,
      expectedVersion: 1
    };

    const first = await transitionAIOutputCandidate(
      prisma,
      tenant.context,
      key,
      input
    );
    const replay = await transitionAIOutputCandidate(
      prisma,
      tenant.context,
      key,
      input
    );

    expect(replay).toEqual(first);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual([
      1, 1, 1, 1
    ]);
  });

  it("rejects Candidate Idempotency Key reuse with a different payload", async () => {
    const tenant = await createTenant();
    const candidate = await createCandidate(tenant);
    const key = randomUUID();
    await transitionAIOutputCandidate(prisma, tenant.context, key, {
      candidateId: candidate.candidateId,
      status: "REVIEW_REQUIRED",
      expectedVersion: 1
    });

    await expect(
      transitionAIOutputCandidate(prisma, tenant.context, key, {
        candidateId: candidate.candidateId,
        status: "ACCEPTED",
        expectedVersion: 2
      })
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual([
      1, 1, 1, 1
    ]);
  });

  it("allows exactly one concurrent Candidate transition winner", async () => {
    const tenant = await createTenant();
    const candidate = await createCandidate(tenant, "REVIEW_REQUIRED");

    const results = await Promise.allSettled([
      transitionAIOutputCandidate(prisma, tenant.context, randomUUID(), {
        candidateId: candidate.candidateId,
        status: "ACCEPTED",
        expectedVersion: 2
      }),
      transitionAIOutputCandidate(prisma, tenant.context, randomUUID(), {
        candidateId: candidate.candidateId,
        status: "ACCEPTED",
        expectedVersion: 2
      })
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(({ status }) => status === "rejected");
    expect(rejected?.status).toBe("rejected");
    if (rejected?.status !== "rejected") {
      throw new Error("Expected one rejected concurrent transition.");
    }
    expect(rejected.reason as unknown).toBeInstanceOf(
      OptimisticConcurrencyError
    );
    await expect(
      prisma.aIOutputCandidate.findUniqueOrThrow({
        where: { id: candidate.candidateId }
      })
    ).resolves.toMatchObject({ status: "ACCEPTED", rowVersion: 3 });
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual([
      1, 1, 1, 1
    ]);
  });

  it("rolls back Prompt, Audit, Outbox, and Idempotency after a post-mutation failure", async () => {
    const tenant = await createTenant();
    const taskDefinitionId = await createDirectTask(tenant);
    const before = await kernelCounts(tenant.organizationId);

    await expect(
      createAIPromptVersion(
        prisma,
        tenant.context,
        randomUUID(),
        {
          taskDefinitionId,
          templateContent: "This prompt must roll back.",
          variableSchema: { type: "object" }
        },
        { causationId: "invalid-causation-id" }
      )
    ).rejects.toBeDefined();

    await expect(
      prisma.aIPromptVersion.count({
        where: { organizationId: tenant.organizationId, taskDefinitionId }
      })
    ).resolves.toBe(0);
    await expect(kernelCounts(tenant.organizationId)).resolves.toEqual(before);
  });

  it("prevents Tenant A from referencing or transitioning Tenant B AI objects", async () => {
    const [tenantA, tenantB] = await Promise.all([createTenant(), createTenant()]);
    const taskB = await createDirectTask(tenantB);
    const candidateB = await createCandidate(tenantB);

    await expect(
      createAIPromptVersion(prisma, tenantA.context, randomUUID(), {
        taskDefinitionId: taskB,
        templateContent: "Cross-tenant prompt.",
        variableSchema: { type: "object" }
      })
    ).rejects.toBeInstanceOf(AIGovernanceInvalidReferenceError);
    await expect(
      transitionAIOutputCandidate(prisma, tenantA.context, randomUUID(), {
        candidateId: candidateB.candidateId,
        status: "REVIEW_REQUIRED",
        expectedVersion: 1
      })
    ).rejects.toBeInstanceOf(AIGovernanceInvalidReferenceError);
    await expect(kernelCounts(tenantA.organizationId)).resolves.toEqual([
      0, 0, 0, 0
    ]);
  });

  it("keeps Schema, Prompt, and Candidate bodies out of Audit, Revision, Outbox, and responses", async () => {
    const tenant = await createTenant();
    const schemaMarker = `SCHEMA_SECRET_${randomUUID()}`;
    const promptMarker = `PROMPT_SECRET_${randomUUID()}`;
    const candidateMarker = `CANDIDATE_SECRET_${randomUUID()}`;
    const task = await createAITaskDefinition(
      prisma,
      tenant.context,
      randomUUID(),
      {
        ...taskInput(),
        inputSchema: { type: "object", marker: schemaMarker },
        outputSchema: { type: "object", marker: schemaMarker },
        allowedPurposes: [schemaMarker]
      }
    );
    await createAIPromptVersion(prisma, tenant.context, randomUUID(), {
      taskDefinitionId: task.id,
      templateContent: promptMarker,
      variableSchema: { type: "object" }
    });
    const candidate = await createCandidate(tenant, "GENERATED", {
      marker: candidateMarker
    });
    await transitionAIOutputCandidate(prisma, tenant.context, randomUUID(), {
      candidateId: candidate.candidateId,
      status: "REVIEW_REQUIRED",
      expectedVersion: 1
    });

    const [audits, revisions, events, idempotency] = await Promise.all([
      prisma.auditEvent.findMany({
        where: { organizationId: tenant.organizationId },
        select: { summary: true }
      }),
      prisma.entityRevision.findMany({
        where: { organizationId: tenant.organizationId },
        select: { changeSummary: true }
      }),
      prisma.outboxEvent.findMany({
        where: { organizationId: tenant.organizationId },
        select: { payload: true }
      }),
      prisma.idempotencyRecord.findMany({
        where: { organizationId: tenant.organizationId },
        select: { responsePayload: true }
      })
    ]);
    const governedRecords = JSON.stringify({ audits, revisions, events, idempotency });
    expect(governedRecords).not.toContain(schemaMarker);
    expect(governedRecords).not.toContain(promptMarker);
    expect(governedRecords).not.toContain(candidateMarker);
    expect(governedRecords).not.toMatch(/inputSchema|outputSchema|templateContent|payloadHash/u);
  });

  it("does not create Fact, Evidence, or Opportunity objects when a Candidate is accepted", async () => {
    const tenant = await createTenant();
    const candidate = await createCandidate(tenant, "REVIEW_REQUIRED");
    const before = await Promise.all([
      prisma.factRecord.count({ where: { organizationId: tenant.organizationId } }),
      prisma.evidence.count({ where: { organizationId: tenant.organizationId } })
    ]);

    await transitionAIOutputCandidate(prisma, tenant.context, randomUUID(), {
      candidateId: candidate.candidateId,
      status: "ACCEPTED",
      expectedVersion: 2
    });

    await expect(
      Promise.all([
        prisma.factRecord.count({ where: { organizationId: tenant.organizationId } }),
        prisma.evidence.count({ where: { organizationId: tenant.organizationId } })
      ])
    ).resolves.toEqual(before);
    const opportunityTables = await prisma.$queryRaw<
      Array<{ tableName: string | null }>
    >`
      SELECT to_regclass('public.intelligence_opportunity_hypothesis')::text
        AS "tableName"
    `;
    expect(opportunityTables).toEqual([{ tableName: null }]);
  });
});
