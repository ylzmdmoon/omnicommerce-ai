import { describe, expect, it } from "vitest";

import { assertNoTrackedEvidence, assertP6ChangedPathPolicy, verifyProtectedFiles } from "./verify-protected-files.js";

describe("CW-005A protected accepted-file static gate", () => {
  it("rejects changes to accepted ignore files and local-only Git metadata", () => {
    for (const path of [".gitignore", ".dockerignore", ".git/info/exclude"]) {
      expect(() => assertP6ChangedPathPolicy([path])).toThrow("exact P6 allowlist");
    }
  });

  it("rejects force-added/indexed evidence independently of local ignore rules", () => {
    for (const path of [
      "out", "out/", "out/history/artifact.tar.gz", "out/history/file with spaces\nand newline",
      "r2b-i3-intake-evidence.tar.gz", "r2b-i3-intake-evidence.tar.gz/member",
      "i3-handoff.sha256", "i3-handoff.sha256/member"
    ]) {
      expect(() => assertNoTrackedEvidence(["apps/api/Dockerfile", path])).toThrow("must not enter the source index");
    }
    expect(() => assertNoTrackedEvidence(["docs/staging/CW-005A-owner-evidence.md", "scripts/staging/package.json"])).not.toThrow();
    expect(() => assertNoTrackedEvidence(["output/source.ts", "docs/staging/out/guide.md"])).not.toThrow();
    expect(() => assertP6ChangedPathPolicy(["i3_owner_collect.py"])).toThrow("exact P6 allowlist");
  });

  it("reports only the Dockerfile packaging and exact Node 22 Transport compatibility exceptions", () => {
    expect(verifyProtectedFiles()).toMatchObject({
      protectedPathChanges: 0,
      productionPackagingExceptionFiles: 1,
      productionTransportCompatibilityExceptionFiles: 1,
      productionTransportCompatibilityTestFiles: 2,
      existingProductionBusinessFilesChanged: 0,
      acceptedRuntimeSourceFilesChanged: 1,
      unapprovedAcceptedRuntimeSourceFilesChanged: 0,
      historicalMigrationChanges: 0,
      migrationDirectories: 40,
      migrationSqlFiles: 40,
      migration41: 0,
      prismaSchemaChanged: false
    });
  });

  it("allows the Dockerfile and packaging-only helper", () => {
    expect(assertP6ChangedPathPolicy(["apps/api/Dockerfile", "scripts/runtime/prepare-api-runtime-workspaces.mjs"])).toMatchObject({
      productionPackagingExceptionFiles: 1,
      existingProductionBusinessFilesChanged: 0,
      acceptedRuntimeSourceFilesChanged: 0,
      unapprovedAcceptedRuntimeSourceFilesChanged: 0
    });
  });

  it("allows only the exact Transport source and two exact compatibility tests", () => {
    expect(assertP6ChangedPathPolicy([
      "apps/api/src/commerce-execution-runtime/https-transport.ts",
      "apps/api/src/commerce-execution-runtime/https-transport.test.ts",
      "apps/api/src/commerce-execution-runtime/network-static-gate.test.ts"
    ])).toMatchObject({
      productionTransportCompatibilityExceptionFiles: 1,
      productionTransportCompatibilityTestFiles: 2,
      acceptedRuntimeSourceFilesChanged: 1,
      unapprovedAcceptedRuntimeSourceFilesChanged: 0,
      existingProductionBusinessFilesChanged: 0
    });
  });

  it("rejects a second Accepted Runtime source or any other Production business source", () => {
    expect(() => assertP6ChangedPathPolicy(["apps/api/src/commerce-execution-runtime/response-parser.ts"])).toThrow("unapproved Accepted Runtime");
    expect(() => assertP6ChangedPathPolicy(["apps/api/src/commerce-execution-runtime/another-transport.test.ts"])).toThrow("Production business source");
    expect(() => assertP6ChangedPathPolicy(["apps/api/src/main.ts"])).toThrow("Production business source");
    expect(() => assertP6ChangedPathPolicy(["packages/database/src/index.ts"])).toThrow("Production business source");
  });

  it("rejects Prisma Schema and Migration changes", () => {
    expect(() => assertP6ChangedPathPolicy(["prisma/schema.prisma"])).toThrow("Prisma Schema");
    expect(() => assertP6ChangedPathPolicy(["prisma/migrations/20260813000100_forbidden/migration.sql"])).toThrow("Migration");
  });
});
