import { Inject, Injectable } from "@nestjs/common";
import {
  MinioObjectStore,
  ObjectMissingError
} from "@omnicommerce/assets";
import type { ApiConfig } from "@omnicommerce/config";
import type {
  AssetCommandResponse,
  CreateAssetSubjectLinkInput,
  CreateAssetVersionInput,
  CreateDigitalAssetInput,
  CreateDocumentInput,
  CreateDocumentVersionInput,
  CreateImportBatchInput,
  ImportCandidatePromotionResponse,
  PrepareStorageObjectInput,
  PrepareStorageObjectResponse,
  TenantContext
} from "@omnicommerce/contracts";
import {
  AssetInvalidReferenceError,
  AssetNotFoundError,
  AssetStateConflictError,
  AssetValidationError,
  createAssetSubjectLink,
  createAssetVersion,
  createDigitalAsset,
  createDocument,
  createDocumentVersion,
  createImportBatch,
  finalizeStorageObject,
  findFinalizeStorageResult,
  getImportBatch,
  getPreparedStorageObject,
  IdempotencyConflictError,
  listImportCandidates,
  listImportIssues,
  listImportRows,
  loadStorageForDownload,
  loadStorageUploadSession,
  OptimisticConcurrencyError,
  prepareStorageObject as prepareStorageObjectCommand,
  Prisma,
  promoteImportCandidate
} from "@omnicommerce/database";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import { API_CONFIG } from "../config.js";
import {
  concurrencyConflict,
  hashMismatch,
  idempotencyConflict,
  invalidReference,
  mimeMismatch,
  missingObject,
  resourceConflict,
  resourceNotFound,
  resourceStateConflict,
  unsafeUpload,
  validationFailed
} from "../platform/platform.problem.js";

export function uploadUrlTtlSeconds(expiresAt: Date, now: Date): number {
  const remainingSeconds = Math.floor(
    (expiresAt.getTime() - now.getTime()) / 1000
  );
  if (remainingSeconds < 1) {
    throw resourceStateConflict("The prepare upload session has expired.");
  }
  return Math.min(300, remainingSeconds);
}

@Injectable()
export class AssetsService {
  private readonly objectStore: MinioObjectStore;

  constructor(
    @Inject(AuthPrismaService)
    private readonly prisma: AuthPrismaService,
    @Inject(API_CONFIG) config: ApiConfig
  ) {
    this.objectStore = new MinioObjectStore({
      endpoint: config.MINIO_ENDPOINT,
      bucket: config.MINIO_BUCKET,
      accessKey: config.MINIO_APP_ACCESS_KEY,
      secretKey: config.MINIO_APP_SECRET_KEY
    });
    this.bucket = config.MINIO_BUCKET;
  }

  private readonly bucket: string;

  async prepare(
    tenant: TenantContext,
    key: string,
    input: PrepareStorageObjectInput
  ): Promise<PrepareStorageObjectResponse> {
    const command = await this.run(() =>
      prepareStorageObjectCommand(
        this.prisma,
        tenant,
        key,
        this.bucket,
        input,
        this.currentTime()
      )
    );
    const session = await this.run(() =>
      loadStorageUploadSession(this.prisma, tenant, command.data.id)
    );
    const expiresInSeconds = uploadUrlTtlSeconds(
      session.uploadExpiresAt,
      this.currentTime()
    );
    const uploadUrl = await this.objectStore.prepareUpload(
      session.objectKey,
      expiresInSeconds
    );
    return {
      data: {
        id: command.data.id,
        objectKey: command.data.objectKey,
        uploadUrl,
        expiresInSeconds,
        expiresAt: session.uploadExpiresAt.toISOString(),
        version: command.data.version,
        status: "PREPARED"
      },
      meta: command.meta
    };
  }

  async finalize(
    tenant: TenantContext,
    key: string,
    id: string
  ): ReturnType<typeof finalizeStorageObject> {
    const replay = await this.run(() =>
      findFinalizeStorageResult(this.prisma, tenant, key, id)
    );
    if (replay !== null) {
      return this.finalizeResponseOrThrow(replay);
    }
    const prepared = await this.run(() =>
      getPreparedStorageObject(this.prisma, tenant, id)
    );
    if (
      prepared.state === "PREPARED" &&
      prepared.uploadExpiresAt.getTime() < this.currentTime().getTime()
    ) {
      throw resourceStateConflict("The prepare upload session has expired.");
    }
    let observed = null;
    try {
      const metadata = await this.objectStore.inspectForFinalize(
        prepared.objectKey,
        prepared.expectedMime
      );
      observed = {
        versionId: metadata.versionId,
        etag: metadata.etag,
        uploadedAt: metadata.uploadedAt,
        size: metadata.size,
        sha256: metadata.sha256,
        mime: metadata.mime,
        ...(metadata.rejectionCode === undefined
          ? {}
          : { rejectionCode: metadata.rejectionCode })
      };
    } catch (error) {
      if (!(error instanceof ObjectMissingError)) {
        throw error;
      }
    }
    const result = await this.run(() =>
      finalizeStorageObject(this.prisma, tenant, key, id, observed)
    );
    return this.finalizeResponseOrThrow(result);
  }

  private finalizeResponseOrThrow(
    result: Awaited<ReturnType<typeof finalizeStorageObject>>
  ): Awaited<ReturnType<typeof finalizeStorageObject>> {
    if (result.data.status === "HASH_MISMATCH") {
      throw hashMismatch();
    }
    if (result.data.status === "MIME_MISMATCH") {
      throw mimeMismatch();
    }
    if (result.data.status === "MISSING_OBJECT") {
      throw missingObject();
    }
    if (result.data.status !== "QUARANTINED") {
      throw unsafeUpload(result.data.status);
    }
    return result;
  }

  async downloadUrl(
    tenant: TenantContext,
    id: string
  ): Promise<{
    data: { id: string; url: string; expiresInSeconds: number };
    meta: { correlationId: string };
  }> {
    const object = await this.run(() =>
      loadStorageForDownload(this.prisma, tenant, id)
    );
    return {
      data: {
        id,
        url: await this.objectStore.prepareDownload(
          object.objectKey,
          object.versionId,
          60
        ),
        expiresInSeconds: 60
      },
      meta: { correlationId: tenant.correlationId }
    };
  }

  createDigitalAsset(
    tenant: TenantContext,
    key: string,
    input: CreateDigitalAssetInput
  ): Promise<AssetCommandResponse> {
    return this.run(() =>
      createDigitalAsset(this.prisma, tenant, key, input)
    );
  }

  createAssetVersion(
    tenant: TenantContext,
    key: string,
    assetId: string,
    expectedVersion: number,
    input: CreateAssetVersionInput
  ): Promise<AssetCommandResponse> {
    return this.run(() =>
      createAssetVersion(
        this.prisma,
        tenant,
        key,
        assetId,
        expectedVersion,
        input
      )
    );
  }

  createSubjectLink(
    tenant: TenantContext,
    key: string,
    assetVersionId: string,
    input: CreateAssetSubjectLinkInput
  ): Promise<AssetCommandResponse> {
    return this.run(() =>
      createAssetSubjectLink(
        this.prisma,
        tenant,
        key,
        assetVersionId,
        input
      )
    );
  }

  createDocument(
    tenant: TenantContext,
    key: string,
    input: CreateDocumentInput
  ): Promise<AssetCommandResponse> {
    return this.run(() => createDocument(this.prisma, tenant, key, input));
  }

  createDocumentVersion(
    tenant: TenantContext,
    key: string,
    documentId: string,
    expectedVersion: number,
    input: CreateDocumentVersionInput
  ): Promise<AssetCommandResponse> {
    return this.run(() =>
      createDocumentVersion(
        this.prisma,
        tenant,
        key,
        documentId,
        expectedVersion,
        input
      )
    );
  }

  createImportBatch(
    tenant: TenantContext,
    key: string,
    input: CreateImportBatchInput
  ): ReturnType<typeof createImportBatch> {
    return this.run(() =>
      createImportBatch(this.prisma, tenant, key, input)
    );
  }

  importBatch(
    tenant: TenantContext,
    id: string
  ): ReturnType<typeof getImportBatch> {
    return this.run(() => getImportBatch(this.prisma, tenant, id));
  }

  async importRows(
    tenant: TenantContext,
    id: string
  ): Promise<{
    data: Awaited<ReturnType<typeof listImportRows>>;
    meta: { correlationId: string };
  }> {
    return {
      data: await this.run(() => listImportRows(this.prisma, tenant, id)),
      meta: { correlationId: tenant.correlationId }
    };
  }

  async importCandidates(
    tenant: TenantContext,
    id: string
  ): Promise<{
    data: Awaited<ReturnType<typeof listImportCandidates>>;
    meta: { correlationId: string };
  }> {
    return {
      data: await this.run(() =>
        listImportCandidates(this.prisma, tenant, id)
      ),
      meta: { correlationId: tenant.correlationId }
    };
  }

  async importIssues(
    tenant: TenantContext,
    id: string
  ): Promise<{
    data: Awaited<ReturnType<typeof listImportIssues>>;
    meta: { correlationId: string };
  }> {
    return {
      data: await this.run(() => listImportIssues(this.prisma, tenant, id)),
      meta: { correlationId: tenant.correlationId }
    };
  }

  promote(
    tenant: TenantContext,
    key: string,
    id: string,
    expectedVersion: number
  ): Promise<ImportCandidatePromotionResponse> {
    return this.run(() =>
      promoteImportCandidate(
        this.prisma,
        tenant,
        key,
        id,
        expectedVersion
      )
    );
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof AssetValidationError) {
        throw validationFailed(error.message);
      }
      if (error instanceof AssetInvalidReferenceError) {
        throw invalidReference(error.message);
      }
      if (error instanceof AssetNotFoundError) {
        throw resourceNotFound(error.message);
      }
      if (error instanceof AssetStateConflictError) {
        throw resourceStateConflict(error.message);
      }
      if (error instanceof OptimisticConcurrencyError) {
        throw concurrencyConflict();
      }
      if (error instanceof IdempotencyConflictError) {
        throw idempotencyConflict();
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw resourceConflict(
          "A tenant-scoped asset version, code, or import result already exists."
        );
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2003"
      ) {
        throw invalidReference(
          "A referenced asset resource is absent or belongs to another organization."
        );
      }
      throw error;
    }
  }

  protected currentTime(): Date {
    return new Date();
  }
}
