import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { PermissionKey } from "@omnicommerce/contracts";

import { REQUIRED_PERMISSIONS } from "./auth.decorators.js";
import { permissionDenied } from "./auth.problem.js";
import type { AuthenticatedRequest } from "./auth.types.js";

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required =
      this.reflector.getAllAndOverride<PermissionKey[]>(
        REQUIRED_PERMISSIONS,
        [context.getHandler(), context.getClass()]
      ) ?? [];
    if (required.length === 0) {
      return true;
    }

    const request =
      context.switchToHttp().getRequest<AuthenticatedRequest>();
    const granted = new Set(request.authentication?.permissions ?? []);
    if (!required.every((permission) => granted.has(permission))) {
      throw permissionDenied();
    }
    return true;
  }
}
