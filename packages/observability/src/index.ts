import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

import { pino, type Logger } from "pino";

const correlationStorage = new AsyncLocalStorage<string>();
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export const REDACTED_LOG_PATHS = [
  "password",
  "passwordHash",
  "accessToken",
  "refreshToken",
  "authorization",
  "cookie",
  "req.headers.authorization",
  "req.headers.cookie",
  "headers.authorization",
  "headers.cookie",
  "*.password",
  "*.passwordHash",
  "*.accessToken",
  "*.refreshToken",
  "*.cookie",
  "*.secret",
  "*.token",
  "*.apiKey"
] as const;

export function createLogger(
  service: string,
  level: string = process.env.LOG_LEVEL ?? "info"
): Logger {
  return pino({
    name: service,
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [...REDACTED_LOG_PATHS],
      censor: "[REDACTED]"
    },
    mixin: () => {
      const correlationId = correlationStorage.getStore();
      return correlationId === undefined ? {} : { correlationId };
    }
  });
}

export function normalizeCorrelationId(candidate: string | undefined): string {
  return candidate !== undefined && uuidPattern.test(candidate) ? candidate : randomUUID();
}

export function runWithCorrelation<T>(correlationId: string, callback: () => T): T {
  return correlationStorage.run(correlationId, callback);
}

export function getCorrelationId(): string | undefined {
  return correlationStorage.getStore();
}
