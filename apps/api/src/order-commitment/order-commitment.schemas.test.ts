import { describe, expect, it } from "vitest";

import {
  addCommerceOrderLineSchema,
  commerceOrderReasonSchema,
  createCommerceOrderSchema,
  removeCommerceOrderLineSchema,
  updateCommerceOrderLineSchema,
  updateCommerceOrderSchema
} from "./order-commitment.schemas.js";

const id = "11111111-1111-4111-8111-111111111111";
const order = { customerPartyId: id, customerReference: "REF-1", orderPurpose: "Governed synthetic order commitment.", currencyCode: "USD", ownerMemberId: id };
const line = { priceDefinitionId: id, capacityPlanId: id, unitQuantity: "2", capacityQuantity: "3.500000" };

describe("CW-004F-C Order Commitment schemas", () => {
  it("normalizes NFKC text, trim and uppercase currency", () => {
    expect(createCommerceOrderSchema.parse({ ...order, customerReference: "  ＲＥＦ－１  ", currencyCode: " usd " })).toMatchObject({ customerReference: "REF-1", currencyCode: "USD" });
  });

  it("accepts only canonical positive BIGINT strings", () => {
    expect(addCommerceOrderLineSchema.parse({ ...line, unitQuantity: " 2 " }).unitQuantity).toBe("2");
    for (const value of [2, "0", "02", "-1", "1.0", "1e2", "9223372036854775808"]) expect(addCommerceOrderLineSchema.safeParse({ ...line, unitQuantity: value }).success).toBe(false);
  });

  it("accepts only positive NUMERIC(30,6) strings without exponent or negative zero", () => {
    expect(addCommerceOrderLineSchema.parse({ ...line, capacityQuantity: " 3.500000 " }).capacityQuantity).toBe("3.500000");
    for (const value of [3.5, "0", "-0", "01", "+1", "1e2", "1.1234567", `${"9".repeat(25)}.1`]) expect(addCommerceOrderLineSchema.safeParse({ ...line, capacityQuantity: value }).success).toBe(false);
  });

  it("requires a non-empty strict DRAFT header patch", () => {
    expect(updateCommerceOrderSchema.safeParse({}).success).toBe(false);
    expect(updateCommerceOrderSchema.parse({ customerReference: "  REF-2  " })).toEqual({ customerReference: "REF-2" });
  });

  it("requires lineExpectedVersion and one mutable Line field", () => {
    expect(updateCommerceOrderLineSchema.safeParse({ unitQuantity: "2" }).success).toBe(false);
    expect(updateCommerceOrderLineSchema.safeParse({ lineExpectedVersion: 1 }).success).toBe(false);
    expect(updateCommerceOrderLineSchema.parse({ lineExpectedVersion: 1, unitQuantity: "2" })).toEqual({ lineExpectedVersion: 1, unitQuantity: "2" });
    expect(removeCommerceOrderLineSchema.safeParse({}).success).toBe(false);
  });

  it("bounds human review and cancellation reasons", () => {
    expect(commerceOrderReasonSchema.safeParse({ reason: " " }).success).toBe(false);
    expect(commerceOrderReasonSchema.safeParse({ reason: "x".repeat(2001) }).success).toBe(false);
    expect(commerceOrderReasonSchema.parse({ reason: "  Human decision.  " })).toEqual({ reason: "Human decision." });
  });

  it("rejects Tenant, server and downstream execution fields", () => {
    for (const forbidden of ["organizationId", "tenantId", "status", "rowVersion", "totalAmountMinor", "activeLineCount", "orderContentHash", "payment", "paymentIntent", "invoice", "tax", "discount", "coupon", "refund", "shipment", "fulfillment", "delivery", "inventory", "stock", "externalOrderId", "externalPayload", "connectorCredential", "marketplace"]) {
      expect(createCommerceOrderSchema.safeParse({ ...order, [forbidden]: "forbidden" }).success).toBe(false);
      expect(addCommerceOrderLineSchema.safeParse({ ...line, [forbidden]: "forbidden" }).success).toBe(false);
    }
  });
});
