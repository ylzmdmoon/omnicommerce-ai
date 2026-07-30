import { createHash, randomUUID } from "node:crypto";

import { Client } from "minio";
import { afterAll, describe, expect, it } from "vitest";

import { MinioObjectStore } from "./minio-object-store.js";

const endpoint = process.env.MINIO_ENDPOINT ?? "http://localhost:9000";
const bucket = process.env.MINIO_BUCKET ?? "omnicommerce";
const appAccessKey =
  process.env.MINIO_APP_ACCESS_KEY ?? "omnicommerce-app";
const appSecretKey =
  process.env.MINIO_APP_SECRET_KEY ?? "local-app-development-only";
const rootAccessKey = process.env.MINIO_ROOT_USER ?? "omnicommerce";
const rootSecretKey =
  process.env.MINIO_ROOT_PASSWORD ?? "local-development-only";
const objectKey = `objects/${randomUUID()}`;
const tenantBObjectKey = `objects/${randomUUID()}`;
const trackedVersions: Array<{ objectKey: string; versionId: string }> = [];

function client(accessKey: string, secretKey: string): Client {
  const url = new URL(endpoint);
  return new Client({
    endPoint: url.hostname,
    port: Number(url.port || (url.protocol === "https:" ? 443 : 80)),
    useSSL: url.protocol === "https:",
    accessKey,
    secretKey
  });
}

const root = client(rootAccessKey, rootSecretKey);
const application = client(appAccessKey, appSecretKey);
const store = new MinioObjectStore({
  endpoint,
  bucket,
  accessKey: appAccessKey,
  secretKey: appSecretKey
});

afterAll(async () => {
  for (const tracked of trackedVersions) {
    await root.removeObject(bucket, tracked.objectKey, {
      versionId: tracked.versionId
    });
  }
});

describe("CW-004C private versioned MinIO", () => {
  it("is private, versioned, and grants the application no delete capability", async () => {
    expect(appAccessKey).not.toBe(rootAccessKey);
    await expect(root.getBucketVersioning(bucket)).resolves.toMatchObject({
      Status: "Enabled"
    });
    const anonymous = await fetch(`${endpoint}/${bucket}/${objectKey}`);
    expect([401, 403, 404]).toContain(anonymous.status);

    const first = Buffer.from("%PDF-synthetic-version-one", "utf8");
    const uploadUrl = await store.prepareUpload(objectKey, 300);
    const uploaded = await fetch(uploadUrl, {
      method: "PUT",
      body: first
    });
    expect(uploaded.ok).toBe(true);
    const tamperedUrl = new URL(uploadUrl);
    tamperedUrl.pathname = tamperedUrl.pathname.replace(
      objectKey,
      tenantBObjectKey
    );
    const tamperedUpload = await fetch(tamperedUrl, {
      method: "PUT",
      body: Buffer.from("%PDF-cross-tenant-tamper", "utf8")
    });
    expect(tamperedUpload.status).toBe(403);
    const firstStat = await application.statObject(bucket, objectKey);
    trackedVersions.push({
      objectKey,
      versionId: String(firstStat.versionId)
    });
    const second = Buffer.from("%PDF-synthetic-version-two", "utf8");
    const repeatedUpload = await fetch(uploadUrl, {
      method: "PUT",
      body: second
    });
    expect(repeatedUpload.ok).toBe(true);
    const secondStat = await application.statObject(bucket, objectKey);
    trackedVersions.push({
      objectKey,
      versionId: String(secondStat.versionId)
    });
    expect(secondStat.versionId).not.toBe(firstStat.versionId);

    const bound = await store.readVersion(
      objectKey,
      String(firstStat.versionId)
    );
    expect(bound.sha256).toBe(
      createHash("sha256").update(first).digest("hex")
    );
    expect(bound.bytes).toEqual(first);
    const downloadUrl = await store.prepareDownload(
      objectKey,
      String(firstStat.versionId),
      60
    );
    expect(await (await fetch(downloadUrl)).text()).toBe(first.toString());

    await expect(
      application.removeObject(bucket, objectKey)
    ).rejects.toMatchObject({ code: "AccessDenied" });

    const tenantB = await application.putObject(
      bucket,
      tenantBObjectKey,
      Buffer.from("%PDF-synthetic-tenant-b", "utf8")
    );
    trackedVersions.push({
      objectKey: tenantBObjectKey,
      versionId: String(tenantB.versionId)
    });
    const ownedExactKeyVersions = await store.listObjectVersions(objectKey);
    expect(ownedExactKeyVersions.map(({ objectKey: key }) => key)).toEqual([
      objectKey,
      objectKey
    ]);
    expect(ownedExactKeyVersions.map(({ versionId }) => versionId)).toEqual(
      expect.arrayContaining([
        String(firstStat.versionId),
        String(secondStat.versionId)
      ])
    );
    expect(ownedExactKeyVersions).not.toContainEqual(
      expect.objectContaining({ versionId: String(tenantB.versionId) })
    );

    await root.removeObject(bucket, objectKey, {
      versionId: String(firstStat.versionId)
    });
    trackedVersions.splice(
      trackedVersions.findIndex(
        (tracked) => tracked.versionId === String(firstStat.versionId)
      ),
      1
    );
    await expect(
      store.versionExists(objectKey, String(firstStat.versionId))
    ).resolves.toBe(false);
    await expect(
      store.versionExists(objectKey, String(secondStat.versionId))
    ).resolves.toBe(true);
  });
});
