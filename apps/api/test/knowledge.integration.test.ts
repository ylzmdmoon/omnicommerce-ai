import { randomUUID } from "node:crypto";
import type { Server } from "node:http";

import type { INestApplication } from "@nestjs/common";
import type {
  AuthTokenResponse,
  KnowledgeCommandResponse,
  TenantContext
} from "@omnicommerce/contracts";
import {
  addEvidenceDocumentLink,
  addFactEvidenceLink,
  appendFactRevision,
  completeStorageScan,
  createDocument,
  createDocumentVersion,
  createEvidence,
  createFact,
  finalizeStorageObject,
  markStorageScanPending,
  prepareStorageObject,
  PrismaClient,
  submitEvidenceRevision,
  submitFactRevision,
  verifyEvidenceRevision,
  verifyFact
} from "@omnicommerce/database";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AppModule } from "../src/app.module.js";
import { PasswordService } from "../src/auth/password.service.js";
import { DependencyHealthService } from "../src/dependency-health.service.js";

const PASSWORD = "synthetic CW-004D HTTP password";
const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

describe("CW-004D Knowledge HTTP contract", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaClient;
  let token: string;
  let organizationId: string;
  let otherOrganizationId: string;
  let roleId: string;
  let familyId: string;
  let attributeId: string;
  let actorId: string;

  const auth = (): { Authorization: string } => ({
    Authorization: `Bearer ${token}`
  });

  const tenant = (): TenantContext => ({
    organizationId,
    actorId,
    correlationId: randomUUID()
  });

  async function acceptedStorage(): Promise<string> {
    const sha256 = "a".repeat(64);
    const prepared = await prepareStorageObject(
      prisma,
      tenant(),
      randomUUID(),
      "omnicommerce",
      { sha256, size: 4, mime: "application/pdf" }
    );
    await finalizeStorageObject(
      prisma,
      tenant(),
      randomUUID(),
      prepared.data.id,
      {
        versionId: randomUUID(),
        etag: randomUUID(),
        uploadedAt: new Date(),
        size: 4,
        sha256,
        mime: "application/pdf"
      }
    );
    await markStorageScanPending(
      prisma,
      tenant(),
      randomUUID(),
      prepared.data.id
    );
    await completeStorageScan(
      prisma,
      tenant(),
      randomUUID(),
      prepared.data.id,
      "ACCEPTED"
    );
    return prepared.data.id;
  }

  async function verifiedEvidence(): Promise<string> {
    const storageObjectId = await acceptedStorage();
    const document = await createDocument(prisma, tenant(), randomUUID(), {
      code: `HTTP.EVIDENCE.DOC.${randomUUID().slice(0, 8)}`,
      documentType: "GENERAL"
    });
    const documentVersion = await createDocumentVersion(
      prisma,
      tenant(),
      randomUUID(),
      document.data.id,
      1,
      {
        versionNo: 1,
        storageObjectId,
        title: "Synthetic HTTP evidence"
      }
    );
    const anchor = await prisma.sourceAnchor.create({
      data: {
        organizationId,
        documentVersionId: documentVersion.data.id,
        anchorType: "DOCUMENT_POSITION",
        pageNumber: 1,
        anchorSignature: "d".repeat(64)
      }
    });
    const evidence = await createEvidence(prisma, tenant(), randomUUID(), {
      code: `HTTP.EVIDENCE.${randomUUID().slice(0, 8)}`,
      evidenceType: "TEST_REPORT",
      scope: "GENERAL"
    });
    const revisionId = evidence.data.revisionId!;
    await addEvidenceDocumentLink(
      prisma,
      tenant(),
      randomUUID(),
      revisionId,
      {
        documentVersionId: documentVersion.data.id,
        sourceAnchorId: anchor.id
      }
    );
    await submitEvidenceRevision(
      prisma,
      tenant(),
      randomUUID(),
      revisionId,
      1
    );
    const task = await prisma.reviewTask.findFirstOrThrow({
      where: {
        organizationId,
        subjectType: "EVIDENCE_REVISION",
        subjectId: revisionId,
        status: "OPEN"
      }
    });
    await verifyEvidenceRevision(
      prisma,
      tenant(),
      randomUUID(),
      revisionId,
      2,
      {
        reviewTaskId: task.id,
        reviewTaskVersion: task.rowVersion,
        reason: "Synthetic HTTP evidence approval"
      }
    );
    return revisionId;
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
    prisma =
      ownerUrl === undefined
        ? new PrismaClient()
        : new PrismaClient({ datasourceUrl: ownerUrl });
    const [organization, other] = await Promise.all([
      prisma.organization.create({
        data: { name: `CW-004D HTTP ${randomUUID()}` }
      }),
      prisma.organization.create({
        data: { name: `CW-004D HTTP other ${randomUUID()}` }
      })
    ]);
    organizationId = organization.id;
    otherOrganizationId = other.id;
    const passwordHash = await app
      .get(PasswordService)
      .hashPassword(PASSWORD);
    const user = await prisma.userAccount.create({
      data: {
        emailNormalized: `cw004d-http-${randomUUID()}@example.invalid`,
        displayName: "CW-004D HTTP synthetic user",
        passwordHash
      }
    });
    actorId = user.id;
    const membership = await prisma.organizationMember.create({
      data: { organizationId, userId: user.id }
    });
    const role = await prisma.role.create({
      data: {
        organizationId,
        key: `cw004d-http-${randomUUID()}`,
        name: "CW-004D HTTP role"
      }
    });
    roleId = role.id;
    await prisma.memberRole.create({
      data: { organizationId, memberId: membership.id, roleId }
    });
    const family = await prisma.productFamily.create({
      data: {
        organizationId,
        code: `HTTP.FACT.${randomUUID().slice(0, 8).toUpperCase()}`,
        name: "Synthetic HTTP Fact family"
      }
    });
    familyId = family.id;
    const attribute = await prisma.attributeDefinition.create({
      data: {
        scope: "TENANT",
        organizationId,
        key: `synthetic.http_${randomUUID().replaceAll("-", "")}`,
        name: "Synthetic HTTP Attribute",
        valueType: "TEXT",
        jsonSchema: { type: "string" }
      }
    });
    attributeId = attribute.id;
    const login = await request(server)
      .post("/api/v1/auth/login")
      .send({
        email: user.emailNormalized,
        password: PASSWORD,
        organizationId
      })
      .expect(200);
    token = (login.body as AuthTokenResponse).data.accessToken;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it("enforces authentication, permissions, and server-owned Tenant", async () => {
    const body = {
      subjectType: "PRODUCT_FAMILY",
      subjectId: familyId,
      attributeDefinitionId: attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: "Synthetic HTTP Fact" },
      sourceType: "MANUAL"
    };
    await request(server)
      .post("/api/v1/facts")
      .set("Idempotency-Key", randomUUID())
      .send(body)
      .expect(401);
    await request(server)
      .post("/api/v1/facts")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(body)
      .expect(403);
    for (const permissionKey of [
      "fact:view",
      "fact:edit",
      "fact:verify",
      "evidence:view",
      "evidence:edit",
      "evidence:verify",
      "review:view",
      "review:decide",
      "governance:view",
      "governance:manage",
      "data-quality:view",
      "data-quality:manage"
    ]) {
      await prisma.rolePermission.create({
        data: { organizationId, roleId, permissionKey }
      });
    }
    const invalid = await request(server)
      .post("/api/v1/facts")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({ ...body, organizationId: otherOrganizationId })
      .expect(422);
    expect(invalid.body).toMatchObject({ code: "VALIDATION_FAILED" });
    const otherFamily = await prisma.productFamily.create({
      data: {
        organizationId: otherOrganizationId,
        code: `HTTP.CROSS.${randomUUID().slice(0, 8).toUpperCase()}`,
        name: "Synthetic cross-tenant family"
      }
    });
    const crossTenant = await request(server)
      .post("/api/v1/facts")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({ ...body, subjectId: otherFamily.id })
      .expect(422);
    expect(crossTenant.body).toMatchObject({ code: "INVALID_REFERENCE" });
  });

  it("creates and replays a Fact with strong ETag and no-store", async () => {
    const body = {
      subjectType: "PRODUCT_FAMILY",
      subjectId: familyId,
      attributeDefinitionId: attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: `Synthetic ${randomUUID()}` },
      sourceType: "MANUAL"
    };
    const key = randomUUID();
    const first = await request(server)
      .post("/api/v1/facts")
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    const replay = await request(server)
      .post("/api/v1/facts")
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    expect(first.headers.etag).toBe('"v1"');
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(replay.body).toEqual(first.body);
    const fact = first.body as KnowledgeCommandResponse;
    const get = await request(server)
      .get(`/api/v1/facts/${fact.data.id}`)
      .set(auth())
      .expect(200);
    expect(get.headers.etag).toBe('"v1"');
  });

  it("returns stable 409 for idempotency reuse and 422 for weak If-Match", async () => {
    const key = randomUUID();
    const additionalFamily = await prisma.productFamily.create({
      data: {
        organizationId,
        code: `HTTP.FACT.${randomUUID().slice(0, 8).toUpperCase()}`,
        name: "Synthetic HTTP Fact family 2"
      }
    });
    const body = {
      subjectType: "PRODUCT_FAMILY",
      subjectId: additionalFamily.id,
      attributeDefinitionId: attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: `Synthetic ${randomUUID()}` },
      sourceType: "MANUAL"
    };
    const created = await request(server)
      .post("/api/v1/facts")
      .set(auth())
      .set("Idempotency-Key", key)
      .send(body)
      .expect(201);
    const mismatch = await request(server)
      .post("/api/v1/facts")
      .set(auth())
      .set("Idempotency-Key", key)
      .send({
        ...body,
        value: { valueType: "TEXT", textValue: "Different" }
      })
      .expect(409);
    expect(mismatch.body).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    const revisionId = (created.body as KnowledgeCommandResponse).data.revisionId!;
    const weak = await request(server)
      .post(`/api/v1/fact-revisions/${revisionId}/submit`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", 'W/"v1"')
      .send({})
      .expect(422);
    expect(weak.body).toMatchObject({ code: "VALIDATION_FAILED" });
    const submitted = await request(server)
      .post(`/api/v1/fact-revisions/${revisionId}/submit`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    expect(submitted.headers.etag).toBe('"v2"');
    expect(submitted.headers["cache-control"]).toBe("no-store");
    const stale = await request(server)
      .post(`/api/v1/fact-revisions/${revisionId}/submit`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(409);
    expect(stale.body).toMatchObject({ code: "CONCURRENCY_CONFLICT" });
  });

  it("uses stable review and validation Problem Details", async () => {
    const typeMismatch = await request(server)
      .post("/api/v1/facts")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        subjectType: "PRODUCT_FAMILY",
        subjectId: familyId,
        attributeDefinitionId: attributeId,
        attributeScope: "TENANT",
        value: { valueType: "BOOLEAN", booleanValue: true },
        sourceType: "MANUAL"
      })
      .expect(422);
    expect(typeMismatch.body).toMatchObject({
      code: "ATTRIBUTE_TYPE_MISMATCH"
    });

    const family = await prisma.productFamily.create({
      data: {
        organizationId,
        code: `HTTP.REVIEW.${randomUUID().slice(0, 8).toUpperCase()}`,
        name: "Synthetic HTTP review family"
      }
    });
    const created = await request(server)
      .post("/api/v1/facts")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        subjectType: "PRODUCT_FAMILY",
        subjectId: family.id,
        attributeDefinitionId: attributeId,
        attributeScope: "TENANT",
        value: { valueType: "TEXT", textValue: "Needs Evidence" },
        sourceType: "MANUAL"
      })
      .expect(201);
    const fact = created.body as KnowledgeCommandResponse;
    await request(server)
      .post(`/api/v1/fact-revisions/${fact.data.revisionId!}/submit`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    const task = await prisma.reviewTask.findFirstOrThrow({
      where: {
        organizationId,
        subjectType: "FACT_REVISION",
        subjectId: fact.data.revisionId!,
        status: "OPEN"
      }
    });
    const missingEvidence = await request(server)
      .post(`/api/v1/facts/${fact.data.id}/verify`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({
        reviewTaskId: task.id,
        reviewTaskVersion: task.rowVersion,
        reason: "Synthetic approval"
      })
      .expect(422);
    expect(missingEvidence.body).toMatchObject({ code: "EVIDENCE_REQUIRED" });

    const missingTask = await request(server)
      .post(`/api/v1/facts/${fact.data.id}/verify`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({
        reviewTaskId: randomUUID(),
        reviewTaskVersion: 1,
        reason: "Synthetic approval"
      })
      .expect(409);
    expect(missingTask.body).toMatchObject({ code: "CONCURRENCY_CONFLICT" });

    const issue = await prisma.dataQualityIssue.create({
      data: {
        organizationId,
        subjectType: "FACT_RECORD",
        subjectId: fact.data.id,
        code: "REVIEW_REQUIRED",
        severity: "ERROR",
        details: { synthetic: true },
        updatedAt: new Date()
      }
    });
    const missingReason = await request(server)
      .post(`/api/v1/data-quality-issues/${issue.id}/resolve`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(422);
    expect(missingReason.body).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("returns specific 422 codes for Evidence and REFERENCE validation", async () => {
    const evidence = await request(server)
      .post("/api/v1/evidence")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        code: `HTTP.MISSING.DOC.${randomUUID().slice(0, 8)}`,
        evidenceType: "DOCUMENT",
        scope: "GENERAL"
      })
      .expect(201);
    const evidenceRevisionId = (evidence.body as KnowledgeCommandResponse).data
      .revisionId!;
    await request(server)
      .post(`/api/v1/evidence-revisions/${evidenceRevisionId}/submit`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    const evidenceTask = await prisma.reviewTask.findFirstOrThrow({
      where: {
        organizationId,
        subjectType: "EVIDENCE_REVISION",
        subjectId: evidenceRevisionId,
        status: "OPEN"
      }
    });
    const missingDocument = await request(server)
      .post(`/api/v1/evidence-revisions/${evidenceRevisionId}/verify`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v2"')
      .send({
        reviewTaskId: evidenceTask.id,
        reviewTaskVersion: evidenceTask.rowVersion,
        reason: "Synthetic missing document verification"
      })
      .expect(422);
    expect(missingDocument.body).toMatchObject({ code: "EVIDENCE_REQUIRED" });

    const storageObjectId = await acceptedStorage();
    const [firstDocument, secondDocument] = await Promise.all([
      createDocument(prisma, tenant(), randomUUID(), {
        code: `HTTP.ANCHOR.A.${randomUUID().slice(0, 8)}`,
        documentType: "GENERAL"
      }),
      createDocument(prisma, tenant(), randomUUID(), {
        code: `HTTP.ANCHOR.B.${randomUUID().slice(0, 8)}`,
        documentType: "GENERAL"
      })
    ]);
    const [firstDocumentVersion, secondDocumentVersion] = await Promise.all([
      createDocumentVersion(
        prisma,
        tenant(),
        randomUUID(),
        firstDocument.data.id,
        1,
        { versionNo: 1, storageObjectId, title: "Synthetic anchor A" }
      ),
      createDocumentVersion(
        prisma,
        tenant(),
        randomUUID(),
        secondDocument.data.id,
        1,
        { versionNo: 1, storageObjectId, title: "Synthetic anchor B" }
      )
    ]);
    const foreignAnchor = await prisma.sourceAnchor.create({
      data: {
        organizationId,
        documentVersionId: secondDocumentVersion.data.id,
        anchorType: "DOCUMENT_POSITION",
        pageNumber: 1,
        anchorSignature: "e".repeat(64)
      }
    });
    const anchorEvidence = await request(server)
      .post("/api/v1/evidence")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        code: `HTTP.ANCHOR.${randomUUID().slice(0, 8)}`,
        evidenceType: "DOCUMENT",
        scope: "GENERAL"
      })
      .expect(201);
    const anchorMismatch = await request(server)
      .post(
        `/api/v1/evidence-revisions/${
          (anchorEvidence.body as KnowledgeCommandResponse).data.revisionId!
        }/document-links`
      )
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        documentVersionId: firstDocumentVersion.data.id,
        sourceAnchorId: foreignAnchor.id
      })
      .expect(422);
    expect(anchorMismatch.body).toMatchObject({
      code: "SOURCE_ANCHOR_MISMATCH"
    });

    const foreignParty = await prisma.party.create({
      data: {
        organizationId: otherOrganizationId,
        code: `HTTP.REF.${randomUUID().slice(0, 8).toUpperCase()}`,
        type: "LEGAL_ENTITY",
        name: "Synthetic foreign reference party"
      }
    });
    const referenceAttribute = await prisma.attributeDefinition.create({
      data: {
        scope: "TENANT",
        organizationId,
        key: `synthetic.http_reference_${randomUUID().replaceAll("-", "")}`,
        name: "Synthetic HTTP reference",
        valueType: "REFERENCE",
        jsonSchema: { referenceTypes: ["PARTY"] }
      }
    });
    const crossTenantReference = await request(server)
      .post("/api/v1/facts")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        subjectType: "PRODUCT_FAMILY",
        subjectId: familyId,
        attributeDefinitionId: referenceAttribute.id,
        attributeScope: "TENANT",
        value: {
          valueType: "REFERENCE",
          referenceType: "PARTY",
          referenceId: foreignParty.id
        },
        sourceType: "MANUAL"
      })
      .expect(422);
    expect(crossTenantReference.body).toMatchObject({
      code: "INVALID_REFERENCE"
    });
  });

  it("serializes concurrent HTTP Verify and Reject as one 200 and one 409", async () => {
    const supportRevisionId = await verifiedEvidence();
    const reviewFamily = await prisma.productFamily.create({
      data: {
        organizationId,
        code: `HTTP.RACE.${randomUUID().slice(0, 8).toUpperCase()}`,
        name: "Synthetic HTTP review race family"
      }
    });
    const createBody = {
      subjectType: "PRODUCT_FAMILY",
      subjectId: reviewFamily.id,
      attributeDefinitionId: attributeId,
      attributeScope: "TENANT",
      value: {
        valueType: "TEXT",
        textValue: `HTTP conflict original ${randomUUID()}`
      },
      sourceType: "MANUAL"
    };
    const first = await request(server)
      .post("/api/v1/facts")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(createBody)
      .expect(201);
    const fact = first.body as KnowledgeCommandResponse;
    await request(server)
      .post(`/api/v1/fact-revisions/${fact.data.revisionId!}/evidence-links`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({ evidenceRevisionId: supportRevisionId, relation: "SUPPORTS" })
      .expect(201);
    await request(server)
      .post(`/api/v1/fact-revisions/${fact.data.revisionId!}/submit`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .send({})
      .expect(200);
    const firstTask = await prisma.reviewTask.findFirstOrThrow({
      where: {
        organizationId,
        subjectType: "FACT_REVISION",
        subjectId: fact.data.revisionId!,
        status: "OPEN"
      }
    });
    const race = await Promise.all([
      request(server)
        .post(`/api/v1/facts/${fact.data.id}/verify`)
        .set(auth())
        .set("Idempotency-Key", randomUUID())
        .set("If-Match", '"v1"')
        .send({
          reviewTaskId: firstTask.id,
          reviewTaskVersion: 1,
          reason: "Synthetic concurrent HTTP approval"
        }),
      request(server)
        .post(`/api/v1/review-tasks/${firstTask.id}/decisions`)
        .set(auth())
        .set("Idempotency-Key", randomUUID())
        .set("If-Match", '"v1"')
        .send({
          decision: "REJECT",
          reason: "Synthetic concurrent HTTP rejection",
          fieldPaths: ["/"]
        })
    ]);
    expect(race.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it("replays a persisted Fact conflict through HTTP as the same stable 409", async () => {
    const supportRevisionId = await verifiedEvidence();
    const conflictFamily = await prisma.productFamily.create({
      data: {
        organizationId,
        code: `HTTP.CONFLICT.${randomUUID().slice(0, 8).toUpperCase()}`,
        name: "Synthetic HTTP conflict family"
      }
    });
    const created = await createFact(prisma, tenant(), randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: conflictFamily.id,
      attributeDefinitionId: attributeId,
      attributeScope: "TENANT",
      value: {
        valueType: "TEXT",
        textValue: `HTTP conflict original ${randomUUID()}`
      },
      sourceType: "MANUAL"
    });
    const originalRevisionId = created.data.revisionId!;
    await addFactEvidenceLink(
      prisma,
      tenant(),
      randomUUID(),
      originalRevisionId,
      { evidenceRevisionId: supportRevisionId, relation: "SUPPORTS" }
    );
    await submitFactRevision(
      prisma,
      tenant(),
      randomUUID(),
      originalRevisionId,
      1
    );
    const originalTask = await prisma.reviewTask.findFirstOrThrow({
      where: {
        organizationId,
        subjectType: "FACT_REVISION",
        subjectId: originalRevisionId,
        status: "OPEN"
      }
    });
    await verifyFact(
      prisma,
      tenant(),
      randomUUID(),
      created.data.id,
      1,
      {
        reviewTaskId: originalTask.id,
        reviewTaskVersion: originalTask.rowVersion,
        reason: "Synthetic initial HTTP conflict approval"
      }
    );
    const appended = await appendFactRevision(
      prisma,
      tenant(),
      randomUUID(),
      created.data.id,
      2,
      {
        value: {
          valueType: "TEXT",
          textValue: `HTTP conflict candidate ${randomUUID()}`
        },
        sourceType: "MANUAL"
      }
    );
    const candidateId = appended.data.revisionId!;
    await addFactEvidenceLink(
      prisma,
      tenant(),
      randomUUID(),
      candidateId,
      { evidenceRevisionId: supportRevisionId, relation: "SUPPORTS" }
    );
    await submitFactRevision(prisma, tenant(), randomUUID(), candidateId, 1);
    const candidateTask = await prisma.reviewTask.findFirstOrThrow({
      where: {
        organizationId,
        subjectType: "FACT_REVISION",
        subjectId: candidateId,
        status: "OPEN"
      }
    });
    const conflictKey = randomUUID();
    const conflictBody = {
      reviewTaskId: candidateTask.id,
      reviewTaskVersion: candidateTask.rowVersion,
      reason: "Synthetic HTTP conflict detection"
    };
    const firstConflict = await request(server)
      .post(`/api/v1/facts/${created.data.id}/verify`)
      .set(auth())
      .set("Idempotency-Key", conflictKey)
      .set("If-Match", '"v3"')
      .send(conflictBody)
      .expect(409);
    const replay = await request(server)
      .post(`/api/v1/facts/${created.data.id}/verify`)
      .set(auth())
      .set("Idempotency-Key", conflictKey)
      .set("If-Match", '"v3"')
      .send(conflictBody)
      .expect(409);
    expect(firstConflict.body).toMatchObject({ code: "FACT_CONFLICT" });
    expect(replay.body).toMatchObject({ code: "FACT_CONFLICT" });
  });
});
