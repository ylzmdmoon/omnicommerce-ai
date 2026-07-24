import { describe, expect, it } from "vitest";

import {
  assertExpectedAggregateVersion,
  canonicalJsonHash,
  formatAggregateEtag,
  OptimisticConcurrencyError,
  parseAggregateEtag
} from "./platform-kernel.js";
import { retryDelaySeconds } from "./platform-jobs.js";

describe("platform kernel primitives", () => {
  it("hashes equivalent JSON independently of object key order", () => {
    expect(canonicalJsonHash({ beta: 2, alpha: { z: true, a: 1 } })).toBe(
      canonicalJsonHash({ alpha: { a: 1, z: true }, beta: 2 })
    );
  });

  it("uses strong aggregate version ETags", () => {
    expect(formatAggregateEtag(7)).toBe('"v7"');
    expect(parseAggregateEtag('"v7"')).toBe(7);
    expect(() => parseAggregateEtag("v7")).toThrow(
      OptimisticConcurrencyError
    );
    expect(() => parseAggregateEtag('W/"v7"')).toThrow(
      OptimisticConcurrencyError
    );
  });

  it("reports optimistic concurrency conflicts", () => {
    expect(() => assertExpectedAggregateVersion(1)).not.toThrow();
    expect(() => assertExpectedAggregateVersion(0)).toThrow(
      OptimisticConcurrencyError
    );
  });

  it("applies capped exponential retry backoff", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((attempt) =>
      retryDelaySeconds(attempt, 5, 300)
    )).toEqual([5, 10, 20, 40, 80, 160, 300]);
  });
});
