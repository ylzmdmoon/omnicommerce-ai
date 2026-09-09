import { isAbsolute, normalize } from "node:path";

export interface PartnerMockConfig {
  host: string;
  port: number;
  executionBearer: string;
  adminBearer: string;
  defaultAmbiguousTimeoutMs: number;
  maxRequestBytes: number;
  statePath: string;
  canonicalBootstrap: { path: string; sha256: string } | null;
}

const SHA256_PATTERN = /^[0-9a-f]{64}$/u;

function required(environment: NodeJS.ProcessEnv, key: string): string {
  const value = environment[key];
  if (value === undefined || value.length < 32) {
    throw new Error(`Invalid Partner Mock configuration: ${key} must contain at least 32 characters`);
  }
  return value;
}

function boundedInteger(
  environment: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  minimum: number,
  maximum: number
): number {
  const raw = environment[key];
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`Invalid Partner Mock configuration: ${key} is outside its safe range`);
  }
  return value;
}

function absolutePath(environment: NodeJS.ProcessEnv, key: string): string {
  const value = environment[key];
  if (
    value === undefined ||
    value.length === 0 ||
    value.length > 4_096 ||
    value.includes("\0") ||
    !isAbsolute(value) ||
    normalize(value) !== value
  ) throw new Error(`Invalid Partner Mock configuration: ${key} must be a normalized absolute path`);
  return value;
}

export function loadPartnerMockConfig(
  environment: NodeJS.ProcessEnv = process.env
): PartnerMockConfig {
  const executionBearer = required(environment, "CW005A_PARTNER_EXECUTION_BEARER");
  const adminBearer = required(environment, "CW005A_PARTNER_ADMIN_BEARER");
  if (executionBearer === adminBearer) {
    throw new Error("Invalid Partner Mock configuration: execution and admin bearer must differ");
  }
  const statePath = absolutePath(environment, "CW005A_PARTNER_STATE_PATH");
  const bootstrapPath = environment.CW005A_PARTNER_BOOTSTRAP_PATH;
  const bootstrapSha256 = environment.CW005A_PARTNER_BOOTSTRAP_SHA256;
  if ((bootstrapPath === undefined) !== (bootstrapSha256 === undefined)) {
    throw new Error("Invalid Partner Mock configuration: canonical bootstrap path and SHA-256 must be supplied together");
  }
  if (bootstrapSha256 !== undefined && !SHA256_PATTERN.test(bootstrapSha256)) {
    throw new Error("Invalid Partner Mock configuration: canonical bootstrap SHA-256 is invalid");
  }
  let canonicalBootstrap: PartnerMockConfig["canonicalBootstrap"] = null;
  if (bootstrapPath !== undefined && bootstrapSha256 !== undefined) {
    canonicalBootstrap = {
      path: absolutePath(environment, "CW005A_PARTNER_BOOTSTRAP_PATH"),
      sha256: bootstrapSha256
    };
  }
  return {
    host: environment.CW005A_PARTNER_BIND_HOST ?? "127.0.0.1",
    port: boundedInteger(environment, "CW005A_PARTNER_PORT", 4300, 1, 65_535),
    executionBearer,
    adminBearer,
    defaultAmbiguousTimeoutMs: boundedInteger(
      environment,
      "CW005A_PARTNER_AMBIGUOUS_TIMEOUT_MS",
      20_000,
      100,
      300_000
    ),
    maxRequestBytes: boundedInteger(
      environment,
      "CW005A_PARTNER_MAX_REQUEST_BYTES",
      1_048_576,
      1_024,
      4_194_304
    ),
    statePath,
    canonicalBootstrap
  };
}
