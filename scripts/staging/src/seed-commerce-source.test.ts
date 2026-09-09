import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CW005A_SEED_TRANSACTION_MAX_WAIT_MS,
  CW005A_SEED_TRANSACTION_TIMEOUT_MS,
  seedPrismaClientOptions
} from "./seed-commerce-source.js";

describe("CW-005A-P4 Seed CLI transaction budget", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns the supplied datasource URL and exact bounded transaction defaults without isolationLevel", () => {
    const databaseUrl = "postgresql://staging.invalid/cw005a?schema=public";
    const options = seedPrismaClientOptions(databaseUrl);

    expect(options).toEqual({
      datasourceUrl: databaseUrl,
      transactionOptions: {
        maxWait: 5_000,
        timeout: 20_000
      }
    });
    expect(options.datasourceUrl).toBe(databaseUrl);
    expect(options.transactionOptions.maxWait).toBe(5_000);
    expect(options.transactionOptions.timeout).toBe(20_000);
    expect("isolationLevel" in options.transactionOptions).toBe(false);
  });

  it("exports fixed finite positive integer limits with timeout greater than maxWait", () => {
    expect(Number.isFinite(CW005A_SEED_TRANSACTION_MAX_WAIT_MS)).toBe(true);
    expect(Number.isInteger(CW005A_SEED_TRANSACTION_MAX_WAIT_MS)).toBe(true);
    expect(CW005A_SEED_TRANSACTION_MAX_WAIT_MS).toBeGreaterThan(0);
    expect(Number.isFinite(CW005A_SEED_TRANSACTION_TIMEOUT_MS)).toBe(true);
    expect(Number.isInteger(CW005A_SEED_TRANSACTION_TIMEOUT_MS)).toBe(true);
    expect(CW005A_SEED_TRANSACTION_TIMEOUT_MS).toBeGreaterThan(CW005A_SEED_TRANSACTION_MAX_WAIT_MS);
  });

  it("ignores environment timeout overrides", () => {
    vi.stubEnv("CW005A_SEED_TRANSACTION_MAX_WAIT_MS", "999999");
    vi.stubEnv("CW005A_SEED_TRANSACTION_TIMEOUT_MS", "999999");

    expect(seedPrismaClientOptions("postgresql://staging.invalid/cw005a").transactionOptions).toEqual({
      maxWait: 5_000,
      timeout: 20_000
    });
  });
});
