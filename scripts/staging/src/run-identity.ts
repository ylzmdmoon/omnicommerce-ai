import { createHash } from "node:crypto";

const RUN_ID_PATTERN = /^[a-z0-9][a-z0-9.-]{0,63}$/u;

export function requireRunId(value: string | undefined): string {
  if (value === undefined || !RUN_ID_PATTERN.test(value)) {
    throw new Error("CW005A_RUN_ID must use 1-64 lowercase ASCII machine-key characters.");
  }
  return value;
}

export function runKey(runId: string, suffix: string): string {
  return `cw005a.${runId}.${suffix}`;
}

export function deterministicUuid(runId: string, purpose: string): string {
  const bytes = createHash("sha256").update(`cw005a\0${runId}\0${purpose}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
