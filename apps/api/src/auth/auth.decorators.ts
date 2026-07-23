import {
  createParamDecorator,
  SetMetadata,
  type ExecutionContext
} from "@nestjs/common";
import type { PermissionKey } from "@omnicommerce/contracts";

import type {
  AuthenticatedRequest,
  AuthenticationContext
} from "./auth.types.js";

export const IS_PUBLIC_ROUTE = "authentication:is-public";
export const REQUIRED_PERMISSIONS = "authentication:required-permissions";

export const Public = (): MethodDecorator & ClassDecorator =>
  SetMetadata(IS_PUBLIC_ROUTE, true);

export const RequirePermissions = (
  ...permissions: PermissionKey[]
): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRED_PERMISSIONS, permissions);

export const CurrentAuthentication = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticationContext => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.authentication === undefined) {
      throw new Error("Authentication context is unavailable");
    }
    return request.authentication;
  }
);
