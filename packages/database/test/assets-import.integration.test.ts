import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  applyParsedImport,
  completeStorageScan,
  createAssetSubjectLink,
  createAssetVersion,
  createDigitalAsset,
  createDocument,
  createDocumentVersion,
  createImportBatch,
  failImportBatch,
  finalizeStorageObject,
  IdempotencyConflictError,
  OptimisticConcurrencyError,
  prepareStorageObject,
  PrismaClient,
  promoteImportCandidate,
  startImportBatchParsing,
  markStorageScanPending,
  withTenantTransaction
} from "@omnicommerce/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const prisma =
  ownerUrl === undefined
    ? new PrismaClient()
    : new PrismaClient({ datasourceUrl: ownerUrl });
const runtimePrisma = new PrismaClient();
const retainedOrganizations: string[] = [];

function tenant(organizationId: string, actorId: string | null = null): TenantContext {
  return { organizationId, actorId, correlationId: randomUUID() };
}

async function organization(label: string): Promise<string> {
  const created = await prisma.organization.create({
    data: { name: `CW-004C ${label} ${randomUUID()}` }
  });
  retainedOrganizations.push(created.id);
  return created.id;
}

async function kernelCounts(organizationId: string): Promise<{
  audit: number;
  revisions: number;
  outbox: number;
  jobs: number;
  idempotency: number;
}> {
  const [audit, revisions, outbox, jobs, idempotency] = await Promise.all([
    prisma.auditEvent.count({ where: { organizationId } }),
    prisma.entityRevision.count({ where: { organizationId } }),
    prisma.outboxEvent.count({ where: { organizationId } }),
    prisma.backgroundJob.count({ where: { organizationId } }),
    prisma.idempotencyRecord.count({ where: { organizationId } })
  ]);
  return { audit, revisions, outbox, jobs, idempotency };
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
  await markStorageScanPending(
    prisma,
    context,
    randomUUID(),
    prepared.data.id
  );
  await completeStorageScan(
    prisma,
    context,
    randomUUID(),
    prepared.data.id,
    "ACCEPTED"
  );
  return prepared.data.id;
}

beforeAll(async () => {
  await Promise.all([prisma.$connect(), runtimePrisma.$connect()]);
});

afterAll(async () => {
  // Immutable CW-004C histories deliberately remain in the long-lived developer
  // database. Tests use randomized synthetic tenants and never real data.
  await prisma.$disconnect();
  await runtimePrisma.$disconnect();
});

describe("CW-004C storage, tenancy, and immutable histories", () => {
  it("rejects hash mismatch atomically and blocks cross-tenant reads", async () => {
    const [organizationA, organizationB] = await Promise.all([
      organization("storage A"),
      organization("storage B")
    ]);
    const contextA = tenant(organizationA);
    const prepared = await prepareStorageObject(
      prisma,
      contextA,
      randomUUID(),
      "omnicommerce",
      { sha256: "a".repeat(64), size: 4, mime: "application/pdf" }
    );
    const result = await finalizeStorageObject(
      prisma,
      contextA,
      randomUUID(),
      prepared.data.id,
      {
        versionId: randomUUID(),
        etag: randomUUID(),
        uploadedAt: new Date(),
        size: 4,
        sha256: "b".repeat(64),
        mime: "application/pdf"
      }
    );
    expect(result.data.status).toBe("HASH_MISMATCH");
    await expect(
      withTenantTransaction(prisma, tenant(organizationB), (transaction) =>
        transaction.storageObject.findMany({
          where: { id: prepared.data.id }
        })
      )
    ).resolves.toEqual([]);
    const persisted = await prisma.storageObject.findUniqueOrThrow({
      where: { id: prepared.data.id }
    });
    expect(persisted).toMatchObject({
      state: "REJECTED",
      rejectionCode: "HASH_MISMATCH"
    });
    const rejectedEvent = await prisma.outboxEvent.findFirstOrThrow({
      where: {
        organizationId: organizationA,
        aggregateId: prepared.data.id,
        eventType: "asset.storage.rejected.v1"
      }
    });
    expect(rejectedEvent).toMatchObject({
      eventType: "asset.storage.rejected.v1",
      aggregateVersion: 3
    });
    expect(rejectedEvent.payload).toMatchObject({
      status: "REJECTED",
      rejectionCode: "HASH_MISMATCH"
    });
    expect(
      await prisma.backgroundJob.count({
        where: {
          organizationId: organizationA,
          jobType: "asset.storage.scan_stub"
        }
      })
    ).toBe(0);
  });

  it("creates immutable exact asset/document versions and tenant-valid subject links", async () => {
    const organizationId = await organization("version graph");
    const context = tenant(organizationId);
    const storageObjectId = await acceptedStorage(organizationId);
    const party = await prisma.party.create({
      data: {
        organizationId,
        code: `PARTY.${randomUUID().replaceAll("-", "").toUpperCase()}`,
        type: "LEGAL_ENTITY",
        name: "Synthetic Party"
      }
    });
    const asset = await createDigitalAsset(prisma, context, randomUUID(), {
      code: `ASSET.${randomUUID()}`,
      assetType: "DOCUMENT"
    });
    const assetVersion = await createAssetVersion(
      prisma,
      context,
      randomUUID(),
      asset.data.id,
      1,
      { storageObjectId, versionNo: 1 }
    );
    await createAssetSubjectLink(
      prisma,
      context,
      randomUUID(),
      assetVersion.data.id,
      { subjectType: "PARTY", subjectId: party.id, role: "SOURCE" }
    );
    const document = await createDocument(prisma, context, randomUUID(), {
      code: `DOCUMENT.${randomUUID()}`,
      documentType: "IMPORT_SOURCE"
    });
    const documentVersion = await createDocumentVersion(
      prisma,
      context,
      randomUUID(),
      document.data.id,
      1,
      { storageObjectId, versionNo: 1 }
    );
    const immutableStorage = await prisma.storageObject.findUniqueOrThrow({
      where: { id: storageObjectId }
    });

    await expect(
      prisma.assetVersion.update({
        where: { id: assetVersion.data.id },
        data: { versionNo: 2 }
      })
    ).rejects.toThrow("CW004C_IMMUTABLE_RECORD");
    await expect(
      prisma.documentVersion.delete({
        where: { id: documentVersion.data.id }
      })
    ).rejects.toThrow("CW004C_IMMUTABLE_RECORD");
    for (const data of [
      { versionId: randomUUID() },
      { actualSha256: "b".repeat(64) },
      { actualMime: "image/png" },
      { actualSize: 99n }
    ]) {
      await expect(
        prisma.storageObject.update({
          where: { id: storageObjectId },
          data
        })
      ).rejects.toThrow(/CW004C_STORAGE_/u);
    }
    await expect(
      prisma.party.delete({ where: { id: party.id } })
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      withTenantTransaction(runtimePrisma, context, (transaction) =>
        transaction.party.delete({ where: { id: party.id } })
      )
    ).rejects.toMatchObject({ code: "P2003" });
    const subjectDeleteTriggers = await prisma.$queryRaw<
      Array<{ count: bigint }>
    >`
      SELECT COUNT(*)::bigint AS count
      FROM pg_trigger
      WHERE tgname IN (
        'party_party_asset_subject_restrict',
        'party_brand_asset_subject_restrict',
        'catalog_product_family_asset_subject_restrict',
        'catalog_product_design_asset_subject_restrict',
        'catalog_product_model_asset_subject_restrict',
        'catalog_product_variant_asset_subject_restrict',
        'catalog_trade_item_asset_subject_restrict'
      )
        AND NOT tgisinternal
    `;
    expect(subjectDeleteTriggers[0]?.count).toBe(7n);
    expect(
      await prisma.assetVersion.findUniqueOrThrow({
        where: { id: assetVersion.data.id }
      })
    ).toMatchObject({ contentHash: immutableStorage.actualSha256 });
    expect(
      await prisma.documentVersion.findUniqueOrThrow({
        where: { id: documentVersion.data.id }
      })
    ).toMatchObject({ contentHash: immutableStorage.actualSha256 });
    expect(
      await prisma.documentRepresentation.count({
        where: {
          documentVersionId: documentVersion.data.id,
          representationType: "ORIGINAL"
        }
      })
    ).toBe(1);
  });

  it("records every normal storage transition with continuous revision and event versions", async () => {
    const organizationId = await organization("storage evidence");
    const id = await acceptedStorage(organizationId);
    const revisions = await prisma.entityRevision.findMany({
      where: {
        organizationId,
        entityType: "storage_object",
        entityId: id
      },
      orderBy: { entityVersion: "asc" },
      select: { entityVersion: true }
    });
    const events = await prisma.outboxEvent.findMany({
      where: {
        organizationId,
        aggregateType: "storage_object",
        aggregateId: id
      },
      orderBy: { aggregateVersion: "asc" },
      select: { aggregateVersion: true, payload: true }
    });
    expect(revisions.map(({ entityVersion }) => entityVersion)).toEqual([
      1, 2, 3, 4, 5, 6
    ]);
    expect(events.map(({ aggregateVersion }) => aggregateVersion)).toEqual([
      1, 2, 3, 4, 5, 6
    ]);
    expect(JSON.stringify(events)).not.toMatch(
      /objects\/|versionId|uploadUrl|[0-9a-f]{64}/u
    );
  });

  it("forbids owner and runtime deletion of authoritative storage and import histories", async () => {
    const organizationId = await organization("delete protection");
    const actor = await prisma.userAccount.create({
      data: {
        emailNormalized: `cw004c-delete-${randomUUID()}@example.invalid`,
        displayName: "Synthetic CW-004C delete actor",
        passwordHash: "synthetic-not-a-real-password-hash"
      }
    });
    const context = tenant(organizationId, actor.id);
    const storageObjectId = await acceptedStorage(organizationId);
    const asset = await createDigitalAsset(prisma, context, randomUUID(), {
      code: `DELETE.ASSET.${randomUUID()}`,
      assetType: "IMPORT"
    });
    const assetVersion = await createAssetVersion(
      prisma,
      context,
      randomUUID(),
      asset.data.id,
      1,
      { storageObjectId, versionNo: 1 }
    );
    const document = await createDocument(prisma, context, randomUUID(), {
      code: `DELETE.DOCUMENT.${randomUUID()}`,
      documentType: "IMPORT_SOURCE"
    });
    const documentVersion = await createDocumentVersion(
      prisma,
      context,
      randomUUID(),
      document.data.id,
      1,
      { storageObjectId, versionNo: 1 }
    );
    const batch = await prisma.importBatch.create({
      data: {
        organizationId,
        assetVersionId: assetVersion.data.id,
        documentVersionId: documentVersion.data.id
      }
    });
    const row = await prisma.importRow.create({
      data: {
        organizationId,
        batchId: batch.id,
        sheetName: "Candidates",
        rowNumber: 2,
        sourceHash: "d".repeat(64),
        status: "READY"
      }
    });
    const readyCandidate = await prisma.importCandidate.create({
      data: {
        organizationId,
        batchId: batch.id,
        rowId: row.id,
        candidateType: "PRODUCT_MODEL",
        candidateKey: "DELETE-READY",
        payload: { code: "DELETE-READY" },
        payloadHash: "e".repeat(64)
      }
    });
    const promotedCandidate = await prisma.importCandidate.create({
      data: {
        organizationId,
        batchId: batch.id,
        rowId: row.id,
        candidateType: "TRADE_ITEM",
        candidateKey: "DELETE-PROMOTED",
        payload: { code: "DELETE-PROMOTED" },
        payloadHash: "f".repeat(64),
        status: "PROMOTED",
        promotedAt: new Date(),
        promotedBy: actor.id,
        rowVersion: 2
      }
    });
    const beforeDeleteFailures = await kernelCounts(organizationId);

    await expect(
      prisma.storageObject.delete({ where: { id: storageObjectId } })
    ).rejects.toThrow("CW004C_STORAGE_DELETE_FORBIDDEN");
    await expect(
      prisma.importBatch.delete({ where: { id: batch.id } })
    ).rejects.toThrow("CW004C_IMPORT_BATCH_DELETE_FORBIDDEN");
    await expect(
      prisma.importCandidate.delete({ where: { id: readyCandidate.id } })
    ).rejects.toThrow("CW004C_IMPORT_CANDIDATE_DELETE_FORBIDDEN");
    await expect(
      prisma.importCandidate.delete({ where: { id: promotedCandidate.id } })
    ).rejects.toThrow("CW004C_IMPORT_CANDIDATE_DELETE_FORBIDDEN");

    await expect(
      withTenantTransaction(runtimePrisma, context, (transaction) =>
        transaction.storageObject.delete({ where: { id: storageObjectId } })
      )
    ).rejects.toThrow("CW004C_STORAGE_DELETE_FORBIDDEN");
    await expect(
      withTenantTransaction(runtimePrisma, context, (transaction) =>
        transaction.importBatch.delete({ where: { id: batch.id } })
      )
    ).rejects.toThrow("CW004C_IMPORT_BATCH_DELETE_FORBIDDEN");
    await expect(
      withTenantTransaction(runtimePrisma, context, (transaction) =>
        transaction.importCandidate.delete({
          where: { id: promotedCandidate.id }
        })
      )
    ).rejects.toThrow("CW004C_IMPORT_CANDIDATE_DELETE_FORBIDDEN");

    expect(await kernelCounts(organizationId)).toEqual(
      beforeDeleteFailures
    );
    expect(
      await prisma.storageObject.findUnique({ where: { id: storageObjectId } })
    ).not.toBeNull();
    expect(
      await prisma.importBatch.findUnique({ where: { id: batch.id } })
    ).not.toBeNull();
    expect(
      await prisma.importCandidate.count({
        where: { id: { in: [readyCandidate.id, promotedCandidate.id] } }
      })
    ).toBe(2);
  });

  it("protects StorageObject identity, exact-version evidence, and command-only updates for owner and runtime", async () => {
    const organizationId = await organization("storage trigger hardening");
    const context = tenant(organizationId);
    const prepared = await prepareStorageObject(
      prisma,
      context,
      randomUUID(),
      "omnicommerce",
      { sha256: "d".repeat(64), size: 4, mime: "application/pdf" }
    );
    const original = await prisma.storageObject.findUniqueOrThrow({
      where: { id: prepared.data.id }
    });
    const beforePreparedFailures = await kernelCounts(organizationId);

    await expect(
      prisma.storageObject.update({
        where: { id: prepared.data.id },
        data: { uploadExpiresAt: new Date(Date.now() + 60 * 60 * 1000) }
      })
    ).rejects.toThrow("CW004C_STORAGE_IDENTITY_IMMUTABLE");
    await expect(
      prisma.storageObject.update({
        where: { id: prepared.data.id },
        data: { createdAt: new Date(0) }
      })
    ).rejects.toThrow("CW004C_STORAGE_IDENTITY_IMMUTABLE");
    await expect(
      prisma.storageObject.update({
        where: { id: prepared.data.id },
        data: { rowVersion: { increment: 1 } }
      })
    ).rejects.toThrow("CW004C_STORAGE_STATE_COMMAND_REQUIRED");
    await expect(
      withTenantTransaction(runtimePrisma, context, (transaction) =>
        transaction.storageObject.update({
          where: { id: prepared.data.id },
          data: { uploadExpiresAt: new Date(Date.now() + 60 * 60 * 1000) }
        })
      )
    ).rejects.toThrow("CW004C_STORAGE_IDENTITY_IMMUTABLE");
    expect(await kernelCounts(organizationId)).toEqual(beforePreparedFailures);

    await finalizeStorageObject(
      prisma,
      context,
      randomUUID(),
      prepared.data.id,
      {
        versionId: randomUUID(),
        etag: "synthetic-etag",
        uploadedAt: new Date(),
        size: 4,
        sha256: "d".repeat(64),
        mime: "application/pdf"
      }
    );
    const bound = await prisma.storageObject.findUniqueOrThrow({
      where: { id: prepared.data.id }
    });
    const beforeBindingFailures = await kernelCounts(organizationId);
    for (const data of [
      { etag: "changed-etag" },
      { uploadedAt: new Date(0) },
      { versionId: randomUUID() }
    ]) {
      await expect(
        prisma.storageObject.update({
          where: { id: prepared.data.id },
          data: {
            ...data,
            state: "MISSING_OBJECT",
            rejectionCode: "MISSING_OBJECT",
            rejectedAt: new Date(),
            rowVersion: { increment: 1 }
          }
        })
      ).rejects.toThrow("CW004C_STORAGE_BINDING_IMMUTABLE");
    }
    await expect(
      withTenantTransaction(runtimePrisma, context, (transaction) =>
        transaction.storageObject.update({
          where: { id: prepared.data.id },
          data: {
            state: "MISSING_OBJECT",
            versionId: randomUUID(),
            rejectionCode: "MISSING_OBJECT",
            rejectedAt: new Date(),
            rowVersion: { increment: 1 }
          }
        })
      )
    ).rejects.toThrow("CW004C_STORAGE_BINDING_IMMUTABLE");
    expect(await kernelCounts(organizationId)).toEqual(beforeBindingFailures);
    expect(
      await prisma.storageObject.findUniqueOrThrow({
        where: { id: prepared.data.id }
      })
    ).toEqual(bound);
    expect(original.uploadExpiresAt).toEqual(
      (await prisma.storageObject.findUniqueOrThrow({
        where: { id: prepared.data.id }
      })).uploadExpiresAt
    );
  });
});

describe("CW-004C import and promotion", () => {
  it("creates an asynchronous batch and promotes one candidate idempotently", async () => {
    const organizationId = await organization("import");
    const actor = await prisma.userAccount.create({
      data: {
        emailNormalized: `cw004c-${randomUUID()}@example.invalid`,
        displayName: "Synthetic CW-004C actor",
        passwordHash: "synthetic-not-a-real-password-hash"
      }
    });
    const context = tenant(organizationId, actor.id);
    const storageObjectId = await acceptedStorage(organizationId);
    const asset = await createDigitalAsset(prisma, context, randomUUID(), {
      code: `IMPORT.${randomUUID()}`,
      assetType: "IMPORT"
    });
    const assetVersion = await createAssetVersion(
      prisma,
      context,
      randomUUID(),
      asset.data.id,
      1,
      { storageObjectId, versionNo: 1 }
    );
    const document = await createDocument(prisma, context, randomUUID(), {
      code: `IMPORT.DOC.${randomUUID()}`,
      documentType: "IMPORT_SOURCE"
    });
    const documentVersion = await createDocumentVersion(
      prisma,
      context,
      randomUUID(),
      document.data.id,
      1,
      { storageObjectId, versionNo: 1 }
    );
    const batch = await createImportBatch(prisma, context, randomUUID(), {
      assetVersionId: assetVersion.data.id,
      documentVersionId: documentVersion.data.id
    });
    expect(batch.data).toMatchObject({
      status: "PENDING",
      consistency: "EVENTUAL"
    });
    expect(
      await prisma.backgroundJob.findUnique({
        where: { id: batch.data.operationId }
      })
    ).not.toBeNull();
    const parseKey = randomUUID();
    await startImportBatchParsing(
      prisma,
      context,
      `${parseKey}:start`,
      batch.data.id
    );
    const parsedRows = [
      {
        rowNumber: 2,
        sourceHash: "b".repeat(64),
        candidateType: "PRODUCT_MODEL" as const,
        candidateKey: "MODEL-1",
        payload: { code: "MODEL-1" }
      },
      {
        rowNumber: 3,
        sourceHash: "c".repeat(64),
        issueCode: "INVALID_PAYLOAD_JSON",
        issueMessage: "Synthetic invalid JSON."
      }
    ];
    await applyParsedImport(
      prisma,
      context,
      parseKey,
      batch.data.id,
      parsedRows
    );
    await applyParsedImport(
      prisma,
      context,
      parseKey,
      batch.data.id,
      parsedRows
    );
    expect(
      await prisma.importRow.count({ where: { batchId: batch.data.id } })
    ).toBe(2);
    expect(
      await prisma.importCandidate.count({
        where: { batchId: batch.data.id }
      })
    ).toBe(1);
    expect(
      await prisma.importIssue.count({ where: { batchId: batch.data.id } })
    ).toBe(1);
    expect(
      await prisma.sourceAnchor.count({
        where: { documentVersionId: documentVersion.data.id }
      })
    ).toBe(9);
    const candidate = await prisma.importCandidate.findFirstOrThrow({
      where: { batchId: batch.data.id }
    });
    const key = randomUUID();
    const first = await promoteImportCandidate(
      prisma,
      context,
      key,
      candidate.id,
      1
    );
    const replay = await promoteImportCandidate(
      prisma,
      context,
      key,
      candidate.id,
      1
    );
    expect(replay).toEqual(first);
    await expect(
      promoteImportCandidate(
        prisma,
        context,
        key,
        candidate.id,
        2
      )
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
    await expect(
      promoteImportCandidate(
        prisma,
        context,
        randomUUID(),
        candidate.id,
        1
      )
    ).rejects.toBeInstanceOf(OptimisticConcurrencyError);
    expect(
      await prisma.productModel.count({ where: { organizationId } })
    ).toBe(0);
    const eventText = JSON.stringify(
      await prisma.outboxEvent.findMany({
        where: { organizationId },
        select: { eventType: true, payload: true }
      })
    );
    expect(eventText).not.toContain("objects/");
    expect(eventText).not.toContain("MODEL-1");
    expect(eventText).not.toContain("uploadUrl");
    expect(eventText).not.toContain("payload_json");

    const issue = await prisma.importIssue.findFirstOrThrow({
      where: { batchId: batch.data.id }
    });
    const row = await prisma.importRow.findFirstOrThrow({
      where: { batchId: batch.data.id }
    });
    const beforeImmutableFailures = await kernelCounts(organizationId);
    await expect(
      prisma.importRow.update({
        where: { id: row.id },
        data: { sourceHash: "e".repeat(64) }
      })
    ).rejects.toThrow("CW004C_IMMUTABLE_RECORD");
    await expect(
      prisma.importRow.delete({ where: { id: row.id } })
    ).rejects.toThrow("CW004C_IMMUTABLE_RECORD");
    await expect(
      prisma.importIssue.update({
        where: { id: issue.id },
        data: { message: "Rewritten" }
      })
    ).rejects.toThrow("CW004C_IMMUTABLE_RECORD");
    await expect(
      prisma.importIssue.delete({ where: { id: issue.id } })
    ).rejects.toThrow("CW004C_IMMUTABLE_RECORD");
    await expect(
      prisma.importCandidate.update({
        where: { id: candidate.id },
        data: { payload: { rewritten: true } }
      })
    ).rejects.toThrow("CW004C_CANDIDATE_IDENTITY_IMMUTABLE");
    await expect(
      prisma.importCandidate.update({
        where: { id: candidate.id },
        data: { rowVersion: { increment: 1 } }
      })
    ).rejects.toThrow("CW004C_CANDIDATE_STATE_CONFLICT");
    await expect(
      prisma.importBatch.update({
        where: { id: batch.data.id },
        data: { assetVersionId: randomUUID() }
      })
    ).rejects.toThrow("CW004C_IMPORT_IDENTITY_IMMUTABLE");
    await expect(
      prisma.importBatch.update({
        where: { id: batch.data.id },
        data: { rowVersion: { increment: 1 } }
      })
    ).rejects.toThrow("CW004C_IMPORT_STATE_COMMAND_REQUIRED");
    await expect(
      withTenantTransaction(runtimePrisma, context, (transaction) =>
        transaction.importIssue.update({
          where: { id: issue.id },
          data: { message: "Runtime rewrite" }
        })
      )
    ).rejects.toThrow("CW004C_IMMUTABLE_RECORD");
    await expect(
      withTenantTransaction(runtimePrisma, context, (transaction) =>
        transaction.importCandidate.update({
          where: { id: candidate.id },
          data: { payloadHash: "f".repeat(64) }
        })
      )
    ).rejects.toThrow("CW004C_CANDIDATE_IDENTITY_IMMUTABLE");
    expect(await kernelCounts(organizationId)).toEqual(
      beforeImmutableFailures
    );
  });

  it("fails a parsing batch once with durable, redacted Kernel evidence", async () => {
    const organizationId = await organization("failed import");
    const context = tenant(organizationId);
    const storageObjectId = await acceptedStorage(organizationId);
    const asset = await createDigitalAsset(prisma, context, randomUUID(), {
      code: `FAILED.IMPORT.${randomUUID()}`,
      assetType: "IMPORT"
    });
    const assetVersion = await createAssetVersion(
      prisma,
      context,
      randomUUID(),
      asset.data.id,
      1,
      { storageObjectId, versionNo: 1 }
    );
    const document = await createDocument(prisma, context, randomUUID(), {
      code: `FAILED.DOC.${randomUUID()}`,
      documentType: "IMPORT_SOURCE"
    });
    const documentVersion = await createDocumentVersion(
      prisma,
      context,
      randomUUID(),
      document.data.id,
      1,
      { storageObjectId, versionNo: 1 }
    );
    const batch = await createImportBatch(prisma, context, randomUUID(), {
      assetVersionId: assetVersion.data.id,
      documentVersionId: documentVersion.data.id
    });
    const key = randomUUID();
    await startImportBatchParsing(
      prisma,
      context,
      `${key}:start`,
      batch.data.id
    );
    await failImportBatch(
      prisma,
      context,
      key,
      batch.data.id,
      "INVALID_XLSX",
      `Unsafe objects/${randomUUID()} https://example.invalid ${"a".repeat(64)}`
    );
    await failImportBatch(
      prisma,
      context,
      key,
      batch.data.id,
      "INVALID_XLSX",
      "Replay"
    );
    const failed = await prisma.importBatch.findUniqueOrThrow({
      where: { id: batch.data.id }
    });
    expect(failed).toMatchObject({
      status: "FAILED",
      failureCode: "INVALID_XLSX",
      rowVersion: 3
    });
    expect(failed.failureSummary).not.toContain("objects/");
    expect(failed.failureSummary).not.toContain("https://");
    expect(failed.failureSummary).not.toContain("a".repeat(64));
    expect(
      await prisma.outboxEvent.count({
        where: {
          organizationId,
          aggregateId: batch.data.id,
          eventType: "ingestion.batch.failed.v1"
        }
      })
    ).toBe(1);
    expect(
      await prisma.entityRevision.count({
        where: {
          organizationId,
          entityType: "import_batch",
          entityId: batch.data.id,
          entityVersion: 3
        }
      })
    ).toBe(1);
  });
});
