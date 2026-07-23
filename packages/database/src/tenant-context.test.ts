import { describe, expect, it } from "vitest";

import {
  TenantBoundaryError,
  assertTenantResource
} from "@omnicommerce/database/tenant-context";

const context = {
  organizationId: "b65036f0-006a-4781-8684-cde395839007",
  actorId: "4ec94f46-4c01-462f-a1ba-d270f3e654dc",
  correlationId: "5f341b98-760d-4c6d-8219-b0f66a293c5c"
};

describe("tenant context", () => {
  it("accepts a resource in the active organization", () => {
    expect(() =>
      assertTenantResource(context, context.organizationId)
    ).not.toThrow();
  });

  it("rejects a resource from another organization", () => {
    expect(() =>
      assertTenantResource(
        context,
        "171740ec-65c5-4539-8932-051ca1e63d41"
      )
    ).toThrow(TenantBoundaryError);
  });
});
