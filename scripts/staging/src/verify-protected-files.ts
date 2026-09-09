import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

export const CW005A_ACCEPTED_BASE = "cw-004f-final-human-reviewed-accepted-20260812";
export const CW005A_GREEN_SOURCE_SHA = "74e138812d95139c0690a20f37e2edd4c6931472";
export const CW005A_GHCR_TEST_RELEASE_WORKFLOW = ".github/workflows/cw005a-ghcr-test-release.yml";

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
const CI_INFRASTRUCTURE_EXCEPTION = ".github/workflows/ci.yml";
const DATABASE_INTEGRATION_BASELINE_EXCEPTION = "packages/database/test/commerce-execution-profile.integration.test.ts";
const GHCR_TEST_RELEASE_WORKFLOW_SHA256 = "ff75a7f9e299b55a86049afe3b864ca1e987fdc44f0fef4b410588ed00545307";
const GHCR_RELEASE_INFRASTRUCTURE_PATHS = [
  CW005A_GHCR_TEST_RELEASE_WORKFLOW,
  "docs/acceptance/CW-005A-acceptance.md",
  "scripts/staging/src/verify-protected-files.test.ts",
  "scripts/staging/src/verify-protected-files.ts"
] as const;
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
  CI_INFRASTRUCTURE_EXCEPTION,
  CW005A_GHCR_TEST_RELEASE_WORKFLOW,
  DATABASE_INTEGRATION_BASELINE_EXCEPTION,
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

export function resolveAcceptedBaseCommit(root: string, readGit = git): string {
  try {
    const commit = readGit(root, ["rev-parse", "--verify", `${CW005A_ACCEPTED_BASE}^{commit}`]).trim();
    readGit(root, ["merge-base", "--is-ancestor", commit, "HEAD"]);
    return commit;
  } catch {
    throw new Error("CW005A accepted base must exist and be an ancestor of HEAD.");
  }
}

export function resolveGreenSourceCommit(root: string, readGit = git): string {
  try {
    const commit = readGit(root, ["rev-parse", "--verify", `${CW005A_GREEN_SOURCE_SHA}^{commit}`]).trim();
    if (commit !== CW005A_GREEN_SOURCE_SHA) throw new Error("Green source identity mismatch");
    readGit(root, ["merge-base", "--is-ancestor", commit, "HEAD"]);
    return commit;
  } catch {
    throw new Error("CW005A green source SHA must exist exactly and be an ancestor of HEAD.");
  }
}

export function collectCandidateChangedPaths(root: string, acceptedCommit: string, readGit = git): string[] {
  const commands = [
    ["diff", "--name-only", "-z", "--no-renames", acceptedCommit, "HEAD", "--"],
    ["diff", "--cached", "--name-only", "-z", "--no-renames", "HEAD", "--"],
    ["diff", "--name-only", "-z", "--no-renames", "--"],
    ["ls-files", "--others", "--exclude-standard", "-z"]
  ];
  return [...new Set(commands.flatMap((command) => readGit(root, command).split("\0").filter(Boolean)))].sort();
}

export function assertGhcrReleaseInfrastructureDelta(paths: readonly string[]): void {
  const actual = [...paths].sort();
  if (actual.length !== GHCR_RELEASE_INFRASTRUCTURE_PATHS.length ||
      actual.some((path, index) => path !== GHCR_RELEASE_INFRASTRUCTURE_PATHS[index])) {
    throw new Error(`CW005A GHCR release delta must contain exactly four approved infrastructure files:\n${actual.join("\n")}`);
  }
}

export function assertGhcrTestReleaseWorkflow(indexContent: string | undefined, workingContent: string): void {
  for (const [state, content] of [["index", indexContent], ["working tree", workingContent]] as const) {
    if (content === undefined) continue;
    if (content.split("          create-storage-record: false\n").length !== 3) {
      throw new Error(`CW005A GHCR test release workflow requires exactly two disabled Artifact Metadata Storage Records in ${state}.`);
    }
    const digest = createHash("sha256").update(content).digest("hex");
    if (digest !== GHCR_TEST_RELEASE_WORKFLOW_SHA256) {
      throw new Error(`CW005A GHCR test release workflow differs from the exact canonical content in ${state}.`);
    }
  }
}

function readIndexFileIfPresent(root: string, path: string): string | undefined {
  const indexedPaths = git(root, ["ls-files", "--cached", "-z", "--", path]).split("\0").filter(Boolean);
  if (indexedPaths.length === 0) return undefined;
  if (indexedPaths.length !== 1 || indexedPaths[0] !== path) {
    throw new Error(`CW005A exact index lookup failed for ${path}.`);
  }
  return git(root, ["show", `:${path}`]);
}

export function assertCiInfrastructureException(acceptedContent: string, indexContent: string, workingContent: string): void {
  const checkout = "      - uses: actions/checkout@v4\n";
  const integration = "      - run: pnpm test:integration\n";
  const first = acceptedContent.indexOf(checkout);
  const second = acceptedContent.indexOf(checkout, first + checkout.length);
  const nodeJob = acceptedContent.indexOf("\n  node:\n");
  const pythonJob = acceptedContent.indexOf("\n  python:\n");
  const integrationStep = acceptedContent.indexOf(integration);
  if (acceptedContent.split(checkout).length !== 3 || nodeJob < 0 ||
      !(nodeJob < first && first < pythonJob && pythonJob < second) ||
      !acceptedContent.slice(first + checkout.length).startsWith("      - uses: pnpm/action-setup@v4\n") ||
      acceptedContent.split(integration).length !== 2 || !(first < integrationStep && integrationStep < pythonJob) ||
      !acceptedContent.slice(0, integrationStep).endsWith("      - run: pnpm db:rls:check\n") ||
      !acceptedContent.slice(integrationStep + integration.length).startsWith("      - run: pnpm build\n")) {
    throw new Error("CW005A accepted CI layout does not match the exact infrastructure exception.");
  }
  const minioFixture = [
    "      - name: Start MinIO integration fixture",
    "        run: |",
    "          docker compose --env-file .env.example -f infra/compose/docker-compose.yml up -d --wait minio",
    "          docker compose --env-file .env.example -f infra/compose/docker-compose.yml run --rm minio-init",
    "",
    integration.trimEnd(),
    "",
    "      - name: Stop MinIO integration fixture",
    "        if: always()",
    "        run: docker compose --env-file .env.example -f infra/compose/docker-compose.yml down --volumes --remove-orphans",
    ""
  ].join("\n");
  const expected = acceptedContent
    .replace(checkout, `${checkout}        with:\n          fetch-depth: 0\n`)
    .replace(integration, minioFixture);
  for (const [state, content] of [["index", indexContent], ["working tree", workingContent]]) {
    if (content !== expected) {
      throw new Error(`CW005A CI permits only the exact Node checkout and MinIO fixture additions to the accepted baseline; ${state} differs.`);
    }
  }
}

export function assertDatabaseIntegrationBaselineException(acceptedContent: string, indexContent: string, workingContent: string): void {
  const staleAssertion = "    expect(migrations).toHaveLength(35);\n";
  if (acceptedContent.split(staleAssertion).length !== 2) {
    throw new Error("CW005A accepted database integration baseline must contain the exact stale migration-count assertion once.");
  }
  const expected = acceptedContent.replace(staleAssertion, "");
  let deletionObserved = false;
  for (const [state, content] of [["index", indexContent], ["working tree", workingContent]]) {
    if (content === expected) {
      deletionObserved = true;
    } else if (content !== acceptedContent) {
      throw new Error(`CW005A database integration baseline exception permits only removal of the exact stale migration-count assertion; ${state} differs.`);
    }
  }
  if (!deletionObserved) {
    throw new Error("CW005A database integration baseline exception requires removal of the exact stale migration-count assertion.");
  }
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
  const acceptedCommit = resolveAcceptedBaseCommit(root);
  assertNoTrackedEvidence(git(root, ["ls-files", "--cached", "-z"]).split("\0").filter(Boolean));
  const protectedChanges = [
    git(root, ["diff", "--name-only", "-z", "--no-renames", acceptedCommit, "--", ...PROTECTED_PATHS]),
    git(root, ["diff", "--cached", "--name-only", "-z", "--no-renames", acceptedCommit, "--", ...PROTECTED_PATHS])
  ].join("");
  const unapprovedProtectedChanges = protectedChanges.split("\0").filter(Boolean).filter((path) => !PRODUCTION_TRANSPORT_COMPATIBILITY_PROTECTED_PATHS.has(path));
  if (unapprovedProtectedChanges.length > 0) throw new Error(`Accepted protected files changed outside the exact P6 exception:\n${unapprovedProtectedChanges.join("\n")}`);
  const changedPaths = collectCandidateChangedPaths(root, acceptedCommit);
  const policy = assertP6ChangedPathPolicy(changedPaths);
  if (changedPaths.includes(CI_INFRASTRUCTURE_EXCEPTION)) {
    assertCiInfrastructureException(
      git(root, ["show", `${acceptedCommit}:${CI_INFRASTRUCTURE_EXCEPTION}`]),
      git(root, ["show", `:${CI_INFRASTRUCTURE_EXCEPTION}`]),
      readFileSync(resolve(root, CI_INFRASTRUCTURE_EXCEPTION), "utf8")
    );
  }
  if (changedPaths.includes(DATABASE_INTEGRATION_BASELINE_EXCEPTION)) {
    assertDatabaseIntegrationBaselineException(
      git(root, ["show", `${acceptedCommit}:${DATABASE_INTEGRATION_BASELINE_EXCEPTION}`]),
      git(root, ["show", `:${DATABASE_INTEGRATION_BASELINE_EXCEPTION}`]),
      readFileSync(resolve(root, DATABASE_INTEGRATION_BASELINE_EXCEPTION), "utf8")
    );
  }
  if (changedPaths.includes(CW005A_GHCR_TEST_RELEASE_WORKFLOW)) {
    const greenSourceCommit = resolveGreenSourceCommit(root);
    assertGhcrReleaseInfrastructureDelta(collectCandidateChangedPaths(root, greenSourceCommit));
    assertGhcrTestReleaseWorkflow(
      readIndexFileIfPresent(root, CW005A_GHCR_TEST_RELEASE_WORKFLOW),
      readFileSync(resolve(root, CW005A_GHCR_TEST_RELEASE_WORKFLOW), "utf8")
    );
  }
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
