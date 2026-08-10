import { describe, expect, it } from "vitest";

import { consumeRetryAuthorizationSchema } from "./commerce-execution-ticket-lineage.schemas.js";

describe("CW-004F-D3B2A consume schema", () => {
  it("accepts one bounded normalized reason and rejects client-controlled release or retry fields", () => {
    expect(consumeRetryAuthorizationSchema.safeParse({ consumptionReason: "Create one held successor." }).success).toBe(true);
    for (const value of [{}, { consumptionReason: "" }, { consumptionReason: "x".repeat(2001) }, { consumptionReason: "bad\nreason" }, { consumptionReason: "valid", releaseState: "RELEASED" }, { consumptionReason: "valid", retry: true }, { consumptionReason: "valid", createAttempt: true }]) expect(consumeRetryAuthorizationSchema.safeParse(value).success).toBe(false);
  });
});
