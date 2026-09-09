import { describe, expect, it } from "vitest";

import { deterministicUuid, requireRunId, runKey } from "./run-identity.js";

describe("CW-005A run identity", () => {
  it("is deterministic, auditable and valid for Idempotency-Key", () => {
    const first = deterministicUuid("pilot-001", "order.create");
    expect(deterministicUuid("pilot-001", "order.create")).toBe(first);
    expect(deterministicUuid("pilot-001", "order.other")).not.toBe(first);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    expect(runKey(requireRunId("pilot-001"), "catalog")).toBe("cw005a.pilot-001.catalog");
  });

  it("rejects ambiguous or uncontrolled run IDs", () => {
    for (const value of [undefined, "", "UPPER", "space value", "../pilot"]) expect(() => requireRunId(value)).toThrow();
  });
});
