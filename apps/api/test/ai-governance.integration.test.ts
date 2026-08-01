import { createHash, randomUUID } from "node:crypto";
import type { Server } from "node:http";

import { HttpException, type INestApplication } from "@nestjs/common";
import type {
  AICommandResponse,
  AuthTokenResponse,
  CreateAITaskDefinitionRequest,
  ExecuteSyntheticAIRunResponse,
  TenantContext
} from "@omnicommerce/contracts";
import {
  canonicalJsonHash,
  PrismaClient,
  transitionAIOutputCandidate
} from "@omnicommerce/database";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { AppModule } from "../src/app.module.js";
import { AIGovernanceService } from "../src/ai-governance/ai-governance.service.js";
import { PasswordService } from "../src/auth/password.service.js";
import { DependencyHealthService } from "../src/dependency-health.service.js";

const PASSWORD = "synthetic CW-004E-A.3 HTTP password";
const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

describe("CW-004E-A.3 AI Governance HTTP command surface", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaClient;
  let service: AIGovernanceService;
  let accessToken: string;
  let organizationId: string;
  let otherOrganizationId: string;
  let actorId: string;
  let roleId: string;
  let runId: string;
  let otherTaskId: string;
  let productFamilyId: string;

  const auth = (): { Authorization: string } => ({
    Authorization: `Bearer ${accessToken}`
  });

  const tenant = (): TenantContext => ({
    organizationId,
    actorId,
    correlationId: randomUUID()
  });

  const taskBody = (
    key = `synthetic.task.${randomUUID()}`
  ): CreateAITaskDefinitionRequest => ({
    key,
    name: "Synthetic governed task",
    inputSchema: { type: "object", required: ["subjectId"] },
    outputSchema: { type: "object", required: ["summary"] },
    riskLevel: "MEDIUM",
    allowedPurposes: ["SYNTHETIC_TEST"]
  });

  async function createCandidate(): Promise<{
    id: string;
    payload: Record<string, unknown>;
  }> {
    const payload = {
      summary: `Synthetic candidate ${randomUUID()}`,
      classification: "TEST_ONLY"
    };
    const candidate = await prisma.aIOutputCandidate.create({
      data: {
        organizationId,
        runId,
        candidateType: "SYNTHETIC_RESULT",
        payload,
        payloadHash: canonicalJsonHash(payload)
      }
    });
    return { id: candidate.id, payload };
  }

  async function makeReviewRequired(candidateId: string): Promise<void> {
    await transitionAIOutputCandidate(
      prisma,
      tenant(),
      randomUUID(),
      {
        candidateId,
        status: "REVIEW_REQUIRED",
        expectedVersion: 1
      }
    );
  }

  async function createApprovedTaskViaHttp(
    overrides: Partial<CreateAITaskDefinitionRequest> = {}
  ): Promise<{
    taskId: string;
    promptId: string;
  }> {
    const createdTask = await request(server)
      .post("/api/v1/ai/task-definitions")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        ...taskBody(),
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
        ...overrides
      })
      .expect(201);
    const taskId = (createdTask.body as AICommandResponse).data.id;
    await request(server)
      .post(`/api/v1/ai/task-definitions/${taskId}/activate`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    const createdPrompt = await request(server)
      .post(`/api/v1/ai/task-definitions/${taskId}/prompt-versions`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        templateContent: "Deterministic HTTP synthetic prompt.",
        variableSchema: { type: "object" }
      })
      .expect(201);
    const promptId = (createdPrompt.body as AICommandResponse).data.id;
    await request(server)
      .post(
        `/api/v1/ai/task-definitions/${taskId}/prompt-versions/${promptId}/approve`
      )
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    return { taskId, promptId };
  }

  async function kernelCounts(candidateId: string): Promise<number[]> {
    return Promise.all([
      prisma.auditEvent.count({
        where: { organizationId, resourceId: candidateId }
      }),
      prisma.entityRevision.count({
        where: {
          organizationId,
          entityType: "AI_OUTPUT_CANDIDATE",
          entityId: candidateId
        }
      }),
      prisma.outboxEvent.count({
        where: {
          organizationId,
          aggregateType: "AI_OUTPUT_CANDIDATE",
          aggregateId: candidateId
        }
      }),
      prisma.idempotencyRecord.count({
        where: {
          organizationId,
          scope: "ai.output-candidate.transition"
        }
      })
    ]);
  }

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.MINIO_APP_ACCESS_KEY ??= "omnicommerce-app";
    process.env.MINIO_APP_SECRET_KEY ??= "local-app-development-only";
    process.env.AUTH_JWT_SECRET = "test-placeholder-secret-with-32-characters";
    process.env.AUTH_REFRESH_COOKIE_SECURE = "false";
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DependencyHealthService)
      .useValue({
        check: () =>
          Promise.resolve({
            database: "ok",
            redis: "ok",
            objectStorage: "ok"
          })
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
    server = app.getHttpServer() as Server;
    service = app.get(AIGovernanceService);
    prisma =
      ownerUrl === undefined
        ? new PrismaClient()
        : new PrismaClient({ datasourceUrl: ownerUrl });

    const [organization, otherOrganization] = await Promise.all([
      prisma.organization.create({
        data: { name: `CW-004E-A.3 HTTP ${randomUUID()}` }
      }),
      prisma.organization.create({
        data: { name: `CW-004E-A.3 HTTP other ${randomUUID()}` }
      })
    ]);
    organizationId = organization.id;
    otherOrganizationId = otherOrganization.id;
    const passwordHash = await app
      .get(PasswordService)
      .hashPassword(PASSWORD);
    const user = await prisma.userAccount.create({
      data: {
        emailNormalized: `cw004e-a3-${randomUUID()}@example.invalid`,
        displayName: "CW-004E-A.3 synthetic user",
        passwordHash
      }
    });
    actorId = user.id;
    const membership = await prisma.organizationMember.create({
      data: { organizationId, userId: actorId }
    });
    const role = await prisma.role.create({
      data: {
        organizationId,
        key: `cw004e-a3-${randomUUID()}`,
        name: "CW-004E-A.3 API role"
      }
    });
    roleId = role.id;
    await prisma.memberRole.create({
      data: { organizationId, memberId: membership.id, roleId }
    });

    const task = await prisma.aITaskDefinition.create({
      data: {
        organizationId,
        key: `fixture.task.${randomUUID()}`,
        name: "Candidate fixture task",
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
        riskLevel: "LOW",
        allowedPurposes: ["SYNTHETIC_TEST"]
      }
    });
    const prompt = await prisma.aIPromptVersion.create({
      data: {
        organizationId,
        taskDefinitionId: task.id,
        version: 1,
        templateContent: "Synthetic fixture prompt",
        templateHash: createHash("sha256")
          .update("Synthetic fixture prompt")
          .digest("hex"),
        variableSchema: { type: "object" }
      }
    });
    const model = await prisma.aIModelRegistry.create({
      data: {
        providerKey: `synthetic-${randomUUID()}`,
        modelKey: `fixture-${randomUUID()}`,
        modelVersion: "1",
        displayName: "Synthetic non-network model fixture",
        capabilities: { execution: false }
      }
    });
    const context = await prisma.aIContextSnapshot.create({
      data: {
        organizationId,
        sourceType: "SYNTHETIC_FIXTURE",
        sourceId: randomUUID(),
        snapshotHash: "a".repeat(64)
      }
    });
    const run = await prisma.aIRun.create({
      data: {
        organizationId,
        taskDefinitionId: task.id,
        promptVersionId: prompt.id,
        modelRegistryId: model.id,
        contextSnapshotId: context.id,
        correlationId: randomUUID()
      }
    });
    runId = run.id;
    const otherTask = await prisma.aITaskDefinition.create({
      data: {
        organizationId: otherOrganizationId,
        key: `other.task.${randomUUID()}`,
        name: "Other tenant task",
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
        riskLevel: "LOW",
        allowedPurposes: ["SYNTHETIC_TEST"]
      }
    });
    otherTaskId = otherTask.id;
    const family = await prisma.productFamily.create({
      data: {
        organizationId,
        code: `CW004E_A4_${randomUUID().replaceAll("-", "").toUpperCase()}`,
        name: "CW-004E-A.4 HTTP source"
      }
    });
    productFamilyId = family.id;

    const login = await request(server)
      .post("/api/v1/auth/login")
      .send({
        email: user.emailNormalized,
        password: PASSWORD,
        organizationId
      })
      .expect(200);
    accessToken = (login.body as AuthTokenResponse).data.accessToken;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it("enforces authentication and dedicated manage permission", async () => {
    const body = taskBody();
    await request(server)
      .post("/api/v1/ai/task-definitions")
      .set("Idempotency-Key", randomUUID())
      .send(body)
      .expect(401);
    await request(server)
      .post("/api/v1/ai/task-definitions")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(body)
      .expect(403);
    await prisma.rolePermission.create({
      data: {
        organizationId,
        roleId,
        permissionKey: "ai-governance:manage"
      }
    });
  });

  it("creates and replays a redacted Task response with strong ETag", async () => {
    const body = taskBody();
    const key = randomUUID();
    const first = await request(server)
      .post("/api/v1/ai/task-definitions")
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    const replay = await request(server)
      .post("/api/v1/ai/task-definitions")
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    expect(first.headers.etag).toBe('"v1"');
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(replay.body).toEqual(first.body);
    expect(first.body).not.toHaveProperty("data.inputSchema");
    expect(first.body).not.toHaveProperty("data.outputSchema");
    expect(first.body).not.toHaveProperty("data.allowedPurposes");
    expect(first.body).toMatchObject({
      data: {
        resourceType: "AI_TASK_DEFINITION",
        key: body.key,
        version: 1,
        status: "DRAFT"
      }
    });
  });

  it("rejects Task overrides, idempotency reuse, and duplicate keys", async () => {
    const body = taskBody();
    await request(server)
      .post("/api/v1/ai/task-definitions")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({ ...body, organizationId: otherOrganizationId })
      .expect(422);
    const key = randomUUID();
    await request(server)
      .post("/api/v1/ai/task-definitions")
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    const reused = await request(server)
      .post("/api/v1/ai/task-definitions")
      .set(auth())
      .set("Idempotency-Key", key)
      .send({ ...body, name: "Different task" })
      .expect(409);
    expect(reused.body).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    const duplicate = await request(server)
      .post("/api/v1/ai/task-definitions")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(body)
      .expect(409);
    expect(duplicate.body).toMatchObject({ code: "AI_TASK_KEY_CONFLICT" });
  });

  it("rejects duplicate allowed purposes after NFKC and trim normalization", async () => {
    for (const allowedPurposes of [
      ["SYNTHETIC_TEST", "SYNTHETIC_TEST"],
      ["SYNTHETIC_TEST", "  SYNTHETIC_TEST  "]
    ]) {
      const response = await request(server)
        .post("/api/v1/ai/task-definitions")
        .set(auth())
        .set("Idempotency-Key", randomUUID())
        .send({ ...taskBody(), allowedPurposes })
        .expect(422);
      expect(response.body).toMatchObject({ code: "VALIDATION_FAILED" });
    }

    const created = await request(server)
      .post("/api/v1/ai/task-definitions")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        ...taskBody(),
        allowedPurposes: ["SYNTHETIC_TEST", "  SECOND_PURPOSE  "]
      })
      .expect(201);
    expect(
      await prisma.aITaskDefinition.findUniqueOrThrow({
        where: { id: (created.body as AICommandResponse).data.id },
        select: { allowedPurposes: true }
      })
    ).toEqual({ allowedPurposes: ["SYNTHETIC_TEST", "SECOND_PURPOSE"] });
  });

  it("creates and replays immutable Prompt Versions using the Path Task id", async () => {
    const task = await request(server)
      .post("/api/v1/ai/task-definitions")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(taskBody())
      .expect(201);
    const taskId = (task.body as AICommandResponse).data.id;
    const body = {
      templateContent: "Synthetic prompt {{subjectId}}",
      variableSchema: {
        type: "object",
        properties: { subjectId: { type: "string" } }
      }
    };
    const key = randomUUID();
    const first = await request(server)
      .post(`/api/v1/ai/task-definitions/${taskId}/prompt-versions`)
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    const replay = await request(server)
      .post(`/api/v1/ai/task-definitions/${taskId}/prompt-versions`)
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    expect(first.headers.etag).toBe('"v1"');
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(replay.body).toEqual(first.body);
    expect(first.body).not.toHaveProperty("data.templateContent");
    expect(first.body).not.toHaveProperty("data.templateHash");
    expect(first.body).not.toHaveProperty("data.variableSchema");
    expect(
      await prisma.aIPromptVersion.count({
        where: { organizationId, taskDefinitionId: taskId }
      })
    ).toBe(1);
  });

  it("activates Tasks and approves Prompts with strong version headers", async () => {
    const task = await request(server)
      .post("/api/v1/ai/task-definitions")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(taskBody())
      .expect(201);
    const taskId = (task.body as AICommandResponse).data.id;
    const activated = await request(server)
      .post(`/api/v1/ai/task-definitions/${taskId}/activate`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    expect(activated.headers.etag).toBe('"v2"');
    expect(activated.headers["cache-control"]).toBe("no-store");
    const prompt = await request(server)
      .post(`/api/v1/ai/task-definitions/${taskId}/prompt-versions`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        templateContent: "Synthetic approval prompt.",
        variableSchema: { type: "object" }
      })
      .expect(201);
    const promptId = (prompt.body as AICommandResponse).data.id;
    const approved = await request(server)
      .post(
        `/api/v1/ai/task-definitions/${taskId}/prompt-versions/${promptId}/approve`
      )
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    expect(approved.headers.etag).toBe('"v2"');
    expect(approved.headers["cache-control"]).toBe("no-store");
    expect(approved.body).not.toHaveProperty("data.templateContent");
    expect(approved.body).not.toHaveProperty("data.templateHash");
  });

  it("rejects invalid activation headers before database command access", async () => {
    const spy = vi.spyOn(service, "activateTaskDefinition");
    await request(server)
      .post(`/api/v1/ai/task-definitions/${randomUUID()}/activate`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", 'W/"v1"')
      .send({})
      .expect(422);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("rejects Prompt Task injection and cross-tenant Task references", async () => {
    const injected = await request(server)
      .post(`/api/v1/ai/task-definitions/${otherTaskId}/prompt-versions`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        templateContent: "Synthetic injected prompt",
        variableSchema: { type: "object" },
        taskDefinitionId: otherTaskId
      })
      .expect(422);
    expect(injected.body).toMatchObject({ code: "VALIDATION_FAILED" });
    const crossTenant = await request(server)
      .post(`/api/v1/ai/task-definitions/${otherTaskId}/prompt-versions`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        templateContent: "Synthetic cross-tenant prompt",
        variableSchema: { type: "object" }
      })
      .expect(422);
    expect(crossTenant.body).toMatchObject({ code: "INVALID_REFERENCE" });
  });

  it("rejects Candidate commands without review permission, then grants it", async () => {
    const candidate = await createCandidate();
    await makeReviewRequired(candidate.id);
    await request(server)
      .post(`/api/v1/ai/output-candidates/${candidate.id}/accept`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v2"')
      .send({})
      .expect(403);
    await prisma.rolePermission.create({
      data: {
        organizationId,
        roleId,
        permissionKey: "ai-governance:review"
      }
    });
  });

  it("requires the dedicated execute permission for Synthetic Runs", async () => {
    const task = await createApprovedTaskViaHttp();
    const body = {
      promptVersionId: task.promptId,
      purpose: "SYNTHETIC_TEST",
      sourceType: "PRODUCT_FAMILY",
      sourceId: productFamilyId
    };
    await request(server)
      .post(`/api/v1/ai/task-definitions/${task.taskId}/synthetic-runs`)
      .set("Idempotency-Key", randomUUID())
      .send(body)
      .expect(401);
    await request(server)
      .post(`/api/v1/ai/task-definitions/${task.taskId}/synthetic-runs`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(body)
      .expect(403);
    await prisma.rolePermission.create({
      data: {
        organizationId,
        roleId,
        permissionKey: "ai-governance:execute"
      }
    });
  });

  it("executes and replays a redacted deterministic Synthetic Run", async () => {
    const task = await createApprovedTaskViaHttp();
    const body = {
      promptVersionId: task.promptId,
      purpose: "  SYNTHETIC_TEST  ",
      sourceType: "PRODUCT_FAMILY",
      sourceId: productFamilyId
    };
    const key = randomUUID();
    const first = await request(server)
      .post(`/api/v1/ai/task-definitions/${task.taskId}/synthetic-runs`)
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    const replay = await request(server)
      .post(`/api/v1/ai/task-definitions/${task.taskId}/synthetic-runs`)
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    expect(first.headers.etag).toBe('"v3"');
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(replay.body).toEqual(first.body);
    expect((first.body as ExecuteSyntheticAIRunResponse).data).toMatchObject({
      runStatus: "COMPLETED",
      runVersion: 3,
      candidate: {
        type: "SYNTHETIC_RESULT",
        status: "GENERATED",
        version: 1
      },
      usage: {
        executorType: "SYNTHETIC_STUB",
        latencyMs: 0,
        estimatedCost: "0.000000",
        currency: "USD"
      }
    });
    const serialized = JSON.stringify(first.body);
    expect(serialized).not.toContain("payloadHash");
    expect(serialized).not.toContain("templateContent");
    expect(serialized).not.toContain("inputSchema");
    expect(serialized).not.toContain("modelRegistryId");

    const conflict = await request(server)
      .post(`/api/v1/ai/task-definitions/${task.taskId}/synthetic-runs`)
      .set(auth())
      .set("Idempotency-Key", key)
      .send({ ...body, purpose: "DIFFERENT_PURPOSE" })
      .expect(409);
    expect(conflict.body).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("maps Synthetic execution preconditions to stable Problems", async () => {
    const inactiveTask = await request(server)
      .post("/api/v1/ai/task-definitions")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        ...taskBody(),
        inputSchema: { type: "object" },
        outputSchema: { type: "object" }
      })
      .expect(201);
    const inactiveTaskId = (inactiveTask.body as AICommandResponse).data.id;
    const inactivePrompt = await request(server)
      .post(`/api/v1/ai/task-definitions/${inactiveTaskId}/prompt-versions`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        templateContent: "Inactive Task synthetic prompt.",
        variableSchema: { type: "object" }
      })
      .expect(201);
    const inactivePromptId = (inactivePrompt.body as AICommandResponse).data.id;
    await request(server)
      .post(
        `/api/v1/ai/task-definitions/${inactiveTaskId}/prompt-versions/${inactivePromptId}/approve`
      )
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    const inactive = await request(server)
      .post(`/api/v1/ai/task-definitions/${inactiveTaskId}/synthetic-runs`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        promptVersionId: inactivePromptId,
        purpose: "SYNTHETIC_TEST",
        sourceType: "PRODUCT_FAMILY",
        sourceId: productFamilyId
      })
      .expect(409);
    expect(inactive.body).toMatchObject({ code: "AI_TASK_NOT_ACTIVE" });

    const governedTask = await createApprovedTaskViaHttp();
    const disallowed = await request(server)
      .post(`/api/v1/ai/task-definitions/${governedTask.taskId}/synthetic-runs`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        promptVersionId: governedTask.promptId,
        purpose: "NOT_ALLOWED",
        sourceType: "PRODUCT_FAMILY",
        sourceId: productFamilyId
      })
      .expect(422);
    expect(disallowed.body).toMatchObject({ code: "AI_PURPOSE_NOT_ALLOWED" });

    const otherSource = await prisma.productFamily.create({
      data: {
        organizationId: otherOrganizationId,
        code: `CW004E_A4_OTHER_${randomUUID()
          .replaceAll("-", "")
          .toUpperCase()}`,
        name: "Other Tenant Synthetic Source"
      }
    });
    const crossTenant = await request(server)
      .post(`/api/v1/ai/task-definitions/${governedTask.taskId}/synthetic-runs`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        promptVersionId: governedTask.promptId,
        purpose: "SYNTHETIC_TEST",
        sourceType: "PRODUCT_FAMILY",
        sourceId: otherSource.id
      })
      .expect(422);
    expect(crossTenant.body).toMatchObject({ code: "INVALID_REFERENCE" });

    const invalidOutputTask = await createApprovedTaskViaHttp({
      outputSchema: {
        type: "object",
        required: ["fieldSyntheticExecutorDoesNotProduce"]
      }
    });
    const invalidOutput = await request(server)
      .post(
        `/api/v1/ai/task-definitions/${invalidOutputTask.taskId}/synthetic-runs`
      )
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        promptVersionId: invalidOutputTask.promptId,
        purpose: "SYNTHETIC_TEST",
        sourceType: "PRODUCT_FAMILY",
        sourceId: productFamilyId
      })
      .expect(422);
    expect(invalidOutput.body).toMatchObject({
      code: "AI_OUTPUT_SCHEMA_VALIDATION_FAILED"
    });
  });

  it("rejects client-owned model, context, payload, and dynamic source fields", async () => {
    const task = await createApprovedTaskViaHttp();
    for (const forbidden of [
      { modelRegistryId: randomUUID() },
      { context: { arbitrary: true } },
      { payload: { automatic: true } },
      { organizationId },
      { sourceType: "pg_catalog" }
    ]) {
      const response = await request(server)
        .post(`/api/v1/ai/task-definitions/${task.taskId}/synthetic-runs`)
        .set(auth())
        .set("Idempotency-Key", randomUUID())
        .send({
          promptVersionId: task.promptId,
          purpose: "SYNTHETIC_TEST",
          sourceType: "PRODUCT_FAMILY",
          sourceId: productFamilyId,
          ...forbidden
        })
        .expect(422);
      expect(response.body).toMatchObject({ code: "VALIDATION_FAILED" });
    }
  });

  it("submits, accepts, and idempotently replays without content leakage", async () => {
    const candidate = await createCandidate();
    const submit = await request(server)
      .post(`/api/v1/ai/output-candidates/${candidate.id}/submit`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    expect(submit.headers.etag).toBe('"v2"');
    expect(submit.body).toMatchObject({
      data: {
        previousStatus: "GENERATED",
        status: "REVIEW_REQUIRED",
        version: 2
      }
    });
    const key = randomUUID();
    const accepted = await request(server)
      .post(`/api/v1/ai/output-candidates/${candidate.id}/accept`)
      .set(auth())
      .set("Idempotency-Key", key)
      .set("If-Match", '"v2"')
      .send({})
      .expect(200);
    const counts = await kernelCounts(candidate.id);
    const replay = await request(server)
      .post(`/api/v1/ai/output-candidates/${candidate.id}/accept`)
      .set(auth())
      .set("Idempotency-Key", key)
      .set("If-Match", '"v2"')
      .send({})
      .expect(200);
    expect(replay.body).toEqual(accepted.body);
    expect(replay.headers.etag).toBe('"v3"');
    expect(replay.headers["cache-control"]).toBe("no-store");
    expect(await kernelCounts(candidate.id)).toEqual(counts);
    const serialized = JSON.stringify(accepted.body);
    expect(serialized).not.toContain("payloadHash");
    expect(serialized).not.toContain(String(candidate.payload.summary));

    const differentAction = await request(server)
      .post(`/api/v1/ai/output-candidates/${candidate.id}/archive`)
      .set(auth())
      .set("Idempotency-Key", key)
      .set("If-Match", '"v3"')
      .send({})
      .expect(409);
    expect(differentAction.body).toMatchObject({
      code: "IDEMPOTENCY_KEY_REUSED"
    });
  });

  it("rejects and archives through dedicated state commands", async () => {
    const rejectedCandidate = await createCandidate();
    await makeReviewRequired(rejectedCandidate.id);
    const rejected = await request(server)
      .post(`/api/v1/ai/output-candidates/${rejectedCandidate.id}/reject`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v2"')
      .send({})
      .expect(200);
    expect(rejected.body).toMatchObject({
      data: { status: "REJECTED", version: 3 }
    });

    const archivedCandidate = await createCandidate();
    await makeReviewRequired(archivedCandidate.id);
    await request(server)
      .post(`/api/v1/ai/output-candidates/${archivedCandidate.id}/accept`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v2"')
      .send({})
      .expect(200);
    const archived = await request(server)
      .post(`/api/v1/ai/output-candidates/${archivedCandidate.id}/archive`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v3"')
      .send({})
      .expect(200);
    expect(archived.body).toMatchObject({
      data: { status: "ARCHIVED", version: 4 }
    });
  });

  it("rejects missing, weak, malformed, and body-supplied versions before the command", async () => {
    const candidate = await createCandidate();
    const spy = vi.spyOn(service, "transitionCandidate");
    for (const ifMatch of [
      undefined,
      'W/"v1"',
      "v1",
      '"v0"',
      '"v-1"',
      '"v1.5"',
      '"v1", "v2"',
      "*",
      '"invalid"'
    ]) {
      const call = request(server)
        .post(`/api/v1/ai/output-candidates/${candidate.id}/submit`)
        .set(auth())
        .set("Idempotency-Key", randomUUID());
      if (ifMatch !== undefined) {
        call.set("If-Match", ifMatch);
      }
      await call.send({}).expect(422);
    }
    await request(server)
      .post(`/api/v1/ai/output-candidates/${candidate.id}/submit`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({ status: "REVIEW_REQUIRED", expectedVersion: 1 })
      .expect(422);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("maps stale versions and inactive reviewer references to stable Problems", async () => {
    const staleCandidate = await createCandidate();
    await makeReviewRequired(staleCandidate.id);
    const stale = await request(server)
      .post(`/api/v1/ai/output-candidates/${staleCandidate.id}/accept`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(409);
    expect(stale.body).toMatchObject({ code: "CONCURRENCY_CONFLICT" });

    const reviewerCandidate = await createCandidate();
    await makeReviewRequired(reviewerCandidate.id);
    const before = await kernelCounts(reviewerCandidate.id);
    const foreignActor = randomUUID();
    let problem: unknown;
    try {
      await service.transitionCandidate(
        { ...tenant(), actorId: foreignActor },
        randomUUID(),
        reviewerCandidate.id,
        "ACCEPTED",
        2
      );
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      problem = (error as HttpException).getResponse();
      expect((error as HttpException).getStatus()).toBe(422);
    }
    expect(problem).toMatchObject({ code: "INVALID_REFERENCE" });
    expect(await kernelCounts(reviewerCandidate.id)).toEqual(before);
  });

  it("blocks external network and never mutates Fact or Evidence", async () => {
    const candidate = await createCandidate();
    const before = await Promise.all([
      prisma.aIRun.count({ where: { organizationId } }),
      prisma.aIContextSnapshot.count({ where: { organizationId } }),
      prisma.aIOutputCandidate.count({ where: { organizationId } }),
      prisma.aIUsageRecord.count({ where: { organizationId } }),
      prisma.factRecord.count({ where: { organizationId } }),
      prisma.evidence.count({ where: { organizationId } })
    ]);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("External network access is prohibited in CW-004E-A.3 tests.")
    );
    try {
      const syntheticTask = await createApprovedTaskViaHttp();
      await request(server)
        .post("/api/v1/ai/task-definitions")
        .set(auth())
        .set("Idempotency-Key", randomUUID())
        .send(taskBody())
        .expect(201);
      await request(server)
        .post(`/api/v1/ai/output-candidates/${candidate.id}/submit`)
        .set(auth())
        .set("Idempotency-Key", randomUUID())
        .set("If-Match", '"v1"')
        .send({})
        .expect(200);
      await request(server)
        .post(
          `/api/v1/ai/task-definitions/${syntheticTask.taskId}/synthetic-runs`
        )
        .set(auth())
        .set("Idempotency-Key", randomUUID())
        .send({
          promptVersionId: syntheticTask.promptId,
          purpose: "SYNTHETIC_TEST",
          sourceType: "PRODUCT_FAMILY",
          sourceId: productFamilyId
        })
        .expect(201);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
    const after = await Promise.all([
      prisma.aIRun.count({ where: { organizationId } }),
      prisma.aIContextSnapshot.count({ where: { organizationId } }),
      prisma.aIOutputCandidate.count({ where: { organizationId } }),
      prisma.aIUsageRecord.count({ where: { organizationId } }),
      prisma.factRecord.count({ where: { organizationId } }),
      prisma.evidence.count({ where: { organizationId } })
    ]);
    expect(after.slice(4)).toEqual(before.slice(4));
    expect(after[0]).toBe(before[0] + 1);
    expect(after[1]).toBeGreaterThanOrEqual(before[1]);
    expect(after[1]).toBeLessThanOrEqual(before[1] + 1);
    expect(after[2]).toBe(before[2] + 1);
    expect(after[3]).toBe(before[3] + 1);
  });
});
