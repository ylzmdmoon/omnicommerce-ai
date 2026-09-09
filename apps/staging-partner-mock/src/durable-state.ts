import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { basename, dirname, join } from "node:path";

import {
  PARTNER_SCENARIOS,
  ScenarioStore,
  emptyScenarioStoreSnapshot,
  type PartnerScenario,
  type SafePartnerReceipt,
  type ScenarioAssignment,
  type ScenarioStorePersistence,
  type ScenarioStoreSnapshot
} from "./scenario-store.js";

export const PARTNER_STATE_SCHEMA_VERSION = 1;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const RESPONSE_INTENTS = ["HTTP_200", "HTTP_400", "HTTP_503", "NO_PROVABLE_RESPONSE"] as const;

function responseIntentFor(scenario: PartnerScenario): SafePartnerReceipt["responseIntent"] {
  if (scenario === "SUCCESS") return "HTTP_200";
  if (scenario === "CLIENT_ERROR") return "HTTP_400";
  if (scenario === "SERVER_ERROR") return "HTTP_503";
  return "NO_PROVABLE_RESPONSE";
}

interface DurableStateDocument extends ScenarioStoreSnapshot {
  schemaVersion: typeof PARTNER_STATE_SCHEMA_VERSION;
}

export interface DurableFileSystem {
  exists(path: string): boolean;
  readFile(path: string): Buffer;
  open(path: string, flags: string, mode?: number): number;
  writeFile(fileDescriptor: number, data: Buffer): void;
  fsync(fileDescriptor: number): void;
  close(fileDescriptor: number): void;
  rename(source: string, target: string): void;
  link(source: string, target: string): void;
  unlink(path: string): void;
}

const nodeFileSystem: DurableFileSystem = {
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

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && !Array.isArray(value) && typeof value === "object"
    ? value as Record<string, unknown>
    : null;
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

function isScenario(value: unknown): value is PartnerScenario {
  return typeof value === "string" && PARTNER_SCENARIOS.some((scenario) => scenario === value);
}

function isResponseIntent(value: unknown): value is SafePartnerReceipt["responseIntent"] {
  return typeof value === "string" && RESPONSE_INTENTS.some((intent) => intent === value);
}

function assignment(value: unknown, expectedExecutionKey: string): ScenarioAssignment {
  const item = record(value);
  if (
    item === null ||
    !hasExactKeys(item, ["executionKey", "scenario", "timeoutMs"]) ||
    item.executionKey !== expectedExecutionKey ||
    !UUID_PATTERN.test(expectedExecutionKey) ||
    !isScenario(item.scenario) ||
    (
      item.scenario === "AMBIGUOUS_TIMEOUT"
        ? !Number.isInteger(item.timeoutMs) || Number(item.timeoutMs) < 100 || Number(item.timeoutMs) > 300_000
        : item.timeoutMs !== null
    )
  ) throw new Error("Partner durable state contains an invalid scenario assignment");
  return {
    executionKey: expectedExecutionKey,
    scenario: item.scenario,
    timeoutMs: item.timeoutMs as number | null
  };
}

function receipt(value: unknown, expectedSequence: number): SafePartnerReceipt {
  const item = record(value);
  if (
    item === null ||
    !hasExactKeys(item, [
      "sequence",
      "executionKey",
      "idempotencyKey",
      "receivedAt",
      "scenario",
      "requestBodySha256",
      "requestBytes",
      "responseIntent"
    ]) ||
    item.sequence !== expectedSequence ||
    typeof item.executionKey !== "string" ||
    !UUID_PATTERN.test(item.executionKey) ||
    typeof item.idempotencyKey !== "string" ||
    item.idempotencyKey !== item.executionKey ||
    typeof item.receivedAt !== "string" ||
    !ISO_TIMESTAMP_PATTERN.test(item.receivedAt) ||
    Number.isNaN(Date.parse(item.receivedAt)) ||
    new Date(item.receivedAt).toISOString() !== item.receivedAt ||
    !isScenario(item.scenario) ||
    typeof item.requestBodySha256 !== "string" ||
    !SHA256_PATTERN.test(item.requestBodySha256) ||
    typeof item.requestBytes !== "number" ||
    !Number.isSafeInteger(item.requestBytes) ||
    item.requestBytes < 1 ||
    !isResponseIntent(item.responseIntent) ||
    responseIntentFor(item.scenario) !== item.responseIntent
  ) throw new Error("Partner durable state contains an invalid receipt");
  return {
    sequence: expectedSequence,
    executionKey: item.executionKey,
    idempotencyKey: item.idempotencyKey,
    receivedAt: item.receivedAt,
    scenario: item.scenario,
    requestBodySha256: item.requestBodySha256,
    requestBytes: item.requestBytes,
    responseIntent: item.responseIntent
  };
}

export function parsePartnerStateDocument(bytes: Buffer): ScenarioStoreSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Error("Partner durable state is not valid JSON");
  }
  const document = record(parsed);
  if (
    document === null ||
    !hasExactKeys(document, ["schemaVersion", "nextSequence", "assignments", "receipts"]) ||
    document.schemaVersion !== PARTNER_STATE_SCHEMA_VERSION ||
    !Number.isSafeInteger(document.nextSequence) ||
    Number(document.nextSequence) < 1 ||
    record(document.assignments) === null ||
    !Array.isArray(document.receipts)
  ) throw new Error("Partner durable state schema is invalid or unsupported");

  const assignments = Object.fromEntries(
    Object.entries(document.assignments as Record<string, unknown>)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([executionKey, value]) => [executionKey, assignment(value, executionKey)])
  );
  const receipts = document.receipts.map((value, index) => receipt(value, index + 1));
  if (document.nextSequence !== receipts.length + 1) {
    throw new Error("Partner durable state nextSequence is inconsistent");
  }
  for (const item of receipts) {
    const assigned = assignments[item.executionKey];
    if (assigned === undefined || assigned.scenario !== item.scenario) {
      throw new Error("Partner durable receipt is inconsistent with its scenario assignment");
    }
  }
  return {
    assignments,
    receipts,
    nextSequence: document.nextSequence
  };
}

export function encodePartnerStateDocument(snapshot: ScenarioStoreSnapshot): Buffer {
  const assignments = Object.fromEntries(
    Object.entries(snapshot.assignments)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, value]) => [key, value])
  );
  const document: DurableStateDocument = {
    schemaVersion: PARTNER_STATE_SCHEMA_VERSION,
    nextSequence: snapshot.nextSequence,
    assignments,
    receipts: snapshot.receipts
  };
  const bytes = Buffer.from(`${JSON.stringify(document, null, 2)}\n`, "utf8");
  parsePartnerStateDocument(bytes);
  return bytes;
}

function closeQuietly(fileSystem: DurableFileSystem, fileDescriptor: number | null): void {
  if (fileDescriptor === null) return;
  try {
    fileSystem.close(fileDescriptor);
  } catch {
    // The original persistence error remains authoritative.
  }
}

function unlinkQuietly(fileSystem: DurableFileSystem, path: string): void {
  try {
    fileSystem.unlink(path);
  } catch {
    // A stale temporary file is never treated as live state.
  }
}

export class DurableScenarioStateRepository implements ScenarioStorePersistence {
  constructor(
    readonly statePath: string,
    private readonly fileSystem: DurableFileSystem = nodeFileSystem
  ) {}

  exists(): boolean {
    return this.fileSystem.exists(this.statePath);
  }

  read(): ScenarioStoreSnapshot {
    if (!this.exists()) throw new Error("Partner durable state file is missing");
    return parsePartnerStateDocument(this.fileSystem.readFile(this.statePath));
  }

  commit(snapshot: ScenarioStoreSnapshot): void {
    if (!this.exists()) throw new Error("Partner durable state file disappeared");
    this.writeTemporaryAndPublish(snapshot, false);
  }

  initialize(snapshot: ScenarioStoreSnapshot): void {
    if (this.exists()) throw new Error("Partner durable state is already initialized");
    this.writeTemporaryAndPublish(snapshot, true);
  }

  private writeTemporaryAndPublish(snapshot: ScenarioStoreSnapshot, createOnly: boolean): void {
    const directory = dirname(this.statePath);
    const temporaryPath = join(
      directory,
      `.${basename(this.statePath)}.${process.pid}.${randomUUID()}.tmp`
    );
    const bytes = encodePartnerStateDocument(snapshot);
    let temporaryDescriptor: number | null = null;
    let directoryDescriptor: number | null = null;
    try {
      temporaryDescriptor = this.fileSystem.open(temporaryPath, "wx", 0o600);
      this.fileSystem.writeFile(temporaryDescriptor, bytes);
      this.fileSystem.fsync(temporaryDescriptor);
      this.fileSystem.close(temporaryDescriptor);
      temporaryDescriptor = null;

      if (createOnly) {
        this.fileSystem.link(temporaryPath, this.statePath);
      } else {
        this.fileSystem.rename(temporaryPath, this.statePath);
      }

      directoryDescriptor = this.fileSystem.open(directory, "r");
      this.fileSystem.fsync(directoryDescriptor);
      this.fileSystem.close(directoryDescriptor);
      directoryDescriptor = null;

      if (createOnly) {
        this.fileSystem.unlink(temporaryPath);
        directoryDescriptor = this.fileSystem.open(directory, "r");
        this.fileSystem.fsync(directoryDescriptor);
        this.fileSystem.close(directoryDescriptor);
        directoryDescriptor = null;
      }
    } catch (error) {
      closeQuietly(this.fileSystem, temporaryDescriptor);
      closeQuietly(this.fileSystem, directoryDescriptor);
      unlinkQuietly(this.fileSystem, temporaryPath);
      throw error;
    }
  }
}

export interface CanonicalBootstrapInput {
  path: string;
  sha256: string;
}

export interface OpenDurableScenarioStoreInput {
  statePath: string;
  bootstrap: CanonicalBootstrapInput | null;
  fileSystem?: DurableFileSystem;
}

function canonicalBootstrapSnapshot(bytes: Buffer, expectedSha256: string): ScenarioStoreSnapshot {
  const actualSha256 = createHash("sha256").update(bytes).digest("hex");
  if (actualSha256 !== expectedSha256) {
    throw new Error("Partner canonical bootstrap SHA-256 does not match");
  }
  const snapshot = parsePartnerStateDocument(bytes);
  if (
    Object.keys(snapshot.assignments).length !== 0 ||
    snapshot.receipts.length !== 0 ||
    snapshot.nextSequence !== 1
  ) throw new Error("Partner canonical bootstrap must contain the empty canonical state");
  return snapshot;
}

export function openDurableScenarioStore(input: OpenDurableScenarioStoreInput): ScenarioStore {
  const repository = new DurableScenarioStateRepository(input.statePath, input.fileSystem);
  if (repository.exists()) {
    if (input.bootstrap !== null) {
      throw new Error("Partner canonical bootstrap cannot overwrite existing durable state");
    }
    return new ScenarioStore(repository.read(), repository);
  }
  if (input.bootstrap === null) {
    throw new Error("Partner durable state is missing and canonical bootstrap was not authorized");
  }
  const bootstrapBytes = (input.fileSystem ?? nodeFileSystem).readFile(input.bootstrap.path);
  repository.initialize(canonicalBootstrapSnapshot(bootstrapBytes, input.bootstrap.sha256));
  return new ScenarioStore(repository.read(), repository);
}

export function canonicalEmptyPartnerState(): Buffer {
  return encodePartnerStateDocument(emptyScenarioStoreSnapshot());
}
