import { describe, expect, it } from "vitest";

import { commerceReasonSchema, createCommerceAdapterRequestSchema, createCommerceIntentSchema, emptyCommerceCommandSchema } from "./commerce-boundary.schemas.js";

const intent = { sourceLearningId: "11111111-1111-4111-8111-111111111111", ownerMemberId: "22222222-2222-4222-8222-222222222222", title: "  Synthetic commerce intent  ", description: "  A bounded and governed commercial intent.  ", intentType: "PRODUCT_DISCOVERY" as const };

describe("CW-004E-E Commerce HTTP schemas", () => {
  it("normalizes strict Intent input and rejects Tenant-owned fields", () => {
    expect(createCommerceIntentSchema.parse(intent)).toMatchObject({ title: "Synthetic commerce intent", description: "A bounded and governed commercial intent." });
    for (const field of ["organizationId", "status", "rowVersion", "snapshotHash", "sourceExperimentId"]) expect(createCommerceIntentSchema.safeParse({ ...intent, [field]: "forbidden" }).success).toBe(false);
  });
  it("validates enums, normalized reasons and immutable adapter request shape", () => {
    const parsed = createCommerceAdapterRequestSchema.parse({ commerceIntentId: intent.sourceLearningId, adapterType: "ERP", operationType: " Catalog.Validate ", requestSchema: { type: "object" } }); expect(parsed.operationType).toBe("catalog.validate");
    expect(createCommerceAdapterRequestSchema.safeParse({ ...parsed, adapterType: "OZON" }).success).toBe(false);
    expect(createCommerceAdapterRequestSchema.safeParse({ ...parsed, organizationId: intent.sourceLearningId }).success).toBe(false);
    expect(commerceReasonSchema.parse({ reason: "  Human review.  " }).reason).toBe("Human review.");
    expect(commerceReasonSchema.safeParse({ reason: "x".repeat(2001) }).success).toBe(false);
    expect(emptyCommerceCommandSchema.safeParse({ execute: true }).success).toBe(false);
  });
});
