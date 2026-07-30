import { createHash, randomUUID } from "node:crypto";
import type { Server } from "node:http";

import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { AuthTokenResponse } from "@omnicommerce/contracts";
import {
  failImportBatch,
  prepareStorageObject,
  PrismaClient,
  startImportBatchParsing
} from "@omnicommerce/database";
import JSZip from "jszip";
import { Client } from "minio";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { AppModule } from "../src/app.module.js";
import { AssetsService } from "../src/assets/assets.service.js";
import { PasswordService } from "../src/auth/password.service.js";
import { DependencyHealthService } from "../src/dependency-health.service.js";

const PASSWORD = "synthetic CW-004C HTTP password";
const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const minioEndpoint =
  process.env.MINIO_ENDPOINT ?? "http://localhost:19000";
const minioRootUser = process.env.MINIO_ROOT_USER ?? "omnicommerce";
const minioRootPassword =
  process.env.MINIO_ROOT_PASSWORD ?? "local-development-only";

function rootMinio(): Client {
  const url = new URL(minioEndpoint);
  return new Client({
    endPoint: url.hostname,
    port: Number(url.port || 80),
    useSSL: url.protocol === "https:",
    accessKey: minioRootUser,
    secretKey: minioRootPassword
  });
}

describe("CW-004C Assets HTTP contract", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaClient;
  let token: string;
  let organizationId: string;
  let roleId: string;

  const auth = (): { Authorization: string } => ({
    Authorization: `Bearer ${token}`
  });

  async function kernelCounts(): Promise<{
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

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.MINIO_APP_ACCESS_KEY ??= "omnicommerce-app";
    process.env.MINIO_APP_SECRET_KEY ??= "local-app-development-only";
    process.env.AUTH_JWT_SECRET =
      "test-placeholder-secret-with-32-characters";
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
    const createdOrganization = await prisma.organization.create({
      data: { name: `CW-004C HTTP ${randomUUID()}` }
    });
    organizationId = createdOrganization.id;
    const passwordHash = await app
      .get(PasswordService)
      .hashPassword(PASSWORD);
    const user = await prisma.userAccount.create({
      data: {
        emailNormalized: `cw004c-http-${randomUUID()}@example.invalid`,
        displayName: "CW-004C HTTP synthetic user",
        passwordHash
      }
    });
    const membership = await prisma.organizationMember.create({
      data: { organizationId, userId: user.id }
    });
    const role = await prisma.role.create({
      data: {
        organizationId,
        key: `cw004c-http-${randomUUID()}`,
        name: "CW-004C HTTP role"
      }
    });
    roleId = role.id;
    await prisma.memberRole.create({
      data: { organizationId, memberId: membership.id, roleId }
    });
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

  it("enforces authentication, permission, and server-owned tenant context", async () => {
    const body = {
      sha256: createHash("sha256").update("%PDF-synthetic").digest("hex"),
      size: Buffer.byteLength("%PDF-synthetic"),
      mime: "application/pdf"
    };
    await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set("Idempotency-Key", randomUUID())
      .send(body)
      .expect(401);
    await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send(body)
      .expect(403);
    for (const permissionKey of [
      "asset:view",
      "asset:edit",
      "asset:download",
      "document:view",
      "document:edit",
      "import:view",
      "import:execute",
      "import:promote"
    ]) {
      await prisma.rolePermission.create({
        data: { organizationId, roleId, permissionKey }
      });
    }
    const invalid = await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({ ...body, organizationId: randomUUID() })
      .expect(422);
    expect(invalid.body).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("prepares, uploads, and asynchronously finalizes one exact object", async () => {
    const bytes = Buffer.from("%PDF-synthetic-cw004c", "utf8");
    const input = {
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length,
      mime: "application/pdf"
    };
    const key = randomUUID();
    const prepared = await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", key)
      .send(input)
      .expect(201)
      .expect("ETag", '"v1"')
      .expect("Cache-Control", "no-store");
    const replay = await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", key)
      .send(input)
      .expect(201);
    expect(replay.body).toMatchObject({
      data: {
        id: (prepared.body as { data: { id: string } }).data.id,
        objectKey: (
          prepared.body as { data: { objectKey: string } }
        ).data.objectKey,
        expiresAt: (
          prepared.body as { data: { expiresAt: string } }
        ).data.expiresAt
      }
    });
    const preparedBody = prepared.body as {
      data: { id: string; uploadUrl: string };
    };
    await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", key)
      .send({ ...input, size: input.size + 1 })
      .expect(409);

    const uploaded = await fetch(preparedBody.data.uploadUrl, {
      method: "PUT",
      body: bytes
    });
    expect(uploaded.ok).toBe(true);
    const finalizeKey = randomUUID();
    const finalized = await request(server)
      .post(`/api/v1/storage-objects/${preparedBody.data.id}/finalize`)
      .set(auth())
      .set("Idempotency-Key", finalizeKey)
      .expect(202)
      .expect("ETag", '"v4"')
      .expect("Cache-Control", "no-store");
    const finalizedBody = finalized.body as {
      data: {
        operationId: string;
        consistency: string;
        status: string;
        etag: string;
        uploadedAt: string;
      };
    };
    expect(finalizedBody.data).toMatchObject({
      consistency: "EVENTUAL",
      status: "QUARANTINED"
    });
    expect(finalizedBody.data.etag.length).toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(finalizedBody.data.uploadedAt))).toBe(false);
    expect(finalizedBody.data.operationId).toMatch(
      /^[0-9a-f-]{36}$/u
    );
    expect(
      await prisma.idempotencyRecord.findUniqueOrThrow({
        where: {
          organizationId_scope_key: {
            organizationId,
            scope: "storage-object.finalize",
            key: finalizeKey
          }
        },
        select: { responseStatus: true }
      })
    ).toEqual({ responseStatus: 202 });
    const stored = await prisma.storageObject.findUniqueOrThrow({
      where: { id: preparedBody.data.id }
    });
    expect(stored.versionId).not.toBeNull();
    expect(stored.etag).not.toBeNull();
    expect(stored.uploadedAt).not.toBeNull();
    await rootMinio().removeObject(stored.bucket, stored.objectKey, {
      versionId: stored.versionId as string
    });
    const replayAfterDelete = await request(server)
      .post(`/api/v1/storage-objects/${preparedBody.data.id}/finalize`)
      .set(auth())
      .set("Idempotency-Key", finalizeKey)
      .expect(202)
      .expect("ETag", '"v4"');
    expect(replayAfterDelete.body).toEqual(finalized.body);
    const conflictingReplay = await request(server)
      .post(`/api/v1/storage-objects/${randomUUID()}/finalize`)
      .set(auth())
      .set("Idempotency-Key", finalizeKey)
      .expect(409);
    expect(conflictingReplay.body).toMatchObject({
      code: "IDEMPOTENCY_KEY_REUSED"
    });
    const missing = await request(server)
      .post(`/api/v1/storage-objects/${preparedBody.data.id}/finalize`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .expect(422);
    expect(missing.body).toMatchObject({ code: "MISSING_OBJECT" });
    expect(
      await prisma.storageObject.findUniqueOrThrow({
        where: { id: preparedBody.data.id }
      })
    ).toMatchObject({ state: "MISSING_OBJECT" });
  });

  it("replays every failed Finalize as its stable 422 without revisiting MinIO", async () => {
    const service = app.get(AssetsService);
    const objectStore = Reflect.get(service, "objectStore") as {
      inspectForFinalize: (
        objectKey: string,
        expectedMime: string
      ) => Promise<unknown>;
    };
    const inspectForFinalize = vi.spyOn(
      objectStore,
      "inspectForFinalize"
    );

    const hashBytes = Buffer.from("%PDF-finalize-hash-replay", "utf8");
    const hashPrepared = await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        sha256: "a".repeat(64),
        size: hashBytes.length,
        mime: "application/pdf"
      })
      .expect(201);
    const hashData = hashPrepared.body as {
      data: { id: string; uploadUrl: string };
    };
    await fetch(hashData.data.uploadUrl, {
      method: "PUT",
      body: hashBytes
    });
    const hashKey = randomUUID();
    const callsBeforeHash = inspectForFinalize.mock.calls.length;
    await request(server)
      .post(`/api/v1/storage-objects/${hashData.data.id}/finalize`)
      .set(auth())
      .set("Idempotency-Key", hashKey)
      .expect(422)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: "HASH_MISMATCH" });
      });
    expect(inspectForFinalize.mock.calls).toHaveLength(
      callsBeforeHash + 1
    );
    const hashCounts = await kernelCounts();
    const hashObject = await prisma.storageObject.findUniqueOrThrow({
      where: { id: hashData.data.id }
    });
    await rootMinio().removeObject(hashObject.bucket, hashObject.objectKey, {
      versionId: hashObject.versionId as string
    });
    await request(server)
      .post(`/api/v1/storage-objects/${hashData.data.id}/finalize`)
      .set(auth())
      .set("Idempotency-Key", hashKey)
      .expect(422)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: "HASH_MISMATCH" });
      });
    expect(inspectForFinalize.mock.calls).toHaveLength(
      callsBeforeHash + 1
    );
    expect(await kernelCounts()).toEqual(hashCounts);

    const mimeBytes = Buffer.from("%PDF-finalize-mime-replay", "utf8");
    const mimePrepared = await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        sha256: createHash("sha256").update(mimeBytes).digest("hex"),
        size: mimeBytes.length + 1,
        mime: "application/pdf"
      })
      .expect(201);
    const mimeData = mimePrepared.body as {
      data: { id: string; uploadUrl: string };
    };
    await fetch(mimeData.data.uploadUrl, {
      method: "PUT",
      body: mimeBytes
    });
    const mimeKey = randomUUID();
    const callsBeforeMime = inspectForFinalize.mock.calls.length;
    await request(server)
      .post(`/api/v1/storage-objects/${mimeData.data.id}/finalize`)
      .set(auth())
      .set("Idempotency-Key", mimeKey)
      .expect(422)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: "MIME_MISMATCH" });
      });
    const mimeCounts = await kernelCounts();
    await request(server)
      .post(`/api/v1/storage-objects/${mimeData.data.id}/finalize`)
      .set(auth())
      .set("Idempotency-Key", mimeKey)
      .expect(422)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: "MIME_MISMATCH" });
      });
    expect(inspectForFinalize.mock.calls).toHaveLength(
      callsBeforeMime + 1
    );
    expect(await kernelCounts()).toEqual(mimeCounts);

    const missingBytes = Buffer.from("%PDF-finalize-missing-replay", "utf8");
    const missingPrepared = await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        sha256: createHash("sha256").update(missingBytes).digest("hex"),
        size: missingBytes.length,
        mime: "application/pdf"
      })
      .expect(201);
    const missingId = (
      missingPrepared.body as { data: { id: string } }
    ).data.id;
    const missingKey = randomUUID();
    const callsBeforeMissing = inspectForFinalize.mock.calls.length;
    await request(server)
      .post(`/api/v1/storage-objects/${missingId}/finalize`)
      .set(auth())
      .set("Idempotency-Key", missingKey)
      .expect(422)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: "MISSING_OBJECT" });
      });
    const missingCounts = await kernelCounts();
    await request(server)
      .post(`/api/v1/storage-objects/${missingId}/finalize`)
      .set(auth())
      .set("Idempotency-Key", missingKey)
      .expect(422)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: "MISSING_OBJECT" });
      });
    expect(inspectForFinalize.mock.calls).toHaveLength(
      callsBeforeMissing + 1
    );
    expect(await kernelCounts()).toEqual(missingCounts);

    for (const key of [hashKey, mimeKey, missingKey]) {
      expect(
        await prisma.idempotencyRecord.findUniqueOrThrow({
          where: {
            organizationId_scope_key: {
              organizationId,
              scope: "storage-object.finalize",
              key
            }
          },
          select: { responseStatus: true }
        })
      ).toEqual({ responseStatus: 422 });
    }
    inspectForFinalize.mockRestore();
  });

  it("caps replayed upload URLs at the immutable session expiry and never signs an expired session", async () => {
    const bytes = Buffer.from("%PDF-prepare-clock", "utf8");
    const input = {
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length,
      mime: "application/pdf" as const
    };
    const context = {
      organizationId,
      actorId: null,
      correlationId: randomUUID()
    };
    const service = app.get(AssetsService);
    const objectStore = Reflect.get(service, "objectStore") as {
      prepareUpload: (objectKey: string, ttl: number) => Promise<string>;
    };
    const prepareUpload = vi.spyOn(objectStore, "prepareUpload");

    const thirtySecondKey = randomUUID();
    const thirtySecondSession = await prepareStorageObject(
      prisma,
      context,
      thirtySecondKey,
      process.env.MINIO_BUCKET ?? "omnicommerce",
      input,
      new Date(Date.now() - 14 * 60 * 1000 - 30 * 1000)
    );
    const replay = await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", thirtySecondKey)
      .send(input)
      .expect(201);
    expect(replay.body).toMatchObject({
      data: {
        id: thirtySecondSession.data.id,
        objectKey: thirtySecondSession.data.objectKey,
        expiresAt: thirtySecondSession.data.expiresAt
      }
    });
    const remainingTtl = prepareUpload.mock.calls.at(-1)?.[1];
    expect(remainingTtl).toBeGreaterThanOrEqual(1);
    expect(remainingTtl).toBeLessThanOrEqual(30);

    const expiredKey = randomUUID();
    await prepareStorageObject(
      prisma,
      context,
      expiredKey,
      process.env.MINIO_BUCKET ?? "omnicommerce",
      input,
      new Date(Date.now() - 16 * 60 * 1000)
    );
    const callsBeforeExpiredReplay = prepareUpload.mock.calls.length;
    const expired = await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", expiredKey)
      .send(input)
      .expect(409);
    expect(expired.body).toMatchObject({
      code: "RESOURCE_STATE_CONFLICT"
    });
    expect(prepareUpload.mock.calls).toHaveLength(callsBeforeExpiredReplay);
    prepareUpload.mockRestore();
  });

  it("persists hash and OOXML structure rejection with stable 422 responses", async () => {
    const mismatchedBytes = Buffer.from("%PDF-hash-mismatch", "utf8");
    const hashPrepared = await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        sha256: "a".repeat(64),
        size: mismatchedBytes.length,
        mime: "application/pdf"
      })
      .expect(201);
    await fetch((hashPrepared.body as { data: { uploadUrl: string } }).data.uploadUrl, {
      method: "PUT",
      body: mismatchedBytes
    });
    const hashRejected = await request(server)
      .post(
        `/api/v1/storage-objects/${
          (hashPrepared.body as { data: { id: string } }).data.id
        }/finalize`
      )
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .expect(422);
    expect(hashRejected.body).toMatchObject({ code: "HASH_MISMATCH" });

    const ordinary = new JSZip();
    ordinary.file("readme.txt", "not an OOXML spreadsheet");
    const ordinaryZip = await ordinary.generateAsync({ type: "nodebuffer" });
    const structurePrepared = await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        sha256: createHash("sha256").update(ordinaryZip).digest("hex"),
        size: ordinaryZip.length,
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      })
      .expect(201);
    await fetch(
      (structurePrepared.body as { data: { uploadUrl: string } }).data.uploadUrl,
      { method: "PUT", body: ordinaryZip }
    );
    const structureRejected = await request(server)
      .post(
        `/api/v1/storage-objects/${
          (structurePrepared.body as { data: { id: string } }).data.id
        }/finalize`
      )
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .expect(422);
    expect(structureRejected.body).toMatchObject({ code: "INVALID_XLSX" });
    const rejectedId = (
      structurePrepared.body as { data: { id: string } }
    ).data.id;
    expect(
      await prisma.storageObject.findUniqueOrThrow({
        where: { id: rejectedId }
      })
    ).toMatchObject({
      state: "REJECTED",
      rejectionCode: "INVALID_XLSX"
    });
    await request(server)
      .get(`/api/v1/storage-objects/${rejectedId}/download-url`)
      .set(auth())
      .expect(409);
    const versions = await prisma.entityRevision.findMany({
      where: {
        organizationId,
        entityType: "storage_object",
        entityId: rejectedId
      },
      orderBy: { entityVersion: "asc" },
      select: { entityVersion: true }
    });
    expect(versions.map(({ entityVersion }) => entityVersion)).toEqual([
      1, 2, 3
    ]);
  });

  it("rejects an oversized XLSX from stat metadata before streaming it", async () => {
    const bytes = Buffer.alloc(5 * 1024 * 1024 + 1, 0x41);
    const prepared = await request(server)
      .post("/api/v1/storage-objects/prepare")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        sha256: createHash("sha256").update(Buffer.from("declared")).digest("hex"),
        size: Buffer.byteLength("declared"),
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      })
      .expect(201);
    await fetch((prepared.body as { data: { uploadUrl: string } }).data.uploadUrl, {
      method: "PUT",
      body: bytes
    });
    const rejected = await request(server)
      .post(
        `/api/v1/storage-objects/${
          (prepared.body as { data: { id: string } }).data.id
        }/finalize`
      )
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .expect(422);
    expect(rejected.body).toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("returns durable FAILED details from the Import Batch query", async () => {
    const storageId = randomUUID();
    const contentHash = "c".repeat(64);
    await prisma.storageObject.create({
      data: {
        id: storageId,
        organizationId,
        bucket: "omnicommerce",
        objectKey: `objects/${randomUUID()}`,
        versionId: randomUUID(),
        expectedSha256: contentHash,
        actualSha256: contentHash,
        expectedSize: 4n,
        actualSize: 4n,
        expectedMime:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        actualMime:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        state: "ACCEPTED",
        uploadExpiresAt: new Date(Date.now() + 60_000),
        acceptedAt: new Date()
      }
    });
    const batchId = randomUUID();
    await prisma.$transaction(async (transaction) => {
      const asset = await transaction.digitalAsset.create({
        data: {
          organizationId,
          code: `HTTP.FAILED.${randomUUID().toUpperCase()}`,
          assetType: "IMPORT"
        }
      });
      const assetVersion = await transaction.assetVersion.create({
        data: {
          organizationId,
          assetId: asset.id,
          versionNo: 1,
          storageObjectId: storageId,
          contentHash
        }
      });
      const document = await transaction.document.create({
        data: {
          organizationId,
          code: `HTTP.FAILED.DOC.${randomUUID().toUpperCase()}`,
          documentType: "IMPORT_SOURCE"
        }
      });
      const documentVersion = await transaction.documentVersion.create({
        data: {
          organizationId,
          documentId: document.id,
          versionNo: 1,
          contentHash
        }
      });
      await transaction.documentRepresentation.create({
        data: {
          organizationId,
          documentVersionId: documentVersion.id,
          storageObjectId: storageId,
          representationType: "ORIGINAL"
        }
      });
      await transaction.importBatch.create({
        data: {
          id: batchId,
          organizationId,
          assetVersionId: assetVersion.id,
          documentVersionId: documentVersion.id
        }
      });
    });
    let releaseProcessing: (() => void) | undefined;
    const processingGate = new Promise<void>((resolve) => {
      releaseProcessing = resolve;
    });
    let parsingStarted: (() => void) | undefined;
    const parsingStartedGate = new Promise<void>((resolve) => {
      parsingStarted = resolve;
    });
    const simulatedWorker = (async (): Promise<void> => {
      await startImportBatchParsing(
        prisma,
        {
          organizationId,
          actorId: null,
          correlationId: randomUUID()
        },
        randomUUID(),
        batchId
      );
      parsingStarted?.();
      await processingGate;
      await failImportBatch(
        prisma,
        {
          organizationId,
          actorId: null,
          correlationId: randomUUID()
        },
        randomUUID(),
        batchId,
        "INVALID_XLSX",
        "Synthetic invalid workbook"
      );
    })();
    await parsingStartedGate;
    const parsing = await request(server)
      .get(`/api/v1/import-batches/${batchId}`)
      .set(auth())
      .expect(200)
      .expect("ETag", '"v2"')
      .expect("Cache-Control", "no-store");
    expect(parsing.body).toMatchObject({
      data: { id: batchId, status: "PARSING", version: 2 }
    });
    releaseProcessing?.();
    await simulatedWorker;
    const response = await request(server)
      .get(`/api/v1/import-batches/${batchId}`)
      .set(auth())
      .expect(200)
      .expect("ETag", '"v3"');
    expect(response.body).toMatchObject({
      data: {
        id: batchId,
        status: "FAILED",
        failureCode: "INVALID_XLSX",
        failureSummary: "Synthetic invalid workbook",
        version: 3
      }
    });
  });

  it("returns 422 for invalid headers/input and strong ETags for creates", async () => {
    await request(server)
      .post(`/api/v1/digital-assets/${randomUUID()}/versions`)
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", 'W/"v1"')
      .send({ storageObjectId: randomUUID(), versionNo: 1 })
      .expect(422);
    const created = await request(server)
      .post("/api/v1/digital-assets")
      .set(auth())
      .set("Idempotency-Key", randomUUID())
      .send({
        code: `HTTP.ASSET.${randomUUID()}`,
        assetType: "FILE"
      })
      .expect(201)
      .expect("ETag", '"v1"')
      .expect("Cache-Control", "no-store");
    const createdBody = created.body as {
      data: { resourceType: string };
    };
    expect(createdBody.data.resourceType).toBe("digital_asset");
  });
});
