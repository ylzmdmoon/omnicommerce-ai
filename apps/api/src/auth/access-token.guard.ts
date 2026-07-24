import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { PermissionKey } from "@omnicommerce/contracts";
import { getCorrelationId } from "@omnicommerce/observability";

import { IS_PUBLIC_ROUTE } from "./auth.decorators.js";
import { invalidToken } from "./auth.problem.js";
import { AuthPrismaService } from "./auth-prisma.service.js";
import type {
  AccessTokenClaims,
  AuthenticatedRequest
} from "./auth.types.js";
import { TokenService } from "./token.service.js";

@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    @Inject(Reflector)
    private readonly reflector: Reflector,
    @Inject(TokenService)
    private readonly tokens: TokenService,
    @Inject(AuthPrismaService)
    private readonly prisma: AuthPrismaService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(
      IS_PUBLIC_ROUTE,
      [context.getHandler(), context.getClass()]
    );
    if (isPublic === true) {
      return true;
    }

    const request =
      context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const match = /^Bearer ([^\s]+)$/u.exec(authorization ?? "");
    if (match?.[1] === undefined) {
      throw invalidToken();
    }

    let claims: AccessTokenClaims;
    try {
      claims = await this.tokens.verifyAccessToken(match[1]);
    } catch {
      throw invalidToken();
    }

    const correlationId =
      getCorrelationId() ??
      "00000000-0000-4000-8000-000000000000";
    const session = await this.prisma.withTenant(
      {
        organizationId: claims.organizationId,
        actorId: claims.userId,
        correlationId
      },
      (transaction) =>
        transaction.authSession.findUnique({
          where: { id: claims.sessionId },
          include: {
            membership: {
              include: {
                organization: true,
                user: true,
                memberRoles: {
                  include: {
                    role: {
                      include: {
                        permissions: true
                      }
                    }
                  }
                }
              }
            }
          }
        })
    );
    if (
      session === null ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now() ||
      session.userId !== claims.userId ||
      session.organizationId !== claims.organizationId ||
      session.membershipId !== claims.membershipId ||
      session.membership.status !== "ACTIVE" ||
      session.membership.user.status !== "ACTIVE" ||
      session.membership.organization.status !== "ACTIVE"
    ) {
      throw invalidToken();
    }

    const permissions = [
      ...new Set(
        session.membership.memberRoles.flatMap((memberRole) =>
          memberRole.role.permissions.map(
            (rolePermission) =>
              rolePermission.permissionKey as PermissionKey
          )
        )
      )
    ].sort();
    request.authentication = {
      user: {
        id: session.membership.user.id,
        email: session.membership.user.emailNormalized,
        displayName: session.membership.user.displayName
      },
      organization: {
        id: session.membership.organization.id,
        name: session.membership.organization.name,
        membershipId: session.membership.id
      },
      sessionId: session.id,
      permissions,
      tenant: {
        organizationId: session.organizationId,
        actorId: session.userId,
        correlationId
      }
    };
    return true;
  }
}
