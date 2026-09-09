import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";

export const CW005A_ACCEPTED_BASE = "cw-004f-final-human-reviewed-accepted-20260812";

const PROTECTED_PATHS = [
  "apps/api/src",
  ":(glob)packages/*/src/**",
  "prisma/schema.prisma",
  "prisma/migrations"
] as const;

const ACCEPTED_RUNTIME_SOURCE_PREFIXES = [
  "apps/api/src/commerce-execution-runtime/",
  "apps/api/src/commerce-execution-reconciliation/",
  "apps/api/src/commerce-execution-retry-authorization/",
  "apps/api/src/commerce-execution-ticket-lineage/"
] as const;

const ACCEPTED_RUNTIME_SOURCE_FILES = new Set([
  "packages/database/src/commerce-execution-runtime.ts",
  "packages/database/src/commerce-execution-reconciliation.ts",
  "packages/database/src/commerce-execution-retry-authorization.ts",
  "packages/database/src/commerce-execution-ticket-lineage.ts"
]);

const PRODUCTION_PACKAGING_EXCEPTION = "apps/api/Dockerfile";
const PRODUCTION_TRANSPORT_COMPATIBILITY_EXCEPTION = "apps/api/src/commerce-execution-runtime/https-transport.ts";
const PRODUCTION_TRANSPORT_COMPATIBILITY_TESTS = new Set([
  "apps/api/src/commerce-execution-runtime/https-transport.test.ts",
  "apps/api/src/commerce-execution-runtime/network-static-gate.test.ts"
]);
const PRODUCTION_TRANSPORT_COMPATIBILITY_PROTECTED_PATHS = new Set([
  PRODUCTION_TRANSPORT_COMPATIBILITY_EXCEPTION,
  ...PRODUCTION_TRANSPORT_COMPATIBILITY_TESTS
]);

const ALLOWED_CHANGED_PATHS = [
  "apps/staging-partner-mock/",
  "scripts/staging/",
  "infra/staging/",
  "docs/staging/",
  "docs/acceptance/CW-005A-acceptance.md",
  "apps/api/Dockerfile",
  PRODUCTION_TRANSPORT_COMPATIBILITY_EXCEPTION,
  ...PRODUCTION_TRANSPORT_COMPATIBILITY_TESTS,
  "package.json",
  "pnpm-workspace.yaml",
  "pnpm-lock.yaml",
  "scripts/runtime/"
] as const;

export function assertNoTrackedEvidence(paths: readonly string[]): void {
  const evidenceRoots = ["out", "r2b-i3-intake-evidence.tar.gz", "i3-handoff.sha256"];
  // Reject each reserved root and its descendants, including directory/gitlink replacements.
  const evidence = paths.filter((path) => evidenceRoots.some((root) => path === root || path.startsWith(`${root}/`)));
  if (evidence.length > 0) throw new Error(`CW005A evidence must not enter the source index:\n${evidence.join("\n")}`);
}

function git(root: string, arguments_: string[]): string {
  return execFileSync("git", arguments_, { cwd: root, encoding: "utf8" });
}

function isAllowed(path: string): boolean {
  return ALLOWED_CHANGED_PATHS.some((allowed) => allowed.endsWith("/") ? path.startsWith(allowed) : path === allowed);
}

function isProductionBusinessSource(path: string): boolean {
  if (PRODUCTION_TRANSPORT_COMPATIBILITY_PROTECTED_PATHS.has(path)) return false;
  return path.startsWith("apps/api/src/") || /^packages\/[^/]+\/src\//u.test(path);
}

function isAcceptedRuntimeSource(path: string): boolean {
  if (path.endsWith(".test.ts")) return false;
  return ACCEPTED_RUNTIME_SOURCE_FILES.has(path) || ACCEPTED_RUNTIME_SOURCE_PREFIXES.some((prefix) => path.startsWith(prefix));
}

export interface P6ChangedPathPolicyResult {
  productionPackagingExceptionFiles: number;
  productionTransportCompatibilityExceptionFiles: number;
  productionTransportCompatibilityTestFiles: number;
  existingProductionBusinessFilesChanged: number;
  acceptedRuntimeSourceFilesChanged: number;
  unapprovedAcceptedRuntimeSourceFilesChanged: number;
  prismaSchemaChanges: number;
  migrationChanges: number;
}

export function assertP6ChangedPathPolicy(changedPaths: readonly string[]): P6ChangedPathPolicyResult {
  const result = {
    productionPackagingExceptionFiles: changedPaths.filter((path) => path === PRODUCTION_PACKAGING_EXCEPTION).length,
    productionTransportCompatibilityExceptionFiles: changedPaths.filter((path) => path === PRODUCTION_TRANSPORT_COMPATIBILITY_EXCEPTION).length,
    productionTransportCompatibilityTestFiles: changedPaths.filter((path) => PRODUCTION_TRANSPORT_COMPATIBILITY_TESTS.has(path)).length,
    existingProductionBusinessFilesChanged: changedPaths.filter(isProductionBusinessSource).length,
    acceptedRuntimeSourceFilesChanged: changedPaths.filter(isAcceptedRuntimeSource).length,
    unapprovedAcceptedRuntimeSourceFilesChanged: changedPaths.filter((path) => isAcceptedRuntimeSource(path) && path !== PRODUCTION_TRANSPORT_COMPATIBILITY_EXCEPTION).length,
    prismaSchemaChanges: changedPaths.filter((path) => path === "prisma/schema.prisma").length,
    migrationChanges: changedPaths.filter((path) => path.startsWith("prisma/migrations/")).length
  };
  if (result.unapprovedAcceptedRuntimeSourceFilesChanged > 0) throw new Error("CW-005A-P6 forbids unapproved Accepted Runtime source changes.");
  if (result.existingProductionBusinessFilesChanged > 0) throw new Error("CW-005A-P6 forbids Production business source changes outside the exact Transport compatibility exception.");
  if (result.prismaSchemaChanges > 0 || result.migrationChanges > 0) throw new Error("CW-005A-P6 forbids Prisma Schema and Migration changes.");
  const disallowed = changedPaths.filter((path) => !isAllowed(path));
  if (disallowed.length > 0) throw new Error(`CW005A changed files outside its exact P6 allowlist:\n${disallowed.join("\n")}`);
  return result;
}

export interface ProtectedFileGateResult {
  acceptedBase: string;
  protectedPathChanges: 0;
  productionPackagingExceptionFiles: 1;
  productionTransportCompatibilityExceptionFiles: 1;
  productionTransportCompatibilityTestFiles: 2;
  existingProductionBusinessFilesChanged: 0;
  acceptedRuntimeSourceFilesChanged: 1;
  unapprovedAcceptedRuntimeSourceFilesChanged: 0;
  historicalMigrationChanges: 0;
  migrationDirectories: 40;
  migrationSqlFiles: 40;
  migration41: 0;
  prismaSchemaChanged: false;
}

export function verifyProtectedFiles(root = resolve(import.meta.dirname, "../../..")): ProtectedFileGateResult {
  git(root, ["rev-parse", "--verify", `${CW005A_ACCEPTED_BASE}^{commit}`]);
  assertNoTrackedEvidence(git(root, ["ls-files", "--cached", "-z"]).split("\0").filter(Boolean));
  const protectedChanges = [
    git(root, ["diff", "--name-only", CW005A_ACCEPTED_BASE, "--", ...PROTECTED_PATHS]),
    git(root, ["diff", "--cached", "--name-only", CW005A_ACCEPTED_BASE, "--", ...PROTECTED_PATHS])
  ].join("\n");
  const unapprovedProtectedChanges = protectedChanges.split("\n").filter(Boolean).filter((path) => !PRODUCTION_TRANSPORT_COMPATIBILITY_PROTECTED_PATHS.has(path));
  if (unapprovedProtectedChanges.length > 0) throw new Error(`Accepted protected files changed outside the exact P6 exception:\n${unapprovedProtectedChanges.join("\n")}`);
  const status = git(root, ["status", "--porcelain", "--untracked-files=all"]);
  const changedPaths = status.split("\n").filter(Boolean).map((line) => line.slice(3));
  const policy = assertP6ChangedPathPolicy(changedPaths);
  if (policy.productionPackagingExceptionFiles !== 1) throw new Error("CW-005A-P1 requires exactly one Production packaging exception file: apps/api/Dockerfile.");
  if (policy.productionTransportCompatibilityExceptionFiles !== 1) throw new Error("CW-005A-P6 requires exactly one Production Transport compatibility exception file.");
  if (policy.productionTransportCompatibilityTestFiles !== 2) throw new Error("CW-005A-P6 requires exactly two explicit Production Transport compatibility test files.");
  if (policy.acceptedRuntimeSourceFilesChanged !== 1 || policy.unapprovedAcceptedRuntimeSourceFilesChanged !== 0) throw new Error("CW-005A-P6 permits only the exact Human-Reviewed Transport source exception.");
  const migrationRoot = resolve(root, "prisma/migrations");
  const migrations = readdirSync(migrationRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  const migrationSqlFiles = migrations.filter((entry) => {
    try { return readdirSync(resolve(migrationRoot, entry.name)).includes("migration.sql"); } catch { return false; }
  });
  if (migrations.length !== 40 || migrationSqlFiles.length !== 40) throw new Error("CW005A requires exactly 40 accepted Migration directories and migration.sql files.");
  return {
    acceptedBase: CW005A_ACCEPTED_BASE,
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
  };
}

if (process.argv[1]?.endsWith("verify-protected-files.ts") === true) {
  try {
    process.stdout.write(`${JSON.stringify(verifyProtectedFiles())}\n`);
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : "Unknown static gate failure" })}\n`);
    process.exitCode = 1;
  }
}
