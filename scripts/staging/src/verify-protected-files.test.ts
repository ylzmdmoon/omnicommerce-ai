import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { assertCiInfrastructureException, assertDatabaseIntegrationBaselineException, assertGhcrReleaseInfrastructureDelta, assertGhcrTestReleaseWorkflow, assertNoTrackedEvidence, assertP6ChangedPathPolicy, collectCandidateChangedPaths, CW005A_ACCEPTED_BASE, CW005A_GHCR_TEST_RELEASE_WORKFLOW, CW005A_GREEN_SOURCE_SHA, resolveAcceptedBaseCommit, resolveGreenSourceCommit, verifyProtectedFiles } from "./verify-protected-files.js";

const repositoryRoot = resolve(import.meta.dirname, "../../..");

const productionExceptions = [
  "apps/api/Dockerfile",
  "apps/api/src/commerce-execution-runtime/https-transport.ts",
  "apps/api/src/commerce-execution-runtime/https-transport.test.ts",
  "apps/api/src/commerce-execution-runtime/network-static-gate.test.ts"
];

const ghcrReleaseInfrastructurePaths = [
  CW005A_GHCR_TEST_RELEASE_WORKFLOW,
  "docs/acceptance/CW-005A-acceptance.md",
  "scripts/staging/src/verify-protected-files.test.ts",
  "scripts/staging/src/verify-protected-files.ts"
];

function ghcrReleaseWorkflowFixture(): string {
  return readFileSync(resolve(repositoryRoot, CW005A_GHCR_TEST_RELEASE_WORKFLOW), "utf8");
}

function ciFixture(): { accepted: string; expected: string } {
  const accepted = execFileSync("git", ["show", `${CW005A_ACCEPTED_BASE}:.github/workflows/ci.yml`], { cwd: repositoryRoot, encoding: "utf8" });
  const expected = accepted
    .replace("      - uses: actions/checkout@v4\n", "      - uses: actions/checkout@v4\n        with:\n          fetch-depth: 0\n")
    .replace("      - run: pnpm test:integration\n", `      - name: Start MinIO integration fixture
        run: |
          docker compose --env-file .env.example -f infra/compose/docker-compose.yml up -d --wait minio
          docker compose --env-file .env.example -f infra/compose/docker-compose.yml run --rm minio-init

      - run: pnpm test:integration

      - name: Stop MinIO integration fixture
        if: always()
        run: docker compose --env-file .env.example -f infra/compose/docker-compose.yml down --volumes --remove-orphans
`);
  return { accepted, expected };
}

function databaseIntegrationFixture(): { accepted: string; expected: string } {
  const path = "packages/database/test/commerce-execution-profile.integration.test.ts";
  const accepted = execFileSync("git", ["show", `${CW005A_ACCEPTED_BASE}:${path}`], { cwd: repositoryRoot, encoding: "utf8" });
  const expected = accepted.replace("    expect(migrations).toHaveLength(35);\n", "");
  return { accepted, expected };
}

function collectFixture(layers: string[][]): string[] {
  const commands = [
    ["diff", "--name-only", "-z", "--no-renames", "accepted-commit", "HEAD", "--"],
    ["diff", "--cached", "--name-only", "-z", "--no-renames", "HEAD", "--"],
    ["diff", "--name-only", "-z", "--no-renames", "--"],
    ["ls-files", "--others", "--exclude-standard", "-z"]
  ];
  const readGit = vi.fn((_root: string, args: string[]) => {
    const index = commands.findIndex((command) => JSON.stringify(command) === JSON.stringify(args));
    if (index < 0) throw new Error(`Unexpected Git command: ${args.join(" ")}`);
    return layers[index]!.map((path) => `${path}\0`).join("");
  });
  const paths = collectCandidateChangedPaths("fixture", "accepted-commit", readGit);
  expect(readGit).toHaveBeenCalledTimes(4);
  return paths;
}

describe("CW-005A protected accepted-file static gate", () => {
  it("accepts committed CI infrastructure and P1/P6 exceptions with a clean index and working tree", () => {
    const { accepted, expected } = ciFixture();
    const paths = collectFixture([[...productionExceptions, ".github/workflows/ci.yml"], [], [], []]);
    expect(() => assertCiInfrastructureException(accepted, expected, expected)).not.toThrow();
    expect(assertP6ChangedPathPolicy(paths)).toMatchObject({
      productionPackagingExceptionFiles: 1,
      productionTransportCompatibilityExceptionFiles: 1,
      productionTransportCompatibilityTestFiles: 2
    });
  });

  it("includes staged, unstaged and untracked paths and deduplicates across all layers", () => {
    const paths = collectFixture([
      productionExceptions,
      [productionExceptions[0]!, "scripts/staging/staged.ts"],
      [productionExceptions[0]!, "scripts/staging/unstaged.ts"],
      ["unexpected file\nwith newline.txt"]
    ]);
    expect(paths).toEqual([...productionExceptions, "scripts/staging/staged.ts", "scripts/staging/unstaged.ts", "unexpected file\nwith newline.txt"].sort());
    expect(() => assertP6ChangedPathPolicy(paths)).toThrow("exact P6 allowlist");
    expect(assertP6ChangedPathPolicy(paths.filter((path) => !path.startsWith("unexpected")))).toMatchObject({ productionPackagingExceptionFiles: 1 });
  });

  it("requires the dereferenced accepted commit to be an ancestor of HEAD", () => {
    const readGit = vi.fn((_root: string, args: string[]) => {
      if (args[0] === "rev-parse") return "accepted-commit\n";
      expect(args).toEqual(["merge-base", "--is-ancestor", "accepted-commit", "HEAD"]);
      return "";
    });
    expect(resolveAcceptedBaseCommit("fixture", readGit)).toBe("accepted-commit");
    expect(readGit).toHaveBeenNthCalledWith(1, "fixture", ["rev-parse", "--verify", `${CW005A_ACCEPTED_BASE}^{commit}`]);
    for (const failure of ["rev-parse", "merge-base"]) {
      expect(() => resolveAcceptedBaseCommit("fixture", (_root, args) => {
        if (args[0] === failure) throw new Error("Missing tag or unrelated history");
        return "accepted-commit\n";
      })).toThrow("must exist and be an ancestor");
    }
  });

  it("requires the exact green source commit to be an ancestor of HEAD", () => {
    const readGit = vi.fn((_root: string, args: string[]) => {
      if (args[0] === "rev-parse") return `${CW005A_GREEN_SOURCE_SHA}\n`;
      expect(args).toEqual(["merge-base", "--is-ancestor", CW005A_GREEN_SOURCE_SHA, "HEAD"]);
      return "";
    });
    expect(resolveGreenSourceCommit("fixture", readGit)).toBe(CW005A_GREEN_SOURCE_SHA);
    expect(readGit).toHaveBeenNthCalledWith(1, "fixture", ["rev-parse", "--verify", `${CW005A_GREEN_SOURCE_SHA}^{commit}`]);
    expect(() => resolveGreenSourceCommit("fixture", (_root, args) => args[0] === "rev-parse" ? "different-commit\n" : "")).toThrow("must exist exactly and be an ancestor");
    expect(() => resolveGreenSourceCommit("fixture", (_root, args) => {
      if (args[0] === "merge-base") throw new Error("Unrelated history");
      return `${CW005A_GREEN_SOURCE_SHA}\n`;
    })).toThrow("must exist exactly and be an ancestor");
  });

  it.each([
    ["committed clean", [ghcrReleaseInfrastructurePaths, [], [], []], true],
    ["staged", [ghcrReleaseInfrastructurePaths.slice(1), [CW005A_GHCR_TEST_RELEASE_WORKFLOW], [], []], true],
    ["untracked", [[], [], ghcrReleaseInfrastructurePaths.slice(1), [CW005A_GHCR_TEST_RELEASE_WORKFLOW]], false]
  ] as const)("accepts the exact GHCR release workflow in the %s candidate state", (_state, layers, indexed) => {
    const workflow = ghcrReleaseWorkflowFixture();
    expect(workflow.split("          create-storage-record: false\n").length - 1).toBe(2);
    expect(collectFixture(layers.map((layer) => [...layer]))).toEqual([...ghcrReleaseInfrastructurePaths].sort());
    expect(() => assertGhcrReleaseInfrastructureDelta(collectFixture(layers.map((layer) => [...layer])))).not.toThrow();
    expect(() => assertGhcrTestReleaseWorkflow(indexed ? workflow : undefined, workflow)).not.toThrow();
    expect(() => assertP6ChangedPathPolicy([CW005A_GHCR_TEST_RELEASE_WORKFLOW])).not.toThrow();
  });

  it.each([
    ["missing API storage-record input", (workflow: string): string => workflow.replace("          subject-digest: ${{ steps.build-api.outputs.digest }}\n          push-to-registry: true\n          create-storage-record: false\n", "          subject-digest: ${{ steps.build-api.outputs.digest }}\n          push-to-registry: true\n")],
    ["missing Partner storage-record input", (workflow: string): string => workflow.replace("          subject-digest: ${{ steps.build-partner.outputs.digest }}\n          push-to-registry: true\n          create-storage-record: false\n", "          subject-digest: ${{ steps.build-partner.outputs.digest }}\n          push-to-registry: true\n")],
    ["enabled storage-record input", (workflow: string): string => workflow.replace("create-storage-record: false", "create-storage-record: true")],
    ["artifact-metadata write permission", (workflow: string): string => workflow.replace("  attestations: write\n", "  attestations: write\n  artifact-metadata: write\n")]
  ])("rejects GHCR workflow content with %s", (_name, mutate) => {
    const workflow = ghcrReleaseWorkflowFixture();
    const bad = mutate(workflow);
    expect(bad).not.toBe(workflow);
    expect(() => assertGhcrTestReleaseWorkflow(undefined, bad)).toThrow();
  });

  it.each([
    ["workflow_dispatch", (workflow: string): string => workflow.replace("on:\n  push:", "on:\n  workflow_dispatch:\n  push:")],
    ["an additional trigger", (workflow: string): string => workflow.replace("on:\n  push:", "on:\n  pull_request:\n  push:")],
    ["a latest tag", (workflow: string): string => workflow.replace("tags: ${{ env.API_IMAGE }}:${{ env.RELEASE_TAG }}", "tags: ${{ env.API_IMAGE }}:latest")],
    ["the wrong image name", (workflow: string): string => workflow.replace("ghcr.io/ylzmdmoon/omnicommerce-api", "ghcr.io/ylzmdmoon/other-api")],
    ["the wrong platform", (workflow: string): string => workflow.replace("platforms: linux/amd64", "platforms: linux/arm64")],
    ["a floating action tag", (workflow: string): string => workflow.replace("actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1", "actions/checkout@v7")],
    ["a changed action SHA", (workflow: string): string => workflow.replace("actions/setup-node@820762786026740c76f36085b0efc47a31fe5020", "actions/setup-node@920762786026740c76f36085b0efc47a31fe5020")],
    ["missing attestations permission", (workflow: string): string => workflow.replace("  attestations: write\n", "")],
    ["missing id-token permission", (workflow: string): string => workflow.replace("  id-token: write\n", "")],
    ["contents write permission", (workflow: string): string => workflow.replace("  contents: read", "  contents: write")],
    ["packages read permission", (workflow: string): string => workflow.replace("  packages: write", "  packages: read")],
    ["a deployment command", (workflow: string): string => workflow.replace("          pnpm --filter @omnicommerce/staging-toolkit test\n", "          pnpm --filter @omnicommerce/staging-toolkit test\n          kubectl apply -f infra/staging\n")],
    ["a migration command", (workflow: string): string => workflow.replace("          pnpm --filter @omnicommerce/staging-toolkit test\n", "          pnpm --filter @omnicommerce/staging-toolkit test\n          pnpm db:migrate\n")],
    ["an SSH command", (workflow: string): string => workflow.replace("          pnpm --filter @omnicommerce/staging-toolkit test\n", "          pnpm --filter @omnicommerce/staging-toolkit test\n          ssh staging.example.invalid true\n")]
  ])("rejects GHCR workflow content with %s", (_name, mutate) => {
    const workflow = ghcrReleaseWorkflowFixture();
    const bad = mutate(workflow);
    expect(bad).not.toBe(workflow);
    expect(() => assertGhcrTestReleaseWorkflow(bad, workflow)).toThrow("canonical content in index");
    expect(() => assertGhcrTestReleaseWorkflow(workflow, bad)).toThrow("canonical content in working tree");
  });

  it("rejects any fifth GHCR release-delta file and any second workflow", () => {
    for (const path of [
      ".github/workflows/other.yml",
      "README.md",
      "apps/api/Dockerfile",
      "package.json",
      "apps/api/src/main.ts",
      "prisma/schema.prisma",
      "prisma/migrations/20260909000100_forbidden/migration.sql"
    ]) {
      expect(() => assertGhcrReleaseInfrastructureDelta([...ghcrReleaseInfrastructurePaths, path])).toThrow("exactly four approved infrastructure files");
    }
    expect(() => assertGhcrReleaseInfrastructureDelta(ghcrReleaseInfrastructurePaths.slice(0, -1))).toThrow("exactly four approved infrastructure files");
    expect(() => assertP6ChangedPathPolicy([".github/workflows/other.yml"])).toThrow("exact P6 allowlist");
  });

  it("allows the exact MinIO fixture CI delta without changing Python or counting CI as P1/P6", () => {
    const { accepted, expected } = ciFixture();
    expect(() => assertCiInfrastructureException(accepted, expected, expected)).not.toThrow();
    expect(readFileSync(resolve(import.meta.dirname, "../../../.github/workflows/ci.yml"), "utf8")).toBe(expected);
    expect(expected.split("\n  python:\n")[1]).toBe(accepted.split("\n  python:\n")[1]);
    expect(assertP6ChangedPathPolicy([".github/workflows/ci.yml"])).toMatchObject({
      productionPackagingExceptionFiles: 0,
      productionTransportCompatibilityExceptionFiles: 0,
      productionTransportCompatibilityTestFiles: 0
    });
    expect(() => assertP6ChangedPathPolicy([".github/workflows/other.yml"])).toThrow("exact P6 allowlist");
  });

  it.each([
    ["missing start/init step", (ci: string): string => ci.replace(/ {6}- name: Start MinIO integration fixture\n[\s\S]*?\n\n/u, "")],
    ["missing start command", (ci: string): string => ci.replace("          docker compose --env-file .env.example -f infra/compose/docker-compose.yml up -d --wait minio\n", "")],
    ["missing init command", (ci: string): string => ci.replace("          docker compose --env-file .env.example -f infra/compose/docker-compose.yml run --rm minio-init\n", "")],
    ["different image", (ci: string): string => ci.replace("docker compose --env-file .env.example -f infra/compose/docker-compose.yml up -d --wait minio", "docker run -d minio/minio:latest server /data")],
    ["different compose path", (ci: string): string => ci.replace("-f infra/compose/docker-compose.yml", "-f infra/staging/docker-compose.yml")],
    ["different env file", (ci: string): string => ci.replace("--env-file .env.example", "--env-file .env")],
    ["missing always cleanup", (ci: string): string => ci.replace("        if: always()\n", "")],
    ["missing cleanup step", (ci: string): string => ci.replace(/ {6}- name: Stop MinIO integration fixture\n[\s\S]*?--remove-orphans\n/u, "")],
    ["changed integration command", (ci: string): string => ci.replace("pnpm test:integration", "pnpm --filter @omnicommerce/assets test:integration")],
    ["additional workflow content", (ci: string): string => ci + "# extra change\n"],
    ["shallow Node checkout", (ci: string): string => ci.replace("fetch-depth: 0", "fetch-depth: 1")],
    ["changed Python checkout", (ci: string): string => ci.replace("      - uses: astral-sh/setup-uv@v6", "        with:\n          fetch-depth: 0\n      - uses: astral-sh/setup-uv@v6")],
    ["hardcoded accepted tag", (ci: string): string => ci + `# ${CW005A_ACCEPTED_BASE}\n`],
    ["hardcoded accepted SHA", (ci: string): string => ci + `# ${resolveAcceptedBaseCommit(resolve(import.meta.dirname, "../../.."))}\n`],
    ["new credentials", (ci: string): string => ci.replace("        run: |\n", "        env:\n          MINIO_ROOT_PASSWORD: new-password\n        run: |\n")]
  ])("rejects %s in either index or working tree", (_name, mutate) => {
    const { accepted, expected } = ciFixture();
    const bad = mutate(expected);
    expect(bad).not.toBe(expected);
    expect(() => assertCiInfrastructureException(accepted, bad, expected)).toThrow("index differs");
    expect(() => assertCiInfrastructureException(accepted, expected, bad)).toThrow("working tree differs");
  });

  it("rejects baseline or checkout-only CI content in either index or working tree", () => {
    const { accepted, expected } = ciFixture();
    const checkout = "      - uses: actions/checkout@v4\n";
    const checkoutOnly = accepted.replace(checkout, `${checkout}        with:\n          fetch-depth: 0\n`);
    for (const bad of [accepted, checkoutOnly]) {
      expect(() => assertCiInfrastructureException(accepted, bad, expected)).toThrow("index differs");
      expect(() => assertCiInfrastructureException(accepted, expected, bad)).toThrow("working tree differs");
    }
  });

  it("fails closed if the accepted CI checkout or integration layout is unexpected", () => {
    const { accepted, expected } = ciFixture();
    const checkout = "      - uses: actions/checkout@v4\n";
    const integration = "      - run: pnpm test:integration\n";
    for (const malformed of [
      accepted.replace(checkout, ""), accepted + checkout, accepted.replace("  node:", "  other:"),
      accepted.replace(integration, ""), accepted + integration,
      accepted.replace(integration, "").replace("  python:\n", `  python:\n${integration}`),
      accepted.replace("pnpm db:rls:check", "pnpm other:check"), accepted.replace("pnpm build", "pnpm other:build")
    ]) {
      expect(() => assertCiInfrastructureException(malformed, expected, expected)).toThrow("accepted CI layout");
    }
  });

  it("allows only the exact stale database integration migration-count assertion deletion", () => {
    const { accepted, expected } = databaseIntegrationFixture();
    const path = "packages/database/test/commerce-execution-profile.integration.test.ts";
    expect(readFileSync(resolve(import.meta.dirname, `../../../${path}`), "utf8")).toBe(expected);
    expect(() => assertDatabaseIntegrationBaselineException(accepted, accepted, expected)).not.toThrow();
    expect(() => assertDatabaseIntegrationBaselineException(accepted, expected, expected)).not.toThrow();
    expect(() => assertP6ChangedPathPolicy([path])).not.toThrow();
  });

  it("rejects replacing the stale migration count with 40 or making a second database-test change", () => {
    const { accepted, expected } = databaseIntegrationFixture();
    const countForty = accepted.replace("expect(migrations).toHaveLength(35);", "expect(migrations).toHaveLength(40);");
    const secondModification = expected.replace("three permissions", "four permissions");
    expect(() => assertDatabaseIntegrationBaselineException(accepted, accepted, countForty)).toThrow("working tree differs");
    expect(() => assertDatabaseIntegrationBaselineException(accepted, accepted, secondModification)).toThrow("working tree differs");
  });

  it("fails closed if the accepted database test lacks exactly one stale assertion", () => {
    const { accepted, expected } = databaseIntegrationFixture();
    const staleAssertion = "    expect(migrations).toHaveLength(35);\n";
    expect(() => assertDatabaseIntegrationBaselineException(expected, expected, expected)).toThrow("must contain the exact stale");
    expect(() => assertDatabaseIntegrationBaselineException(accepted + staleAssertion, accepted, expected)).toThrow("must contain the exact stale");
    expect(() => assertDatabaseIntegrationBaselineException(accepted, accepted, accepted)).toThrow("requires removal");
  });

  it("keeps every other database integration test outside the exact allowlist", () => {
    expect(() => assertP6ChangedPathPolicy(["packages/database/test/database.integration.test.ts"])).toThrow("exact P6 allowlist");
    expect(() => assertP6ChangedPathPolicy(["packages/database/test/commerce-execution-profile-permissions.integration.test.ts"])).toThrow("exact P6 allowlist");
  });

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
