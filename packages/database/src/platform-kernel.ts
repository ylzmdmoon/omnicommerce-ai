import { createHash } from "node:crypto";

const ETAG_PATTERN = /^"v([1-9][0-9]*)"$/u;

export class IdempotencyConflictError extends Error {
  constructor() {
    super("Idempotency key was already used with a different request payload");
    this.name = "IdempotencyConflictError";
  }
}

export class IdempotencyInProgressError extends Error {
  constructor() {
    super("An operation with this idempotency key is still in progress");
    this.name = "IdempotencyInProgressError";
  }
}

export class OptimisticConcurrencyError extends Error {
  constructor() {
    super("Aggregate version does not match If-Match");
    this.name = "OptimisticConcurrencyError";
  }
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonicalize(item)])
    );
  }
  return value;
}

export function canonicalJsonHash(value: unknown): string {
  return createHash("sha256")
    .update(canonicalJsonString(value), "utf8")
    .digest("hex");
}

export function canonicalJsonString(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function formatAggregateEtag(version: number): string {
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new Error("Aggregate version must be a positive safe integer");
  }
  return `"v${version}"`;
}

export function parseAggregateEtag(value: string | undefined): number {
  const match = ETAG_PATTERN.exec(value ?? "");
  if (match?.[1] === undefined) {
    throw new OptimisticConcurrencyError();
  }
  const version = Number.parseInt(match[1], 10);
  if (!Number.isSafeInteger(version)) {
    throw new OptimisticConcurrencyError();
  }
  return version;
}

export function assertExpectedAggregateVersion(
  affectedRows: number
): void {
  if (affectedRows !== 1) {
    throw new OptimisticConcurrencyError();
  }
}
