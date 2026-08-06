import { describe, expect, it } from "vitest";

import { addCommerceAdapterDispatchLineSchema, commerceAdapterDispatchReasonSchema, createCommerceAdapterDispatchSchema, removeCommerceAdapterDispatchLineSchema, updateCommerceAdapterDispatchSchema } from "./commerce-dispatch.schemas.js";

const id = "11111111-1111-4111-8111-111111111111";
const dispatch = { orderId: id, adapterRequestId: id, dispatchKey: "dispatch.primary", operationKey: "order.upsert", targetKey: "erp.primary", dispatchParameters: { mappingProfileKey: "order.v1" }, ownerMemberId: id };

describe("CW-004F-D1 Commerce Dispatch schemas", () => {
  it("normalizes NFKC machine keys and recursively sorts canonical parameters", () => {
    expect(createCommerceAdapterDispatchSchema.parse({ ...dispatch, dispatchKey: "  ＤＩＳＰＡＴＣＨ．ＰＲＩＭＡＲＹ  ", operationKey: " ORDER.Upsert ", targetKey: " ERP.Primary ", dispatchParameters: { z: { b: 2, a: 1 }, a: true } })).toMatchObject({ dispatchKey: "dispatch.primary", operationKey: "order.upsert", targetKey: "erp.primary", dispatchParameters: { a: true, z: { a: 1, b: 2 } } });
  });
  it("requires an object, finite JSON values and depth no greater than twenty", () => {
    for (const value of [null, [], Number.NaN, Number.POSITIVE_INFINITY]) expect(createCommerceAdapterDispatchSchema.safeParse({ ...dispatch, dispatchParameters: value }).success).toBe(false);
    let deep: Record<string, unknown> = {}; for (let index = 0; index < 22; index++) deep = { nested: deep }; expect(createCommerceAdapterDispatchSchema.safeParse({ ...dispatch, dispatchParameters: deep }).success).toBe(false);
  });
  it("rejects every explicit network, secret and external payload key", () => {
    for (const key of ["url","uri","host","hostname","ip","port","username","password","token","apiKey","secret","authorization","cookie","privateKey","certificate","credential","externalPayload","rawRequest","rawResponse"]) expect(createCommerceAdapterDispatchSchema.safeParse({ ...dispatch, dispatchParameters: { [key]: "forbidden" } }).success).toBe(false);
  });
  it("requires a strict non-empty DRAFT patch", () => {
    expect(updateCommerceAdapterDispatchSchema.safeParse({}).success).toBe(false); expect(updateCommerceAdapterDispatchSchema.parse({ dispatchKey: " DISPATCH.Updated " })).toEqual({ dispatchKey: "dispatch.updated" }); expect(updateCommerceAdapterDispatchSchema.safeParse({ status: "READY" }).success).toBe(false);
  });
  it("requires an Order Line id and a positive lineExpectedVersion", () => {
    expect(addCommerceAdapterDispatchLineSchema.parse({ orderLineId: id })).toEqual({ orderLineId: id }); expect(removeCommerceAdapterDispatchLineSchema.safeParse({}).success).toBe(false); expect(removeCommerceAdapterDispatchLineSchema.safeParse({ lineExpectedVersion: 0 }).success).toBe(false);
  });
  it("bounds human review and cancellation reasons", () => {
    expect(commerceAdapterDispatchReasonSchema.safeParse({ reason: " " }).success).toBe(false); expect(commerceAdapterDispatchReasonSchema.safeParse({ reason: "x".repeat(2001) }).success).toBe(false); expect(commerceAdapterDispatchReasonSchema.parse({ reason: "  Human queue decision.  " })).toEqual({ reason: "Human queue decision." });
  });
  it("rejects Tenant, server-owned, execution and downstream commerce fields", () => {
    for (const key of ["organizationId","tenantId","status","rowVersion","orderVersion","orderStatus","orderContentHash","adapterRequestVersion","adapterRequestStatus","adapterRequestPayloadHash","dispatchManifestHash","dispatchContentHash","reviewedByMemberId","approvedAt","queuedAt","cancelledAt","ticketKey","payment","invoice","shipment","inventory","headers","rawResponse"]) expect(createCommerceAdapterDispatchSchema.safeParse({ ...dispatch, [key]: "forbidden" }).success).toBe(false);
  });
});
