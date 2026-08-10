import { describe, expect, it } from "vitest";

import { consumeRetryAuthorizationSchema, releaseCommerceExecutionSuccessorTicketSchema } from "./commerce-execution-ticket-lineage.schemas.js";

describe("CW-004F-D3B2A consume schema", () => {
  it("accepts one bounded normalized reason and rejects client-controlled release or retry fields", () => {
    expect(consumeRetryAuthorizationSchema.safeParse({ consumptionReason: "Create one held successor." }).success).toBe(true);
    for (const value of [{}, { consumptionReason: "" }, { consumptionReason: "x".repeat(2001) }, { consumptionReason: "bad\nreason" }, { consumptionReason: "valid", releaseState: "RELEASED" }, { consumptionReason: "valid", retry: true }, { consumptionReason: "valid", createAttempt: true }]) expect(consumeRetryAuthorizationSchema.safeParse(value).success).toBe(false);
  });
});

describe("CW-004F-D3B2B Successor release schema", () => {
  it("accepts one bounded NFKC-normalizable reason and rejects client-controlled release fields", () => {
    expect(releaseCommerceExecutionSuccessorTicketSchema.safeParse({ releaseReason: "  Ｒｅｌｅａｓｅ after governance.  " }).success).toBe(true);
    for (const value of [{}, { releaseReason: "" }, { releaseReason: "x".repeat(2001) }, { releaseReason: "bad\nreason" }, { releaseReason: "valid", releaseState: "RELEASED" }, { releaseReason: "valid", releasedAt: new Date().toISOString() }, { releaseReason: "valid", releasedByMemberId: "client" }, { releaseReason: "valid", createAttempt: true }]) expect(releaseCommerceExecutionSuccessorTicketSchema.safeParse(value).success).toBe(false);
  });
});
