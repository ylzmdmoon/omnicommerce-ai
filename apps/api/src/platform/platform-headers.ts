import {
  parseAggregateEtag,
  OptimisticConcurrencyError
} from "@omnicommerce/database";

import {
  concurrencyConflict,
  validationFailed
} from "./platform.problem.js";

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;

export function requireIdempotencyKey(
  value: string | undefined
): string {
  if (!IDEMPOTENCY_KEY_PATTERN.test(value ?? "")) {
    throw validationFailed(
      "Idempotency-Key must contain 1-128 safe characters."
    );
  }
  return value as string;
}

export function requireExpectedVersion(
  value: string | undefined
): number {
  try {
    return parseAggregateEtag(value);
  } catch (error) {
    if (error instanceof OptimisticConcurrencyError) {
      throw concurrencyConflict();
    }
    throw error;
  }
}
