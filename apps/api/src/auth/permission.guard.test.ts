import {
  ForbiddenException,
  type ExecutionContext
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { describe, expect, it } from "vitest";

import {
  REQUIRED_PERMISSIONS,
  RequirePermissions
} from "./auth.decorators.js";
import { PermissionGuard } from "./permission.guard.js";
import type {
  AuthenticatedRequest,
  AuthenticationContext
} from "./auth.types.js";

class PermissionFixture {
  @RequirePermissions("organization:view")
  protectedRoute(this: void): void {}
}

function executionContext(
  authentication: AuthenticationContext
): ExecutionContext {
  const request = { authentication } as AuthenticatedRequest;
  return {
    getHandler: () => PermissionFixture.prototype.protectedRoute,
    getClass: () => PermissionFixture,
    switchToHttp: () => ({
      getRequest: () => request
    })
  } as unknown as ExecutionContext;
}

function authentication(
  permissions: AuthenticationContext["permissions"]
): AuthenticationContext {
  return {
    user: {
      id: "bdcbe3eb-247f-4b70-b1cd-d88f920d6378",
      email: "fixture@example.invalid",
      displayName: "Fixture"
    },
    organization: {
      id: "445bff3b-2094-4672-8c7e-70cb676adbb0",
      name: "Fixture",
      membershipId: "c2f6f081-173c-4d83-bad6-7a24d070c76f"
    },
    sessionId: "b773b99d-e3cd-4f5c-88cf-6c789e640d69",
    permissions,
    tenant: {
      organizationId: "445bff3b-2094-4672-8c7e-70cb676adbb0",
      actorId: "bdcbe3eb-247f-4b70-b1cd-d88f920d6378",
      correlationId: "5f341b98-760d-4c6d-8219-b0f66a293c5c"
    }
  };
}

describe("PermissionGuard", () => {
  const reflector = new Reflector();
  const guard = new PermissionGuard(reflector);

  it("allows a stable resource:action permission", () => {
    expect(
      Reflect.getMetadata(
        REQUIRED_PERMISSIONS,
        PermissionFixture.prototype.protectedRoute
      )
    ).toEqual(["organization:view"]);
    expect(
      guard.canActivate(
        executionContext(authentication(["organization:view"]))
      )
    ).toBe(true);
  });

  it("denies an authenticated member without the permission", () => {
    expect(() =>
      guard.canActivate(executionContext(authentication(["product:view"])))
    ).toThrow(ForbiddenException);
  });
});
