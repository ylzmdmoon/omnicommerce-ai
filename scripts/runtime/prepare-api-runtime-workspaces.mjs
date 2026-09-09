import { readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DATABASE_SOURCE_EXPORTS = Object.freeze({
  ".": "./src/index.ts",
  "./tenant-context": "./src/tenant-context.ts",
  "./test-support": "./test/support/temporary-postgres-database.ts",
  "./commercial-test-support": "./test/support/commercial-test-fixture.ts"
});

export const API_RUNTIME_WORKSPACES = Object.freeze([
  Object.freeze({ directory: "packages/contracts", name: "@omnicommerce/contracts", sourceExports: Object.freeze({ ".": "./src/index.ts" }) }),
  Object.freeze({ directory: "packages/config", name: "@omnicommerce/config", sourceExports: Object.freeze({ ".": "./src/index.ts" }) }),
  Object.freeze({ directory: "packages/observability", name: "@omnicommerce/observability", sourceExports: Object.freeze({ ".": "./src/index.ts" }) }),
  Object.freeze({ directory: "packages/assets", name: "@omnicommerce/assets", sourceExports: Object.freeze({ ".": "./src/index.ts" }) }),
  Object.freeze({ directory: "packages/database", name: "@omnicommerce/database", sourceExports: DATABASE_SOURCE_EXPORTS })
]);

const RUNTIME_ROOT_EXPORT = "./dist/index.js";

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRoot(arguments_) {
  if (arguments_.length === 0) return process.cwd();
  if (arguments_.length === 2 && arguments_[0] === "--root" && arguments_[1]?.length > 0) return resolve(arguments_[1]);
  throw new Error("Usage: prepare-api-runtime-workspaces.mjs [--root <workspace-root>]");
}

function validateExports(packageName, actual, expected) {
  if (!isRecord(actual)) throw new Error(`${packageName} must expose an exports object.`);
  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = Object.keys(expected).sort();
  if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
    throw new Error(`${packageName} exports do not match the approved runtime packaging contract.`);
  }
  for (const key of expectedKeys) {
    if (actual[key] !== expected[key]) throw new Error(`${packageName} export ${key} does not match the approved source target.`);
  }
}

export function prepareApiRuntimeWorkspaces(root) {
  const prepared = [];

  for (const workspace of API_RUNTIME_WORKSPACES) {
    const packageDirectory = resolve(root, workspace.directory);
    const manifestPath = resolve(packageDirectory, "package.json");
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {
      throw new Error(`${workspace.name} package.json is missing or malformed.`);
    }
    if (!isRecord(manifest) || manifest.name !== workspace.name || manifest.type !== "module") {
      throw new Error(`${workspace.name} package.json identity does not match the approved runtime packaging contract.`);
    }
    validateExports(workspace.name, manifest.exports, workspace.sourceExports);
    const runtimeTarget = resolve(packageDirectory, RUNTIME_ROOT_EXPORT);
    try {
      if (!statSync(runtimeTarget).isFile()) throw new Error("not a file");
    } catch {
      throw new Error(`${workspace.name} runtime target ${RUNTIME_ROOT_EXPORT} is missing.`);
    }
    prepared.push({ manifest, manifestPath, workspace });
  }

  for (const entry of prepared) {
    entry.manifest.exports = { ...entry.workspace.sourceExports, ".": RUNTIME_ROOT_EXPORT };
    writeFileSync(entry.manifestPath, `${JSON.stringify(entry.manifest, null, 2)}\n`, "utf8");
  }

  return Object.freeze(prepared.map(({ workspace }) => Object.freeze({ name: workspace.name, rootExport: RUNTIME_ROOT_EXPORT })));
}

const invokedPath = process.argv[1] === undefined ? null : pathToFileURL(resolve(process.argv[1])).href;
if (invokedPath === import.meta.url) {
  try {
    const result = prepareApiRuntimeWorkspaces(parseRoot(process.argv.slice(2)));
    process.stdout.write(`${JSON.stringify({ rewritten: result })}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "Runtime workspace packaging failed."}\n`);
    process.exitCode = 1;
  }
}
