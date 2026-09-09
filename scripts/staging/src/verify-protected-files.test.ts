import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { assertCiCheckoutException, assertNoTrackedEvidence, assertP6ChangedPathPolicy, collectCandidateChangedPaths, CW005A_ACCEPTED_BASE, resolveAcceptedBaseCommit, verifyProtectedFiles } from "./verify-protected-files.js";

const productionExceptions = [
  "apps/api/Dockerfile",
  "apps/api/src/commerce-execution-runtime/https-transport.ts",
  "apps/api/src/commerce-execution-runtime/https-transport.test.ts",
  "apps/api/src/commerce-execution-runtime/network-static-gate.test.ts"
];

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
  it("counts committed P1/P6 exceptions even with a clean index and working tree", () => {
    const paths = collectFixture([productionExceptions, [], [], []]);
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

  it("allows only the exact Node checkout change in both index and working tree", () => {
    const accepted = execFileSync("git", ["show", `${CW005A_ACCEPTED_BASE}:.github/workflows/ci.yml`], { cwd: resolve(import.meta.dirname, "../../.."), encoding: "utf8" });
    const checkout = "      - uses: actions/checkout@v4\n";
    const expected = accepted.replace(checkout, `${checkout}        with:\n          fetch-depth: 0\n`);
    expect(() => assertCiCheckoutException(accepted, expected, expected)).not.toThrow();
    expect(assertP6ChangedPathPolicy([".github/workflows/ci.yml"])).toMatchObject({
      productionPackagingExceptionFiles: 0,
      productionTransportCompatibilityExceptionFiles: 0,
      productionTransportCompatibilityTestFiles: 0
    });
    for (const bad of [
      accepted, expected + "# extra change\n", expected.replace("fetch-depth: 0", "fetch-depth: 1"),
      expected.replace("      - uses: astral-sh/setup-uv@v6", "        with:\n          fetch-depth: 0\n      - uses: astral-sh/setup-uv@v6"),
      expected + `# ${CW005A_ACCEPTED_BASE}\n`
    ]) {
      expect(() => assertCiCheckoutException(accepted, bad, expected)).toThrow("only the exact Node checkout");
      expect(() => assertCiCheckoutException(accepted, expected, bad)).toThrow("only the exact Node checkout");
    }
    for (const malformed of [accepted.replace(checkout, ""), accepted + checkout, accepted.replace("  node:", "  other:")]) {
      expect(() => assertCiCheckoutException(malformed, expected, expected)).toThrow("accepted CI checkout layout");
    }
    expect(() => assertP6ChangedPathPolicy([".github/workflows/other.yml"])).toThrow("exact P6 allowlist");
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
