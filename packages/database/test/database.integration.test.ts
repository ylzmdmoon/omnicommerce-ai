import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  RLS_MANIFEST,
  withTenantTransaction
} from "@omnicommerce/database";
import { OrganizationMemberRepository } from "@omnicommerce/database/tenant-context";
import { PrismaClient } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";

const ownerDatabaseUrl =
  process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const prisma =
  ownerDatabaseUrl === undefined
    ? new PrismaClient()
    : new PrismaClient({ datasourceUrl: ownerDatabaseUrl });
const createdUserIds: string[] = [];
const createdOrganizationIds: string[] = [];
const createdPermissionKeys: string[] = [];
const createdAIModelIds: string[] = [];

function tenantContext(organizationId: string): TenantContext {
  return {
    organizationId,
    actorId: null,
    correlationId: randomUUID()
  };
}

async function createUser(): Promise<{ id: string }> {
  const user = await prisma.userAccount.create({
    data: {
      emailNormalized: `cw002-${randomUUID()}@example.invalid`,
      displayName: "CW-002 synthetic user"
    },
    select: { id: true }
  });
  createdUserIds.push(user.id);
  return user;
}

async function createOrganization(): Promise<{ id: string }> {
  const organization = await prisma.organization.create({
    data: { name: `CW-002 synthetic organization ${randomUUID()}` },
    select: { id: true }
  });
  createdOrganizationIds.push(organization.id);
  return organization;
}

async function createAIModel(): Promise<{ id: string }> {
  const model = await prisma.aIModelRegistry.create({
    data: {
      providerKey: "synthetic",
      modelKey: `fixture-${randomUUID()}`,
      modelVersion: "v1",
      displayName: "Synthetic database fixture",
      capabilities: ["DATABASE_TEST"]
    },
    select: { id: true }
  });
  createdAIModelIds.push(model.id);
  return model;
}

async function createAIGraph(
  organizationId: string,
  modelRegistryId: string
): Promise<{
  taskId: string;
  promptId: string;
  contextId: string;
  runId: string;
}> {
  return withTenantTransaction(
    prisma,
    tenantContext(organizationId),
    async (transaction) => {
      const task = await transaction.aITaskDefinition.create({
        data: {
          organizationId,
          key: `synthetic.task_${randomUUID().replaceAll("-", "")}`,
          name: "Synthetic AI governance task",
          inputSchema: { type: "object" },
          outputSchema: { type: "object" },
          riskLevel: "LOW",
          allowedPurposes: ["DATABASE_TEST"]
        }
      });
      const prompt = await transaction.aIPromptVersion.create({
        data: {
          organizationId,
          taskDefinitionId: task.id,
          version: 1,
          templateContent: "Summarize the synthetic input.",
          templateHash: "a".repeat(64),
          variableSchema: { type: "object" }
        }
      });
      const context = await transaction.aIContextSnapshot.create({
        data: {
          organizationId,
          sourceType: "SYNTHETIC",
          sourceId: randomUUID(),
          snapshotHash: "b".repeat(64)
        }
      });
      const run = await transaction.aIRun.create({
        data: {
          organizationId,
          taskDefinitionId: task.id,
          promptVersionId: prompt.id,
          modelRegistryId,
          contextSnapshotId: context.id,
          correlationId: randomUUID()
        }
      });
      return {
        taskId: task.id,
        promptId: prompt.id,
        contextId: context.id,
        runId: run.id
      };
    }
  );
}

afterAll(async () => {
  const organizationId = { in: createdOrganizationIds };
  await prisma.aIOutputCandidate.deleteMany({ where: { organizationId } });
  await prisma.aIUsageRecord.deleteMany({ where: { organizationId } });
  await prisma.aIRun.deleteMany({ where: { organizationId } });
  await prisma.aIPromptVersion.deleteMany({ where: { organizationId } });
  await prisma.aIContextSnapshot.deleteMany({ where: { organizationId } });
  await prisma.aITaskDefinition.deleteMany({ where: { organizationId } });
  await prisma.aIModelRegistry.deleteMany({
    where: { id: { in: createdAIModelIds } }
  });
  await prisma.userAccount.deleteMany({
    where: { id: { in: createdUserIds } }
  });
  await prisma.organization.deleteMany({
    where: { id: { in: createdOrganizationIds } }
  });
  await prisma.permission.deleteMany({
    where: { key: { in: createdPermissionKeys } }
  });
  await prisma.$disconnect();
});

describe("database tenant foundation", () => {
  it("supports one user in multiple organizations without cross-tenant reads", async () => {
    const [user, organizationA, organizationB] = await Promise.all([
      createUser(),
      createOrganization(),
      createOrganization()
    ]);
    const [memberA, memberB] = await Promise.all([
      prisma.organizationMember.create({
        data: {
          organizationId: organizationA.id,
          userId: user.id
        }
      }),
      prisma.organizationMember.create({
        data: {
          organizationId: organizationB.id,
          userId: user.id
        }
      })
    ]);
    const repository = new OrganizationMemberRepository(prisma);

    await expect(
      repository.findById(tenantContext(organizationA.id), memberA.id)
    ).resolves.toMatchObject({ id: memberA.id });
    await expect(
      repository.findById(tenantContext(organizationA.id), memberB.id)
    ).resolves.toBeNull();
  });

  it("blocks assigning a role from another organization", async () => {
    const [user, organizationA, organizationB] = await Promise.all([
      createUser(),
      createOrganization(),
      createOrganization()
    ]);
    const [memberA, roleB] = await Promise.all([
      prisma.organizationMember.create({
        data: {
          organizationId: organizationA.id,
          userId: user.id
        }
      }),
      prisma.role.create({
        data: {
          organizationId: organizationB.id,
          key: "reviewer",
          name: "Reviewer"
        }
      })
    ]);

    await expect(
      prisma.memberRole.create({
        data: {
          organizationId: organizationA.id,
          memberId: memberA.id,
          roleId: roleB.id
        }
      })
    ).rejects.toMatchObject({
      code: "P2003"
    });
  });

  it("enforces stable resource:action permission keys", async () => {
    const validKey = `fixture-${randomUUID()}:read`;
    createdPermissionKeys.push(validKey);

    await expect(
      prisma.permission.create({
        data: {
          key: validKey,
          description: "Synthetic CW-002 permission"
        }
      })
    ).resolves.toMatchObject({ key: validKey });

    await expect(
      prisma.permission.create({
        data: { key: `invalid-${randomUUID()}` }
      })
    ).rejects.toBeDefined();
  });

  it("stores only a refresh-token hash in the session foundation", async () => {
    const [user, organization] = await Promise.all([
      createUser(),
      createOrganization()
    ]);
    const membership = await prisma.organizationMember.create({
      data: {
        organizationId: organization.id,
        userId: user.id
      }
    });
    const refreshTokenHash = randomUUID().replaceAll("-", "").repeat(2);

    const session = await prisma.authSession.create({
      data: {
        organizationId: organization.id,
        membershipId: membership.id,
        userId: user.id,
        refreshTokenHash,
        familyId: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000)
      }
    });

    expect(session.refreshTokenHash).toBe(refreshTokenHash);
    expect(Object.hasOwn(session, "refreshToken")).toBe(false);
  });
});

describe("CW-004E-A.1 AI Governance database foundation", () => {
  it("isolates AI runs by tenant", async () => {
    const [organizationA, organizationB, model] = await Promise.all([
      createOrganization(),
      createOrganization(),
      createAIModel()
    ]);
    const graphB = await createAIGraph(organizationB.id, model.id);

    await expect(
      withTenantTransaction(
        prisma,
        tenantContext(organizationA.id),
        (transaction) =>
          transaction.aIRun.findUnique({ where: { id: graphB.runId } })
      )
    ).resolves.toBeNull();
  });

  it("allows tenant runtime to read the global model registry", async () => {
    const [organization, model] = await Promise.all([
      createOrganization(),
      createAIModel()
    ]);

    await expect(
      withTenantTransaction(
        prisma,
        tenantContext(organization.id),
        (transaction) =>
          transaction.aIModelRegistry.findUnique({ where: { id: model.id } })
      )
    ).resolves.toMatchObject({
      id: model.id,
      providerKey: "synthetic"
    });
  });

  it("prevents the owner from modifying prompt content or version", async () => {
    const [organization, model] = await Promise.all([
      createOrganization(),
      createAIModel()
    ]);
    const graph = await createAIGraph(organization.id, model.id);

    await expect(
      prisma.aIPromptVersion.update({
        where: { id: graph.promptId },
        data: { templateContent: "Forbidden replacement content." }
      })
    ).rejects.toThrow(/CW004E_PROMPT_VERSION_IMMUTABLE/u);
    await expect(
      prisma.aIPromptVersion.update({
        where: { id: graph.promptId },
        data: { version: 2 }
      })
    ).rejects.toThrow(/CW004E_PROMPT_VERSION_IMMUTABLE/u);
  });

  it("enforces the AI run state machine", async () => {
    const [organization, model] = await Promise.all([
      createOrganization(),
      createAIModel()
    ]);
    const graph = await createAIGraph(organization.id, model.id);

    await expect(
      prisma.aIRun.update({
        where: { id: graph.runId },
        data: { status: "COMPLETED" }
      })
    ).rejects.toThrow(/CW004E_AI_RUN_STATE_CONFLICT/u);
    await prisma.aIRun.update({
      where: { id: graph.runId },
      data: { status: "RUNNING", startedAt: new Date(), rowVersion: 2 }
    });
    await prisma.aIRun.update({
      where: { id: graph.runId },
      data: { status: "COMPLETED", completedAt: new Date(), rowVersion: 3 }
    });
    await expect(
      prisma.aIRun.update({
        where: { id: graph.runId },
        data: { status: "RUNNING" }
      })
    ).rejects.toThrow(/CW004E_AI_RUN_STATE_CONFLICT/u);
  });

  it("enforces the AI output candidate state machine", async () => {
    const [organization, model] = await Promise.all([
      createOrganization(),
      createAIModel()
    ]);
    const graph = await createAIGraph(organization.id, model.id);
    const rejectedCandidate = await prisma.aIOutputCandidate.create({
      data: {
        organizationId: organization.id,
        runId: graph.runId,
        candidateType: "SYNTHETIC_RESULT",
        payload: { outcome: "review" },
        payloadHash: "c".repeat(64)
      }
    });

    await expect(
      prisma.aIOutputCandidate.update({
        where: { id: rejectedCandidate.id },
        data: { status: "ACCEPTED" }
      })
    ).rejects.toThrow(/CW004E_AI_CANDIDATE_STATE_CONFLICT/u);
    await prisma.aIOutputCandidate.update({
      where: { id: rejectedCandidate.id },
      data: { status: "REVIEW_REQUIRED", rowVersion: 2 }
    });
    await prisma.aIOutputCandidate.update({
      where: { id: rejectedCandidate.id },
      data: {
        status: "REJECTED",
        reviewedBy: randomUUID(),
        reviewedAt: new Date(),
        rowVersion: 3
      }
    });
    await expect(
      prisma.aIOutputCandidate.update({
        where: { id: rejectedCandidate.id },
        data: { status: "ACCEPTED" }
      })
    ).rejects.toThrow(/CW004E_AI_CANDIDATE_STATE_CONFLICT/u);

    const archivedCandidate = await prisma.aIOutputCandidate.create({
      data: {
        organizationId: organization.id,
        runId: graph.runId,
        candidateType: "SYNTHETIC_RESULT",
        payload: { outcome: "accept" },
        payloadHash: "d".repeat(64)
      }
    });
    await prisma.aIOutputCandidate.update({
      where: { id: archivedCandidate.id },
      data: { status: "REVIEW_REQUIRED", rowVersion: 2 }
    });
    await prisma.aIOutputCandidate.update({
      where: { id: archivedCandidate.id },
      data: {
        status: "ACCEPTED",
        reviewedBy: randomUUID(),
        reviewedAt: new Date(),
        rowVersion: 3
      }
    });
    await prisma.aIOutputCandidate.update({
      where: { id: archivedCandidate.id },
      data: { status: "ARCHIVED", archivedAt: new Date(), rowVersion: 4 }
    });
    await expect(
      prisma.aIOutputCandidate.update({
        where: { id: archivedCandidate.id },
        data: { status: "GENERATED" }
      })
    ).rejects.toThrow(/CW004E_AI_CANDIDATE_STATE_CONFLICT/u);
  });

  it("keeps candidates structurally disconnected from Fact and Evidence revisions", async () => {
    const forbiddenColumns = await prisma.$queryRaw<
      Array<{ column: string }>
    >`
      SELECT column_name AS "column"
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'ai_output_candidate'
        AND column_name IN ('fact_revision_id', 'evidence_revision_id')
    `;
    const referencedTables = await prisma.$queryRaw<
      Array<{ table: string }>
    >`
      SELECT confrelid::regclass::text AS "table"
      FROM pg_constraint
      WHERE conrelid = 'ai_output_candidate'::regclass
        AND contype = 'f'
    `;
    const contextContentColumns = await prisma.$queryRaw<
      Array<{ column: string }>
    >`
      SELECT column_name AS "column"
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'ai_context_snapshot'
        AND column_name IN (
          'fact_content', 'document_content', 'prompt_content', 'ai_output'
        )
    `;

    expect(forbiddenColumns).toEqual([]);
    expect(referencedTables.map(({ table }) => table)).not.toContain(
      "knowledge_fact_revision"
    );
    expect(referencedTables.map(({ table }) => table)).not.toContain(
      "knowledge_evidence_revision"
    );
    expect(contextContentColumns).toEqual([]);
  });

  it("registers all six tenant AI tables in the RLS manifest", () => {
    const aiTables = RLS_MANIFEST.map(({ table }) => table).filter((table) =>
      table.startsWith("ai_")
    );
    expect(aiTables.sort()).toEqual(
      [
        "ai_context_snapshot",
        "ai_output_candidate",
        "ai_prompt_version",
        "ai_run",
        "ai_task_definition",
        "ai_usage_record"
      ].sort()
    );
  });
});
