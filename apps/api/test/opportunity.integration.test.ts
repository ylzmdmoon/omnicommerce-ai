import { randomUUID } from "node:crypto";
import type { Server } from "node:http";

import type { INestApplication } from "@nestjs/common";
import type {
  AuthTokenResponse,
  CreateHumanOpportunityCandidateRequest,
  OpportunityAssessmentListResponse,
  OpportunityCandidateListResponse,
  OpportunityCandidateResponse,
  OpportunityCommandResponse,
  OpportunityHypothesisListResponse,
  OpportunityHypothesisResponse
} from "@omnicommerce/contracts";
import {
  activateMarket,
  createMarket,
  createMarketObservation,
  PrismaClient,
  publishMarketObservation,
  transitionAIOutputCandidate
} from "@omnicommerce/database";
import {
  createTemporaryPostgresDatabase,
  type TemporaryPostgresDatabase
} from "@omnicommerce/database/test-support";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";

const PASSWORD = "synthetic CW-004E-C HTTP password";
const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const originalDatabaseUrl = process.env.DATABASE_URL;
const originalMigrationDatabaseUrl = process.env.MIGRATION_DATABASE_URL;

describe("CW-004E-C Opportunity HTTP surface", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaClient;
  let accessToken: string;
  let otherAccessToken: string;
  let organizationId: string;
  let otherOrganizationId: string;
  let userId: string;
  let memberId: string;
  let otherMemberId: string;
  let roleId: string;
  let otherRoleId: string;
  let marketId: string;
  let observationId: string;
  let fetchSpy: MockInstance<typeof fetch>;
  let testDatabase: TemporaryPostgresDatabase;

  const auth = (token = accessToken): { Authorization: string } => ({
    Authorization: `Bearer ${token}`
  });

  const candidateBody = (): CreateHumanOpportunityCandidateRequest => ({
    marketId,
    proposedOwnerMemberId: memberId,
    title: `Synthetic opportunity ${randomUUID()}`,
    hypothesisStatement:
      "Customers in this synthetic market will prefer a verifiable offer.",
    falsificationCriteria:
      "The opportunity is refuted when the controlled assessment finds no qualified demand.",
    proposedSupportLinks: [
      {
        sourceType: "MARKET_OBSERVATION",
        sourceId: observationId,
        sourceVersion: 1,
        relation: "SUPPORTS"
      }
    ]
  });

  async function grant(
    permissionKey: string,
    targetOrganizationId = organizationId,
    targetRoleId = roleId
  ): Promise<void> {
    await prisma.rolePermission.upsert({
      where: {
        organizationId_roleId_permissionKey: {
          organizationId: targetOrganizationId,
          roleId: targetRoleId,
          permissionKey
        }
      },
      create: {
        organizationId: targetOrganizationId,
        roleId: targetRoleId,
        permissionKey
      },
      update: {}
    });
  }

  async function createCandidate(): Promise<OpportunityCommandResponse> {
    const response = await request(server)
      .post("/api/v1/opportunity-candidates")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(candidateBody())
      .expect(201);
    return response.body as OpportunityCommandResponse;
  }

  async function createAcceptedHypothesis(): Promise<{
    candidateId: string;
    hypothesisId: string;
  }> {
    const candidate = await createCandidate();
    await request(server)
      .post(`/api/v1/opportunity-candidates/${candidate.data.id}/submit`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    const accepted = await request(server)
      .post(`/api/v1/opportunity-candidates/${candidate.data.id}/accept`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v2"')
      .send({ reason: "Synthetic human acceptance." })
      .expect(200);
    const command = accepted.body as OpportunityCommandResponse;
    return {
      candidateId: candidate.data.id,
      hypothesisId: command.data.hypothesisId as string
    };
  }

  beforeAll(async () => {
    testDatabase = await createTemporaryPostgresDatabase({
      prefix: "cw004ec_api",
      ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl })
    });
    process.env.DATABASE_URL = testDatabase.databaseUrl;
    process.env.MIGRATION_DATABASE_URL = testDatabase.databaseUrl;
    process.env.NODE_ENV = "test";
    process.env.MINIO_APP_ACCESS_KEY ??= "omnicommerce-app";
    process.env.MINIO_APP_SECRET_KEY ??= "local-app-development-only";
    process.env.AUTH_JWT_SECRET = "test-placeholder-secret-with-32-characters";
    process.env.AUTH_REFRESH_COOKIE_SECURE = "false";
    fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("External network access is prohibited in CW-004E-C tests.")
    );

    const [appModule, passwordModule, healthModule] = await Promise.all([
      import("../src/app.module.js"),
      import("../src/auth/password.service.js"),
      import("../src/dependency-health.service.js")
    ]);
    const module = await Test.createTestingModule({
      imports: [appModule.AppModule]
    })
      .overrideProvider(healthModule.DependencyHealthService)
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
    prisma = new PrismaClient({ datasourceUrl: testDatabase.databaseUrl });
    await prisma.$connect();

    const [organization, otherOrganization] = await Promise.all([
      prisma.organization.create({
        data: { name: `CW-004E-C HTTP ${randomUUID()}` }
      }),
      prisma.organization.create({
        data: { name: `CW-004E-C HTTP other ${randomUUID()}` }
      })
    ]);
    organizationId = organization.id;
    otherOrganizationId = otherOrganization.id;
    const passwordHash = await app
      .get(passwordModule.PasswordService)
      .hashPassword(PASSWORD);
    const [user, otherUser] = await Promise.all([
      prisma.userAccount.create({
        data: {
          emailNormalized: `cw004e-c-${randomUUID()}@example.invalid`,
          displayName: "CW-004E-C synthetic user",
          passwordHash
        }
      }),
      prisma.userAccount.create({
        data: {
          emailNormalized: `cw004e-c-other-${randomUUID()}@example.invalid`,
          displayName: "CW-004E-C other synthetic user",
          passwordHash
        }
      })
    ]);
    userId = user.id;
    const [member, otherMember] = await Promise.all([
      prisma.organizationMember.create({
        data: { organizationId, userId: user.id }
      }),
      prisma.organizationMember.create({
        data: { organizationId: otherOrganizationId, userId: otherUser.id }
      })
    ]);
    memberId = member.id;
    otherMemberId = otherMember.id;
    const [role, otherRole] = await Promise.all([
      prisma.role.create({
        data: {
          organizationId,
          key: `cw004e-c-${randomUUID()}`,
          name: "CW-004E-C HTTP role"
        }
      }),
      prisma.role.create({
        data: {
          organizationId: otherOrganizationId,
          key: `cw004e-c-other-${randomUUID()}`,
          name: "CW-004E-C other HTTP role"
        }
      })
    ]);
    roleId = role.id;
    otherRoleId = otherRole.id;
    await Promise.all([
      prisma.memberRole.create({
        data: { organizationId, memberId, roleId }
      }),
      prisma.memberRole.create({
        data: {
          organizationId: otherOrganizationId,
          memberId: otherMemberId,
          roleId: otherRoleId
        }
      })
    ]);

    const country = await prisma.country.create({
      data: {
        alpha2: "ZZ",
        alpha3: "ZZZ",
        numericCode: "999",
        name: "CW-004E-C synthetic HTTP Country"
      }
    });
    const tenant = {
      organizationId,
      actorId: user.id,
      correlationId: randomUUID()
    };
    const createdMarket = await createMarket(prisma, tenant, randomUUID(), {
      key: `market.${randomUUID().replaceAll("-", "")}`,
      name: "CW-004E-C HTTP Market",
      countryId: country.id,
      currencyCode: "USD",
      locale: "en-US",
      timezone: "UTC"
    });
    await activateMarket(prisma, tenant, randomUUID(), {
      id: createdMarket.id,
      expectedVersion: 1
    });
    marketId = createdMarket.id;
    const observation = await createMarketObservation(
      prisma,
      tenant,
      randomUUID(),
      {
        marketId,
        observationKey: `opportunity.${randomUUID().replaceAll("-", "")}`,
        sourceType: "SYNTHETIC_DATASET",
        sourceReference: `synthetic://cw004ec-http/${randomUUID()}`,
        sourceSnapshotHash: "d".repeat(64),
        metricKey: "market.synthetic.signal",
        metricValue: "42.00000000",
        unitCode: "INDEX",
        geographyScope: "COUNTRY",
        geographyCode: "ZZ",
        method: "Deterministic synthetic HTTP fixture.",
        licenseType: "SYNTHETIC_TEST_ONLY",
        allowedUsage: { analysis: true },
        observedAt: "2026-08-02T00:00:00.000Z",
        collectedAt: "2026-08-02T01:00:00.000Z"
      }
    );
    await publishMarketObservation(prisma, tenant, randomUUID(), {
      id: observation.id,
      expectedVersion: 1
    });
    observationId = observation.id;

    const login = await request(server)
      .post("/api/v1/auth/login")
      .send({
        email: user.emailNormalized,
        password: PASSWORD,
        organizationId
      })
      .expect(200);
    accessToken = (login.body as AuthTokenResponse).data.accessToken;
    const otherLogin = await request(server)
      .post("/api/v1/auth/login")
      .send({
        email: otherUser.emailNormalized,
        password: PASSWORD,
        organizationId: otherOrganizationId
      })
      .expect(200);
    otherAccessToken = (otherLogin.body as AuthTokenResponse).data.accessToken;
  }, 120_000);

  afterAll(async () => {
    fetchSpy?.mockRestore();
    try {
      await app?.close();
      await prisma?.$disconnect();
    } finally {
      await testDatabase?.drop();
      if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = originalDatabaseUrl;
      if (originalMigrationDatabaseUrl === undefined) {
        delete process.env.MIGRATION_DATABASE_URL;
      } else {
        process.env.MIGRATION_DATABASE_URL = originalMigrationDatabaseUrl;
      }
    }
  }, 120_000);

  it("requires authentication and dedicated view permission", async () => {
    await request(server).get("/api/v1/opportunity-candidates").expect(401);
    await request(server)
      .get("/api/v1/opportunity-candidates")
      .set(auth())
      .expect(403);
    await grant("opportunity:view");
    const response = await request(server)
      .get("/api/v1/opportunity-candidates")
      .set(auth())
      .expect(200);
    expect(response.headers.etag).toMatch(/^"sha256-[0-9a-f]{64}"$/u);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("creates and idempotently replays a strict Human Candidate request", async () => {
    await request(server)
      .post("/api/v1/opportunity-candidates")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(candidateBody())
      .expect(403);
    await grant("opportunity:manage");
    await request(server)
      .post("/api/v1/opportunity-candidates")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({ ...candidateBody(), organizationId: otherOrganizationId })
      .expect(422);
    const body = candidateBody();
    const key = randomUUID();
    const first = await request(server)
      .post("/api/v1/opportunity-candidates")
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    const replay = await request(server)
      .post("/api/v1/opportunity-candidates")
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    expect(first.headers.etag).toBe('"v1"');
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(replay.body).toEqual(first.body);
    const conflict = await request(server)
      .post("/api/v1/opportunity-candidates")
      .set(auth())
      .set("Idempotency-Key", key)
      .send({ ...body, title: "Different request" })
      .expect(409);
    expect(conflict.body).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("enforces strong If-Match and optimistic Candidate concurrency", async () => {
    const candidate = await createCandidate();
    await request(server)
      .post(`/api/v1/opportunity-candidates/${candidate.data.id}/submit`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", 'W/"v1"')
      .send({})
      .expect(422);
    const submitted = await request(server)
      .post(`/api/v1/opportunity-candidates/${candidate.data.id}/submit`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    expect(submitted.headers.etag).toBe('"v2"');
    const stale = await request(server)
      .post(`/api/v1/opportunity-candidates/${candidate.data.id}/expire`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({ reason: "Stale request." })
      .expect(409);
    expect(stale.body).toMatchObject({ code: "CONCURRENCY_CONFLICT" });
  });

  it("accepts once under review permission and exposes no source content", async () => {
    const candidate = await createCandidate();
    await request(server)
      .post(`/api/v1/opportunity-candidates/${candidate.data.id}/submit`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    await request(server)
      .post(`/api/v1/opportunity-candidates/${candidate.data.id}/accept`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v2"')
      .send({ reason: "Synthetic acceptance." })
      .expect(403);
    await grant("opportunity:review");
    const key = randomUUID();
    const first = await request(server)
      .post(`/api/v1/opportunity-candidates/${candidate.data.id}/accept`)
      .set(auth())
      .set("Idempotency-Key", key)
      .set("If-Match", '"v2"')
      .send({ reason: "Synthetic acceptance." })
      .expect(200);
    const replay = await request(server)
      .post(`/api/v1/opportunity-candidates/${candidate.data.id}/accept`)
      .set(auth())
      .set("Idempotency-Key", key)
      .set("If-Match", '"v2"')
      .send({ reason: "Synthetic acceptance." })
      .expect(200);
    expect(replay.body).toEqual(first.body);
    expect(first.headers.etag).toBe('"v3"');
    const hypothesisId = (first.body as OpportunityCommandResponse).data
      .hypothesisId as string;
    const support = await request(server)
      .get(`/api/v1/opportunity-hypotheses/${hypothesisId}/support-links`)
      .set(auth())
      .expect(200);
    expect(support.body).not.toHaveProperty("data.0.sourceReference");
    expect(JSON.stringify(support.body)).not.toContain("synthetic://");
  });

  it("runs the human Assessment, activation and conclusion lifecycle", async () => {
    await grant("opportunity:assess");
    const { hypothesisId } = await createAcceptedHypothesis();
    const ready = await request(server)
      .post(`/api/v1/opportunity-hypotheses/${hypothesisId}/ready`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    expect(ready.headers.etag).toBe('"v2"');
    const assessment = await request(server)
      .post(`/api/v1/opportunity-hypotheses/${hypothesisId}/assessments`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v2"')
      .send({
        potentialScore: 12,
        evidenceConfidenceScore: 34,
        executionRiskScore: 56,
        complianceBlocked: false,
        commercialThresholdMet: true,
        summary: "Synthetic human assessment."
      })
      .expect(201);
    const assessmentId = (assessment.body as OpportunityCommandResponse).data.id;
    const activated = await request(server)
      .post(`/api/v1/opportunity-hypotheses/${hypothesisId}/activate`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v2"')
      .send({ assessmentId, reason: "  Ｓｙｎｔｈｅｔｉｃ human activation.  " })
      .expect(200);
    expect(activated.headers.etag).toBe('"v3"');
    const activeDetail = await request(server)
      .get(`/api/v1/opportunity-hypotheses/${hypothesisId}`)
      .set(auth())
      .expect(200);
    expect((activeDetail.body as OpportunityHypothesisResponse).data).toMatchObject({
      activationReason: "Synthetic human activation.",
      conclusionReason: null,
      retirementReason: null
    });
    const hypothesisList = await request(server)
      .get("/api/v1/opportunity-hypotheses")
      .set(auth())
      .expect(200);
    expect((hypothesisList.body as OpportunityHypothesisListResponse).data.find(({ id }) => id === hypothesisId)).not.toHaveProperty("activationReason");
    const activeAssessment = await request(server)
      .post(`/api/v1/opportunity-hypotheses/${hypothesisId}/assessments`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v3"')
      .send({
        potentialScore: 1,
        evidenceConfidenceScore: 2,
        executionRiskScore: 99,
        complianceBlocked: false,
        commercialThresholdMet: true,
        summary: "Current ACTIVE human assessment."
      })
      .expect(201);
    const concluded = await request(server)
      .post(`/api/v1/opportunity-hypotheses/${hypothesisId}/conclude`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v3"')
      .send({
        assessmentId: (activeAssessment.body as OpportunityCommandResponse).data.id,
        outcome: "INCONCLUSIVE",
        reason: "  Synthetic human conclusion.  "
      })
      .expect(200);
    expect(concluded.headers.etag).toBe('"v4"');
    const concludedDetail = await request(server)
      .get(`/api/v1/opportunity-hypotheses/${hypothesisId}`)
      .set(auth())
      .expect(200);
    expect((concludedDetail.body as OpportunityHypothesisResponse).data).toMatchObject({
      activationReason: "Synthetic human activation.",
      conclusionReason: "Synthetic human conclusion.",
      retirementReason: null
    });
    const assessments = await request(server)
      .get(`/api/v1/opportunity-hypotheses/${hypothesisId}/assessments`)
      .set(auth())
      .expect(200);
    expect((assessments.body as OpportunityAssessmentListResponse).data).toHaveLength(2);
    await request(server)
      .post(`/api/v1/opportunity-hypotheses/${hypothesisId}/retire`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v4"')
      .send({ reason: "  Synthetic human retirement.  " })
      .expect(200);
    const retiredDetail = await request(server)
      .get(`/api/v1/opportunity-hypotheses/${hypothesisId}`)
      .set(auth())
      .expect(200);
    expect((retiredDetail.body as OpportunityHypothesisResponse).data).toMatchObject({
      activationReason: "Synthetic human activation.",
      conclusionReason: "Synthetic human conclusion.",
      retirementReason: "Synthetic human retirement."
    });
  });

  it("uses only accepted server-owned AI proposal payloads", async () => {
    const task = await prisma.aITaskDefinition.create({
      data: {
        organizationId,
        key: `opportunity.${randomUUID()}`,
        name: "Synthetic Opportunity Task",
        inputSchema: {},
        outputSchema: {},
        riskLevel: "MEDIUM",
        allowedPurposes: ["SYNTHETIC_TEST"]
      }
    });
    const prompt = await prisma.aIPromptVersion.create({
      data: {
        organizationId,
        taskDefinitionId: task.id,
        version: 1,
        templateContent: "Synthetic",
        templateHash: "e".repeat(64),
        variableSchema: {}
      }
    });
    const model = await prisma.aIModelRegistry.create({
      data: {
        providerKey: `synthetic-${randomUUID()}`,
        modelKey: "synthetic",
        modelVersion: "1",
        displayName: "Synthetic",
        capabilities: {}
      }
    });
    const context = await prisma.aIContextSnapshot.create({
      data: {
        organizationId,
        sourceType: "MARKET",
        sourceId: marketId,
        snapshotHash: "f".repeat(64)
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
    const ai = await prisma.aIOutputCandidate.create({
      data: {
        organizationId,
        runId: run.id,
        candidateType: "OPPORTUNITY_PROPOSAL",
        payload: {
          opportunityProposal: {
            marketId,
            segmentId: null,
            proposedOwnerMemberId: memberId,
            title: "AI synthetic opportunity",
            hypothesisStatement:
              "Customers in this synthetic market will prefer a verifiable AI-proposed offer.",
            falsificationCriteria:
              "The AI proposal is refuted when qualified human assessment finds no demand.",
            supportReferences: [
              {
                sourceType: "MARKET_OBSERVATION",
                sourceId: observationId,
                sourceVersion: 1,
                relation: "SUPPORTS"
              }
            ]
          }
        },
        payloadHash: "a".repeat(64)
      }
    });
    const tenant = { organizationId, actorId: userId, correlationId: randomUUID() };
    await transitionAIOutputCandidate(prisma, tenant, randomUUID(), {
      candidateId: ai.id,
      expectedVersion: 1,
      status: "REVIEW_REQUIRED"
    });
    await transitionAIOutputCandidate(prisma, tenant, randomUUID(), {
      candidateId: ai.id,
      expectedVersion: 2,
      status: "ACCEPTED"
    });
    await request(server)
      .post("/api/v1/opportunity-candidates/from-ai")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({ aiOutputCandidateId: ai.id, title: "Client override" })
      .expect(422);
    const created = await request(server)
      .post("/api/v1/opportunity-candidates/from-ai")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({ aiOutputCandidateId: ai.id })
      .expect(201);
    const candidateId = (created.body as OpportunityCommandResponse).data.id;
    const found = await request(server)
      .get(`/api/v1/opportunity-candidates/${candidateId}`)
      .set(auth())
      .expect(200);
    const foundBody = found.body as OpportunityCandidateResponse;
    expect(foundBody.data).toMatchObject({
      sourceType: "AI_GENERATED",
      title: "AI synthetic opportunity",
      status: "PROPOSED"
    });
    expect(foundBody.data).not.toHaveProperty("payload");
    await request(server)
      .post("/api/v1/opportunity-candidates/from-ai")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({ aiOutputCandidateId: ai.id })
      .expect(409);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("hides cross-tenant resources and rejects cross-tenant references", async () => {
    await grant("opportunity:view", otherOrganizationId, otherRoleId);
    await grant("opportunity:manage", otherOrganizationId, otherRoleId);
    const candidate = await createCandidate();
    await request(server)
      .get(`/api/v1/opportunity-candidates/${candidate.data.id}`)
      .set(auth(otherAccessToken))
      .expect(404);
    const invalid = await request(server)
      .post("/api/v1/opportunity-candidates")
      .set(auth(otherAccessToken))
      .set("Idempotency-Key", randomUUID())
      .send({
        ...candidateBody(),
        proposedOwnerMemberId: otherMemberId
      })
      .expect(422);
    expect(invalid.body).toMatchObject({ code: "INVALID_REFERENCE" });
  });

  it("paginates Candidates with deterministic strong representation ETags", async () => {
    await createCandidate();
    await createCandidate();
    const first = await request(server)
      .get("/api/v1/opportunity-candidates?limit=1")
      .set(auth())
      .expect(200);
    const body = first.body as OpportunityCandidateListResponse;
    expect(body.data).toHaveLength(1);
    expect(body.meta.nextCursor).toEqual(expect.any(String));
    expect(first.headers.etag).toMatch(/^"sha256-[0-9a-f]{64}"$/u);
    const repeated = await request(server)
      .get("/api/v1/opportunity-candidates?limit=1")
      .set(auth())
      .expect(200);
    expect(repeated.headers.etag).toBe(first.headers.etag);
    const second = await request(server)
      .get(
        `/api/v1/opportunity-candidates?limit=1&cursor=${encodeURIComponent(body.meta.nextCursor as string)}`
      )
      .set(auth())
      .expect(200);
    expect((second.body as OpportunityCandidateListResponse).data[0]?.id).not.toBe(body.data[0]?.id);
    expect(second.headers.etag).not.toBe(first.headers.etag);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
