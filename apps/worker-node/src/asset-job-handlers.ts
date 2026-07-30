import { createHash } from "node:crypto";

import {
  MinioObjectStore,
  ObjectMissingError,
  parseCandidatesWorkbook,
  WorkbookValidationError
} from "@omnicommerce/assets";
import type { TenantContext } from "@omnicommerce/contracts";
import {
  applyParsedImport,
  AssetInvalidReferenceError,
  completeStorageScan,
  failImportBatch,
  getPreparedStorageObject,
  listStorageObjectsForReconciliation,
  loadImportSource,
  markStorageObjectMissing,
  markStorageScanPending,
  startImportBatchParsing,
  type BackgroundJobFailure,
  type BackgroundJob,
  type PrismaClient
} from "@omnicommerce/database";

const REJECT_MARKER = Buffer.from("OMNICOMMERCE_SYNTHETIC_REJECT", "utf8");

export class PermanentAssetJobError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "PermanentAssetJobError";
  }
}

export function payloadUuid(job: BackgroundJob, name: string): string {
  const value =
    job.payload !== null && typeof job.payload === "object" &&
    !Array.isArray(job.payload)
      ? Reflect.get(job.payload, name)
      : undefined;
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
      value
    )
  ) {
    throw new PermanentAssetJobError(
      "INVALID_JOB_PAYLOAD",
      `Job payload field ${name} must be a UUID.`
    );
  }
  return value;
}

export interface ReconciliationResult {
  missingStorageObjectIds: string[];
  orphanObjectVersionIds: string[];
}

type WorkbookParser = typeof parseCandidatesWorkbook;

function objectVersionIdentity(objectKey: string, versionId: string): string {
  return createHash("sha256")
    .update(objectKey)
    .update("\0")
    .update(versionId)
    .digest("hex");
}

export async function failImportBatchAfterDeadLetter(
  prisma: PrismaClient,
  tenant: TenantContext,
  job: BackgroundJob,
  disposition: "RETRY_WAIT" | "DEAD_LETTER",
  failure: BackgroundJobFailure
): Promise<void> {
  if (
    disposition !== "DEAD_LETTER" ||
    job.jobType !== "ingestion.xlsx.parse"
  ) {
    return;
  }
  await startImportBatchParsing(
    prisma,
    tenant,
    `${job.id}:parse-start`,
    payloadUuid(job, "importBatchId")
  );
  await failImportBatch(
    prisma,
    tenant,
    `${job.id}:batch-failed`,
    payloadUuid(job, "importBatchId"),
    failure.code,
    failure.message
  );
}

export class AssetJobHandlers {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly objectStore: MinioObjectStore,
    private readonly now: () => Date = () => new Date(),
    private readonly workbookParser: WorkbookParser = parseCandidatesWorkbook
  ) {}

  async execute(
    job: BackgroundJob,
    tenant: TenantContext
  ): Promise<ReconciliationResult | undefined> {
    switch (job.jobType) {
      case "asset.storage.scan_stub":
        await this.scan(job, tenant);
        return undefined;
      case "asset.storage.reconcile":
        return this.reconcile(tenant);
      case "ingestion.xlsx.parse":
        await this.parseImport(job, tenant);
        return undefined;
      case "platform.synthetic.noop":
        return undefined;
      default:
        throw new PermanentAssetJobError(
          "UNREGISTERED_JOB_TYPE",
          `No handler is registered for job type ${job.jobType}.`
        );
    }
  }

  private async scan(job: BackgroundJob, tenant: TenantContext): Promise<void> {
    const storageObjectId = payloadUuid(job, "storageObjectId");
    await markStorageScanPending(
      this.prisma,
      tenant,
      `${job.id}:scan-start`,
      storageObjectId
    );
    const storage = await getPreparedStorageObject(
      this.prisma,
      tenant,
      storageObjectId
    );
    if (storage.versionId === null) {
      await completeStorageScan(
        this.prisma,
        tenant,
        `${job.id}:scan-result`,
        storageObjectId,
        "MISSING_OBJECT"
      );
      return;
    }
    try {
      const object = await this.objectStore.readVersion(
        storage.objectKey,
        storage.versionId
      );
      await completeStorageScan(
        this.prisma,
        tenant,
        `${job.id}:scan-result`,
        storageObjectId,
        object.bytes.includes(REJECT_MARKER) ? "REJECTED" : "ACCEPTED"
      );
    } catch (error) {
      if (!(error instanceof ObjectMissingError)) {
        throw error;
      }
      await completeStorageScan(
        this.prisma,
        tenant,
        `${job.id}:scan-result`,
        storageObjectId,
        "MISSING_OBJECT"
      );
    }
  }

  private async reconcile(
    tenant: TenantContext
  ): Promise<ReconciliationResult> {
    const databaseObjects = await listStorageObjectsForReconciliation(
      this.prisma,
      tenant
    );
    const missingStorageObjectIds: string[] = [];
    const orphanObjectVersionIds: string[] = [];
    const orphanBefore = new Date(
      this.now().getTime() - 24 * 60 * 60 * 1000
    );
    for (const object of databaseObjects) {
      if (
        object.state === "PREPARED" &&
        object.uploadExpiresAt.getTime() >= this.now().getTime()
      ) {
        continue;
      }
      const versions = await this.objectStore.listObjectVersions(
        object.objectKey
      );
      const exactVersionExists =
        object.versionId !== null &&
        versions.some(({ versionId }) => versionId === object.versionId);
      if (
        (object.versionId === null && versions.length === 0) ||
        (object.versionId !== null && !exactVersionExists)
      ) {
        if (object.state !== "MISSING_OBJECT") {
          await markStorageObjectMissing(
            this.prisma,
            tenant,
            `reconcile-missing:${object.id}:${object.versionId ?? "unbound"}`,
            object.id
          );
          missingStorageObjectIds.push(object.id);
        }
      }
      for (const version of versions) {
        if (
          version.lastModified < orphanBefore &&
          version.versionId !== object.versionId
        ) {
          orphanObjectVersionIds.push(
            objectVersionIdentity(version.objectKey, version.versionId)
          );
        }
      }
    }
    return {
      missingStorageObjectIds,
      orphanObjectVersionIds
    };
  }

  private async parseImport(
    job: BackgroundJob,
    tenant: TenantContext
  ): Promise<void> {
    const importBatchId = payloadUuid(job, "importBatchId");
    try {
      await startImportBatchParsing(
        this.prisma,
        tenant,
        `${job.id}:parse-start`,
        importBatchId
      );
      const source = await loadImportSource(
        this.prisma,
        tenant,
        importBatchId
      );
      const storage = source.assetVersion.storageObject;
      if (storage.versionId === null) {
        throw new ObjectMissingError();
      }
      const object = await this.objectStore.readVersion(
        storage.objectKey,
        storage.versionId
      );
      const parsed = await this.workbookParser(object.bytes);
      await applyParsedImport(
        this.prisma,
        tenant,
        `${job.id}:parse`,
        importBatchId,
        [
          ...parsed.validRows.map((row) => ({
            rowNumber: row.rowNumber,
            sourceHash: row.sourceHash,
            candidateType: row.candidateType,
            candidateKey: row.candidateKey,
            payload: row.payload
          })),
          ...parsed.invalidRows.map((row) => ({
            rowNumber: row.rowNumber,
            sourceHash: row.sourceHash,
            issueCode: row.code,
            issueMessage: row.message
          }))
        ].sort((left, right) => left.rowNumber - right.rowNumber)
      );
    } catch (error) {
      if (error instanceof WorkbookValidationError) {
        await failImportBatch(
          this.prisma,
          tenant,
          `${job.id}:batch-failed`,
          importBatchId,
          error.code,
          error.message
        );
        throw new PermanentAssetJobError(error.code, error.message);
      }
      if (error instanceof ObjectMissingError) {
        await failImportBatch(
          this.prisma,
          tenant,
          `${job.id}:batch-failed`,
          importBatchId,
          "MISSING_OBJECT",
          "The exact import source object version is missing."
        );
        throw new PermanentAssetJobError(
          "MISSING_OBJECT",
          "The exact import source object version is missing."
        );
      }
      if (error instanceof AssetInvalidReferenceError) {
        await failImportBatch(
          this.prisma,
          tenant,
          `${job.id}:batch-failed`,
          importBatchId,
          "INVALID_REFERENCE",
          error.message
        );
        throw new PermanentAssetJobError("INVALID_REFERENCE", error.message);
      }
      throw error;
    }
  }
}
