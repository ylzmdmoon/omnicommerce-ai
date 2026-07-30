import { randomUUID } from "node:crypto";

import type {
  AssetCommandResponse,
  CreateAssetSubjectLinkInput,
  CreateAssetVersionInput,
  CreateDigitalAssetInput,
  CreateDocumentInput,
  CreateDocumentVersionInput,
  CreateImportBatchInput,
  ImportBatchResponse,
  ImportCandidatePromotionResponse,
  PrepareStorageObjectInput,
  TenantContext
} from "@omnicommerce/contracts";
import {
  Prisma,
  type ImportCandidate,
  type ImportIssue,
  type ImportRow,
  type PrismaClient,
  type StorageObject
} from "@prisma/client";

import {
  assertExpectedAggregateVersion,
  canonicalJsonHash,
  OptimisticConcurrencyError
} from "./platform-kernel.js";
import {
  executeIdempotentKernelCommand,
  findIdempotentKernelResult
} from "./platform-command.js";
import { enqueueBackgroundJob } from "./platform-jobs.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const CODE_PATTERN = /^[A-Z][A-Z0-9._-]{0,63}$/u;
const OBJECT_KEY_PATTERN =
  /^objects\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;

export class AssetValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssetValidationError";
  }
}

export class AssetInvalidReferenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssetInvalidReferenceError";
  }
}

export class AssetNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssetNotFoundError";
  }
}

export class AssetStateConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssetStateConflictError";
  }
}

export type FinalizeStorageOutcome =
  | "QUARANTINED"
  | "HASH_MISMATCH"
  | "MIME_MISMATCH"
  | "FILE_TOO_LARGE"
  | "INVALID_XLSX"
  | "UNSAFE_XLSX"
  | "PASSWORD_PROTECTED"
  | "MISSING_OBJECT";

export interface ObservedStorageObject {
  versionId: string;
  etag: string;
  uploadedAt: Date;
  size: number;
  sha256: string | null;
  mime: string | null;
  rejectionCode?: string;
}

export interface FinalizeStorageResponse {
  data: {
    id: string;
    operationId: string;
    consistency: "EVENTUAL";
    version: number;
    status: FinalizeStorageOutcome;
    etag?: string;
    uploadedAt?: string;
  };
  meta: { correlationId: string };
}

export interface ParsedImportRow {
  rowNumber: number;
  sourceHash: string;
  candidateType?:
    | "PRODUCT_FAMILY"
    | "PRODUCT_MODEL"
    | "PRODUCT_VARIANT"
    | "TRADE_ITEM";
  candidateKey?: string;
  payload?: Record<string, unknown>;
  issueCode?: string;
  issueMessage?: string;
}

function asJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

function normalizedCode(value: string): string {
  const code = value.normalize("NFKC").trim().toUpperCase();
  if (!CODE_PATTERN.test(code)) {
    throw new AssetValidationError(
      "Code must match ^[A-Z][A-Z0-9._-]{0,63}$ after normalization."
    );
  }
  return code;
}

function commandResponse(
  id: string,
  resourceType: string,
  tenant: TenantContext,
  status?: string,
  version = 1
): AssetCommandResponse {
  return {
    data: {
      id,
      resourceType,
      version,
      ...(status === undefined ? {} : { status })
    },
    meta: { correlationId: tenant.correlationId }
  };
}

interface CreateCommand {
  prisma: PrismaClient;
  tenant: TenantContext;
  idempotencyKey: string;
  scope: string;
  resourceType: string;
  eventType: string;
  request: unknown;
  status?: string;
  version?: number;
  execute: (
    transaction: Prisma.TransactionClient,
    id: string
  ) => Promise<void>;
}

function executeCreate(command: CreateCommand): Promise<AssetCommandResponse> {
  const id = randomUUID();
  const response = commandResponse(
    id,
    command.resourceType,
    command.tenant,
    command.status,
    command.version ?? 1
  );
  return executeIdempotentKernelCommand(command.prisma, {
    tenant: command.tenant,
    scope: command.scope,
    idempotencyKey: command.idempotencyKey,
    request: command.request,
    responseStatus: 201,
    audit: {
      action: `${command.resourceType}.created`,
      resourceType: command.resourceType,
      resourceId: id,
      summary: { fields: ["id", "status"] }
    },
    revision: {
      entityType: command.resourceType,
      entityId: id,
      entityVersion: 1,
      payloadHash: canonicalJsonHash(command.request),
      changeSummary: { operation: "CREATE" }
    },
    event: {
      source: "/omnicommerce/assets-import",
      type: command.eventType,
      subject: `${command.resourceType}/${id}`,
      aggregateType: command.resourceType,
      aggregateId: id,
      aggregateVersion: 1,
      classification: "INTERNAL",
      payload: {
        id,
        aggregateVersion: 1,
        changed: ["CREATED"],
        impactDomains: ["ASSET_DOCUMENT", "INGESTION"]
      }
    },
    execute: async (transaction) => {
      await command.execute(transaction, id);
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<AssetCommandResponse>;
}

export function prepareStorageObject(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  bucket: string,
  input: PrepareStorageObjectInput,
  now: Date = new Date()
): Promise<AssetCommandResponse & { data: { objectKey: string; expiresAt: string } }> {
  if (!SHA256_PATTERN.test(input.sha256)) {
    throw new AssetValidationError("sha256 must be 64 lowercase hexadecimal characters.");
  }
  const maximum =
    input.mime ===
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      ? 5 * 1024 * 1024
      : 25 * 1024 * 1024;
  if (!Number.isSafeInteger(input.size) || input.size < 1 || input.size > maximum) {
    throw new AssetValidationError("The declared file size exceeds the MIME-specific limit.");
  }
  const id = randomUUID();
  const objectKey = `objects/${randomUUID()}`;
  const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);
  const response = {
    ...commandResponse(id, "storage_object", tenant, "PREPARED"),
    data: {
      ...commandResponse(id, "storage_object", tenant, "PREPARED").data,
      objectKey,
      expiresAt: expiresAt.toISOString()
    }
  };
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "storage-object.prepare",
    idempotencyKey,
    request: input,
    responseStatus: 201,
    audit: {
      action: "asset.storage.prepared",
      resourceType: "storage_object",
      resourceId: id,
      summary: { status: "PREPARED" }
    },
    revision: {
      entityType: "storage_object",
      entityId: id,
      entityVersion: 1,
      payloadHash: canonicalJsonHash(input),
      changeSummary: { operation: "PREPARE", status: "PREPARED" }
    },
    event: {
      source: "/omnicommerce/assets",
      type: "asset.storage.prepared.v1",
      subject: `storage-object/${id}`,
      aggregateType: "storage_object",
      aggregateId: id,
      aggregateVersion: 1,
      classification: "INTERNAL",
      payload: {
        id,
        aggregateVersion: 1,
        status: "PREPARED",
        impactDomains: ["ASSET_DOCUMENT"]
      }
    },
    execute: async (transaction) => {
      await transaction.storageObject.create({
        data: {
          id,
          organizationId: tenant.organizationId,
          bucket,
          objectKey,
          expectedSha256: input.sha256,
          expectedSize: BigInt(input.size),
          expectedMime: input.mime,
          uploadExpiresAt: expiresAt
        }
      });
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<
    AssetCommandResponse & { data: { objectKey: string; expiresAt: string } }
  >;
}

export async function getPreparedStorageObject(
  prisma: PrismaClient,
  tenant: TenantContext,
  id: string
): Promise<StorageObject> {
  const object = await withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.storageObject.findFirst({
      where: { id, organizationId: tenant.organizationId }
    })
  );
  if (object === null) {
    throw new AssetNotFoundError("Storage Object was not found.");
  }
  return { ...object, versionId: object.versionId };
}

export async function loadStorageUploadSession(
  prisma: PrismaClient,
  tenant: TenantContext,
  id: string
): Promise<{
  id: string;
  objectKey: string;
  state: string;
  uploadExpiresAt: Date;
}> {
  const rows = await withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.$queryRaw<
      Array<{
        id: string;
        object_key: string;
        state: string;
        upload_expires_at: Date;
      }>
    >`
      SELECT "id", "object_key", "state"::text, "upload_expires_at"
      FROM "asset_storage_object"
      WHERE "id" = ${id}::uuid
        AND "organization_id" = ${tenant.organizationId}::uuid
      FOR SHARE
    `
  );
  const session = rows[0];
  if (session === undefined) {
    throw new AssetNotFoundError("Storage Object was not found.");
  }
  if (session.state !== "PREPARED") {
    throw new AssetStateConflictError(
      "Only a PREPARED Storage Object can issue an upload URL."
    );
  }
  return {
    id: session.id,
    objectKey: session.object_key,
    state: session.state,
    uploadExpiresAt: session.upload_expires_at
  };
}

export async function finalizeStorageObject(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  id: string,
  observed: ObservedStorageObject | null
): Promise<FinalizeStorageResponse> {
  const prepared = await getPreparedStorageObject(prisma, tenant, id);
  const operationId = randomUUID();
  const outcome: FinalizeStorageOutcome =
    observed === null
      ? "MISSING_OBJECT"
      : observed.rejectionCode !== undefined
        ? (observed.rejectionCode as FinalizeStorageOutcome)
        : observed.sha256 !== prepared.expectedSha256
        ? "HASH_MISMATCH"
        : observed.mime !== prepared.expectedMime ||
            BigInt(observed.size) !== prepared.expectedSize
          ? "MIME_MISMATCH"
          : "QUARANTINED";
  const version =
    prepared.state !== "PREPARED"
      ? prepared.rowVersion + 1
      : outcome === "MISSING_OBJECT"
        ? 2
        : outcome === "QUARANTINED"
          ? 4
          : 3;
  const response: FinalizeStorageResponse = {
    data: {
      id,
      operationId,
      consistency: "EVENTUAL" as const,
      version,
      status: outcome,
      ...(observed === null
        ? {}
        : {
            etag: observed.etag,
            uploadedAt: observed.uploadedAt.toISOString()
          })
    },
    meta: { correlationId: tenant.correlationId }
  };
  const persistedStatus =
    outcome === "QUARANTINED"
      ? "QUARANTINED"
      : outcome === "MISSING_OBJECT"
        ? "MISSING_OBJECT"
        : "REJECTED";
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "storage-object.finalize",
    idempotencyKey,
    request: { id },
    responseStatus: outcome === "QUARANTINED" ? 202 : 422,
    audit: {
      action:
        outcome === "QUARANTINED"
          ? "asset.storage.quarantined"
          : outcome === "MISSING_OBJECT"
            ? "asset.storage.missing"
            : "asset.storage.rejected",
      resourceType: "storage_object",
      resourceId: id,
      summary: {
        status: persistedStatus,
        ...(persistedStatus === "REJECTED" ? { rejectionCode: outcome } : {})
      }
    },
    revision: {
      entityType: "storage_object",
      entityId: id,
      entityVersion: response.data.version,
      payloadHash: canonicalJsonHash({ id, outcome }),
      changeSummary: {
        operation: "FINALIZE",
        status: persistedStatus,
        ...(persistedStatus === "REJECTED" ? { rejectionCode: outcome } : {})
      }
    },
    event: {
      source: "/omnicommerce/assets",
      type:
        outcome === "QUARANTINED"
          ? "asset.storage.quarantined.v1"
          : outcome === "MISSING_OBJECT"
            ? "asset.storage.missing.v1"
            : "asset.storage.rejected.v1",
      subject: `storage-object/${id}`,
      aggregateType: "storage_object",
      aggregateId: id,
      aggregateVersion: response.data.version,
      classification: "INTERNAL",
      payload: {
        id,
        aggregateVersion: response.data.version,
        status: persistedStatus,
        ...(persistedStatus === "REJECTED" ? { rejectionCode: outcome } : {}),
        impactDomains: ["ASSET_DOCUMENT"]
      }
    },
    execute: async (transaction) => {
      if (prepared.state !== "PREPARED") {
        if (
          observed !== null ||
          !["UPLOADED", "FINALIZED", "QUARANTINED", "SCAN_PENDING", "ACCEPTED"].includes(
            prepared.state
          )
        ) {
          throw new AssetStateConflictError(
            "The Storage Object cannot be finalized from its current state."
          );
        }
        const missing = await transaction.storageObject.updateMany({
          where: {
            id,
            organizationId: tenant.organizationId,
            state: prepared.state,
            rowVersion: prepared.rowVersion
          },
          data: {
            state: "MISSING_OBJECT",
            rejectionCode: "MISSING_OBJECT",
            rejectedAt: new Date(),
            rowVersion: { increment: 1 }
          }
        });
        assertExpectedAggregateVersion(missing.count);
        return asJson(response) as Prisma.JsonObject;
      }
      const object = await transaction.storageObject.findFirst({
        where: {
          id,
          organizationId: tenant.organizationId,
          state: "PREPARED"
        }
      });
      if (object === null) {
        throw new AssetStateConflictError(
          "Only a PREPARED Storage Object can be finalized."
        );
      }
      if (observed === null) {
        await transaction.storageObject.update({
          where: { id },
          data: {
            state: "MISSING_OBJECT",
            rejectionCode: "MISSING_OBJECT",
            rejectedAt: new Date(),
            rowVersion: { increment: 1 }
          }
        });
        return asJson(response) as Prisma.JsonObject;
      }
      if (!OBJECT_KEY_PATTERN.test(object.objectKey)) {
        throw new AssetValidationError("Storage Object Key violates the opaque-key contract.");
      }
      await transaction.storageObject.update({
        where: { id },
        data: {
          state: "UPLOADED",
          versionId: observed.versionId,
          etag: observed.etag,
          uploadedAt: observed.uploadedAt,
          actualSha256: observed.sha256,
          actualSize: BigInt(observed.size),
          actualMime: observed.mime,
          rowVersion: { increment: 1 }
        }
      });
      await recordStorageTransition(transaction, tenant, id, 2, "UPLOADED");
      if (outcome !== "QUARANTINED") {
        await transaction.storageObject.update({
          where: { id },
          data: {
            state: "REJECTED",
            rejectionCode: outcome,
            rejectedAt: new Date(),
            rowVersion: { increment: 1 }
          }
        });
        return asJson(response) as Prisma.JsonObject;
      }
      await transaction.storageObject.update({
        where: { id },
        data: {
          state: "FINALIZED",
          finalizedAt: new Date(),
          rowVersion: { increment: 1 }
        }
      });
      await recordStorageTransition(transaction, tenant, id, 3, "FINALIZED");
      await transaction.storageObject.update({
        where: { id },
        data: {
          state: "QUARANTINED",
          quarantineUntil: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          rowVersion: { increment: 1 }
        }
      });
      await enqueueBackgroundJob(transaction, {
        id: operationId,
        organizationId: tenant.organizationId,
        jobType: "asset.storage.scan_stub",
        idempotencyKey: `storage-scan:${id}:${observed.versionId}`,
        payload: { storageObjectId: id },
        correlationId: tenant.correlationId
      });
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<FinalizeStorageResponse>;
}

export function findFinalizeStorageResult(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  id: string
): Promise<FinalizeStorageResponse | null> {
  return findIdempotentKernelResult<Prisma.JsonObject>(
    prisma,
    tenant,
    "storage-object.finalize",
    idempotencyKey,
    { id }
  ) as unknown as Promise<FinalizeStorageResponse | null>;
}

async function recordStorageTransition(
  transaction: Prisma.TransactionClient,
  tenant: TenantContext,
  id: string,
  version: number,
  status: "UPLOADED" | "FINALIZED"
): Promise<void> {
  await transaction.auditEvent.create({
    data: {
      organizationId: tenant.organizationId,
      actorId: tenant.actorId,
      action: `asset.storage.${status.toLowerCase()}`,
      resourceType: "storage_object",
      resourceId: id,
      correlationId: tenant.correlationId,
      summary: { status }
    }
  });
  await transaction.entityRevision.create({
    data: {
      organizationId: tenant.organizationId,
      entityType: "storage_object",
      entityId: id,
      entityVersion: version,
      payloadHash: canonicalJsonHash({ id, status }),
      actorId: tenant.actorId,
      correlationId: tenant.correlationId,
      changeSummary: { operation: status, status }
    }
  });
  await transaction.outboxEvent.create({
    data: {
      organizationId: tenant.organizationId,
      source: "/omnicommerce/assets",
      eventType: `asset.storage.${status.toLowerCase()}.v1`,
      subject: `storage-object/${id}`,
      aggregateType: "storage_object",
      aggregateId: id,
      aggregateVersion: version,
      payload: {
        id,
        aggregateVersion: version,
        status,
        impactDomains: ["ASSET_DOCUMENT"]
      },
      classification: "INTERNAL",
      correlationId: tenant.correlationId
    }
  });
}

export function createDigitalAsset(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateDigitalAssetInput
): Promise<AssetCommandResponse> {
  const request = { ...input, code: normalizedCode(input.code) };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "digital-asset.create",
    resourceType: "digital_asset",
    eventType: "asset.created.v1",
    request,
    status: "ACTIVE",
    execute: async (transaction, id) => {
      await transaction.digitalAsset.create({
        data: { id, organizationId: tenant.organizationId, ...request }
      });
    }
  });
}

export function createAssetVersion(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  assetId: string,
  expectedVersion: number,
  input: CreateAssetVersionInput
): Promise<AssetCommandResponse> {
  if (!Number.isSafeInteger(input.versionNo) || input.versionNo < 1) {
    throw new AssetValidationError("versionNo must be a positive integer.");
  }
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "asset-version.create",
    resourceType: "asset_version",
    eventType: "asset.version.created.v1",
    request: { assetId, ...input },
    version: expectedVersion + 1,
    execute: async (transaction, id) => {
      const parent = await transaction.digitalAsset.updateMany({
        where: {
          id: assetId,
          organizationId: tenant.organizationId,
          status: "ACTIVE",
          rowVersion: expectedVersion
        },
        data: { rowVersion: { increment: 1 } }
      });
      assertExpectedAggregateVersion(parent.count);
      const storage = await transaction.storageObject.findFirst({
        where: {
          id: input.storageObjectId,
          organizationId: tenant.organizationId,
          state: "ACCEPTED"
        }
      });
      if (storage?.actualSha256 === null || storage === null) {
        throw new AssetInvalidReferenceError(
          "Asset Version requires an ACCEPTED Storage Object."
        );
      }
      await transaction.assetVersion.create({
        data: {
          id,
          organizationId: tenant.organizationId,
          assetId,
          versionNo: input.versionNo,
          storageObjectId: input.storageObjectId,
          contentHash: storage.actualSha256
        }
      });
    }
  });
}

export function createAssetSubjectLink(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  assetVersionId: string,
  input: CreateAssetSubjectLinkInput
): Promise<AssetCommandResponse> {
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "asset-subject-link.create",
    resourceType: "asset_subject_link",
    eventType: "asset.subject-link.created.v1",
    request: { assetVersionId, ...input },
    execute: async (transaction, id) => {
      await transaction.assetSubjectLink.create({
        data: {
          id,
          organizationId: tenant.organizationId,
          assetVersionId,
          ...input
        }
      });
    }
  });
}

export function createDocument(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateDocumentInput
): Promise<AssetCommandResponse> {
  const request = { ...input, code: normalizedCode(input.code) };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "document.create",
    resourceType: "document",
    eventType: "document.created.v1",
    request,
    status: "ACTIVE",
    execute: async (transaction, id) => {
      await transaction.document.create({
        data: { id, organizationId: tenant.organizationId, ...request }
      });
    }
  });
}

export function createDocumentVersion(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  documentId: string,
  expectedVersion: number,
  input: CreateDocumentVersionInput
): Promise<AssetCommandResponse> {
  if (!Number.isSafeInteger(input.versionNo) || input.versionNo < 1) {
    throw new AssetValidationError("versionNo must be a positive integer.");
  }
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "document-version.create",
    resourceType: "document_version",
    eventType: "document.version.created.v1",
    request: { documentId, ...input },
    version: expectedVersion + 1,
    execute: async (transaction, id) => {
      const parent = await transaction.document.updateMany({
        where: {
          id: documentId,
          organizationId: tenant.organizationId,
          status: "ACTIVE",
          rowVersion: expectedVersion
        },
        data: { rowVersion: { increment: 1 } }
      });
      assertExpectedAggregateVersion(parent.count);
      const storage = await transaction.storageObject.findFirst({
        where: {
          id: input.storageObjectId,
          organizationId: tenant.organizationId,
          state: "ACCEPTED"
        }
      });
      if (storage?.actualSha256 === null || storage === null) {
        throw new AssetInvalidReferenceError(
          "Document Version requires an ACCEPTED Storage Object."
        );
      }
      await transaction.documentVersion.create({
        data: {
          id,
          organizationId: tenant.organizationId,
          documentId,
          versionNo: input.versionNo,
          contentHash: storage.actualSha256,
          ...(input.title === undefined
            ? {}
            : { title: input.title.normalize("NFKC").trim() })
        }
      });
      await transaction.documentRepresentation.create({
        data: {
          organizationId: tenant.organizationId,
          documentVersionId: id,
          storageObjectId: input.storageObjectId,
          representationType: "ORIGINAL"
        }
      });
    }
  });
}

export function createImportBatch(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateImportBatchInput
): Promise<{
  data: {
    id: string;
    operationId: string;
    consistency: "EVENTUAL";
    version: 1;
    status: "PENDING";
  };
  meta: { correlationId: string };
}> {
  const id = randomUUID();
  const operationId = randomUUID();
  const response = {
    data: {
      id,
      operationId,
      consistency: "EVENTUAL" as const,
      version: 1 as const,
      status: "PENDING" as const
    },
    meta: { correlationId: tenant.correlationId }
  };
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "import-batch.create",
    idempotencyKey,
    request: input,
    responseStatus: 202,
    audit: {
      action: "ingestion.batch.started",
      resourceType: "import_batch",
      resourceId: id,
      summary: { status: "PENDING" }
    },
    revision: {
      entityType: "import_batch",
      entityId: id,
      entityVersion: 1,
      payloadHash: canonicalJsonHash(input),
      changeSummary: { operation: "CREATE", status: "PENDING" }
    },
    event: {
      source: "/omnicommerce/ingestion",
      type: "ingestion.batch.started.v1",
      subject: `import-batch/${id}`,
      aggregateType: "import_batch",
      aggregateId: id,
      aggregateVersion: 1,
      classification: "INTERNAL",
      payload: {
        id,
        aggregateVersion: 1,
        status: "PENDING",
        impactDomains: ["INGESTION"]
      }
    },
    execute: async (transaction) => {
      await transaction.importBatch.create({
        data: {
          id,
          organizationId: tenant.organizationId,
          ...input
        }
      });
      await enqueueBackgroundJob(transaction, {
        id: operationId,
        organizationId: tenant.organizationId,
        jobType: "ingestion.xlsx.parse",
        idempotencyKey: `xlsx-parse:${id}`,
        payload: { importBatchId: id },
        correlationId: tenant.correlationId
      });
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as ReturnType<typeof createImportBatch>;
}

export async function getImportBatch(
  prisma: PrismaClient,
  tenant: TenantContext,
  id: string
): Promise<ImportBatchResponse> {
  const batch = await withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.importBatch.findFirst({
      where: { id, organizationId: tenant.organizationId }
    })
  );
  if (batch === null) {
    throw new AssetNotFoundError("Import Batch was not found.");
  }
  return {
    data: {
      id: batch.id,
      assetVersionId: batch.assetVersionId,
      documentVersionId: batch.documentVersionId,
      status: batch.status,
      failureCode: batch.failureCode,
      failureSummary: batch.failureSummary,
      version: batch.rowVersion,
      createdAt: batch.createdAt.toISOString(),
      updatedAt: batch.updatedAt.toISOString()
    },
    meta: { correlationId: tenant.correlationId }
  };
}

export function listImportRows(
  prisma: PrismaClient,
  tenant: TenantContext,
  batchId: string
): Promise<ImportRow[]> {
  return withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.importRow.findMany({
      where: { batchId, organizationId: tenant.organizationId },
      orderBy: [{ sheetName: "asc" }, { rowNumber: "asc" }]
    })
  );
}

export function listImportCandidates(
  prisma: PrismaClient,
  tenant: TenantContext,
  batchId: string
): Promise<ImportCandidate[]> {
  return withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.importCandidate.findMany({
      where: { batchId, organizationId: tenant.organizationId },
      orderBy: { createdAt: "asc" }
    })
  );
}

export function listImportIssues(
  prisma: PrismaClient,
  tenant: TenantContext,
  batchId: string
): Promise<ImportIssue[]> {
  return withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.importIssue.findMany({
      where: { batchId, organizationId: tenant.organizationId },
      orderBy: { createdAt: "asc" }
    })
  );
}

export function promoteImportCandidate(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  id: string,
  expectedVersion: number
): Promise<ImportCandidatePromotionResponse> {
  if (tenant.actorId === null) {
    throw new AssetValidationError("Promotion requires an authenticated actor.");
  }
  const promotedAt = new Date();
  const response: ImportCandidatePromotionResponse = {
    data: {
      id,
      status: "PROMOTED",
      promotedAt: promotedAt.toISOString(),
      promotedBy: tenant.actorId,
      version: expectedVersion + 1
    },
    meta: { correlationId: tenant.correlationId }
  };
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "import-candidate.promote",
    idempotencyKey,
    request: { id, expectedVersion },
    responseStatus: 200,
    audit: {
      action: "ingestion.candidate.promoted",
      resourceType: "import_candidate",
      resourceId: id,
      summary: { status: "PROMOTED" }
    },
    revision: {
      entityType: "import_candidate",
      entityId: id,
      entityVersion: expectedVersion + 1,
      payloadHash: canonicalJsonHash({ id, expectedVersion }),
      changeSummary: { operation: "PROMOTE", status: "PROMOTED" }
    },
    event: {
      source: "/omnicommerce/ingestion",
      type: "ingestion.candidate.promoted.v1",
      subject: `import-candidate/${id}`,
      aggregateType: "import_candidate",
      aggregateId: id,
      aggregateVersion: expectedVersion + 1,
      classification: "INTERNAL",
      payload: {
        id,
        aggregateVersion: expectedVersion + 1,
        status: "PROMOTED",
        impactDomains: ["INGESTION"]
      }
    },
    execute: async (transaction) => {
      const updated = await transaction.importCandidate.updateMany({
        where: {
          id,
          organizationId: tenant.organizationId,
          status: "READY",
          rowVersion: expectedVersion
        },
        data: {
          status: "PROMOTED",
          promotedAt,
          promotedBy: tenant.actorId,
          rowVersion: { increment: 1 }
        }
      });
      assertExpectedAggregateVersion(updated.count);
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<ImportCandidatePromotionResponse>;
}

export async function loadStorageForDownload(
  prisma: PrismaClient,
  tenant: TenantContext,
  id: string
): Promise<StorageObject & { versionId: string }> {
  const object = await withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.storageObject.findFirst({
      where: {
        id,
        organizationId: tenant.organizationId,
        state: "ACCEPTED"
      }
    })
  );
  if (object === null || object.versionId === null) {
    throw new AssetStateConflictError(
      "Only an ACCEPTED Storage Object can be downloaded."
    );
  }
  return { ...object, versionId: object.versionId };
}

export async function markStorageScanPending(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  id: string
): Promise<void> {
  const object = await getPreparedStorageObject(prisma, tenant, id);
  if (object.state === "SCAN_PENDING" || ["ACCEPTED", "REJECTED", "MISSING_OBJECT"].includes(object.state)) {
    return;
  }
  await executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "storage-object.scan-start",
    idempotencyKey,
    request: { id },
    responseStatus: 200,
    audit: {
      action: "asset.storage.scan-pending",
      resourceType: "storage_object",
      resourceId: id,
      summary: { status: "SCAN_PENDING" }
    },
    revision: {
      entityType: "storage_object",
      entityId: id,
      entityVersion: object.rowVersion + 1,
      payloadHash: canonicalJsonHash({ id, status: "SCAN_PENDING" }),
      changeSummary: { operation: "SCAN_START", status: "SCAN_PENDING" }
    },
    event: {
      source: "/omnicommerce/assets",
      type: "asset.storage.scan-pending.v1",
      subject: `storage-object/${id}`,
      aggregateType: "storage_object",
      aggregateId: id,
      aggregateVersion: object.rowVersion + 1,
      classification: "INTERNAL",
      payload: {
        id,
        aggregateVersion: object.rowVersion + 1,
        status: "SCAN_PENDING",
        impactDomains: ["ASSET_DOCUMENT"]
      }
    },
    execute: async (transaction) => {
      const updated = await transaction.storageObject.updateMany({
        where: {
          id,
          organizationId: tenant.organizationId,
          state: "QUARANTINED",
          rowVersion: object.rowVersion
        },
        data: {
          state: "SCAN_PENDING",
          rowVersion: { increment: 1 }
        }
      });
      assertExpectedAggregateVersion(updated.count);
      return { id, status: "SCAN_PENDING" };
    }
  });
}

export async function completeStorageScan(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  id: string,
  result: "ACCEPTED" | "REJECTED" | "MISSING_OBJECT"
): Promise<void> {
  const object = await getPreparedStorageObject(prisma, tenant, id);
  if (object.state === result) {
    return;
  }
  await executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "storage-object.scan-complete",
    idempotencyKey,
    request: { id, result },
    responseStatus: 200,
    audit: {
      action: `asset.storage.${result.toLowerCase()}`,
      resourceType: "storage_object",
      resourceId: id,
      summary: { status: result }
    },
    revision: {
      entityType: "storage_object",
      entityId: id,
      entityVersion: object.rowVersion + 1,
      payloadHash: canonicalJsonHash({ id, result }),
      changeSummary: { operation: "SCAN_COMPLETE", status: result }
    },
    event: {
      source: "/omnicommerce/assets",
      type:
        result === "ACCEPTED"
          ? "asset.storage.accepted.v1"
          : result === "MISSING_OBJECT"
            ? "asset.storage.missing.v1"
            : "asset.storage.rejected.v1",
      subject: `storage-object/${id}`,
      aggregateType: "storage_object",
      aggregateId: id,
      aggregateVersion: object.rowVersion + 1,
      classification: "INTERNAL",
      payload: {
        id,
        aggregateVersion: object.rowVersion + 1,
        status: result,
        impactDomains: ["ASSET_DOCUMENT"]
      }
    },
    execute: async (transaction) => {
      const now = new Date();
      const updated = await transaction.storageObject.updateMany({
        where: {
          id,
          organizationId: tenant.organizationId,
          state: "SCAN_PENDING",
          rowVersion: object.rowVersion
        },
        data: {
          state: result,
          ...(result === "ACCEPTED"
            ? { acceptedAt: now }
            : {
                rejectedAt: now,
                rejectionCode: result
              }),
          rowVersion: { increment: 1 }
        }
      });
      assertExpectedAggregateVersion(updated.count);
      return { id, status: result };
    }
  });
}

export async function loadImportSource(
  prisma: PrismaClient,
  tenant: TenantContext,
  batchId: string
): Promise<
  Prisma.ImportBatchGetPayload<{
    include: { assetVersion: { include: { storageObject: true } } };
  }>
> {
  const batch = await withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.importBatch.findFirst({
      where: { id: batchId, organizationId: tenant.organizationId },
      include: {
        assetVersion: { include: { storageObject: true } }
      }
    })
  );
  if (batch === null || batch.assetVersion.storageObject.state !== "ACCEPTED") {
    throw new AssetInvalidReferenceError(
      "Import Batch requires an ACCEPTED source object."
    );
  }
  return batch;
}

export async function listStorageObjectsForReconciliation(
  prisma: PrismaClient,
  tenant: TenantContext
): Promise<Array<{
  id: string;
  objectKey: string;
  versionId: string | null;
  state: string;
  uploadExpiresAt: Date;
}>> {
  return withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.storageObject.findMany({
      where: {
        organizationId: tenant.organizationId,
        state: { not: "REJECTED" }
      },
      select: {
        id: true,
        objectKey: true,
        versionId: true,
        state: true,
        uploadExpiresAt: true
      }
    })
  );
}

export async function markStorageObjectMissing(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  id: string
): Promise<void> {
  const object = await getPreparedStorageObject(prisma, tenant, id);
  if (object.state === "MISSING_OBJECT") {
    return;
  }
  const version = object.rowVersion + 1;
  await executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "storage-object.reconcile-missing",
    idempotencyKey,
    request: { id },
    responseStatus: 200,
    audit: {
      action: "asset.storage.missing",
      resourceType: "storage_object",
      resourceId: id,
      summary: { status: "MISSING_OBJECT" }
    },
    revision: {
      entityType: "storage_object",
      entityId: id,
      entityVersion: version,
      payloadHash: canonicalJsonHash({ id, status: "MISSING_OBJECT" }),
      changeSummary: { operation: "RECONCILE", status: "MISSING_OBJECT" }
    },
    event: {
      source: "/omnicommerce/assets",
      type: "asset.storage.missing.v1",
      subject: `storage-object/${id}`,
      aggregateType: "storage_object",
      aggregateId: id,
      aggregateVersion: version,
      classification: "INTERNAL",
      payload: {
        id,
        aggregateVersion: version,
        status: "MISSING_OBJECT",
        impactDomains: ["ASSET_DOCUMENT", "INGESTION"]
      }
    },
    execute: async (transaction) => {
      const updated = await transaction.storageObject.updateMany({
        where: {
          id,
          organizationId: tenant.organizationId,
          state: object.state,
          rowVersion: object.rowVersion
        },
        data: {
          state: "MISSING_OBJECT",
          rejectionCode: "MISSING_OBJECT",
          rejectedAt: new Date(),
          rowVersion: { increment: 1 }
        }
      });
      assertExpectedAggregateVersion(updated.count);
      return { id, status: "MISSING_OBJECT", version };
    }
  });
}

function safeFailureSummary(message: string): string {
  const sanitized = message
    .replaceAll(/https?:\/\/\S+/giu, "[url]")
    .replaceAll(/objects\/[0-9a-f-]{36}/giu, "[object]")
    .replaceAll(/\b[0-9a-f]{64}\b/giu, "[digest]")
    .replaceAll(/[\r\n\t]+/gu, " ")
    .trim();
  return (sanitized || "Import processing failed.").slice(0, 512);
}

export async function failImportBatch(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  batchId: string,
  failureCode: string,
  failureMessage: string
): Promise<void> {
  if (!/^[A-Z][A-Z0-9_]{1,63}$/u.test(failureCode)) {
    throw new AssetValidationError("failureCode violates the stable-code contract.");
  }
  const batch = await getImportBatch(prisma, tenant, batchId);
  if (batch.data.status === "FAILED") {
    return;
  }
  if (batch.data.status !== "PARSING") {
    throw new AssetStateConflictError(
      "Only a PARSING Import Batch can fail."
    );
  }
  const summary = safeFailureSummary(failureMessage);
  const version = batch.data.version + 1;
  await executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "import-batch.fail",
    idempotencyKey,
    request: { batchId, failureCode },
    responseStatus: 200,
    audit: {
      action: "ingestion.batch.failed",
      resourceType: "import_batch",
      resourceId: batchId,
      summary: { status: "FAILED", failureCode }
    },
    revision: {
      entityType: "import_batch",
      entityId: batchId,
      entityVersion: version,
      payloadHash: canonicalJsonHash({ batchId, failureCode }),
      changeSummary: { operation: "FAIL", status: "FAILED", failureCode }
    },
    event: {
      source: "/omnicommerce/ingestion",
      type: "ingestion.batch.failed.v1",
      subject: `import-batch/${batchId}`,
      aggregateType: "import_batch",
      aggregateId: batchId,
      aggregateVersion: version,
      classification: "INTERNAL",
      payload: {
        id: batchId,
        aggregateVersion: version,
        status: "FAILED",
        failureCode,
        impactDomains: ["INGESTION"]
      }
    },
    execute: async (transaction) => {
      const updated = await transaction.importBatch.updateMany({
        where: {
          id: batchId,
          organizationId: tenant.organizationId,
          status: "PARSING",
          rowVersion: batch.data.version
        },
        data: {
          status: "FAILED",
          failureCode,
          failureSummary: summary,
          completedAt: new Date(),
          rowVersion: { increment: 1 }
        }
      });
      assertExpectedAggregateVersion(updated.count);
      return { id: batchId, status: "FAILED", failureCode, version };
    }
  });
}

export async function startImportBatchParsing(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  batchId: string
): Promise<void> {
  const replay = await findIdempotentKernelResult(
    prisma,
    tenant,
    "import-batch.start-parsing",
    idempotencyKey,
    { batchId }
  );
  if (replay !== null) {
    return;
  }
  const batch = await getImportBatch(prisma, tenant, batchId);
  if (!["PENDING", "PARSING"].includes(batch.data.status)) {
    throw new AssetStateConflictError(
      "Only a PENDING Import Batch can start parsing."
    );
  }
  const response = {
    id: batchId,
    status: "PARSING",
    version: 2
  };
  await executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "import-batch.start-parsing",
    idempotencyKey,
    request: { batchId },
    responseStatus: 200,
    audit: {
      action: "ingestion.batch.parsing",
      resourceType: "import_batch",
      resourceId: batchId,
      summary: { status: "PARSING" }
    },
    revision: {
      entityType: "import_batch",
      entityId: batchId,
      entityVersion: 2,
      payloadHash: canonicalJsonHash({ batchId, status: "PARSING" }),
      changeSummary: { operation: "START_PARSING", status: "PARSING" }
    },
    event: {
      source: "/omnicommerce/ingestion",
      type: "ingestion.batch.parsing.v1",
      subject: `import-batch/${batchId}`,
      aggregateType: "import_batch",
      aggregateId: batchId,
      aggregateVersion: 2,
      classification: "INTERNAL",
      payload: {
        id: batchId,
        aggregateVersion: 2,
        status: "PARSING",
        impactDomains: ["INGESTION"]
      }
    },
    execute: async (transaction) => {
      const updated = await transaction.importBatch.updateMany({
        where: {
          id: batchId,
          organizationId: tenant.organizationId,
          status: "PENDING",
          rowVersion: 1
        },
        data: {
          status: "PARSING",
          startedAt: new Date(),
          rowVersion: { increment: 1 }
        }
      });
      assertExpectedAggregateVersion(updated.count);
      return response;
    }
  });
}

export async function applyParsedImport(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  batchId: string,
  rows: ParsedImportRow[]
): Promise<void> {
  const batch = await getImportBatch(prisma, tenant, batchId);
  if (["COMPLETED", "COMPLETED_WITH_ISSUES"].includes(batch.data.status)) {
    return;
  }
  if (batch.data.status !== "PARSING") {
    throw new AssetStateConflictError(
      "Only a PARSING Import Batch can be completed."
    );
  }
  const finalStatus = rows.some((row) => row.issueCode !== undefined)
    ? "COMPLETED_WITH_ISSUES"
    : "COMPLETED";
  await executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "import-batch.parse",
    idempotencyKey,
    request: {
      batchId,
      rowHashes: rows.map((row) => row.sourceHash)
    },
    responseStatus: 200,
    audit: {
      action: "ingestion.batch.completed",
      resourceType: "import_batch",
      resourceId: batchId,
      summary: { status: finalStatus, rowCount: rows.length }
    },
    revision: {
      entityType: "import_batch",
      entityId: batchId,
      entityVersion: batch.data.version + 1,
      payloadHash: canonicalJsonHash({
        batchId,
        rowHashes: rows.map((row) => row.sourceHash)
      }),
      changeSummary: { operation: "PARSE", status: finalStatus }
    },
    event: {
      source: "/omnicommerce/ingestion",
      type: "ingestion.batch.completed.v1",
      subject: `import-batch/${batchId}`,
      aggregateType: "import_batch",
      aggregateId: batchId,
      aggregateVersion: batch.data.version + 1,
      classification: "INTERNAL",
      payload: {
        id: batchId,
        aggregateVersion: batch.data.version + 1,
        status: finalStatus,
        rowCount: rows.length,
        issueCount: rows.filter((row) => row.issueCode !== undefined).length,
        impactDomains: ["INGESTION"]
      }
    },
    execute: async (transaction) => {
      const sheetSignature = canonicalJsonHash({
        documentVersionId: batch.data.documentVersionId,
        sheet: "Candidates"
      });
      await transaction.sourceAnchor.upsert({
        where: {
          organizationId_documentVersionId_anchorSignature: {
            organizationId: tenant.organizationId,
            documentVersionId: batch.data.documentVersionId,
            anchorSignature: sheetSignature
          }
        },
        create: {
          organizationId: tenant.organizationId,
          documentVersionId: batch.data.documentVersionId,
          anchorType: "SHEET",
          sheetName: "Candidates",
          anchorSignature: sheetSignature
        },
        update: {}
      });
      for (const parsed of rows) {
        const row = await transaction.importRow.upsert({
          where: {
            organizationId_batchId_sheetName_rowNumber: {
              organizationId: tenant.organizationId,
              batchId,
              sheetName: "Candidates",
              rowNumber: parsed.rowNumber
            }
          },
          create: {
            organizationId: tenant.organizationId,
            batchId,
            sheetName: "Candidates",
            rowNumber: parsed.rowNumber,
            sourceHash: parsed.sourceHash,
            status:
              parsed.issueCode === undefined ? "READY" : "INVALID"
          },
          update: {}
        });
        const rowSignature = canonicalJsonHash({
          documentVersionId: batch.data.documentVersionId,
          sheet: "Candidates",
          row: parsed.rowNumber
        });
        const rowAnchor = await transaction.sourceAnchor.upsert({
          where: {
            organizationId_documentVersionId_anchorSignature: {
              organizationId: tenant.organizationId,
              documentVersionId: batch.data.documentVersionId,
              anchorSignature: rowSignature
            }
          },
          create: {
            organizationId: tenant.organizationId,
            documentVersionId: batch.data.documentVersionId,
            anchorType: "ROW",
            sheetName: "Candidates",
            rowNumber: parsed.rowNumber,
            anchorSignature: rowSignature
          },
          update: {}
        });
        for (const columnName of [
          "candidate_type",
          "candidate_key",
          "payload_json"
        ]) {
          const signature = canonicalJsonHash({
            documentVersionId: batch.data.documentVersionId,
            sheet: "Candidates",
            row: parsed.rowNumber,
            columnName
          });
          await transaction.sourceAnchor.upsert({
            where: {
              organizationId_documentVersionId_anchorSignature: {
                organizationId: tenant.organizationId,
                documentVersionId: batch.data.documentVersionId,
                anchorSignature: signature
              }
            },
            create: {
              organizationId: tenant.organizationId,
              documentVersionId: batch.data.documentVersionId,
              anchorType: "CELL",
              sheetName: "Candidates",
              rowNumber: parsed.rowNumber,
              columnName,
              anchorSignature: signature
            },
            update: {}
          });
        }
        if (
          parsed.issueCode === undefined &&
          parsed.candidateType !== undefined &&
          parsed.candidateKey !== undefined &&
          parsed.payload !== undefined
        ) {
          const payloadHash = canonicalJsonHash(parsed.payload);
          await transaction.importCandidate.upsert({
            where: {
              organizationId_batchId_rowId_candidateType_payloadHash: {
                organizationId: tenant.organizationId,
                batchId,
                rowId: row.id,
                candidateType: parsed.candidateType,
                payloadHash
              }
            },
            create: {
              organizationId: tenant.organizationId,
              batchId,
              rowId: row.id,
              candidateType: parsed.candidateType,
              candidateKey: parsed.candidateKey,
              payload: asJson(parsed.payload),
              payloadHash
            },
            update: {}
          });
        } else {
          const issueSignature = canonicalJsonHash({
            batchId,
            row: parsed.rowNumber,
            code: parsed.issueCode
          });
          await transaction.importIssue.upsert({
            where: {
              organizationId_batchId_issueSignature: {
                organizationId: tenant.organizationId,
                batchId,
                issueSignature
              }
            },
            create: {
              organizationId: tenant.organizationId,
              batchId,
              rowId: row.id,
              anchorId: rowAnchor.id,
              severity: "ERROR",
              code: parsed.issueCode ?? "INVALID_ROW",
              message: (parsed.issueMessage ?? "The import row is invalid").slice(
                0,
                512
              ),
              issueSignature
            },
            update: {}
          });
        }
      }
      const completed = await transaction.importBatch.updateMany({
        where: {
          id: batchId,
          organizationId: tenant.organizationId,
          status: "PARSING",
          rowVersion: batch.data.version
        },
        data: {
          status: finalStatus,
          completedAt: new Date(),
          rowVersion: { increment: 1 }
        }
      });
      assertExpectedAggregateVersion(completed.count);
      return { id: batchId, status: finalStatus };
    }
  });
}

export { OptimisticConcurrencyError };
