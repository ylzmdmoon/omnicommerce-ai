import { describe, expect, it } from "vitest";

import { commerceExecutionProfileReasonSchema, createCommerceExecutionProfileSchema, updateCommerceExecutionProfileSchema } from "./commerce-execution.schemas.js";

const id = "11111111-1111-4111-8111-111111111111";
const profile = { targetKey: "erp.primary", operationKey: "order.upsert", host: "api.partner.example", path: "/v1/orders", authMode: "BEARER_TOKEN" as const, credentialRef: "partner.primary", requestBuilderKey: "order.v1", responseParserKey: "order.v1", ownerMemberId: id };

describe("CW-004F-D2A Execution Profile schemas", () => {
  it("normalizes machine keys, host, path and credential aliases with bounded defaults", () => {
    expect(createCommerceExecutionProfileSchema.parse({ ...profile, targetKey: " ERP.Primary ", operationKey: " ORDER.Upsert ", host: " API.Partner.Example. ", path: " /v1/orders ", credentialRef: " PARTNER.Primary " })).toMatchObject({ targetKey: "erp.primary", operationKey: "order.upsert", host: "api.partner.example", path: "/v1/orders", credentialRef: "partner.primary", requestTimeoutMs: 10_000, maxRequestBytes: 262_144, maxResponseBytes: 1_048_576 });
  });

  it("rejects canonical and non-canonical IP literals without rejecting numeric DNS labels", () => {
    for (const host of ["127.0.0.1", "127.1", "127.0.1", "2130706433", "0177.0.0.1", "0177.1", "0x7f000001", "0x7f.0.0.1", "0x7f.1", "::1", "[::1]", "2001:db8::1", "localhost", "api.localhost", "api.local", "api.lan", "api.home", "api.internal", "bad_host.example"]) expect(createCommerceExecutionProfileSchema.safeParse({ ...profile, host }).success).toBe(false);
    for (const host of ["api.partner.example", "api1.partner.example", "123.api.example"]) expect(createCommerceExecutionProfileSchema.parse({ ...profile, host })).toMatchObject({ host });
  });

  it("rejects unsafe paths including decoded and multiply encoded traversal", () => {
    for (const path of ["orders", "//orders", "/v1//orders", "/v1/../orders", "/v1/%2e%2e/orders", "/v1/%252e/orders", "/v1%2f..%2fadmin", "/v1%2F..%2Fadmin", "/v1%5c..%5cadmin", "/v1%5C..%5Cadmin", "/v1%252f..%252fadmin", "/v1%255c..%255cadmin", "/v1%25252f..%25252fadmin", "/v1/%0d%0aheader", "/v1/%250d%250aheader", "/v1/%00/orders", "/v1/%257f/orders", "/orders?q=1", "/orders#part", "/orders\\next"]) expect(createCommerceExecutionProfileSchema.safeParse({ ...profile, path }).success).toBe(false);
  });

  it("enforces auth-mode combinations and rejects credential-shaped values", () => {
    expect(createCommerceExecutionProfileSchema.safeParse({ ...profile, authMode: "NONE", credentialRef: "partner.primary" }).success).toBe(false);
    expect(createCommerceExecutionProfileSchema.safeParse({ ...profile, credentialRef: null }).success).toBe(false);
    expect(createCommerceExecutionProfileSchema.safeParse({ ...profile, credentialRef: "aaa.bbb.ccc" }).success).toBe(false);
    expect(createCommerceExecutionProfileSchema.parse({ ...profile, authMode: "NONE", credentialRef: null }).credentialRef).toBeNull();
  });

  it("bounds runtime limits and excludes a caller-controlled port", () => {
    for (const patch of [{ requestTimeoutMs: 999 }, { requestTimeoutMs: 30_001 }, { maxRequestBytes: 1_023 }, { maxRequestBytes: 1_048_577 }, { maxResponseBytes: 1_023 }, { maxResponseBytes: 8_388_609 }, { port: 443 }]) expect(createCommerceExecutionProfileSchema.safeParse({ ...profile, ...patch }).success).toBe(false);
  });

  it("requires a strict non-empty DRAFT patch and rejects secret or server-owned fields", () => {
    expect(updateCommerceExecutionProfileSchema.safeParse({}).success).toBe(false);
    expect(updateCommerceExecutionProfileSchema.parse({ targetKey: " ERP.Secondary " })).toEqual({ targetKey: "erp.secondary" });
    for (const key of ["organizationId", "tenantId", "status", "rowVersion", "port", "secret", "token", "password", "authorization", "headers", "rawRequest", "rawResponse", "executionAttempt"]) expect(createCommerceExecutionProfileSchema.safeParse({ ...profile, [key]: "forbidden" }).success).toBe(false);
  });

  it("requires trimmed bounded human review and disable reasons", () => {
    expect(commerceExecutionProfileReasonSchema.safeParse({ reason: " " }).success).toBe(false);
    expect(commerceExecutionProfileReasonSchema.safeParse({ reason: "x".repeat(2001) }).success).toBe(false);
    expect(commerceExecutionProfileReasonSchema.parse({ reason: "  Human configuration decision.  " })).toEqual({ reason: "Human configuration decision." });
  });
});
