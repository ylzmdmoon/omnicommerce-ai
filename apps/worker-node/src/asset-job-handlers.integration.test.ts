import { createHash, randomUUID } from "node:crypto";

import { MinioObjectStore } from "@omnicommerce/assets";
import type {
  AllowedAssetMime,
  TenantContext
} from "@omnicommerce/contracts";
import {
  completeStorageScan,
  createAssetVersion,
  createDigitalAsset,
  createDocument,
  createDocumentVersion,
  createImportBatch,
  finalizeStorageObject,
  markStorageScanPending,
  prepareStorageObject,
  PrismaClient,
  type BackgroundJob
} from "@omnicommerce/database";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { Client } from "minio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  AssetJobHandlers,
  failImportBatchAfterDeadLetter
} from "./asset-job-handlers.js";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const prisma =
  ownerUrl === undefined
    ? new PrismaClient()
    : new PrismaClient({ datasourceUrl: ownerUrl });
const endpoint = process.env.MINIO_ENDPOINT ?? "http://localhost:19000";
const bucket = process.env.MINIO_BUCKET ?? "omnicommerce";
const appAccessKey =
  process.env.MINIO_APP_ACCESS_KEY ?? "omnicommerce-app";
const appSecretKey =
  process.env.MINIO_APP_SECRET_KEY ?? "local-app-development-only";
const rootAccessKey = process.env.MINIO_ROOT_USER ?? "omnicommerce";
const rootSecretKey =
  process.env.MINIO_ROOT_PASSWORD ?? "local-development-only";
const tracked: Array<{ key: string; versionId: string }> = [];

function minioClient(accessKey: string, secretKey: string): Client {
  const url = new URL(endpoint);
  return new Client({
    endPoint: url.hostname,
    port: Number(url.port || 80),
    useSSL: url.protocol === "https:",
    accessKey,
    secretKey
  });
}

const root = minioClient(rootAccessKey, rootSecretKey);
const application = minioClient(appAccessKey, appSecretKey);
const store = new MinioObjectStore({
  endpoint,
  bucket,
  accessKey: appAccessKey,
  secretKey: appSecretKey
});

function tenant(organizationId: string): TenantContext {
  return {
    organizationId,
    actorId: null,
    correlationId: randomUUID()
  };
}

function reconcileJob(): BackgroundJob {
  return {
    id: randomUUID(),
    jobType: "asset.storage.reconcile",
    payload: {},
    organizationId: randomUUID()
  } as BackgroundJob;
}

async function acceptedObject(
  organizationId: string,
  bytes = Buffer.from(`%PDF-${randomUUID()}`, "utf8"),
  mime: AllowedAssetMime =
    "application/pdf"
): Promise<{
  id: string;
  objectKey: string;
  versionId: string;
}> {
  const context = tenant(organizationId);
  const prepared = await prepareStorageObject(
    prisma,
    context,
    randomUUID(),
    bucket,
    {
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length,
      mime
    }
  );
  const upload = await application.putObject(
    bucket,
    prepared.data.objectKey,
    bytes
  );
  const versionId = String(upload.versionId);
  tracked.push({ key: prepared.data.objectKey, versionId });
  const uploaded = await application.statObject(
    bucket,
    prepared.data.objectKey,
    { versionId }
  );
  await finalizeStorageObject(
    prisma,
    context,
    randomUUID(),
    prepared.data.id,
    {
      versionId,
      etag: uploaded.etag,
      uploadedAt: uploaded.lastModified,
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      mime
    }
  );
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
  return { id: prepared.data.id, objectKey: prepared.data.objectKey, versionId };
}

async function importBatchForBytes(
  organizationId: string,
  bytes: Buffer
): Promise<{ batchId: string; storage: Awaited<ReturnType<typeof acceptedObject>> }> {
  const context = tenant(organizationId);
  const storage = await acceptedObject(
    organizationId,
    bytes,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  const asset = await createDigitalAsset(prisma, context, randomUUID(), {
    code: `WORKER.IMPORT.${randomUUID()}`,
    assetType: "IMPORT"
  });
  const assetVersion = await createAssetVersion(
    prisma,
    context,
    randomUUID(),
    asset.data.id,
    1,
    { storageObjectId: storage.id, versionNo: 1 }
  );
  const document = await createDocument(prisma, context, randomUUID(), {
    code: `WORKER.DOCUMENT.${randomUUID()}`,
    documentType: "IMPORT_SOURCE"
  });
  const documentVersion = await createDocumentVersion(
    prisma,
    context,
    randomUUID(),
    document.data.id,
    1,
    { storageObjectId: storage.id, versionNo: 1 }
  );
  const batch = await createImportBatch(prisma, context, randomUUID(), {
    assetVersionId: assetVersion.data.id,
    documentVersionId: documentVersion.data.id
  });
  return { batchId: batch.data.id, storage };
}

async function validWorkbook(
  formula = false
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const candidates = workbook.addWorksheet("Candidates");
  candidates.addRow(["candidate_type", "candidate_key", "payload_json"]);
  candidates.addRow(["PRODUCT_MODEL", "MODEL-1", "{}"]);
  if (formula) {
    const other = workbook.addWorksheet("Other");
    other.getCell("A1").value = { formula: "1+1", result: 2 };
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function markZipEncrypted(bytes: Buffer): Buffer {
  const result = Buffer.from(bytes);
  for (let index = 0; index <= result.length - 10; index += 1) {
    const signature = result.readUInt32LE(index);
    if (signature === 0x04034b50) {
      result.writeUInt16LE(result.readUInt16LE(index + 6) | 0x1, index + 6);
    }
    if (signature === 0x02014b50) {
      result.writeUInt16LE(result.readUInt16LE(index + 8) | 0x1, index + 8);
    }
  }
  return result;
}

beforeAll(async () => prisma.$connect());

afterAll(async () => {
  for (const item of tracked) {
    await root.removeObject(bucket, item.key, { versionId: item.versionId });
  }
  await prisma.$disconnect();
});

describe("CW-004C exact-version reconciliation", () => {
  it("keeps unfinalized uploaded versions owned by the exact Tenant key and reports composite orphan identities after 24 hours", async () => {
    const [organizationA, organizationB] = await Promise.all([
      prisma.organization.create({
        data: { name: `CW-004C unfinalized A ${randomUUID()}` }
      }),
      prisma.organization.create({
        data: { name: `CW-004C unfinalized B ${randomUUID()}` }
      })
    ]);
    const preparedA = await prepareStorageObject(
      prisma,
      tenant(organizationA.id),
      randomUUID(),
      bucket,
      {
        sha256: createHash("sha256").update("declared-a").digest("hex"),
        size: Buffer.byteLength("declared-a"),
        mime: "application/pdf"
      }
    );
    const preparedB = await prepareStorageObject(
      prisma,
      tenant(organizationB.id),
      randomUUID(),
      bucket,
      {
        sha256: createHash("sha256").update("declared-b").digest("hex"),
        size: Buffer.byteLength("declared-b"),
        mime: "application/pdf"
      }
    );
    const uploadUrlA = await store.prepareUpload(
      preparedA.data.objectKey,
      300
    );
    for (const body of ["%PDF-a-one", "%PDF-a-two"]) {
      expect(
        (
          await fetch(uploadUrlA, {
            method: "PUT",
            body
          })
        ).ok
      ).toBe(true);
    }
    const versionsA = await store.listObjectVersions(
      preparedA.data.objectKey
    );
    tracked.push(
      ...versionsA.map(({ versionId }) => ({
        key: preparedA.data.objectKey,
        versionId
      }))
    );
    const uploadUrlB = await store.prepareUpload(
      preparedB.data.objectKey,
      300
    );
    expect(
      (
        await fetch(uploadUrlB, {
          method: "PUT",
          body: "%PDF-b-one"
        })
      ).ok
    ).toBe(true);
    const versionsB = await store.listObjectVersions(
      preparedB.data.objectKey
    );
    tracked.push(
      ...versionsB.map(({ versionId }) => ({
        key: preparedB.data.objectKey,
        versionId
      }))
    );

    const baseTime = Date.now();
    const beforeGrace = await new AssetJobHandlers(
      prisma,
      store,
      () => new Date(baseTime + 23 * 60 * 60 * 1000)
    ).execute(reconcileJob(), tenant(organizationA.id));
    expect(beforeGrace).toEqual({
      missingStorageObjectIds: [],
      orphanObjectVersionIds: []
    });
    expect(
      await prisma.storageObject.findUniqueOrThrow({
        where: { id: preparedA.data.id }
      })
    ).toMatchObject({ state: "PREPARED", versionId: null });

    const afterGrace = await new AssetJobHandlers(
      prisma,
      store,
      () => new Date(baseTime + 25 * 60 * 60 * 1000)
    ).execute(reconcileJob(), tenant(organizationA.id));
    const expectedA = versionsA
      .map(({ versionId }) =>
        createHash("sha256")
          .update(preparedA.data.objectKey)
          .update("\0")
          .update(versionId)
          .digest("hex")
      )
      .sort();
    expect(afterGrace?.orphanObjectVersionIds.sort()).toEqual(expectedA);
    expect(JSON.stringify(afterGrace)).not.toContain(preparedA.data.objectKey);
    for (const { versionId } of versionsB) {
      expect(JSON.stringify(afterGrace)).not.toContain(versionId);
    }
  });

  it("isolates tenants, detects a missing bound version, and honors the 24-hour orphan grace", async () => {
    const [organizationA, organizationB] = await Promise.all([
      prisma.organization.create({
        data: { name: `CW-004C reconcile A ${randomUUID()}` }
      }),
      prisma.organization.create({
        data: { name: `CW-004C reconcile B ${randomUUID()}` }
      })
    ]);
    const [boundA, boundB] = await Promise.all([
      acceptedObject(organizationA.id),
      acceptedObject(organizationB.id)
    ]);

    const replacement = await application.putObject(
      bucket,
      boundA.objectKey,
      Buffer.from("%PDF-unbound-new-version", "utf8")
    );
    tracked.push({
      key: boundA.objectKey,
      versionId: String(replacement.versionId)
    });
    const tenantBOrphanKey = `objects/${randomUUID()}`;
    const tenantBOrphan = await application.putObject(
      bucket,
      tenantBOrphanKey,
      Buffer.from("%PDF-tenant-b-orphan", "utf8")
    );
    tracked.push({
      key: tenantBOrphanKey,
      versionId: String(tenantBOrphan.versionId)
    });

    await root.removeObject(bucket, boundA.objectKey, {
      versionId: boundA.versionId
    });
    tracked.splice(
      tracked.findIndex((item) => item.versionId === boundA.versionId),
      1
    );
    const baseTime = Date.now();
    const atTwentyThreeHours = new AssetJobHandlers(
      prisma,
      store,
      () => new Date(baseTime + 23 * 60 * 60 * 1000)
    );
    const first = await atTwentyThreeHours.execute(
      reconcileJob(),
      tenant(organizationA.id)
    );
    expect(first).toEqual({
      missingStorageObjectIds: [boundA.id],
      orphanObjectVersionIds: []
    });
    expect(
      await prisma.storageObject.findUniqueOrThrow({
        where: { id: boundA.id }
      })
    ).toMatchObject({ state: "MISSING_OBJECT", rowVersion: 7 });
    expect(
      await prisma.storageObject.findUniqueOrThrow({
        where: { id: boundB.id }
      })
    ).toMatchObject({ state: "ACCEPTED" });

    const atTwentyFiveHours = new AssetJobHandlers(
      prisma,
      store,
      () => new Date(baseTime + 25 * 60 * 60 * 1000)
    );
    const second = await atTwentyFiveHours.execute(
      reconcileJob(),
      tenant(organizationA.id)
    );
    expect(second?.missingStorageObjectIds).toEqual([]);
    expect(second?.orphanObjectVersionIds).toEqual([
      createHash("sha256")
        .update(boundA.objectKey)
        .update("\0")
        .update(String(replacement.versionId))
        .digest("hex")
    ]);
    expect(JSON.stringify(second)).not.toContain(
      String(tenantBOrphan.versionId)
    );
    expect(
      await prisma.outboxEvent.count({
        where: {
          organizationId: organizationA.id,
          aggregateId: boundA.id,
          eventType: "asset.storage.missing.v1"
        }
      })
    ).toBe(1);
  });

  it("moves every permanent workbook failure to FAILED exactly once", async () => {
    const macro = new JSZip();
    macro.file("xl/vbaProject.bin", "synthetic macro marker");
    const ordinary = new JSZip();
    ordinary.file("readme.txt", "ordinary zip");
    const passwordProtected = markZipEncrypted(await validWorkbook());
    const cases = [
      {
        name: "formula",
        bytes: await validWorkbook(true),
        expectedCode: "FORMULA_NOT_ALLOWED"
      },
      {
        name: "macro",
        bytes: await macro.generateAsync({ type: "nodebuffer" }),
        expectedCode: "UNSAFE_XLSX"
      },
      {
        name: "invalid zip",
        bytes: await ordinary.generateAsync({ type: "nodebuffer" }),
        expectedCode: "INVALID_XLSX"
      },
      {
        name: "password",
        bytes: passwordProtected,
        expectedCode: "PASSWORD_PROTECTED"
      },
      {
        name: "missing version",
        bytes: await validWorkbook(),
        expectedCode: "MISSING_OBJECT",
        removeVersion: true
      }
    ];

    for (const sample of cases) {
      const organization = await prisma.organization.create({
        data: { name: `CW-004C ${sample.name} ${randomUUID()}` }
      });
      const graph = await importBatchForBytes(organization.id, sample.bytes);
      if (sample.removeVersion === true) {
        await root.removeObject(bucket, graph.storage.objectKey, {
          versionId: graph.storage.versionId
        });
        tracked.splice(
          tracked.findIndex(
            (item) => item.versionId === graph.storage.versionId
          ),
          1
        );
      }
      const job = {
        ...reconcileJob(),
        id: randomUUID(),
        jobType: "ingestion.xlsx.parse",
        payload: { importBatchId: graph.batchId },
        organizationId: organization.id
      } as BackgroundJob;
      const handler = new AssetJobHandlers(prisma, store);
      await expect(
        handler.execute(job, tenant(organization.id))
      ).rejects.toMatchObject({ code: sample.expectedCode });
      await expect(
        handler.execute(job, tenant(organization.id))
      ).rejects.toMatchObject({ code: sample.expectedCode });
      const failed = await prisma.importBatch.findUniqueOrThrow({
        where: { id: graph.batchId }
      });
      expect(failed).toMatchObject({
        status: "FAILED",
        failureCode: sample.expectedCode,
        rowVersion: 3
      });
      expect(
        await prisma.outboxEvent.count({
          where: {
            organizationId: organization.id,
            aggregateId: graph.batchId,
            eventType: "ingestion.batch.failed.v1"
          }
        })
      ).toBe(1);
    }
  });

  it("moves a transient parse failure to FAILED when retries reach dead letter", async () => {
    const organization = await prisma.organization.create({
      data: { name: `CW-004C retry exhausted ${randomUUID()}` }
    });
    const graph = await importBatchForBytes(
      organization.id,
      await validWorkbook()
    );
    const job = {
      ...reconcileJob(),
      id: randomUUID(),
      jobType: "ingestion.xlsx.parse",
      payload: { importBatchId: graph.batchId },
      organizationId: organization.id
    } as BackgroundJob;
    await failImportBatchAfterDeadLetter(
      prisma,
      tenant(organization.id),
      job,
      "RETRY_WAIT",
      {
        classification: "TRANSIENT",
        code: "OBJECT_STORE_UNAVAILABLE",
        message: "Synthetic retryable failure"
      }
    );
    expect(
      await prisma.importBatch.findUniqueOrThrow({
        where: { id: graph.batchId }
      })
    ).toMatchObject({ status: "PENDING" });
    await failImportBatchAfterDeadLetter(
      prisma,
      tenant(organization.id),
      job,
      "DEAD_LETTER",
      {
        classification: "TRANSIENT",
        code: "OBJECT_STORE_UNAVAILABLE",
        message: "Synthetic retryable failure"
      }
    );
    expect(
      await prisma.importBatch.findUniqueOrThrow({
        where: { id: graph.batchId }
      })
    ).toMatchObject({
      status: "FAILED",
      failureCode: "OBJECT_STORE_UNAVAILABLE",
      rowVersion: 3
    });
  });

  it("commits PARSING v2 before parser work and completes at v3", async () => {
    const organization = await prisma.organization.create({
      data: { name: `CW-004C parse gate ${randomUUID()}` }
    });
    const graph = await importBatchForBytes(
      organization.id,
      await validWorkbook()
    );
    let releaseParser: (() => void) | undefined;
    const parserGate = new Promise<void>((resolve) => {
      releaseParser = resolve;
    });
    let parserEntered: (() => void) | undefined;
    const entered = new Promise<void>((resolve) => {
      parserEntered = resolve;
    });
    const handler = new AssetJobHandlers(
      prisma,
      store,
      () => new Date(),
      async () => {
        parserEntered?.();
        await parserGate;
        return {
          sheetName: "Candidates",
          validRows: [],
          invalidRows: []
        };
      }
    );
    const job = {
      ...reconcileJob(),
      id: randomUUID(),
      jobType: "ingestion.xlsx.parse",
      payload: { importBatchId: graph.batchId },
      organizationId: organization.id
    } as BackgroundJob;
    const execution = handler.execute(job, tenant(organization.id));
    await entered;

    expect(
      await prisma.importBatch.findUniqueOrThrow({
        where: { id: graph.batchId }
      })
    ).toMatchObject({ status: "PARSING", rowVersion: 2 });
    expect(
      await prisma.outboxEvent.count({
        where: {
          organizationId: organization.id,
          aggregateId: graph.batchId,
          eventType: "ingestion.batch.parsing.v1"
        }
      })
    ).toBe(1);

    releaseParser?.();
    await execution;
    expect(
      await prisma.importBatch.findUniqueOrThrow({
        where: { id: graph.batchId }
      })
    ).toMatchObject({ status: "COMPLETED", rowVersion: 3 });
  });
});
