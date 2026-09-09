import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  PARTNER_STATE_SCHEMA_VERSION,
  canonicalEmptyPartnerState,
  openDurableScenarioStore,
  parsePartnerStateDocument,
  type DurableFileSystem
} from "./durable-state.js";
import type {
  SafePartnerReceipt,
  ScenarioAssignment,
  ScenarioStore
} from "./scenario-store.js";

const FIXED_TIME = "2026-08-24T00:00:00.000Z";
const temporaryDirectories: string[] = [];

interface Fixture {
  bootstrapPath: string;
  bootstrapSha256: string;
  directory: string;
  statePath: string;
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function fixture(): Fixture {
  const directory = mkdtempSync(join(tmpdir(), "cw005a-partner-durable-state-"));
  temporaryDirectories.push(directory);
  const bootstrapPath = join(directory, "canonical-bootstrap.json");
  const bytes = canonicalEmptyPartnerState();
  writeFileSync(bootstrapPath, bytes, { mode: 0o400 });
  return {
    bootstrapPath,
    bootstrapSha256: sha256(bytes),
    directory,
    statePath: join(directory, "state.json")
  };
}

function openBootstrap(input: Fixture): ScenarioStore {
  return openDurableScenarioStore({
    statePath: input.statePath,
    bootstrap: { path: input.bootstrapPath, sha256: input.bootstrapSha256 }
  });
}

function assignment(
  executionKey: string,
  scenario: "SUCCESS" | "SERVER_ERROR" = "SUCCESS"
): ScenarioAssignment {
  return { executionKey, scenario, timeoutMs: null } as const;
}

function receipt(
  executionKey: string,
  suffix: string
): Omit<SafePartnerReceipt, "sequence"> {
  return {
    executionKey,
    idempotencyKey: executionKey,
    receivedAt: FIXED_TIME,
    scenario: "SUCCESS" as const,
    requestBodySha256: suffix.repeat(64),
    requestBytes: 123,
    responseIntent: "HTTP_200" as const
  };
}

const realFileSystem: DurableFileSystem = {
  exists: existsSync,
  readFile: (path) => readFileSync(path),
  open: (path, flags, mode) => openSync(path, flags, mode),
  writeFile: (fileDescriptor, data) => writeFileSync(fileDescriptor, data),
  fsync: fsyncSync,
  close: closeSync,
  rename: renameSync,
  link: linkSync,
  unlink: unlinkSync
};

function failingFileSystem(
  operation: "write" | "rename" | "temporary-fsync" | "directory-fsync"
): DurableFileSystem {
  let fsyncCalls = 0;
  return {
    ...realFileSystem,
    writeFile: (fileDescriptor, data): void => {
      if (operation === "write") throw new Error("injected write failure");
      realFileSystem.writeFile(fileDescriptor, data);
    },
    fsync: (fileDescriptor): void => {
      fsyncCalls += 1;
      if (
        (operation === "temporary-fsync" && fsyncCalls === 1) ||
        (operation === "directory-fsync" && fsyncCalls === 2)
      ) throw new Error(`injected ${operation} failure`);
      realFileSystem.fsync(fileDescriptor);
    },
    rename: (source, target): void => {
      if (operation === "rename") throw new Error("injected rename failure");
      realFileSystem.rename(source, target);
    }
  };
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("CW-005A durable Partner scenario state", () => {
  it("fails startup when state is missing and no explicit bootstrap is authorized", () => {
    const input = fixture();
    expect(() => openDurableScenarioStore({ statePath: input.statePath, bootstrap: null }))
      .toThrow("canonical bootstrap was not authorized");
    expect(existsSync(input.statePath)).toBe(false);
  });

  it("initializes only the hash-pinned empty canonical state", () => {
    const input = fixture();
    const store = openBootstrap(input);
    expect(store.receiptsFor()).toEqual([]);
    expect(parsePartnerStateDocument(readFileSync(input.statePath))).toEqual({
      assignments: {},
      receipts: [],
      nextSequence: 1
    });
    expect(readFileSync(input.statePath).toString("utf8")).toContain(
      `"schemaVersion": ${PARTNER_STATE_SCHEMA_VERSION}`
    );
  });

  it("never lets bootstrap overwrite an existing durable state", () => {
    const input = fixture();
    const executionKey = randomUUID();
    openBootstrap(input).assign(assignment(executionKey));
    const before = readFileSync(input.statePath);
    expect(() => openBootstrap(input)).toThrow("cannot overwrite existing durable state");
    expect(readFileSync(input.statePath)).toEqual(before);
  });

  it("rejects an invalid hash or nonempty canonical bootstrap without creating state", () => {
    const invalidHash = fixture();
    expect(() => openDurableScenarioStore({
      statePath: invalidHash.statePath,
      bootstrap: { path: invalidHash.bootstrapPath, sha256: "0".repeat(64) }
    })).toThrow("SHA-256 does not match");
    expect(existsSync(invalidHash.statePath)).toBe(false);

    const nonempty = fixture();
    const executionKey = randomUUID();
    const nonemptyBytes = Buffer.from(JSON.stringify({
      schemaVersion: 1,
      nextSequence: 1,
      assignments: {
        [executionKey]: assignment(executionKey)
      },
      receipts: []
    }), "utf8");
    unlinkSync(nonempty.bootstrapPath);
    writeFileSync(nonempty.bootstrapPath, nonemptyBytes);
    expect(() => openDurableScenarioStore({
      statePath: nonempty.statePath,
      bootstrap: { path: nonempty.bootstrapPath, sha256: sha256(nonemptyBytes) }
    })).toThrow("must contain the empty canonical state");
    expect(existsSync(nonempty.statePath)).toBe(false);
  });

  it("preserves create-only assignment replay and conflict semantics across restart", () => {
    const input = fixture();
    const executionKey = randomUUID();
    openBootstrap(input).assign(assignment(executionKey));

    const restarted = openDurableScenarioStore({ statePath: input.statePath, bootstrap: null });
    expect(restarted.assignmentFor(executionKey)).toEqual(assignment(executionKey));
    const beforeReplay = readFileSync(input.statePath);
    expect(restarted.assign(assignment(executionKey))).toEqual(assignment(executionKey));
    expect(readFileSync(input.statePath)).toEqual(beforeReplay);
    expect(() => restarted.assign(assignment(executionKey, "SERVER_ERROR")))
      .toThrow("different scenario assignment");
    expect(openDurableScenarioStore({ statePath: input.statePath, bootstrap: null })
      .assignmentFor(executionKey)).toEqual(assignment(executionKey));
  });

  it("preserves complete receipt fields, ordering, and next sequence across restart", () => {
    const input = fixture();
    const executionKey = randomUUID();
    const store = openBootstrap(input);
    store.assign(assignment(executionKey));
    expect(store.record(receipt(executionKey, "a")).sequence).toBe(1);
    expect(store.record(receipt(executionKey, "b")).sequence).toBe(2);

    const restarted = openDurableScenarioStore({ statePath: input.statePath, bootstrap: null });
    expect(restarted.assignmentFor(executionKey)).toEqual(assignment(executionKey));
    expect(restarted.receiptsFor(executionKey)).toEqual([
      { sequence: 1, ...receipt(executionKey, "a") },
      { sequence: 2, ...receipt(executionKey, "b") }
    ]);
    expect(restarted.record(receipt(executionKey, "c")).sequence).toBe(3);
    expect(openDurableScenarioStore({ statePath: input.statePath, bootstrap: null })
      .receiptsFor(executionKey).map((item) => item.sequence)).toEqual([1, 2, 3]);
  });

  it.each([
    ["truncated JSON", Buffer.from("{\"schemaVersion\":", "utf8")],
    ["unknown schema", Buffer.from(JSON.stringify({ schemaVersion: 2, nextSequence: 1, assignments: {}, receipts: [] }))],
    ["invalid assignment UUID", Buffer.from(JSON.stringify({
      schemaVersion: 1,
      nextSequence: 1,
      assignments: { invalid: { executionKey: "invalid", scenario: "SUCCESS", timeoutMs: null } },
      receipts: []
    }))],
    ["invalid scenario", ((): Buffer => {
      const key = randomUUID();
      return Buffer.from(JSON.stringify({
        schemaVersion: 1,
        nextSequence: 1,
        assignments: { [key]: { executionKey: key, scenario: "NOT_REAL", timeoutMs: null } },
        receipts: []
      }));
    })()],
    ["invalid receipt", ((): Buffer => {
      const key = randomUUID();
      return Buffer.from(JSON.stringify({
        schemaVersion: 1,
        nextSequence: 2,
        assignments: { [key]: assignment(key) },
        receipts: [{ sequence: 1, ...receipt(key, "z") }]
      }));
    })()],
    ["duplicate receipt sequence identity", ((): Buffer => {
      const key = randomUUID();
      return Buffer.from(JSON.stringify({
        schemaVersion: 1,
        nextSequence: 3,
        assignments: { [key]: assignment(key) },
        receipts: [
          { sequence: 1, ...receipt(key, "a") },
          { sequence: 1, ...receipt(key, "b") }
        ]
      }));
    })()],
    ["invalid sequence", Buffer.from(JSON.stringify({ schemaVersion: 1, nextSequence: 2, assignments: {}, receipts: [] }))]
  ])("fails closed for %s without replacing corrupt state", (_label, bytes) => {
    const input = fixture();
    writeFileSync(input.statePath, bytes);
    const before = readFileSync(input.statePath);
    expect(() => openDurableScenarioStore({ statePath: input.statePath, bootstrap: null })).toThrow();
    expect(readFileSync(input.statePath)).toEqual(before);
  });

  it.each(["write", "temporary-fsync", "rename"] as const)(
    "keeps the previous valid file after an injected %s failure and poisons the current store",
    (operation) => {
      const input = fixture();
      openBootstrap(input);
      const before = readFileSync(input.statePath);
      const failingStore = openDurableScenarioStore({
        statePath: input.statePath,
        bootstrap: null,
        fileSystem: failingFileSystem(operation)
      });
      expect((): void => { failingStore.assign(assignment(randomUUID())); })
        .toThrow(`injected ${operation}`);
      expect((): void => { failingStore.receiptsFor(); })
        .toThrow("durable state is unavailable");
      expect(readFileSync(input.statePath)).toEqual(before);
      expect(openDurableScenarioStore({ statePath: input.statePath, bootstrap: null }).receiptsFor())
        .toEqual([]);
    }
  );

  it("never exposes a torn state after an injected directory fsync failure", () => {
    const input = fixture();
    openBootstrap(input);
    const executionKey = randomUUID();
    const failingStore = openDurableScenarioStore({
      statePath: input.statePath,
      bootstrap: null,
      fileSystem: failingFileSystem("directory-fsync")
    });
    expect((): void => { failingStore.assign(assignment(executionKey)); })
      .toThrow("directory-fsync");
    expect((): void => { failingStore.assignmentFor(executionKey); })
      .toThrow("durable state is unavailable");
    const recovered = openDurableScenarioStore({ statePath: input.statePath, bootstrap: null });
    expect(recovered.assignmentFor(executionKey)).toEqual(assignment(executionKey));
    expect(recovered.receiptsFor()).toEqual([]);
  });

  it("does not publish a receipt when its durable commit fails", () => {
    const input = fixture();
    const executionKey = randomUUID();
    openBootstrap(input).assign(assignment(executionKey));
    const before = readFileSync(input.statePath);
    const failingStore = openDurableScenarioStore({
      statePath: input.statePath,
      bootstrap: null,
      fileSystem: failingFileSystem("rename")
    });
    expect((): void => { failingStore.record(receipt(executionKey, "d")); })
      .toThrow("injected rename failure");
    expect((): void => { failingStore.receiptsFor(); })
      .toThrow("durable state is unavailable");
    expect(readFileSync(input.statePath)).toEqual(before);
    expect(openDurableScenarioStore({ statePath: input.statePath, bootstrap: null })
      .receiptsFor(executionKey)).toEqual([]);
  });

  it("fails closed when the live state file drifts from the active in-memory snapshot", () => {
    const input = fixture();
    const executionKey = randomUUID();
    const store = openBootstrap(input);
    store.assign(assignment(executionKey));
    writeFileSync(input.statePath, canonicalEmptyPartnerState());
    expect((): void => { store.assignmentFor(executionKey); })
      .toThrow("durable state is unavailable or inconsistent");
    expect((): void => { store.assertAvailable(); })
      .toThrow("durable state is unavailable or inconsistent");
  });
});
