import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const HELPER = resolve(import.meta.dirname, "../../runtime/prepare-api-runtime-workspaces.mjs");
const DATABASE_EXPORTS = {
  ".": "./src/index.ts",
  "./tenant-context": "./src/tenant-context.ts",
  "./test-support": "./test/support/temporary-postgres-database.ts",
  "./commercial-test-support": "./test/support/commercial-test-fixture.ts"
};
const PACKAGES = [
  ["contracts", "@omnicommerce/contracts", { ".": "./src/index.ts" }],
  ["config", "@omnicommerce/config", { ".": "./src/index.ts" }],
  ["observability", "@omnicommerce/observability", { ".": "./src/index.ts" }],
  ["assets", "@omnicommerce/assets", { ".": "./src/index.ts" }],
  ["database", "@omnicommerce/database", DATABASE_EXPORTS]
] as const;
const temporaryRoots: string[] = [];

function createFixture(): string {
  const root = mkdtempSync(resolve(tmpdir(), "cw005a-p1-"));
  temporaryRoots.push(root);
  for (const [directory, name, exports] of PACKAGES) {
    const packageRoot = resolve(root, "packages", directory);
    mkdirSync(resolve(packageRoot, "dist"), { recursive: true });
    writeFileSync(resolve(packageRoot, "package.json"), `${JSON.stringify({ name, type: "module", exports }, null, 2)}\n`);
    writeFileSync(resolve(packageRoot, "dist/index.js"), "export const ready = true;\n");
  }
  const excluded = resolve(root, "packages/not-allowed");
  mkdirSync(excluded, { recursive: true });
  writeFileSync(resolve(excluded, "package.json"), `${JSON.stringify({ name: "@omnicommerce/not-allowed", exports: { ".": "./src/index.ts" } }, null, 2)}\n`);
  return root;
}

function manifest(root: string, directory: string): { exports: Record<string, string> } {
  return JSON.parse(readFileSync(resolve(root, "packages", directory, "package.json"), "utf8")) as { exports: Record<string, string> };
}

function run(root: string): string {
  return execFileSync(process.execPath, [HELPER, "--root", root], { encoding: "utf8" });
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("CW-005A-P1 API runtime workspace packaging", () => {
  it("rewrites only the hard-coded runtime allowlist root exports to built dist artifacts", () => {
    const root = createFixture();
    const output = JSON.parse(run(root)) as { rewritten: Array<{ name: string; rootExport: string }> };

    expect(output.rewritten).toEqual(PACKAGES.map(([, name]) => ({ name, rootExport: "./dist/index.js" })));
    for (const [directory] of PACKAGES) expect(manifest(root, directory).exports["."]).toBe("./dist/index.js");
    expect(manifest(root, "database").exports["./test-support"]).toBe("./test/support/temporary-postgres-database.ts");
    expect(manifest(root, "not-allowed").exports["."]).toBe("./src/index.ts");
  });

  it("fails closed before any rewrite when a dist target is missing", () => {
    const root = createFixture();
    rmSync(resolve(root, "packages/config/dist/index.js"));
    const result = spawnSync(process.execPath, [HELPER, "--root", root], { encoding: "utf8" });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("@omnicommerce/config runtime target ./dist/index.js is missing");
    expect(manifest(root, "contracts").exports["."]).toBe("./src/index.ts");
  });

  it("fails closed when an expected export is missing", () => {
    const root = createFixture();
    const path = resolve(root, "packages/assets/package.json");
    writeFileSync(path, `${JSON.stringify({ name: "@omnicommerce/assets", type: "module", exports: {} }, null, 2)}\n`);

    const result = spawnSync(process.execPath, [HELPER, "--root", root], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("exports do not match the approved runtime packaging contract");
    expect(manifest(root, "contracts").exports["."]).toBe("./src/index.ts");
  });

  it("fails closed when an unexpected export is present", () => {
    const root = createFixture();
    const path = resolve(root, "packages/contracts/package.json");
    writeFileSync(path, `${JSON.stringify({ name: "@omnicommerce/contracts", type: "module", exports: { ".": "./src/index.ts", "./unexpected": "./src/unexpected.ts" } }, null, 2)}\n`);

    const result = spawnSync(process.execPath, [HELPER, "--root", root], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("exports do not match the approved runtime packaging contract");
    expect(manifest(root, "config").exports["."]).toBe("./src/index.ts");
  });
});
