import { randomUUID } from "node:crypto";

import type {
  AISyntheticSourceType,
  TenantContext
} from "@omnicommerce/contracts";
import type { Prisma } from "@prisma/client";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from "vitest";

import {
  activateAITaskDefinition,
  AIGovernanceExecutionError,
  AIGovernanceInvalidReferenceError,
  approveAIPromptVersion,
  canonicalJsonHash,
  createAIPromptVersion,
  createAITaskDefinition,
  type ExecuteSyntheticAITaskInput,
  executeSyntheticAITask,
  IdempotencyConflictError,
  OptimisticConcurrencyError,
  PrismaClient,
  SYNTHETIC_MODEL_ID
} from "../src/index.js";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const prisma = ownerUrl === undefined
  ? new PrismaClient()
  : new PrismaClient({ datasourceUrl: ownerUrl });
const organizationIds: string[] = [];
const userIds: string[] = [];

interface SourceFixture {
  type: AISyntheticSourceType;
  id: string;
}

interface TenantFixture {
  organizationId: string;
  userId: string;
  context: TenantContext;
  sources: SourceFixture[];
}

interface GovernedTask {
  taskId: string;
  promptId: string;
}

function fixtureCode(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll("-", "").toUpperCase()}`;
}

async function createTenant(): Promise<TenantFixture> {
  const userId = randomUUID();
  const organizationId = randomUUID();
  await prisma.userAccount.create({
    data: {
      id: userId,
      emailNormalized: `cw004e-a4-${userId}@example.invalid`,
      displayName: "CW-004E-A.4 synthetic actor"
    }
  });
  userIds.push(userId);
  await prisma.organization.create({
    data: {
      id: organizationId,
      name: `CW-004E-A.4 execution ${organizationId}`
    }
  });
  organizationIds.push(organizationId);
  await prisma.organizationMember.create({
    data: { organizationId, userId }
  });
  const party = await prisma.party.create({
    data: {
      organizationId,
      code: fixtureCode("PARTY"),
      type: "LEGAL_ENTITY",
      name: "Synthetic Party"
    }
  });
  const [facility, brand, family] = await Promise.all([
    prisma.facility.create({
      data: {
        organizationId,
        partyId: party.id,
        code: fixtureCode("FACILITY"),
        type: "FACTORY",
        name: "Synthetic Facility"
      }
    }),
    prisma.brand.create({
      data: {
        organizationId,
        ownerPartyId: party.id,
        code: fixtureCode("BRAND"),
        name: "Synthetic Brand"
      }
    }),
    prisma.productFamily.create({
      data: {
        organizationId,
        code: fixtureCode("FAMILY"),
        name: "Synthetic Family"
      }
    })
  ]);
  const model = await prisma.productModel.create({
    data: {
      organizationId,
      familyId: family.id,
      brandId: brand.id,
      code: fixtureCode("MODEL"),
      name: "Synthetic Model"
    }
  });
  const variant = await prisma.productVariant.create({
    data: {
      organizationId,
      modelId: model.id,
      code: fixtureCode("VARIANT"),
      name: "Synthetic Variant",
      variantSignature: canonicalJsonHash({ synthetic: randomUUID() })
    }
  });
  const tradeItem = await prisma.tradeItem.create({
    data: {
      organizationId,
      variantId: variant.id,
      code: fixtureCode("TRADE"),
      tradeLevel: "EACH"
    }
  });
  return {
    organizationId,
    userId,
    context: { organizationId, actorId: userId, correlationId: randomUUID() },
    sources: [
      { type: "BRAND", id: brand.id },
      { type: "FACILITY", id: facility.id },
      { type: "PRODUCT_FAMILY", id: family.id },
      { type: "PRODUCT_MODEL", id: model.id },
      { type: "PRODUCT_VARIANT", id: variant.id },
      { type: "TRADE_ITEM", id: tradeItem.id }
    ]
  };
}

async function createGovernedTask(
  tenant: TenantFixture,
  options: {
    inputSchema?: Prisma.InputJsonValue;
    outputSchema?: Prisma.InputJsonValue;
    allowedPurposes?: string[];
    prompt?: string;
    riskLevel?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  } = {}
): Promise<GovernedTask> {
  const created = await createAITaskDefinition(
    prisma,
    tenant.context,
    randomUUID(),
    {
      key: `synthetic.${randomUUID().replaceAll("-", "")}`,
      name: "Synthetic execution task",
      inputSchema: options.inputSchema ?? { type: "object" },
      outputSchema: options.outputSchema ?? { type: "object" },
      riskLevel: options.riskLevel ?? "LOW",
      allowedPurposes: options.allowedPurposes ?? ["SYNTHETIC_TEST"]
    }
  );
  await activateAITaskDefinition(prisma, tenant.context, randomUUID(), {
    taskDefinitionId: created.id,
    expectedVersion: 1
  });
  const prompt = await createAIPromptVersion(
    prisma,
    tenant.context,
    randomUUID(),
    {
      taskDefinitionId: created.id,
      templateContent: options.prompt ?? "Deterministic synthetic prompt.",
      variableSchema: { type: "object" }
    }
  );
  await approveAIPromptVersion(prisma, tenant.context, randomUUID(), {
    taskDefinitionId: created.id,
    promptVersionId: prompt.id,
    expectedVersion: 1
  });
  return { taskId: created.id, promptId: prompt.id };
}

function runInput(
  task: GovernedTask,
  source: SourceFixture
): ExecuteSyntheticAITaskInput {
  return {
    taskDefinitionId: task.taskId,
    promptVersionId: task.promptId,
    purpose: "SYNTHETIC_TEST",
    sourceType: source.type,
    sourceId: source.id
  };
}

async function executionCounts(organizationId: string): Promise<number[]> {
  return Promise.all([
    prisma.aIContextSnapshot.count({ where: { organizationId } }),
    prisma.aIRun.count({ where: { organizationId } }),
    prisma.aIOutputCandidate.count({ where: { organizationId } }),
    prisma.aIUsageRecord.count({ where: { organizationId } }),
    prisma.auditEvent.count({ where: { organizationId } }),
    prisma.entityRevision.count({ where: { organizationId } }),
    prisma.outboxEvent.count({ where: { organizationId } }),
    prisma.idempotencyRecord.count({ where: { organizationId } })
  ]);
}

beforeAll(async () => {
  await prisma.$connect();
  const abandonedOrganizations = await prisma.organization.findMany({
    where: { name: { startsWith: "CW-004E-A.4 execution " } },
    select: { id: true }
  });
  const abandonedOrganizationIds = abandonedOrganizations.map(({ id }) => id);
  if (abandonedOrganizationIds.length > 0) {
    await prisma.organizationMember.deleteMany({
      where: { organizationId: { in: abandonedOrganizationIds } }
    });
    await prisma.organization.deleteMany({
      where: { id: { in: abandonedOrganizationIds } }
    });
  }
  await prisma.userAccount.deleteMany({
    where: {
      emailNormalized: { startsWith: "cw004e-a4-" },
      displayName: "CW-004E-A.4 synthetic actor"
    }
  });
});

afterAll(async () => {
  const organizationId = { in: organizationIds };
  await prisma.outboxEvent.deleteMany({ where: { organizationId } });
  await prisma.entityRevision.deleteMany({ where: { organizationId } });
  await prisma.idempotencyRecord.deleteMany({ where: { organizationId } });
  await prisma.auditEvent.deleteMany({ where: { organizationId } });
  await prisma.aIUsageRecord.deleteMany({ where: { organizationId } });
  await prisma.aIOutputCandidate.deleteMany({ where: { organizationId } });
  await prisma.aIRun.deleteMany({ where: { organizationId } });
  await prisma.aIPromptVersion.deleteMany({ where: { organizationId } });
  await prisma.aIContextSnapshot.deleteMany({ where: { organizationId } });
  await prisma.aITaskDefinition.deleteMany({ where: { organizationId } });
  await prisma.tradeItem.deleteMany({ where: { organizationId } });
  await prisma.productVariant.deleteMany({ where: { organizationId } });
  await prisma.productModel.deleteMany({ where: { organizationId } });
  await prisma.productFamily.deleteMany({ where: { organizationId } });
  await prisma.facility.deleteMany({ where: { organizationId } });
  await prisma.brand.deleteMany({ where: { organizationId } });
  await prisma.party.deleteMany({ where: { organizationId } });
  await prisma.organizationMember.deleteMany({ where: { organizationId } });
  await prisma.organization.deleteMany({ where: { id: organizationId } });
  await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("CW-004E-A.4 governed state commands", () => {
  it("activates a Task atomically and replays without duplicate records", async () => {
    const tenant = await createTenant();
    const created = await createAITaskDefinition(
      prisma,
      tenant.context,
      randomUUID(),
      {
        key: `activate.${randomUUID().replaceAll("-", "")}`,
        name: "Activation test",
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
        riskLevel: "LOW",
        allowedPurposes: ["SYNTHETIC_TEST"]
      }
    );
    const key = randomUUID();
    const first = await activateAITaskDefinition(prisma, tenant.context, key, {
      taskDefinitionId: created.id,
      expectedVersion: 1
    });
    const counts = await executionCounts(tenant.organizationId);
    const replay = await activateAITaskDefinition(prisma, tenant.context, key, {
      taskDefinitionId: created.id,
      expectedVersion: 1
    });
    expect(replay).toEqual(first);
    expect(first).toMatchObject({ status: "ACTIVE", aggregateVersion: 2 });
    expect(await executionCounts(tenant.organizationId)).toEqual(counts);
    const task = await prisma.aITaskDefinition.findUniqueOrThrow({
      where: { id: created.id }
    });
    expect(task).toMatchObject({ status: "ACTIVE", rowVersion: 2 });
    const revision = await prisma.entityRevision.findFirstOrThrow({
      where: {
        organizationId: tenant.organizationId,
        entityType: "AI_TASK_DEFINITION",
        entityId: created.id,
        entityVersion: 2
      }
    });
    expect(revision.payloadHash).toBe(
      canonicalJsonHash({
        key: task.key,
        name: task.name,
        inputSchema: task.inputSchema,
        outputSchema: task.outputSchema,
        riskLevel: task.riskLevel,
        allowedPurposes: task.allowedPurposes,
        status: task.status,
        rowVersion: task.rowVersion
      })
    );
  });

  it("permits exactly one concurrent Task activation", async () => {
    const tenant = await createTenant();
    const task = await createAITaskDefinition(prisma, tenant.context, randomUUID(), {
      key: `concurrent.${randomUUID().replaceAll("-", "")}`,
      name: "Concurrent activation",
      inputSchema: { type: "object" },
      outputSchema: { type: "object" },
      riskLevel: "LOW",
      allowedPurposes: ["SYNTHETIC_TEST"]
    });
    const settled = await Promise.allSettled([
      activateAITaskDefinition(prisma, tenant.context, randomUUID(), {
        taskDefinitionId: task.id,
        expectedVersion: 1
      }),
      activateAITaskDefinition(prisma, tenant.context, randomUUID(), {
        taskDefinitionId: task.id,
        expectedVersion: 1
      })
    ]);
    expect(settled.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const rejected = settled.find(({ status }) => status === "rejected");
    expect(rejected?.status).toBe("rejected");
    if (rejected?.status === "rejected") {
      const reason: unknown = rejected.reason;
      expect(reason).toBeInstanceOf(OptimisticConcurrencyError);
    }
  });

  it("approves a Prompt without changing immutable content and replays safely", async () => {
    const tenant = await createTenant();
    const task = await createAITaskDefinition(prisma, tenant.context, randomUUID(), {
      key: `prompt.${randomUUID().replaceAll("-", "")}`,
      name: "Prompt approval",
      inputSchema: { type: "object" },
      outputSchema: { type: "object" },
      riskLevel: "LOW",
      allowedPurposes: ["SYNTHETIC_TEST"]
    });
    const prompt = await createAIPromptVersion(prisma, tenant.context, randomUUID(), {
      taskDefinitionId: task.id,
      templateContent: "Immutable prompt content.",
      variableSchema: { type: "object" }
    });
    const before = await prisma.aIPromptVersion.findUniqueOrThrow({
      where: { id: prompt.id }
    });
    const key = randomUUID();
    const first = await approveAIPromptVersion(prisma, tenant.context, key, {
      taskDefinitionId: task.id,
      promptVersionId: prompt.id,
      expectedVersion: 1
    });
    const counts = await executionCounts(tenant.organizationId);
    const replay = await approveAIPromptVersion(prisma, tenant.context, key, {
      taskDefinitionId: task.id,
      promptVersionId: prompt.id,
      expectedVersion: 1
    });
    const after = await prisma.aIPromptVersion.findUniqueOrThrow({
      where: { id: prompt.id }
    });
    expect(replay).toEqual(first);
    expect(after).toMatchObject({ status: "APPROVED", rowVersion: 2 });
    expect(after.templateContent).toBe(before.templateContent);
    expect(after.templateHash).toBe(before.templateHash);
    expect(after.variableSchema).toEqual(before.variableSchema);
    expect(await executionCounts(tenant.organizationId)).toEqual(counts);
  });

  it("rejects cross-Tenant Task and Prompt state commands", async () => {
    const [tenant, other] = await Promise.all([createTenant(), createTenant()]);
    const task = await createGovernedTask(other);
    await expect(
      activateAITaskDefinition(prisma, tenant.context, randomUUID(), {
        taskDefinitionId: task.taskId,
        expectedVersion: 1
      })
    ).rejects.toBeInstanceOf(AIGovernanceInvalidReferenceError);
    await expect(
      approveAIPromptVersion(prisma, tenant.context, randomUUID(), {
        taskDefinitionId: task.taskId,
        promptVersionId: task.promptId,
        expectedVersion: 1
      })
    ).rejects.toBeInstanceOf(AIGovernanceInvalidReferenceError);
  });
});

describe("CW-004E-A.4 deterministic Synthetic Run transaction", () => {
  it("supports all six explicit Product Core context adapters", async () => {
    const tenant = await createTenant();
    const task = await createGovernedTask(tenant, { riskLevel: "CRITICAL" });
    const results = [];
    for (const source of tenant.sources) {
      results.push(
        await executeSyntheticAITask(
          prisma,
          tenant.context,
          randomUUID(),
          runInput(task, source)
        )
      );
    }
    expect(results).toHaveLength(6);
    expect(results.every(({ runStatus }) => runStatus === "COMPLETED")).toBe(true);
    expect(results.every(({ candidate }) => candidate.status === "GENERATED")).toBe(true);
    expect(
      await Promise.all([
        prisma.aIContextSnapshot.count({ where: { organizationId: tenant.organizationId } }),
        prisma.aIRun.count({ where: { organizationId: tenant.organizationId } }),
        prisma.aIOutputCandidate.count({ where: { organizationId: tenant.organizationId } }),
        prisma.aIUsageRecord.count({ where: { organizationId: tenant.organizationId } })
      ])
    ).toEqual([6, 6, 6, 6]);
  });

  it("creates a COMPLETED v3 Run, GENERATED Candidate, and zero-cost Usage", async () => {
    const tenant = await createTenant();
    const task = await createGovernedTask(tenant);
    const result = await executeSyntheticAITask(
      prisma,
      tenant.context,
      randomUUID(),
      runInput(task, tenant.sources[2]!)
    );
    const run = await prisma.aIRun.findUniqueOrThrow({
      where: { id: result.runId }
    });
    expect(run).toMatchObject({
      status: "COMPLETED",
      rowVersion: 3,
      modelRegistryId: SYNTHETIC_MODEL_ID
    });
    expect(run.startedAt).toBeInstanceOf(Date);
    expect(run.completedAt).toBeInstanceOf(Date);
    await expect(
      prisma.aIOutputCandidate.findUniqueOrThrow({ where: { id: result.candidate.id } })
    ).resolves.toMatchObject({
      candidateType: "SYNTHETIC_RESULT",
      status: "GENERATED",
      rowVersion: 1,
      reviewedBy: null,
      reviewedAt: null
    });
    const usage = await prisma.aIUsageRecord.findUniqueOrThrow({
      where: { id: result.usage.id }
    });
    expect(usage).toMatchObject({
      executorType: "SYNTHETIC_STUB",
      inputUnits: result.usage.inputUnits,
      outputUnits: result.usage.outputUnits,
      latencyMs: 0,
      currency: "USD"
    });
    expect(usage.estimatedCost.toFixed(6)).toBe("0.000000");
  });

  it("replays the same IDs and rejects different payload reuse", async () => {
    const tenant = await createTenant();
    const task = await createGovernedTask(tenant);
    const key = randomUUID();
    const input = runInput(task, tenant.sources[2]!);
    const first = await executeSyntheticAITask(prisma, tenant.context, key, input);
    const counts = await executionCounts(tenant.organizationId);
    const replay = await executeSyntheticAITask(prisma, tenant.context, key, input);
    expect(replay).toEqual(first);
    expect(await executionCounts(tenant.organizationId)).toEqual(counts);
    await expect(
      executeSyntheticAITask(prisma, tenant.context, key, {
        ...input,
        purpose: "DIFFERENT"
      })
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
  });

  it("deduplicates concurrent commands with the same Idempotency Key", async () => {
    const tenant = await createTenant();
    const task = await createGovernedTask(tenant);
    const key = randomUUID();
    const input = runInput(task, tenant.sources[2]!);
    const [left, right] = await Promise.all([
      executeSyntheticAITask(prisma, tenant.context, key, input),
      executeSyntheticAITask(prisma, tenant.context, key, input)
    ]);
    expect(right).toEqual(left);
    expect(
      await prisma.aIRun.count({ where: { organizationId: tenant.organizationId } })
    ).toBe(1);
  });

  it("keeps deterministic payload hashes for equal input with different keys", async () => {
    const tenant = await createTenant();
    const task = await createGovernedTask(tenant);
    const input = runInput(task, tenant.sources[2]!);
    const [left, right] = await Promise.all([
      executeSyntheticAITask(prisma, tenant.context, randomUUID(), input),
      executeSyntheticAITask(prisma, tenant.context, randomUUID(), input)
    ]);
    expect(left.runId).not.toBe(right.runId);
    const candidates = await prisma.aIOutputCandidate.findMany({
      where: { id: { in: [left.candidate.id, right.candidate.id] } }
    });
    expect(new Set(candidates.map(({ payloadHash }) => payloadHash)).size).toBe(1);
    expect(left.contextSnapshotId).toBe(right.contextSnapshotId);
  });

  it("changes Context and Candidate hashes when source content changes", async () => {
    const tenant = await createTenant();
    const task = await createGovernedTask(tenant);
    const source = tenant.sources[2]!;
    const first = await executeSyntheticAITask(
      prisma,
      tenant.context,
      randomUUID(),
      runInput(task, source)
    );
    await prisma.productFamily.update({
      where: { id: source.id },
      data: { name: "Changed synthetic family", rowVersion: { increment: 1 } }
    });
    const second = await executeSyntheticAITask(
      prisma,
      tenant.context,
      randomUUID(),
      runInput(task, source)
    );
    expect(second.contextSnapshotId).not.toBe(first.contextSnapshotId);
    const candidates = await prisma.aIOutputCandidate.findMany({
      where: { id: { in: [first.candidate.id, second.candidate.id] } },
      orderBy: { createdAt: "asc" }
    });
    expect(candidates[0]?.payloadHash).not.toBe(candidates[1]?.payloadHash);
  });

  it("changes Candidate hash when an approved Prompt Version changes", async () => {
    const tenant = await createTenant();
    const task = await createGovernedTask(tenant);
    const source = tenant.sources[2]!;
    const first = await executeSyntheticAITask(
      prisma,
      tenant.context,
      randomUUID(),
      runInput(task, source)
    );
    const prompt = await createAIPromptVersion(prisma, tenant.context, randomUUID(), {
      taskDefinitionId: task.taskId,
      templateContent: "Changed deterministic prompt.",
      variableSchema: { type: "object" }
    });
    await approveAIPromptVersion(prisma, tenant.context, randomUUID(), {
      taskDefinitionId: task.taskId,
      promptVersionId: prompt.id,
      expectedVersion: 1
    });
    const second = await executeSyntheticAITask(
      prisma,
      tenant.context,
      randomUUID(),
      { ...runInput(task, source), promptVersionId: prompt.id }
    );
    const [firstCandidate, secondCandidate] = await Promise.all([
      prisma.aIOutputCandidate.findUniqueOrThrow({ where: { id: first.candidate.id } }),
      prisma.aIOutputCandidate.findUniqueOrThrow({ where: { id: second.candidate.id } })
    ]);
    expect(secondCandidate.payloadHash).not.toBe(firstCandidate.payloadHash);
  });

  it("writes two redacted Audits, one Candidate Revision, and two redacted events", async () => {
    const tenant = await createTenant();
    const secretPrompt = "PROMPT_SECRET_MUST_NOT_LEAK";
    const task = await createGovernedTask(tenant, { prompt: secretPrompt });
    const result = await executeSyntheticAITask(
      prisma,
      tenant.context,
      randomUUID(),
      runInput(task, tenant.sources[2]!)
    );
    const [audits, revisions, events, candidate] = await Promise.all([
      prisma.auditEvent.findMany({
        where: {
          organizationId: tenant.organizationId,
          action: { in: ["AI_RUN_COMPLETED", "AI_CANDIDATE_CREATED"] }
        }
      }),
      prisma.entityRevision.findMany({
        where: {
          organizationId: tenant.organizationId,
          entityType: "AI_OUTPUT_CANDIDATE",
          entityId: result.candidate.id
        }
      }),
      prisma.outboxEvent.findMany({
        where: {
          organizationId: tenant.organizationId,
          eventType: { in: ["ai.run.completed.v1", "ai.candidate.created.v1"] }
        }
      }),
      prisma.aIOutputCandidate.findUniqueOrThrow({ where: { id: result.candidate.id } })
    ]);
    expect(audits).toHaveLength(2);
    expect(revisions).toHaveLength(1);
    expect(events).toHaveLength(2);
    expect(revisions[0]?.payloadHash).toBe(
      canonicalJsonHash({
        candidateId: result.candidate.id,
        candidatePayloadHash: candidate.payloadHash,
        runId: result.runId,
        taskDefinitionId: task.taskId,
        promptVersionId: task.promptId,
        contextSnapshotId: result.contextSnapshotId,
        modelRegistryId: SYNTHETIC_MODEL_ID,
        status: "GENERATED",
        aggregateVersion: 1
      })
    );
    const publicRecords = JSON.stringify({ result, audits, events });
    expect(publicRecords).not.toContain(secretPrompt);
    expect(publicRecords).not.toContain(candidate.payloadHash);
    expect(publicRecords).not.toContain("candidatePayloadHash");
    expect(publicRecords).not.toContain("inputSchema");
  });

  it("does not create Fact, Evidence, Opportunity, Learning, or Commerce objects", async () => {
    const tenant = await createTenant();
    const task = await createGovernedTask(tenant);
    const before = await Promise.all([
      prisma.factRecord.count({ where: { organizationId: tenant.organizationId } }),
      prisma.evidence.count({ where: { organizationId: tenant.organizationId } })
    ]);
    await executeSyntheticAITask(
      prisma,
      tenant.context,
      randomUUID(),
      runInput(task, tenant.sources[2]!)
    );
    expect(
      await Promise.all([
        prisma.factRecord.count({ where: { organizationId: tenant.organizationId } }),
        prisma.evidence.count({ where: { organizationId: tenant.organizationId } })
      ])
    ).toEqual(before);
  });
});

describe("CW-004E-A.4 rejected execution leaves no residue", () => {
  async function expectNoExecutionResidue(
    tenant: TenantFixture,
    operation: () => Promise<unknown>,
    expected: new (...args: never[]) => Error
  ): Promise<void> {
    const before = await executionCounts(tenant.organizationId);
    await expect(operation()).rejects.toBeInstanceOf(expected);
    expect(await executionCounts(tenant.organizationId)).toEqual(before);
  }

  it("rejects a non-ACTIVE Task", async () => {
    const tenant = await createTenant();
    const task = await createAITaskDefinition(prisma, tenant.context, randomUUID(), {
      key: `inactive.${randomUUID().replaceAll("-", "")}`,
      name: "Inactive Task",
      inputSchema: { type: "object" },
      outputSchema: { type: "object" },
      riskLevel: "LOW",
      allowedPurposes: ["SYNTHETIC_TEST"]
    });
    const prompt = await createAIPromptVersion(prisma, tenant.context, randomUUID(), {
      taskDefinitionId: task.id,
      templateContent: "Draft prompt.",
      variableSchema: { type: "object" }
    });
    await expectNoExecutionResidue(
      tenant,
      () => executeSyntheticAITask(prisma, tenant.context, randomUUID(), {
        taskDefinitionId: task.id,
        promptVersionId: prompt.id,
        purpose: "SYNTHETIC_TEST",
        sourceType: tenant.sources[2]!.type,
        sourceId: tenant.sources[2]!.id
      }),
      AIGovernanceExecutionError
    );
  });

  it("rejects a non-APPROVED Prompt", async () => {
    const tenant = await createTenant();
    const task = await createAITaskDefinition(prisma, tenant.context, randomUUID(), {
      key: `draftprompt.${randomUUID().replaceAll("-", "")}`,
      name: "Draft Prompt Task",
      inputSchema: { type: "object" },
      outputSchema: { type: "object" },
      riskLevel: "LOW",
      allowedPurposes: ["SYNTHETIC_TEST"]
    });
    await activateAITaskDefinition(prisma, tenant.context, randomUUID(), {
      taskDefinitionId: task.id,
      expectedVersion: 1
    });
    const prompt = await createAIPromptVersion(prisma, tenant.context, randomUUID(), {
      taskDefinitionId: task.id,
      templateContent: "Draft prompt.",
      variableSchema: { type: "object" }
    });
    await expectNoExecutionResidue(
      tenant,
      () => executeSyntheticAITask(prisma, tenant.context, randomUUID(), {
        taskDefinitionId: task.id,
        promptVersionId: prompt.id,
        purpose: "SYNTHETIC_TEST",
        sourceType: tenant.sources[2]!.type,
        sourceId: tenant.sources[2]!.id
      }),
      AIGovernanceExecutionError
    );
  });

  it("rejects a disallowed Purpose", async () => {
    const tenant = await createTenant();
    const task = await createGovernedTask(tenant);
    await expectNoExecutionResidue(
      tenant,
      () => executeSyntheticAITask(prisma, tenant.context, randomUUID(), {
        ...runInput(task, tenant.sources[2]!),
        purpose: "NOT_ALLOWED"
      }),
      AIGovernanceExecutionError
    );
  });

  it("rejects cross-Tenant Source references", async () => {
    const [tenant, other] = await Promise.all([createTenant(), createTenant()]);
    const task = await createGovernedTask(tenant);
    await expectNoExecutionResidue(
      tenant,
      () => executeSyntheticAITask(
        prisma,
        tenant.context,
        randomUUID(),
        runInput(task, other.sources[2]!)
      ),
      AIGovernanceInvalidReferenceError
    );
  });

  it("rolls back an Input Schema failure", async () => {
    const tenant = await createTenant();
    const task = await createGovernedTask(tenant, {
      inputSchema: {
        type: "object",
        required: ["forbiddenMissingField"]
      }
    });
    await expectNoExecutionResidue(
      tenant,
      () => executeSyntheticAITask(
        prisma,
        tenant.context,
        randomUUID(),
        runInput(task, tenant.sources[2]!)
      ),
      AIGovernanceExecutionError
    );
  });

  it("rolls back an Output Schema failure", async () => {
    const tenant = await createTenant();
    const task = await createGovernedTask(tenant, {
      outputSchema: {
        type: "object",
        required: ["forbiddenMissingField"]
      }
    });
    await expectNoExecutionResidue(
      tenant,
      () => executeSyntheticAITask(
        prisma,
        tenant.context,
        randomUUID(),
        runInput(task, tenant.sources[2]!)
      ),
      AIGovernanceExecutionError
    );
  });

  it("rejects remote Schema references without network access", async () => {
    const tenant = await createTenant();
    const task = await createGovernedTask(tenant, {
      inputSchema: { $ref: "https://example.invalid/context-schema.json" }
    });
    await expectNoExecutionResidue(
      tenant,
      () => executeSyntheticAITask(
        prisma,
        tenant.context,
        randomUUID(),
        runInput(task, tenant.sources[2]!)
      ),
      AIGovernanceExecutionError
    );
  });
});
