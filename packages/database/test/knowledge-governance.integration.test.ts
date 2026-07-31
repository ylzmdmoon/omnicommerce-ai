import { randomUUID } from "node:crypto";

import type {
  KnowledgeCommandResponse,
  TenantContext
} from "@omnicommerce/contracts";
import type { Organization } from "@prisma/client";
import {
  addEvidenceDocumentLink,
  addFactEvidenceLink,
  appendEvidenceRevision,
  appendFactRevision,
  changeDataQualityIssueStatus,
  completeStorageScan,
  createAttributeDefinition,
  createDigitalAsset,
  createDocument,
  createDocumentVersion,
  createEvidence,
  createFact,
  createProductFamily,
  createStewardshipAssignment,
  expireEvidenceRevision,
  FactConflictError,
  finalizeStorageObject,
  getFact,
  IdempotencyConflictError,
  KnowledgeStateConflictError,
  markStorageScanPending,
  OptimisticConcurrencyError,
  prepareStorageObject,
  PrismaClient,
  recordReviewDecision,
  resolveFactConflict,
  submitEvidenceRevision,
  submitFactRevision,
  verifyEvidenceRevision,
  verifyFact,
  withTenantTransaction
} from "@omnicommerce/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const prisma =
  ownerUrl === undefined
    ? new PrismaClient()
    : new PrismaClient({ datasourceUrl: ownerUrl });
const runtimePrisma = new PrismaClient();
const organizations: string[] = [];
const actors = new Map<string, string>();

function tenant(
  organizationId: string,
  actorId?: string | null
): TenantContext {
  return {
    organizationId,
    actorId: actorId === undefined ? (actors.get(organizationId) ?? null) : actorId,
    correlationId: randomUUID()
  };
}

async function organization(label: string): Promise<Organization> {
  const organization = await prisma.organization.create({
    data: { name: `CW-004D ${label} ${randomUUID()}` }
  });
  const user = await prisma.userAccount.create({
    data: {
      emailNormalized: `cw004d-${randomUUID()}@example.invalid`,
      displayName: "Synthetic CW-004D actor",
      passwordHash: "$argon2id$synthetic-not-used"
    }
  });
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, userId: user.id }
  });
  actors.set(organization.id, user.id);
  organizations.push(organization.id);
  return organization;
}

async function activeReviewInput(
  organizationId: string,
  subjectType: "FACT_REVISION" | "EVIDENCE_REVISION",
  subjectId: string
): Promise<{
  reviewTaskId: string;
  reviewTaskVersion: number;
  reason: string;
}> {
  const task = await prisma.reviewTask.findFirstOrThrow({
    where: {
      organizationId,
      subjectType,
      subjectId,
      status: { in: ["OPEN", "PARTIALLY_APPROVED"] }
    }
  });
  return {
    reviewTaskId: task.id,
    reviewTaskVersion: task.rowVersion,
    reason: "Synthetic final review"
  };
}

async function familyAndAttribute(
  organizationId: string,
  valueType = "TEXT"
): Promise<{ familyId: string; attributeId: string }> {
  const context = tenant(organizationId);
  const family = await createProductFamily(prisma, context, randomUUID(), {
    code: `FACT.${randomUUID().slice(0, 8)}`,
    name: "Synthetic fact subject"
  });
  const attribute = await createAttributeDefinition(
    prisma,
    context,
    randomUUID(),
    {
      key: `synthetic.fact_${randomUUID().replaceAll("-", "")}`,
      name: "Synthetic fact attribute",
      valueType: valueType as "TEXT",
      jsonSchema:
        valueType === "ENUM"
          ? { type: "string", enum: ["SYNTHETIC", "OTHER"] }
          : { type: "string" }
    }
  );
  return { familyId: family.data.id, attributeId: attribute.data.id };
}

async function acceptedStorage(organizationId: string): Promise<string> {
  const context = tenant(organizationId);
  const sha256 = "a".repeat(64);
  const prepared = await prepareStorageObject(
    prisma,
    context,
    randomUUID(),
    "omnicommerce",
    { sha256, size: 4, mime: "application/pdf" }
  );
  await finalizeStorageObject(prisma, context, randomUUID(), prepared.data.id, {
    versionId: randomUUID(),
    etag: randomUUID(),
    uploadedAt: new Date(),
    size: 4,
    sha256,
    mime: "application/pdf"
  });
  await markStorageScanPending(prisma, context, randomUUID(), prepared.data.id);
  await completeStorageScan(prisma, context, randomUUID(), prepared.data.id, "ACCEPTED");
  return prepared.data.id;
}

async function documentEvidence(
  organizationId: string,
  validUntil?: Date
): Promise<{
  evidence: KnowledgeCommandResponse;
  revisionId: string;
  assetVersionId: string;
  documentVersionId: string;
  anchorId: string;
}> {
  const context = tenant(organizationId);
  const storageObjectId = await acceptedStorage(organizationId);
  const asset = await createDigitalAsset(prisma, context, randomUUID(), {
    code: `EVIDENCE.ASSET.${randomUUID().slice(0, 8)}`,
    assetType: "DOCUMENT"
  });
  const assetVersion = await prisma.assetVersion.create({
    data: {
      organizationId,
      assetId: asset.data.id,
      versionNo: 1,
      storageObjectId,
      contentHash: "a".repeat(64)
    }
  });
  const document = await createDocument(prisma, context, randomUUID(), {
    code: `EVIDENCE.DOC.${randomUUID().slice(0, 8)}`,
    documentType: "GENERAL"
  });
  const documentVersion = await createDocumentVersion(
    prisma,
    context,
    randomUUID(),
    document.data.id,
    1,
    { versionNo: 1, storageObjectId, title: "Synthetic evidence" }
  );
  const anchor = await prisma.sourceAnchor.create({
    data: {
      organizationId,
      documentVersionId: documentVersion.data.id,
      anchorType: "DOCUMENT_POSITION",
      pageNumber: 1,
      anchorSignature: "b".repeat(64)
    }
  });
  const evidence = await createEvidence(prisma, context, randomUUID(), {
    code: `EVIDENCE.${randomUUID().slice(0, 8)}`,
    evidenceType: "TEST_REPORT",
    scope: "GENERAL",
    ...(validUntil === undefined ? {} : { validUntil: validUntil.toISOString() })
  });
  const revisionId = evidence.data.revisionId!;
  await addEvidenceDocumentLink(prisma, context, randomUUID(), revisionId, {
    documentVersionId: documentVersion.data.id,
    sourceAnchorId: anchor.id
  });
  await submitEvidenceRevision(prisma, context, randomUUID(), revisionId, 1);
  await verifyEvidenceRevision(
    prisma,
    context,
    randomUUID(),
    revisionId,
    2,
    await activeReviewInput(organizationId, "EVIDENCE_REVISION", revisionId)
  );
  return { evidence, revisionId, assetVersionId: assetVersion.id, documentVersionId: documentVersion.data.id, anchorId: anchor.id };
}

async function pendingDocumentEvidence(
  organizationId: string,
  label = "pending"
): Promise<{
  evidence: KnowledgeCommandResponse;
  revisionId: string;
  documentVersionId: string;
  anchorId: string;
}> {
  const context = tenant(organizationId);
  const storageObjectId = await acceptedStorage(organizationId);
  const asset = await createDigitalAsset(prisma, context, randomUUID(), {
    code: `EVIDENCE.${label}.ASSET.${randomUUID().slice(0, 8)}`,
    assetType: "DOCUMENT"
  });
  await prisma.assetVersion.create({
    data: {
      organizationId,
      assetId: asset.data.id,
      versionNo: 1,
      storageObjectId,
      contentHash: "a".repeat(64)
    }
  });
  const document = await createDocument(prisma, context, randomUUID(), {
    code: `EVIDENCE.${label}.DOC.${randomUUID().slice(0, 8)}`,
    documentType: "GENERAL"
  });
  const documentVersion = await createDocumentVersion(
    prisma,
    context,
    randomUUID(),
    document.data.id,
    1,
    {
      versionNo: 1,
      storageObjectId,
      title: `Synthetic ${label} Evidence`
    }
  );
  const anchor = await prisma.sourceAnchor.create({
    data: {
      organizationId,
      documentVersionId: documentVersion.data.id,
      anchorType: "DOCUMENT_POSITION",
      pageNumber: 1,
      anchorSignature: randomUUID().replaceAll("-", "").padEnd(64, "0")
    }
  });
  const evidence = await createEvidence(prisma, context, randomUUID(), {
    code: `EVIDENCE.${label}.${randomUUID().slice(0, 8)}`,
    evidenceType: "TEST_REPORT",
    scope: "GENERAL"
  });
  const revisionId = evidence.data.revisionId!;
  await addEvidenceDocumentLink(
    prisma,
    context,
    randomUUID(),
    revisionId,
    {
      documentVersionId: documentVersion.data.id,
      sourceAnchorId: anchor.id
    }
  );
  await submitEvidenceRevision(prisma, context, randomUUID(), revisionId, 1);
  return {
    evidence,
    revisionId,
    documentVersionId: documentVersion.data.id,
    anchorId: anchor.id
  };
}

async function conflictedFactFixture(organizationId: string): Promise<{
  context: TenantContext;
  factId: string;
  originalRevisionId: string;
  candidateRevisionId: string;
  reviewTaskId: string;
  reviewTaskVersion: number;
  issueId: string;
  issueVersion: number;
}> {
  const context = tenant(organizationId);
  const subject = await familyAndAttribute(organizationId);
  const evidence = await documentEvidence(organizationId);
  const fact = await createFact(prisma, context, randomUUID(), {
    subjectType: "PRODUCT_FAMILY",
    subjectId: subject.familyId,
    attributeDefinitionId: subject.attributeId,
    attributeScope: "TENANT",
    value: { valueType: "TEXT", textValue: "Original conflict fixture" },
    sourceType: "MANUAL"
  });
  const originalRevisionId = fact.data.revisionId!;
  await addFactEvidenceLink(prisma, context, randomUUID(), originalRevisionId, {
    evidenceRevisionId: evidence.revisionId,
    relation: "SUPPORTS"
  });
  await submitFactRevision(prisma, context, randomUUID(), originalRevisionId, 1);
  await verifyFact(
    prisma,
    context,
    randomUUID(),
    fact.data.id,
    1,
    await activeReviewInput(
      organizationId,
      "FACT_REVISION",
      originalRevisionId
    )
  );
  const appended = await appendFactRevision(
    prisma,
    context,
    randomUUID(),
    fact.data.id,
    2,
    {
      value: { valueType: "TEXT", textValue: "Conflicting fixture candidate" },
      sourceType: "MANUAL"
    }
  );
  const candidateRevisionId = appended.data.revisionId!;
  await addFactEvidenceLink(prisma, context, randomUUID(), candidateRevisionId, {
    evidenceRevisionId: evidence.revisionId,
    relation: "SUPPORTS"
  });
  await submitFactRevision(
    prisma,
    context,
    randomUUID(),
    candidateRevisionId,
    1
  );
  await expect(
    verifyFact(prisma, context, randomUUID(), fact.data.id, 3, {
      ...(await activeReviewInput(
        organizationId,
        "FACT_REVISION",
        candidateRevisionId
      )),
      reason: "Detect synthetic conflict"
    })
  ).rejects.toBeInstanceOf(FactConflictError);
  const task = await prisma.reviewTask.findFirstOrThrow({
    where: {
      organizationId,
      subjectType: "FACT_REVISION",
      subjectId: candidateRevisionId,
      status: { in: ["OPEN", "PARTIALLY_APPROVED"] }
    }
  });
  const issue = await prisma.dataQualityIssue.findFirstOrThrow({
    where: {
      organizationId,
      subjectType: "FACT_RECORD",
      subjectId: fact.data.id,
      code: "FACT_VALUE_CONFLICT",
      status: { in: ["OPEN", "ACKNOWLEDGED"] }
    }
  });
  return {
    context,
    factId: fact.data.id,
    originalRevisionId,
    candidateRevisionId,
    reviewTaskId: task.id,
    reviewTaskVersion: task.rowVersion,
    issueId: issue.id,
    issueVersion: issue.rowVersion
  };
}

beforeAll(async () => {
  await Promise.all([prisma.$connect(), runtimePrisma.$connect()]);
});

afterAll(async () => {
  // CW-004C/CW-004D immutable synthetic histories remain in the long-lived
  // developer database. No real company data is used.
  await prisma.$disconnect();
  await runtimePrisma.$disconnect();
});

describe("CW-004D Facts, Evidence and Governance", () => {
  it("creates an atomic typed Fact, replays idempotently, and isolates tenants", async () => {
    const [a, b] = await Promise.all([organization("fact A"), organization("fact B")]);
    const fixture = await familyAndAttribute(a.id);
    const key = randomUUID();
    const input = {
      subjectType: "PRODUCT_FAMILY" as const,
      subjectId: fixture.familyId,
      attributeDefinitionId: fixture.attributeId,
      attributeScope: "TENANT" as const,
      value: { valueType: "TEXT" as const, textValue: "Synthetic value" },
      sourceType: "MANUAL" as const
    };
    const created = await createFact(prisma, tenant(a.id), key, input);
    await expect(createFact(prisma, tenant(a.id), key, input)).resolves.toEqual(created);
    await expect(
      createFact(prisma, tenant(a.id), key, { ...input, sourceReference: "different" })
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
    const beforeDuplicate = await prisma.idempotencyRecord.count({
      where: { organizationId: a.id }
    });
    await expect(
      createFact(prisma, tenant(a.id), randomUUID(), {
        ...input,
        value: { valueType: "TEXT", textValue: "Duplicate natural identity" }
      })
    ).rejects.toMatchObject({ code: "P2002" });
    expect(
      await prisma.idempotencyRecord.count({
        where: { organizationId: a.id }
      })
    ).toBe(beforeDuplicate);
    await expect(getFact(prisma, tenant(b.id), created.data.id)).rejects.toMatchObject({
      name: "KnowledgeNotFoundError"
    });
    const counts = await Promise.all([
      prisma.auditEvent.count({ where: { organizationId: a.id, resourceId: created.data.id } }),
      prisma.entityRevision.count({ where: { organizationId: a.id, entityId: created.data.id } }),
      prisma.outboxEvent.count({ where: { organizationId: a.id, aggregateId: created.data.id } })
    ]);
    expect(counts).toEqual([1, 1, 1]);
  });

  it("rejects Attribute type mismatch and invalid cross-tenant subjects without Kernel residue", async () => {
    const [a, b] = await Promise.all([organization("invalid A"), organization("invalid B")]);
    const fixtureA = await familyAndAttribute(a.id);
    const fixtureB = await familyAndAttribute(b.id);
    const before = await prisma.idempotencyRecord.count({ where: { organizationId: a.id } });
    await expect(
      createFact(prisma, tenant(a.id), randomUUID(), {
        subjectType: "PRODUCT_FAMILY",
        subjectId: fixtureB.familyId,
        attributeDefinitionId: fixtureA.attributeId,
        attributeScope: "TENANT",
        value: { valueType: "TEXT", textValue: "Invalid cross tenant" },
        sourceType: "MANUAL"
      })
    ).rejects.toMatchObject({ name: "KnowledgeInvalidReferenceError" });
    await expect(
      createFact(prisma, tenant(a.id), randomUUID(), {
        subjectType: "PRODUCT_FAMILY",
        subjectId: fixtureA.familyId,
        attributeDefinitionId: fixtureA.attributeId,
        attributeScope: "TENANT",
        value: { valueType: "BOOLEAN", booleanValue: true },
        sourceType: "MANUAL"
      })
    ).rejects.toMatchObject({ name: "KnowledgeValidationError" });
    expect(
      await prisma.idempotencyRecord.count({
        where: { organizationId: a.id }
      })
    ).toBe(before);
    const unsupported = await createFact(
      prisma,
      tenant(a.id),
      randomUUID(),
      {
        subjectType: "PRODUCT_FAMILY",
        subjectId: fixtureA.familyId,
        attributeDefinitionId: fixtureA.attributeId,
        attributeScope: "TENANT",
        value: { valueType: "TEXT", textValue: "No evidence" },
        sourceType: "MANUAL"
      }
    );
    await submitFactRevision(
      prisma,
      tenant(a.id),
      randomUUID(),
      unsupported.data.revisionId!,
      1
    );
    const beforeFailedVerify = await prisma.idempotencyRecord.count({
      where: { organizationId: a.id }
    });
    await expect(
      verifyFact(
        prisma,
        tenant(a.id),
        randomUUID(),
        unsupported.data.id,
        1,
        await activeReviewInput(
          a.id,
          "FACT_REVISION",
          unsupported.data.revisionId!
        )
      )
    ).rejects.toMatchObject({
      name: "KnowledgeValidationError",
      code: "EVIDENCE_REQUIRED"
    });
    expect(
      await prisma.idempotencyRecord.count({
        where: { organizationId: a.id }
      })
    ).toBe(beforeFailedVerify);
  });

  it("verifies Evidence with an exact Document Version/Anchor and schedules validUntil", async () => {
    const org = await organization("evidence");
    const validUntil = new Date(Date.now() + 60_000);
    const fixture = await documentEvidence(org.id, validUntil);
    const revision = await prisma.evidenceRevision.findUniqueOrThrow({
      where: { id: fixture.revisionId }
    });
    expect(revision.status).toBe("VERIFIED");
    const job = await prisma.backgroundJob.findFirstOrThrow({
      where: {
        organizationId: org.id,
        jobType: "knowledge.evidence.expire",
        payload: { path: ["evidenceRevisionId"], equals: fixture.revisionId }
      }
    });
    expect(job.availableAt.getTime()).toBe(validUntil.getTime());
    await expect(
      prisma.evidenceDocumentLink.deleteMany({
        where: { organizationId: org.id, evidenceRevisionId: fixture.revisionId }
      })
    ).rejects.toThrow(/CW004D_HISTORY_IMMUTABLE/u);
  });

  it("verifies a supported Fact and freezes its value", async () => {
    const org = await organization("verify fact");
    const subject = await familyAndAttribute(org.id);
    const evidence = await documentEvidence(org.id);
    const context = tenant(org.id);
    const fact = await createFact(prisma, context, randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: subject.familyId,
      attributeDefinitionId: subject.attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: "Verified synthetic value" },
      sourceType: "MANUAL"
    });
    const revisionId = fact.data.revisionId!;
    await addFactEvidenceLink(prisma, context, randomUUID(), revisionId, {
      evidenceRevisionId: evidence.revisionId,
      relation: "SUPPORTS"
    });
    await submitFactRevision(prisma, context, randomUUID(), revisionId, 1);
    const verified = await verifyFact(
      prisma,
      context,
      randomUUID(),
      fact.data.id,
      1,
      await activeReviewInput(org.id, "FACT_REVISION", revisionId)
    );
    expect(verified.data).toMatchObject({ status: "VERIFIED", version: 2 });
    const approval = await prisma.reviewDecision.findFirstOrThrow({
      where: {
        organizationId: org.id,
        reviewTask: {
          subjectType: "FACT_REVISION",
          subjectId: revisionId
        },
        decision: "APPROVE"
      }
    });
    expect(approval).toMatchObject({
      reason: "Synthetic final review",
      decisionNo: 1,
      fieldPaths: ["/"]
    });
    expect(approval.decidedBy).not.toBe("");
    await expect(
      prisma.factRevision.update({
        where: { id: revisionId },
        data: { textValue: "Tampered" }
      })
    ).rejects.toThrow(/CW004D_FACT_REVISION_IMMUTABLE/u);
    await expect(
      prisma.factRevision.delete({ where: { id: revisionId } })
    ).rejects.toThrow(/CW004D_HISTORY_IMMUTABLE/u);
  });

  it("uses optimistic concurrency for appended revisions and RLS for runtime writes", async () => {
    const org = await organization("concurrency");
    const fixture = await familyAndAttribute(org.id);
    const context = tenant(org.id);
    const fact = await createFact(prisma, context, randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: fixture.familyId,
      attributeDefinitionId: fixture.attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: "v1" },
      sourceType: "MANUAL"
    });
    await appendFactRevision(prisma, context, randomUUID(), fact.data.id, 1, {
      value: { valueType: "TEXT", textValue: "v2" },
      sourceType: "MANUAL"
    });
    await expect(
      appendFactRevision(prisma, context, randomUUID(), fact.data.id, 1, {
        value: { valueType: "TEXT", textValue: "stale" },
        sourceType: "MANUAL"
      })
    ).rejects.toBeInstanceOf(OptimisticConcurrencyError);
    await expect(
      withTenantTransaction(runtimePrisma, tenant(randomUUID()), (transaction) =>
        transaction.factRecord.findMany({ where: { id: fact.data.id } })
      )
    ).resolves.toEqual([]);
  });

  it("keeps partial review non-final and permits only one concurrent final decision", async () => {
    const org = await organization("review");
    const user = await prisma.userAccount.create({
      data: {
        emailNormalized: `cw004d-review-${randomUUID()}@example.invalid`,
        displayName: "Synthetic reviewer",
        passwordHash: "$argon2id$synthetic-not-used"
      }
    });
    await prisma.organizationMember.create({
      data: { organizationId: org.id, userId: user.id }
    });
    const fixture = await familyAndAttribute(org.id);
    const context = tenant(org.id, user.id);
    const fact = await createFact(prisma, context, randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: fixture.familyId,
      attributeDefinitionId: fixture.attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: "Partial review value" },
      sourceType: "MANUAL"
    });
    const revisionId = fact.data.revisionId!;
    await submitFactRevision(prisma, context, randomUUID(), revisionId, 1);
    const task = await prisma.reviewTask.findFirstOrThrow({
      where: {
        organizationId: org.id,
        subjectType: "FACT_REVISION",
        subjectId: revisionId,
        status: "OPEN"
      }
    });
    await expect(
      recordReviewDecision(prisma, context, randomUUID(), task.id, 1, {
        decision: "PARTIAL_APPROVE",
        reason: "Invalid synthetic field path",
        fieldPaths: ["/textValue"]
      })
    ).rejects.toMatchObject({ name: "KnowledgeValidationError" });
    const partial = await recordReviewDecision(
      prisma,
      context,
      randomUUID(),
      task.id,
      1,
      {
        decision: "PARTIAL_APPROVE",
        reason: "Synthetic field review",
        fieldPaths: ["/"]
      }
    );
    expect(partial.data.status).toBe("PARTIALLY_APPROVED");
    expect(
      await prisma.factRevision.findUniqueOrThrow({ where: { id: revisionId } })
    ).toMatchObject({ status: "PENDING_REVIEW" });

    const decisions = await Promise.allSettled([
      recordReviewDecision(prisma, context, randomUUID(), task.id, 2, {
        decision: "REJECT",
        reason: "Synthetic final decision",
        fieldPaths: ["/"]
      }),
      recordReviewDecision(prisma, context, randomUUID(), task.id, 2, {
        decision: "REQUEST_CHANGES",
        reason: "Synthetic concurrent final decision",
        fieldPaths: ["/"]
      })
    ]);
    expect(decisions.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(decisions.filter(({ status }) => status === "rejected")).toHaveLength(1);
    expect(
      await prisma.reviewDecision.count({
        where: { organizationId: org.id, reviewTaskId: task.id }
      })
    ).toBe(2);
    expect(
      await prisma.reviewTask.findUniqueOrThrow({ where: { id: task.id } })
    ).toMatchObject({ status: "DECIDED", rowVersion: 3 });
  });

  it("serializes Verify against Reject with one append-only final decision", async () => {
    const org = await organization("verify reject race");
    const context = tenant(org.id);
    const subject = await familyAndAttribute(org.id);
    const evidence = await documentEvidence(org.id);
    const fact = await createFact(prisma, context, randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: subject.familyId,
      attributeDefinitionId: subject.attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: "Concurrent review value" },
      sourceType: "MANUAL"
    });
    const revisionId = fact.data.revisionId!;
    await addFactEvidenceLink(prisma, context, randomUUID(), revisionId, {
      evidenceRevisionId: evidence.revisionId,
      relation: "SUPPORTS"
    });
    await submitFactRevision(prisma, context, randomUUID(), revisionId, 1);
    const task = await prisma.reviewTask.findFirstOrThrow({
      where: {
        organizationId: org.id,
        subjectType: "FACT_REVISION",
        subjectId: revisionId,
        status: "OPEN"
      }
    });
    const outcomes = await Promise.allSettled([
      verifyFact(prisma, context, randomUUID(), fact.data.id, 1, {
        reviewTaskId: task.id,
        reviewTaskVersion: 1,
        reason: "Concurrent synthetic approval"
      }),
      recordReviewDecision(prisma, context, randomUUID(), task.id, 1, {
        decision: "REJECT",
        reason: "Concurrent synthetic rejection",
        fieldPaths: ["/"]
      })
    ]);
    expect(outcomes.filter((result) => result.status === "fulfilled"))
      .toHaveLength(1);
    expect(outcomes.filter((result) => result.status === "rejected"))
      .toHaveLength(1);
    expect(
      await prisma.reviewDecision.count({
        where: { organizationId: org.id, reviewTaskId: task.id }
      })
    ).toBe(1);
    expect(
      await prisma.reviewTask.findUniqueOrThrow({ where: { id: task.id } })
    ).toMatchObject({ status: "DECIDED", rowVersion: 2 });
    expect(
      (
        await prisma.factRevision.findUniqueOrThrow({
          where: { id: revisionId }
        })
      ).status
    ).toMatch(/^(VERIFIED|REJECTED)$/u);
  });

  it("persists and idempotently resolves a different-value Fact conflict", async () => {
    const org = await organization("fact conflict");
    const subject = await familyAndAttribute(org.id);
    const evidence = await documentEvidence(org.id);
    const context = tenant(org.id);
    const fact = await createFact(prisma, context, randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: subject.familyId,
      attributeDefinitionId: subject.attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: "Original verified value" },
      sourceType: "MANUAL"
    });
    const originalRevisionId = fact.data.revisionId!;
    await addFactEvidenceLink(prisma, context, randomUUID(), originalRevisionId, {
      evidenceRevisionId: evidence.revisionId,
      relation: "SUPPORTS"
    });
    await submitFactRevision(prisma, context, randomUUID(), originalRevisionId, 1);
    await verifyFact(
      prisma,
      context,
      randomUUID(),
      fact.data.id,
      1,
      await activeReviewInput(org.id, "FACT_REVISION", originalRevisionId)
    );

    const appended = await appendFactRevision(
      prisma,
      context,
      randomUUID(),
      fact.data.id,
      2,
      {
        value: { valueType: "TEXT", textValue: "Conflicting candidate value" },
        sourceType: "MANUAL"
      }
    );
    const candidateRevisionId = appended.data.revisionId!;
    await addFactEvidenceLink(prisma, context, randomUUID(), candidateRevisionId, {
      evidenceRevisionId: evidence.revisionId,
      relation: "SUPPORTS"
    });
    await submitFactRevision(prisma, context, randomUUID(), candidateRevisionId, 1);
    const conflictKey = randomUUID();
    await expect(
      verifyFact(
        prisma,
        context,
        conflictKey,
        fact.data.id,
        3,
        await activeReviewInput(org.id, "FACT_REVISION", candidateRevisionId)
      )
    ).rejects.toBeInstanceOf(FactConflictError);
    await expect(
      verifyFact(
        prisma,
        context,
        conflictKey,
        fact.data.id,
        3,
        await activeReviewInput(org.id, "FACT_REVISION", candidateRevisionId)
      )
    ).rejects.toBeInstanceOf(FactConflictError);

    expect(
      await prisma.factRecord.findUniqueOrThrow({ where: { id: fact.data.id } })
    ).toMatchObject({ currentRevisionId: originalRevisionId, rowVersion: 4 });
    expect(
      await prisma.factRevision.findUniqueOrThrow({
        where: { id: candidateRevisionId }
      })
    ).toMatchObject({ status: "CONFLICTED" });
    expect(
      await prisma.dataQualityIssue.count({
        where: {
          organizationId: org.id,
          subjectId: fact.data.id,
          code: "FACT_VALUE_CONFLICT",
          status: "OPEN"
        }
      })
    ).toBe(1);
    expect(
      await prisma.idempotencyRecord.findFirstOrThrow({
        where: {
          organizationId: org.id,
          scope: "knowledge.fact.verify",
          key: conflictKey
        }
      })
    ).toMatchObject({ responseStatus: 409 });

    const conflictTask = await activeReviewInput(
      org.id,
      "FACT_REVISION",
      candidateRevisionId
    );
    const conflictIssue = await prisma.dataQualityIssue.findFirstOrThrow({
      where: {
        organizationId: org.id,
        subjectId: fact.data.id,
        code: "FACT_VALUE_CONFLICT",
        status: "OPEN"
      }
    });
    const resolved = await resolveFactConflict(
      prisma,
      context,
      randomUUID(),
      fact.data.id,
      4,
      {
        candidateRevisionId,
        resolution: "SUPERSEDE_WITH_CANDIDATE",
        ...conflictTask,
        issueId: conflictIssue.id,
        issueVersion: conflictIssue.rowVersion,
        reason: "Synthetic human conflict resolution"
      }
    );
    expect(resolved.data).toMatchObject({
      status: "VERIFIED",
      revisionId: candidateRevisionId,
      version: 5
    });
    expect(
      await prisma.factRevision.findUniqueOrThrow({
        where: { id: originalRevisionId }
      })
    ).toMatchObject({ status: "SUPERSEDED" });
    expect(
      await prisma.factRevision.findUniqueOrThrow({
        where: { id: candidateRevisionId }
      })
    ).toMatchObject({ status: "VERIFIED" });
    expect(
      await prisma.dataQualityIssue.findFirstOrThrow({
        where: {
          organizationId: org.id,
          subjectId: fact.data.id,
          code: "FACT_VALUE_CONFLICT"
        }
      })
    ).toMatchObject({
      status: "RESOLVED",
      resolutionReason: "Synthetic human conflict resolution"
    });
    const resolvedIssue = await prisma.dataQualityIssue.findFirstOrThrow({
      where: {
        organizationId: org.id,
        subjectId: fact.data.id,
        code: "FACT_VALUE_CONFLICT"
      }
    });
    expect(resolvedIssue.resolvedByMemberId).not.toBeNull();
    expect(
      await prisma.reviewDecision.findFirstOrThrow({
        where: {
          organizationId: org.id,
          reviewTaskId: conflictTask.reviewTaskId,
          decision: "APPROVE"
        }
      })
    ).toMatchObject({
      reason: "Synthetic human conflict resolution",
      fieldPaths: ["/"]
    });
  });

  it.each(["KEEP_CURRENT", "REJECT_CANDIDATE"] as const)(
    "resolves a Fact conflict through %s without claiming the candidate is verified",
    async (resolution) => {
      const org = await organization(`conflict ${resolution}`);
      const fixture = await conflictedFactFixture(org.id);
      const result = await resolveFactConflict(
        prisma,
        fixture.context,
        randomUUID(),
        fixture.factId,
        4,
        {
          candidateRevisionId: fixture.candidateRevisionId,
          resolution,
          reviewTaskId: fixture.reviewTaskId,
          reviewTaskVersion: fixture.reviewTaskVersion,
          issueId: fixture.issueId,
          issueVersion: fixture.issueVersion,
          reason: `Synthetic ${resolution} decision`
        }
      );
      expect(
        await prisma.factRevision.findUniqueOrThrow({
          where: { id: fixture.candidateRevisionId }
        })
      ).toMatchObject({ status: "REJECTED" });
      if (resolution === "KEEP_CURRENT") {
        expect(result.data).toMatchObject({
          status: "VERIFIED",
          revisionId: fixture.originalRevisionId
        });
      } else {
        expect(result.data).toMatchObject({
          status: "REJECTED",
          revisionId: fixture.candidateRevisionId
        });
      }
      const event = await prisma.outboxEvent.findFirstOrThrow({
        where: {
          organizationId: org.id,
          aggregateId: fixture.factId,
          aggregateVersion: 5
        },
        orderBy: { occurredAt: "desc" }
      });
      expect(event.payload).toMatchObject({
        candidateRevisionId: fixture.candidateRevisionId,
        candidateStatus: "REJECTED",
        resolution
      });
    }
  );

  it("expires Evidence idempotently and requests Fact reevaluation without changing its value", async () => {
    const org = await organization("expiry");
    const subject = await familyAndAttribute(org.id);
    const evidence = await documentEvidence(
      org.id,
      new Date(Date.now() + 60_000)
    );
    const context = tenant(org.id);
    const fact = await createFact(prisma, context, randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: subject.familyId,
      attributeDefinitionId: subject.attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: "Stable value after expiry" },
      sourceType: "MANUAL"
    });
    const factRevisionId = fact.data.revisionId!;
    await addFactEvidenceLink(prisma, context, randomUUID(), factRevisionId, {
      evidenceRevisionId: evidence.revisionId,
      relation: "SUPPORTS"
    });
    await submitFactRevision(prisma, context, randomUUID(), factRevisionId, 1);
    await verifyFact(
      prisma,
      context,
      randomUUID(),
      fact.data.id,
      1,
      await activeReviewInput(org.id, "FACT_REVISION", factRevisionId)
    );
    const before = await prisma.factRevision.findUniqueOrThrow({
      where: { id: factRevisionId }
    });
    const key = randomUUID();
    await expireEvidenceRevision(prisma, context, key, evidence.revisionId, 3);
    await expireEvidenceRevision(prisma, context, key, evidence.revisionId, 3);
    const after = await prisma.factRevision.findUniqueOrThrow({
      where: { id: factRevisionId }
    });
    expect(after).toMatchObject({
      status: "VERIFIED",
      valueHash: before.valueHash,
      textValue: before.textValue
    });
    expect(
      await prisma.dataQualityIssue.count({
        where: {
          organizationId: org.id,
          subjectId: fact.data.id,
          code: "EVIDENCE_EXPIRED"
        }
      })
    ).toBe(1);
    expect(
      await prisma.reviewTask.count({
        where: {
          organizationId: org.id,
          subjectType: "FACT_REVISION",
          subjectId: factRevisionId,
          status: "OPEN"
        }
      })
    ).toBe(1);
    const expiryIssue = await prisma.dataQualityIssue.findFirstOrThrow({
      where: {
        organizationId: org.id,
        subjectId: fact.data.id,
        code: "EVIDENCE_EXPIRED"
      }
    });
    await changeDataQualityIssueStatus(
      prisma,
      context,
      randomUUID(),
      expiryIssue.id,
      expiryIssue.rowVersion,
      "ACKNOWLEDGED"
    );
    expect(
      await prisma.dataQualityIssue.findUniqueOrThrow({
        where: { id: expiryIssue.id }
      })
    ).toMatchObject({ status: "ACKNOWLEDGED" });
    expect(
      (
        await prisma.dataQualityIssue.findUniqueOrThrow({
          where: { id: expiryIssue.id }
        })
      ).acknowledgedByMemberId
    ).not.toBeNull();
    expect(
      await prisma.outboxEvent.count({
        where: {
          organizationId: org.id,
          eventType: "knowledge.fact.reevaluation_requested.v1",
          aggregateId: fact.data.id
        }
      })
    ).toBe(1);
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: {
        organizationId: org.id,
        eventType: "knowledge.fact.reevaluation_requested.v1",
        aggregateId: fact.data.id
      }
    });
    expect(event.payload).toMatchObject({
      impactDomains: ["FACT", "READINESS"]
    });
    expect(JSON.stringify(event.payload)).not.toContain("Stable value");
  });

  it("preserves expiry idempotency across terminal Evidence states without Kernel side effects", async () => {
    const org = await organization("expiry terminal states");
    const context = tenant(org.id);
    const expired = await documentEvidence(org.id);
    const expiryKey = randomUUID();

    await expireEvidenceRevision(
      prisma,
      context,
      expiryKey,
      expired.revisionId,
      3
    );
    await expect(
      expireEvidenceRevision(
        prisma,
        context,
        expiryKey,
        expired.revisionId,
        4
      )
    ).rejects.toBeInstanceOf(IdempotencyConflictError);

    const terminalCounts = async (): Promise<
      [number, number, number, number, number, number]
    > =>
      Promise.all([
        prisma.auditEvent.count({ where: { organizationId: org.id } }),
        prisma.entityRevision.count({ where: { organizationId: org.id } }),
        prisma.outboxEvent.count({ where: { organizationId: org.id } }),
        prisma.dataQualityIssue.count({ where: { organizationId: org.id } }),
        prisma.reviewTask.count({ where: { organizationId: org.id } }),
        prisma.idempotencyRecord.count({ where: { organizationId: org.id } })
      ]);

    const beforeExpiredReplay = await terminalCounts();
    const expiredReplay = await expireEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      expired.revisionId
    );
    const afterExpiredReplay = await terminalCounts();
    expect(expiredReplay.data).toMatchObject({
      id: expired.revisionId,
      status: "EXPIRED",
      version: 4
    });
    expect(afterExpiredReplay.slice(0, 5)).toEqual(
      beforeExpiredReplay.slice(0, 5)
    );
    expect(afterExpiredReplay[5]).toBe(beforeExpiredReplay[5] + 1);

    const superseded = await documentEvidence(org.id);
    const next = await appendEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      superseded.evidence.data.id,
      2,
      { scope: "GENERAL", summary: "Synthetic replacement" }
    );
    await addEvidenceDocumentLink(
      prisma,
      context,
      randomUUID(),
      next.data.revisionId!,
      {
        documentVersionId: superseded.documentVersionId,
        sourceAnchorId: superseded.anchorId
      }
    );
    await submitEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      next.data.revisionId!,
      1
    );
    await verifyEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      next.data.revisionId!,
      2,
      await activeReviewInput(
        org.id,
        "EVIDENCE_REVISION",
        next.data.revisionId!
      )
    );
    const beforeSupersededReplay = await terminalCounts();
    const supersededKey = randomUUID();
    await expireEvidenceRevision(
      prisma,
      context,
      supersededKey,
      superseded.revisionId
    );
    await expireEvidenceRevision(
      prisma,
      context,
      supersededKey,
      superseded.revisionId
    );
    const afterSupersededReplay = await terminalCounts();
    expect(afterSupersededReplay.slice(0, 5)).toEqual(
      beforeSupersededReplay.slice(0, 5)
    );
    expect(afterSupersededReplay[5]).toBe(beforeSupersededReplay[5] + 1);

    const rejected = await pendingDocumentEvidence(org.id, "rejected");
    await prisma.evidenceRevision.update({
      where: { id: rejected.revisionId },
      data: { status: "REJECTED", rowVersion: { increment: 1 } }
    });
    const beforeRejectedReplay = await terminalCounts();
    await expect(
      expireEvidenceRevision(
        prisma,
        context,
        randomUUID(),
        rejected.revisionId
      )
    ).resolves.toMatchObject({
      data: { id: rejected.revisionId, status: "REJECTED", version: 3 }
    });
    const afterRejectedReplay = await terminalCounts();
    expect(afterRejectedReplay.slice(0, 5)).toEqual(
      beforeRejectedReplay.slice(0, 5)
    );
    expect(afterRejectedReplay[5]).toBe(beforeRejectedReplay[5] + 1);

    const pending = await pendingDocumentEvidence(org.id, "pending");
    const beforePendingFailure = await terminalCounts();
    await expect(
      expireEvidenceRevision(
        prisma,
        context,
        randomUUID(),
        pending.revisionId
      )
    ).rejects.toBeInstanceOf(KnowledgeStateConflictError);
    expect(await terminalCounts()).toEqual(beforePendingFailure);
  });

  it("serializes concurrent verification of competing revisions on one Evidence root", async () => {
    const org = await organization("concurrent Evidence root");
    const context = tenant(org.id);
    const evidence = await documentEvidence(org.id);
    const second = await appendEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      evidence.evidence.data.id,
      2,
      { scope: "GENERAL", summary: "Second Evidence revision" }
    );
    await addEvidenceDocumentLink(
      prisma,
      context,
      randomUUID(),
      second.data.revisionId!,
      {
        documentVersionId: evidence.documentVersionId,
        sourceAnchorId: evidence.anchorId
      }
    );
    await submitEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      second.data.revisionId!,
      1
    );
    const third = await appendEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      evidence.evidence.data.id,
      3,
      { scope: "GENERAL", summary: "Third Evidence revision" }
    );
    await addEvidenceDocumentLink(
      prisma,
      context,
      randomUUID(),
      third.data.revisionId!,
      {
        documentVersionId: evidence.documentVersionId,
        sourceAnchorId: evidence.anchorId
      }
    );
    await submitEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      third.data.revisionId!,
      1
    );
    const [secondReview, thirdReview] = await Promise.all([
      activeReviewInput(org.id, "EVIDENCE_REVISION", second.data.revisionId!),
      activeReviewInput(org.id, "EVIDENCE_REVISION", third.data.revisionId!)
    ]);
    const beforeKernel = await Promise.all([
      prisma.auditEvent.count({ where: { organizationId: org.id } }),
      prisma.entityRevision.count({ where: { organizationId: org.id } }),
      prisma.outboxEvent.count({ where: { organizationId: org.id } }),
      prisma.idempotencyRecord.count({ where: { organizationId: org.id } })
    ]);

    const results = await Promise.allSettled([
      verifyEvidenceRevision(
        prisma,
        context,
        randomUUID(),
        second.data.revisionId!,
        2,
        secondReview
      ),
      verifyEvidenceRevision(
        prisma,
        context,
        randomUUID(),
        third.data.revisionId!,
        2,
        thirdReview
      )
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: { name: "OptimisticConcurrencyError" }
    });

    const revisions = await prisma.evidenceRevision.findMany({
      where: {
        organizationId: org.id,
        evidenceId: evidence.evidence.data.id
      },
      orderBy: { revisionNo: "asc" }
    });
    expect(revisions.filter((revision) => revision.status === "VERIFIED")).toHaveLength(1);
    expect(revisions[0]).toMatchObject({ status: "SUPERSEDED" });
    expect(
      await prisma.reviewDecision.count({
        where: {
          organizationId: org.id,
          reviewTaskId: {
            in: [secondReview.reviewTaskId, thirdReview.reviewTaskId]
          },
          decision: "APPROVE"
        }
      })
    ).toBe(1);
    const afterKernel = await Promise.all([
      prisma.auditEvent.count({ where: { organizationId: org.id } }),
      prisma.entityRevision.count({ where: { organizationId: org.id } }),
      prisma.outboxEvent.count({ where: { organizationId: org.id } }),
      prisma.idempotencyRecord.count({ where: { organizationId: org.id } })
    ]);
    expect(afterKernel.map((count, index) => count - beforeKernel[index]!)).toEqual([
      1,
      1,
      1,
      1
    ]);
  });

  it("binds each Root to its own current Revision and closes Link creation after submission", async () => {
    const [org, other] = await Promise.all([
      organization("root ownership"),
      organization("root ownership other")
    ]);
    const [firstSubject, secondSubject, otherSubject] = await Promise.all([
      familyAndAttribute(org.id),
      familyAndAttribute(org.id),
      familyAndAttribute(other.id)
    ]);
    const first = await createFact(prisma, tenant(org.id), randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: firstSubject.familyId,
      attributeDefinitionId: firstSubject.attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: "First Root" },
      sourceType: "MANUAL"
    });
    const second = await createFact(prisma, tenant(org.id), randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: secondSubject.familyId,
      attributeDefinitionId: secondSubject.attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: "Second Root" },
      sourceType: "MANUAL"
    });
    const crossTenant = await createFact(
      prisma,
      tenant(other.id),
      randomUUID(),
      {
        subjectType: "PRODUCT_FAMILY",
        subjectId: otherSubject.familyId,
        attributeDefinitionId: otherSubject.attributeId,
        attributeScope: "TENANT",
        value: { valueType: "TEXT", textValue: "Other Tenant Root" },
        sourceType: "MANUAL"
      }
    );
    await expect(
      prisma.factRecord.update({
        where: { id: first.data.id },
        data: { currentRevisionId: second.data.revisionId! }
      })
    ).rejects.toThrow(/CW004D_FACT_CURRENT_REVISION_MISMATCH/u);
    await expect(
      prisma.factRecord.update({
        where: { id: first.data.id },
        data: { currentRevisionId: crossTenant.data.revisionId! }
      })
    ).rejects.toThrow(/CW004D_FACT_CURRENT_REVISION_MISMATCH/u);
    await expect(
      prisma.factRecord.update({
        where: { id: first.data.id },
        data: { rowVersion: { increment: 1 } }
      })
    ).resolves.toMatchObject({ currentRevisionId: first.data.revisionId! });

    const evidence = await documentEvidence(org.id);
    const secondEvidence = await documentEvidence(org.id);
    const otherEvidence = await documentEvidence(other.id);
    await expect(
      prisma.evidence.update({
        where: { id: evidence.evidence.data.id },
        data: { currentRevisionId: secondEvidence.revisionId }
      })
    ).rejects.toThrow(/CW004D_EVIDENCE_CURRENT_REVISION_MISMATCH/u);
    await expect(
      prisma.evidence.update({
        where: { id: evidence.evidence.data.id },
        data: { currentRevisionId: otherEvidence.revisionId }
      })
    ).rejects.toThrow(/CW004D_EVIDENCE_CURRENT_REVISION_MISMATCH/u);
    await expect(
      prisma.evidence.update({
        where: { id: evidence.evidence.data.id },
        data: { rowVersion: { increment: 1 } }
      })
    ).resolves.toMatchObject({ currentRevisionId: evidence.revisionId });

    await submitFactRevision(
      prisma,
      tenant(org.id),
      randomUUID(),
      first.data.revisionId!,
      1
    );
    await expect(
      addFactEvidenceLink(
        prisma,
        tenant(org.id),
        randomUUID(),
        first.data.revisionId!,
        { evidenceRevisionId: evidence.revisionId, relation: "SUPPORTS" }
      )
    ).rejects.toMatchObject({ name: "KnowledgeStateConflictError" });
    await expect(
      prisma.factEvidenceLink.create({
        data: {
          organizationId: org.id,
          factRevisionId: first.data.revisionId!,
          evidenceRevisionId: evidence.revisionId,
          relation: "SUPPORTS"
        }
      })
    ).rejects.toThrow(/CW004D_FACT_LINK_STATE_FORBIDDEN/u);

    const draftEvidence = await createEvidence(
      prisma,
      tenant(org.id),
      randomUUID(),
      {
        code: `LINK.${randomUUID().slice(0, 8)}`,
        evidenceType: "DOCUMENT",
        scope: "GENERAL"
      }
    );
    await submitEvidenceRevision(
      prisma,
      tenant(org.id),
      randomUUID(),
      draftEvidence.data.revisionId!,
      1
    );
    await expect(
      prisma.evidenceDocumentLink.create({
        data: {
          organizationId: org.id,
          evidenceRevisionId: draftEvidence.data.revisionId!,
          documentVersionId: evidence.documentVersionId,
          sourceAnchorId: evidence.anchorId
        }
      })
    ).rejects.toThrow(/CW004D_EVIDENCE_LINK_STATE_FORBIDDEN/u);
  });

  it("atomically supersedes equal Fact values and prior Evidence revisions", async () => {
    const org = await organization("supersede");
    const context = tenant(org.id);
    const subject = await familyAndAttribute(org.id);
    const evidence = await documentEvidence(org.id);
    const fact = await createFact(prisma, context, randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: subject.familyId,
      attributeDefinitionId: subject.attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: "Same canonical value" },
      sourceType: "MANUAL"
    });
    const firstRevisionId = fact.data.revisionId!;
    await addFactEvidenceLink(prisma, context, randomUUID(), firstRevisionId, {
      evidenceRevisionId: evidence.revisionId,
      relation: "SUPPORTS"
    });
    await submitFactRevision(prisma, context, randomUUID(), firstRevisionId, 1);
    await verifyFact(
      prisma,
      context,
      randomUUID(),
      fact.data.id,
      1,
      await activeReviewInput(org.id, "FACT_REVISION", firstRevisionId)
    );
    const appended = await appendFactRevision(
      prisma,
      context,
      randomUUID(),
      fact.data.id,
      2,
      {
        value: { valueType: "TEXT", textValue: "Same canonical value" },
        sourceType: "MANUAL"
      }
    );
    const nextRevisionId = appended.data.revisionId!;
    await addFactEvidenceLink(prisma, context, randomUUID(), nextRevisionId, {
      evidenceRevisionId: evidence.revisionId,
      relation: "SUPPORTS"
    });
    await submitFactRevision(prisma, context, randomUUID(), nextRevisionId, 1);
    await verifyFact(
      prisma,
      context,
      randomUUID(),
      fact.data.id,
      3,
      await activeReviewInput(org.id, "FACT_REVISION", nextRevisionId)
    );
    expect(
      await prisma.factRevision.findUniqueOrThrow({
        where: { id: firstRevisionId }
      })
    ).toMatchObject({ status: "SUPERSEDED" });
    expect(
      await prisma.factRecord.findUniqueOrThrow({ where: { id: fact.data.id } })
    ).toMatchObject({ currentRevisionId: nextRevisionId, rowVersion: 4 });

    const nextEvidence = await appendEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      evidence.evidence.data.id,
      2,
      { scope: "GENERAL", summary: "Replacement Evidence" }
    );
    await addEvidenceDocumentLink(
      prisma,
      context,
      randomUUID(),
      nextEvidence.data.revisionId!,
      {
        documentVersionId: evidence.documentVersionId,
        sourceAnchorId: evidence.anchorId
      }
    );
    await submitEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      nextEvidence.data.revisionId!,
      1
    );
    await verifyEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      nextEvidence.data.revisionId!,
      2,
      await activeReviewInput(
        org.id,
        "EVIDENCE_REVISION",
        nextEvidence.data.revisionId!
      )
    );
    expect(
      await prisma.evidenceRevision.findUniqueOrThrow({
        where: { id: evidence.revisionId }
      })
    ).toMatchObject({ status: "SUPERSEDED" });
    expect(
      await prisma.evidence.findUniqueOrThrow({
        where: { id: evidence.evidence.data.id }
      })
    ).toMatchObject({ currentRevisionId: nextEvidence.data.revisionId! });
    expect(
      await prisma.dataQualityIssue.count({
        where: {
          organizationId: org.id,
          subjectType: "FACT_RECORD",
          subjectId: fact.data.id,
          code: "REVIEW_REQUIRED",
          status: { in: ["OPEN", "ACKNOWLEDGED"] }
        }
      })
    ).toBe(1);
    expect(
      await prisma.reviewTask.count({
        where: {
          organizationId: org.id,
          subjectType: "FACT_REVISION",
          subjectId: nextRevisionId,
          status: { in: ["OPEN", "PARTIALLY_APPROVED"] }
        }
      })
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: {
          organizationId: org.id,
          aggregateId: fact.data.id,
          eventType: "knowledge.fact.reevaluation_requested.v1"
        }
      })
    ).toBe(1);
  });

  it("propagates a late verified contradiction without mutating the verified Fact", async () => {
    const org = await organization("late contradiction");
    const context = tenant(org.id);
    const subject = await familyAndAttribute(org.id);
    const support = await documentEvidence(org.id);
    const contradictionStorage = await acceptedStorage(org.id);
    const contradictionAsset = await createDigitalAsset(
      prisma,
      context,
      randomUUID(),
      {
        code: `CONTRADICTION.ASSET.${randomUUID().slice(0, 8)}`,
        assetType: "DOCUMENT"
      }
    );
    await prisma.assetVersion.create({
      data: {
        organizationId: org.id,
        assetId: contradictionAsset.data.id,
        versionNo: 1,
        storageObjectId: contradictionStorage,
        contentHash: "a".repeat(64)
      }
    });
    const document = await createDocument(prisma, context, randomUUID(), {
      code: `CONTRADICTION.DOC.${randomUUID().slice(0, 8)}`,
      documentType: "GENERAL"
    });
    const documentVersion = await createDocumentVersion(
      prisma,
      context,
      randomUUID(),
      document.data.id,
      1,
      {
        versionNo: 1,
        storageObjectId: contradictionStorage,
        title: "Synthetic contradiction"
      }
    );
    const anchor = await prisma.sourceAnchor.create({
      data: {
        organizationId: org.id,
        documentVersionId: documentVersion.data.id,
        anchorType: "DOCUMENT_POSITION",
        pageNumber: 1,
        anchorSignature: "c".repeat(64)
      }
    });
    const contradiction = await createEvidence(
      prisma,
      context,
      randomUUID(),
      {
        code: `CONTRADICTION.${randomUUID().slice(0, 8)}`,
        evidenceType: "TEST_REPORT",
        scope: "GENERAL"
      }
    );
    await addEvidenceDocumentLink(
      prisma,
      context,
      randomUUID(),
      contradiction.data.revisionId!,
      {
        documentVersionId: documentVersion.data.id,
        sourceAnchorId: anchor.id
      }
    );
    await submitEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      contradiction.data.revisionId!,
      1
    );
    const fact = await createFact(prisma, context, randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: subject.familyId,
      attributeDefinitionId: subject.attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: "Stable late contradiction value" },
      sourceType: "MANUAL"
    });
    const revisionId = fact.data.revisionId!;
    await addFactEvidenceLink(prisma, context, randomUUID(), revisionId, {
      evidenceRevisionId: support.revisionId,
      relation: "SUPPORTS"
    });
    await addFactEvidenceLink(prisma, context, randomUUID(), revisionId, {
      evidenceRevisionId: contradiction.data.revisionId!,
      relation: "CONTRADICTS"
    });
    await submitFactRevision(prisma, context, randomUUID(), revisionId, 1);
    await verifyFact(
      prisma,
      context,
      randomUUID(),
      fact.data.id,
      1,
      await activeReviewInput(org.id, "FACT_REVISION", revisionId)
    );
    const before = await prisma.factRevision.findUniqueOrThrow({
      where: { id: revisionId }
    });
    await verifyEvidenceRevision(
      prisma,
      context,
      randomUUID(),
      contradiction.data.revisionId!,
      2,
      await activeReviewInput(
        org.id,
        "EVIDENCE_REVISION",
        contradiction.data.revisionId!
      )
    );
    const after = await prisma.factRevision.findUniqueOrThrow({
      where: { id: revisionId }
    });
    expect(after).toMatchObject({
      status: "VERIFIED",
      valueHash: before.valueHash
    });
    expect(
      await prisma.dataQualityIssue.count({
        where: {
          organizationId: org.id,
          subjectId: fact.data.id,
          code: "CONTRADICTORY_EVIDENCE",
          status: { in: ["OPEN", "ACKNOWLEDGED"] }
        }
      })
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: {
          organizationId: org.id,
          aggregateId: fact.data.id,
          eventType: "knowledge.fact.conflict_detected.v1"
        }
      })
    ).toBe(1);
  });

  it("serializes concurrent Evidence propagation through one Fact aggregate", async () => {
    const org = await organization("concurrent Fact propagation");
    const context = tenant(org.id);
    const subject = await familyAndAttribute(org.id);
    const support = await documentEvidence(org.id);
    const [firstContradiction, secondContradiction] = await Promise.all([
      pendingDocumentEvidence(org.id, "concurrent-contradiction-a"),
      pendingDocumentEvidence(org.id, "concurrent-contradiction-b")
    ]);
    const fact = await createFact(prisma, context, randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: subject.familyId,
      attributeDefinitionId: subject.attributeId,
      attributeScope: "TENANT",
      value: {
        valueType: "TEXT",
        textValue: "Stable concurrent propagation value"
      },
      sourceType: "MANUAL"
    });
    const factRevisionId = fact.data.revisionId!;
    await addFactEvidenceLink(
      prisma,
      context,
      randomUUID(),
      factRevisionId,
      {
        evidenceRevisionId: support.revisionId,
        relation: "SUPPORTS"
      }
    );
    for (const contradiction of [firstContradiction, secondContradiction]) {
      await addFactEvidenceLink(
        prisma,
        context,
        randomUUID(),
        factRevisionId,
        {
          evidenceRevisionId: contradiction.revisionId,
          relation: "CONTRADICTS"
        }
      );
    }
    await submitFactRevision(
      prisma,
      context,
      randomUUID(),
      factRevisionId,
      1
    );
    await verifyFact(
      prisma,
      context,
      randomUUID(),
      fact.data.id,
      1,
      await activeReviewInput(org.id, "FACT_REVISION", factRevisionId)
    );
    const before = await prisma.factRecord.findUniqueOrThrow({
      where: { id: fact.data.id }
    });
    const [firstReview, secondReview] = await Promise.all([
      activeReviewInput(
        org.id,
        "EVIDENCE_REVISION",
        firstContradiction.revisionId
      ),
      activeReviewInput(
        org.id,
        "EVIDENCE_REVISION",
        secondContradiction.revisionId
      )
    ]);

    await expect(
      Promise.all([
        verifyEvidenceRevision(
          prisma,
          context,
          randomUUID(),
          firstContradiction.revisionId,
          2,
          firstReview
        ),
        verifyEvidenceRevision(
          prisma,
          context,
          randomUUID(),
          secondContradiction.revisionId,
          2,
          secondReview
        )
      ])
    ).resolves.toHaveLength(2);

    const after = await prisma.factRecord.findUniqueOrThrow({
      where: { id: fact.data.id }
    });
    expect(after.rowVersion).toBe(before.rowVersion + 2);
    expect(
      await prisma.dataQualityIssue.count({
        where: {
          organizationId: org.id,
          subjectType: "FACT_RECORD",
          subjectId: fact.data.id,
          code: "CONTRADICTORY_EVIDENCE",
          status: { in: ["OPEN", "ACKNOWLEDGED"] }
        }
      })
    ).toBe(1);
    expect(
      await prisma.reviewTask.count({
        where: {
          organizationId: org.id,
          subjectType: "FACT_REVISION",
          subjectId: factRevisionId,
          status: { in: ["OPEN", "PARTIALLY_APPROVED"] }
        }
      })
    ).toBe(1);
    const reevaluationRevisions = await prisma.entityRevision.findMany({
      where: {
        organizationId: org.id,
        entityType: "fact_record",
        entityId: fact.data.id,
        entityVersion: {
          gt: before.rowVersion,
          lte: after.rowVersion
        }
      },
      orderBy: { entityVersion: "asc" }
    });
    expect(
      reevaluationRevisions.map((revision) => revision.entityVersion)
    ).toEqual([before.rowVersion + 1, before.rowVersion + 2]);
    const reevaluationEvents = await prisma.outboxEvent.findMany({
      where: {
        organizationId: org.id,
        aggregateId: fact.data.id,
        eventType: "knowledge.fact.reevaluation_requested.v1",
        aggregateVersion: {
          gt: before.rowVersion,
          lte: after.rowVersion
        }
      },
      orderBy: { aggregateVersion: "asc" }
    });
    expect(
      reevaluationEvents.map((event) => event.aggregateVersion)
    ).toEqual([before.rowVersion + 1, before.rowVersion + 2]);
  });

  it("validates REFERENCE targets and rejects overlapping Stewardship intervals concurrently", async () => {
    const [org, other] = await Promise.all([
      organization("reference"),
      organization("reference other")
    ]);
    const subject = await familyAndAttribute(org.id);
    const party = await prisma.party.create({
      data: {
        organizationId: org.id,
        code: `REF.${randomUUID().slice(0, 8).toUpperCase()}`,
        type: "LEGAL_ENTITY",
        name: "Synthetic reference party"
      }
    });
    const otherParty = await prisma.party.create({
      data: {
        organizationId: other.id,
        code: `REF.${randomUUID().slice(0, 8).toUpperCase()}`,
        type: "LEGAL_ENTITY",
        name: "Synthetic other party"
      }
    });
    const attribute = await createAttributeDefinition(
      prisma,
      tenant(org.id),
      randomUUID(),
      {
        key: `synthetic.reference_${randomUUID().replaceAll("-", "")}`,
        name: "Synthetic reference",
        valueType: "REFERENCE",
        jsonSchema: { referenceTypes: ["PARTY"] }
      }
    );
    const referenced = await createFact(
      prisma,
      tenant(org.id),
      randomUUID(),
      {
        subjectType: "PRODUCT_FAMILY",
        subjectId: subject.familyId,
        attributeDefinitionId: attribute.data.id,
        attributeScope: "TENANT",
        value: {
          valueType: "REFERENCE",
          referenceType: "PARTY",
          referenceId: party.id
        },
        sourceType: "MANUAL"
      }
    );
    expect(referenced.data.status).toBe("DRAFT");
    await expect(
      createFact(prisma, tenant(org.id), randomUUID(), {
        subjectType: "PRODUCT_FAMILY",
        subjectId: subject.familyId,
        attributeDefinitionId: attribute.data.id,
        attributeScope: "TENANT",
        value: {
          valueType: "REFERENCE",
          referenceType: "PARTY",
          referenceId: otherParty.id
        },
        sourceType: "MANUAL"
      })
    ).rejects.toMatchObject({ name: "KnowledgeInvalidReferenceError" });
    await expect(
      prisma.party.delete({ where: { id: party.id } })
    ).rejects.toMatchObject({ code: "P2003" });

    const member = await prisma.organizationMember.findFirstOrThrow({
      where: { organizationId: org.id, userId: actors.get(org.id)! }
    });
    const validFrom = new Date().toISOString();
    const input = {
      subjectType: "FACT_RECORD" as const,
      subjectId: referenced.data.id,
      memberId: member.id,
      role: "STEWARD" as const,
      validFrom,
      validUntil: new Date(Date.now() + 60_000).toISOString()
    };
    const overlapping = await Promise.allSettled([
      createStewardshipAssignment(
        prisma,
        tenant(org.id),
        randomUUID(),
        input
      ),
      createStewardshipAssignment(
        prisma,
        tenant(org.id),
        randomUUID(),
        input
      )
    ]);
    expect(overlapping.filter((result) => result.status === "fulfilled"))
      .toHaveLength(1);
    expect(overlapping.filter((result) => result.status === "rejected"))
      .toHaveLength(1);
    await expect(
      withTenantTransaction(runtimePrisma, tenant(org.id), (transaction) =>
        transaction.stewardshipAssignment.create({
          data: { organizationId: org.id, ...input }
        })
      )
    ).rejects.toBeDefined();
  });

  it("enforces Owner and Runtime deletion/reference triggers", async () => {
    const org = await organization("trigger");
    const subject = await familyAndAttribute(org.id);
    const fact = await createFact(prisma, tenant(org.id), randomUUID(), {
      subjectType: "PRODUCT_FAMILY",
      subjectId: subject.familyId,
      attributeDefinitionId: subject.attributeId,
      attributeScope: "TENANT",
      value: { valueType: "TEXT", textValue: "Deletion protected" },
      sourceType: "IMPORT_CANDIDATE",
      sourceReference: "synthetic-import-candidate"
    });
    expect(fact.data.status).toBe("DRAFT");
    await expect(
      prisma.factRevision.create({
        data: {
          organizationId: org.id,
          factRecordId: fact.data.id,
          revisionNo: 2,
          valueType: "TEXT",
          textValue: "Invalid extra-column value",
          booleanValue: true,
          valueCanonical:
            '{"textValue":"Invalid extra-column value","valueType":"TEXT"}',
          valueHash: "f".repeat(64),
          sourceType: "MANUAL"
        }
      })
    ).rejects.toThrow(/CW004D_VALUE_HASH_MISMATCH/u);
    await expect(
      withTenantTransaction(runtimePrisma, tenant(org.id), (transaction) =>
        transaction.factRevision.create({
          data: {
            organizationId: org.id,
            factRecordId: fact.data.id,
            revisionNo: 2,
            valueType: "TEXT",
            textValue: "Runtime forged hash",
            valueCanonical:
              '{"textValue":"Runtime forged hash","valueType":"TEXT"}',
            valueHash: "f".repeat(64),
            sourceType: "MANUAL"
          }
        })
      )
    ).rejects.toThrow(/CW004D_VALUE_HASH_MISMATCH/u);
    await expect(
      prisma.factRevision.update({
        where: { id: fact.data.revisionId! },
        data: {
          status: "VERIFIED",
          rowVersion: { increment: 1 }
        }
      })
    ).rejects.toThrow(/CW004D_FACT_STATE_TRANSITION_FORBIDDEN/u);
    await expect(
      prisma.productFamily.delete({ where: { id: subject.familyId } })
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      withTenantTransaction(runtimePrisma, tenant(org.id), (transaction) =>
        transaction.productFamily.delete({ where: { id: subject.familyId } })
      )
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      prisma.reviewTask.create({
        data: {
          organizationId: org.id,
          subjectType: "FACT_REVISION",
          subjectId: randomUUID(),
          updatedAt: new Date()
        }
      })
    ).rejects.toMatchObject({ code: "P2003" });
  });
});
