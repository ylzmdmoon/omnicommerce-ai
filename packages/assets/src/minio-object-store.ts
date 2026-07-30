import { createHash } from "node:crypto";

import { Client } from "minio";

import {
  inspectXlsxStructure,
  WorkbookValidationError
} from "./xlsx-parser.js";

export const ALLOWED_ASSET_MIMES = [
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/pdf",
  "image/png",
  "image/jpeg"
] as const;

export const MAX_GENERAL_BYTES = 25 * 1024 * 1024;
export const MAX_EXCEL_BYTES = 5 * 1024 * 1024;

export interface ObjectStoreConfig {
  endpoint: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
}

export interface ObjectMetadata {
  versionId: string;
  etag: string;
  uploadedAt: Date;
  size: number;
  sha256: string;
  mime: string;
  bytes: Buffer;
}

export interface FinalizeObjectInspection {
  versionId: string;
  etag: string;
  uploadedAt: Date;
  size: number;
  sha256: string | null;
  mime: string | null;
  rejectionCode?: string;
}

export interface OwnedObjectVersion {
  objectKey: string;
  versionId: string;
  lastModified: Date;
}

export class ObjectMissingError extends Error {
  constructor() {
    super("The requested object version is missing.");
    this.name = "ObjectMissingError";
  }
}

function clientFromConfig(config: ObjectStoreConfig): Client {
  const endpoint = new URL(config.endpoint);
  if (endpoint.pathname !== "/" || endpoint.search !== "") {
    throw new Error("MINIO_ENDPOINT must not contain a path or query.");
  }
  return new Client({
    endPoint: endpoint.hostname,
    port: endpoint.port === "" ? (endpoint.protocol === "https:" ? 443 : 80) : Number(endpoint.port),
    useSSL: endpoint.protocol === "https:",
    accessKey: config.accessKey,
    secretKey: config.secretKey
  });
}

function sniffMime(bytes: Buffer): string {
  if (bytes.subarray(0, 5).toString("ascii") === "%PDF-") {
    return "application/pdf";
  }
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    )
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  ) {
    return "application/zip";
  }
  return "application/octet-stream";
}

function isMissingError(error: unknown): boolean {
  const code: unknown =
    error !== null && typeof error === "object"
      ? Reflect.get(error, "code")
      : undefined;
  return code === "NoSuchKey" || code === "NoSuchVersion" || code === "NotFound";
}

export class MinioObjectStore {
  private readonly client: Client;

  constructor(private readonly config: ObjectStoreConfig) {
    this.client = clientFromConfig(config);
  }

  prepareUpload(objectKey: string, ttlSeconds = 300): Promise<string> {
    return this.client.presignedPutObject(
      this.config.bucket,
      objectKey,
      ttlSeconds
    );
  }

  prepareDownload(
    objectKey: string,
    versionId: string,
    ttlSeconds = 60
  ): Promise<string> {
    return this.client.presignedGetObject(
      this.config.bucket,
      objectKey,
      ttlSeconds,
      { versionId }
    );
  }

  async readVersion(
    objectKey: string,
    versionId?: string,
    maximumBytes = MAX_GENERAL_BYTES
  ): Promise<ObjectMetadata> {
    try {
      const stat = await this.client.statObject(
        this.config.bucket,
        objectKey,
        versionId === undefined ? undefined : { versionId }
      );
      const resolvedVersion =
        versionId ?? String(stat.versionId ?? "");
      if (resolvedVersion.length === 0) {
        throw new ObjectMissingError();
      }
      if (stat.size > maximumBytes) {
        throw new Error("OBJECT_TOO_LARGE");
      }
      const stream = await this.client.getObject(
        this.config.bucket,
        objectKey,
        { versionId: resolvedVersion }
      );
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream as AsyncIterable<unknown>) {
        if (!(chunk instanceof Uint8Array)) {
          throw new Error("OBJECT_STREAM_CHUNK_INVALID");
        }
        const buffer = Buffer.from(chunk);
        size += buffer.length;
        if (size > maximumBytes) {
          stream.destroy();
          throw new Error("OBJECT_TOO_LARGE");
        }
        chunks.push(buffer);
      }
      const bytes = Buffer.concat(chunks);
      return {
        versionId: resolvedVersion,
        etag: String(stat.etag ?? ""),
        uploadedAt: stat.lastModified,
        size,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        mime: sniffMime(bytes),
        bytes
      };
    } catch (error) {
      if (error instanceof ObjectMissingError || isMissingError(error)) {
        throw new ObjectMissingError();
      }
      throw error;
    }
  }

  async inspectForFinalize(
    objectKey: string,
    expectedMime: string
  ): Promise<FinalizeObjectInspection> {
    try {
      const stat = await this.client.statObject(this.config.bucket, objectKey);
      const versionId = String(stat.versionId ?? "");
      const etag = String(stat.etag ?? "");
      if (versionId.length === 0 || etag.length === 0) {
        throw new ObjectMissingError();
      }
      const maximum =
        expectedMime ===
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          ? MAX_EXCEL_BYTES
          : MAX_GENERAL_BYTES;
      if (stat.size > maximum) {
        return {
          versionId,
          etag,
          uploadedAt: stat.lastModified,
          size: stat.size,
          sha256: null,
          mime: null,
          rejectionCode: "FILE_TOO_LARGE"
        };
      }
      const object = await this.readVersion(objectKey, versionId, maximum);
      if (
        expectedMime ===
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      ) {
        try {
          await inspectXlsxStructure(object.bytes);
          return {
            versionId,
            etag,
            uploadedAt: stat.lastModified,
            size: object.size,
            sha256: object.sha256,
            mime:
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          };
        } catch (error) {
          if (!(error instanceof WorkbookValidationError)) {
            throw error;
          }
          return {
            versionId,
            etag,
            uploadedAt: stat.lastModified,
            size: object.size,
            sha256: object.sha256,
            mime: "application/octet-stream",
            rejectionCode: error.code
          };
        }
      }
      return {
        versionId,
        etag,
        uploadedAt: stat.lastModified,
        size: object.size,
        sha256: object.sha256,
        mime: object.mime
      };
    } catch (error) {
      if (isMissingError(error)) {
        throw new ObjectMissingError();
      }
      throw error;
    }
  }

  versionExists(objectKey: string, versionId: string): Promise<boolean> {
    return this.client
      .statObject(this.config.bucket, objectKey, { versionId })
      .then(() => true)
      .catch((error: unknown) => {
        if (isMissingError(error)) {
          return false;
        }
        throw error;
      });
  }

  async listObjectVersions(
    objectKey: string
  ): Promise<OwnedObjectVersion[]> {
    const stream = this.client.listObjects(
      this.config.bucket,
      objectKey,
      true,
      { IncludeVersion: true }
    );
    const versions: OwnedObjectVersion[] = [];
    for await (const item of stream as AsyncIterable<{
      name?: string;
      versionId?: string;
      lastModified?: Date;
      isDeleteMarker?: boolean;
    }>) {
      if (
        item.name !== objectKey ||
        item.versionId === undefined ||
        item.lastModified === undefined ||
        item.isDeleteMarker === true
      ) {
        continue;
      }
      versions.push({
        objectKey: item.name,
        versionId: item.versionId,
        lastModified: item.lastModified
      });
    }
    return versions;
  }
}
