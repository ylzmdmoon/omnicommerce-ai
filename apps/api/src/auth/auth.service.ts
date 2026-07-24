import { createHash, randomUUID } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import type { ApiConfig } from "@omnicommerce/config";
import type {
  AuthTokenResponse,
  AuthenticatedOrganization,
  AuthenticatedUser,
  TenantContext
} from "@omnicommerce/contracts";
import { Prisma } from "@omnicommerce/database";

import { API_CONFIG } from "../config.js";
import {
  AUTH_AUDIT_ACTIONS,
  AuthAuditService
} from "./auth-audit.service.js";
import {
  invalidCredentials,
  invalidToken,
  loginRateLimited
} from "./auth.problem.js";
import { AuthPrismaService } from "./auth-prisma.service.js";
import type { LoginInput } from "./auth.schemas.js";
import type { RequestMetadata } from "./auth.types.js";
import { LoginThrottleService } from "./login-throttle.service.js";
import { PasswordService } from "./password.service.js";
import { TokenService } from "./token.service.js";

const sessionIdentityInclude = Prisma.validator<Prisma.AuthSessionInclude>()({
  membership: {
    include: {
      organization: true,
      user: true
    }
  }
});

type SessionIdentity = Prisma.AuthSessionGetPayload<{
  include: typeof sessionIdentityInclude;
}>;

interface IssuedAuthentication {
  response: AuthTokenResponse;
  refreshToken: string;
}

class RefreshRotationConflict extends Error {}

@Injectable()
export class AuthService {
  constructor(
    @Inject(AuthPrismaService)
    private readonly prisma: AuthPrismaService,
    @Inject(PasswordService)
    private readonly passwords: PasswordService,
    @Inject(TokenService)
    private readonly tokens: TokenService,
    @Inject(AuthAuditService)
    private readonly audit: AuthAuditService,
    @Inject(LoginThrottleService)
    private readonly loginThrottle: LoginThrottleService,
    @Inject(API_CONFIG) private readonly config: ApiConfig
  ) {}

  async login(
    input: LoginInput,
    metadata: RequestMetadata
  ): Promise<IssuedAuthentication> {
    const emailNormalized = input.email.normalize("NFKC").toLowerCase();
    const [organization, user] = await this.withTenant(
      input.organizationId,
      null,
      metadata,
      (transaction) =>
        Promise.all([
          transaction.organization.findUnique({
            where: { id: input.organizationId }
          }),
          transaction.userAccount.findUnique({
            where: { emailNormalized },
            include: {
              memberships: {
                where: { organizationId: input.organizationId },
                include: { organization: true }
              }
            }
          })
        ])
    );
    const membership = user?.memberships[0];
    if (
      await this.loginThrottle.isBlocked(
        input.organizationId,
        emailNormalized,
        metadata
      )
    ) {
      if (organization !== null) {
        await this.withTenant(
          organization.id,
          null,
          metadata,
          (transaction) =>
            this.audit.record(transaction, {
              organizationId: organization.id,
              actorId: null,
              action: AUTH_AUDIT_ACTIONS.loginFailed,
              resourceId: user?.id ?? null,
              outcome: "failure",
              reason: "RATE_LIMITED",
              metadata,
              details: {
                emailFingerprint:
                  this.emailFingerprint(emailNormalized)
              }
            })
        );
      }
      throw loginRateLimited();
    }
    const passwordValid = await this.passwords.verifyPassword(
      input.password,
      user?.passwordHash ?? null
    );
    const failureReason = !passwordValid
      ? "INVALID_CREDENTIALS"
      : user?.status !== "ACTIVE"
        ? "ACCOUNT_INACTIVE"
        : membership === undefined
          ? "MEMBERSHIP_NOT_FOUND"
          : membership.status !== "ACTIVE"
            ? "MEMBERSHIP_INACTIVE"
            : organization?.status !== "ACTIVE"
              ? "ORGANIZATION_INACTIVE"
              : null;

    if (
      failureReason !== null ||
      user === null ||
      membership === undefined ||
      organization === null
    ) {
      if (organization !== null) {
        await this.withTenant(
          organization.id,
          null,
          metadata,
          (transaction) =>
            this.audit.record(transaction, {
              organizationId: organization.id,
              actorId: null,
              action: AUTH_AUDIT_ACTIONS.loginFailed,
              resourceId: user?.id ?? null,
              outcome: "failure",
              reason: failureReason ?? "INVALID_CREDENTIALS",
              metadata,
              details: {
                emailFingerprint:
                  this.emailFingerprint(emailNormalized)
              }
            })
        );
      }
      await this.loginThrottle.recordFailure(
        input.organizationId,
        emailNormalized,
        metadata
      );
      throw invalidCredentials();
    }

    const sessionId = randomUUID();
    const familyId = randomUUID();
    const refreshToken = this.tokens.createRefreshToken(sessionId);
    const expiresAt = this.refreshExpiry();

    await this.loginThrottle.clear(
      organization.id,
      emailNormalized,
      metadata
    );
    await this.withTenant(
      organization.id,
      user.id,
      metadata,
      async (transaction) => {
        await transaction.authSession.create({
          data: {
            id: sessionId,
            organizationId: organization.id,
            membershipId: membership.id,
            userId: user.id,
            refreshTokenHash: this.tokens.hashRefreshToken(refreshToken),
            familyId,
            expiresAt
          }
        });
        await transaction.userAccount.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() }
        });
        await this.audit.record(transaction, {
          organizationId: organization.id,
          actorId: user.id,
          action: AUTH_AUDIT_ACTIONS.loginSucceeded,
          resourceId: sessionId,
          outcome: "success",
          metadata
        });
      }
    );

    return {
      refreshToken,
      response: await this.tokenResponse(
        {
          user: {
            id: user.id,
            email: user.emailNormalized,
            displayName: user.displayName
          },
          organization: {
            id: organization.id,
            name: organization.name,
            membershipId: membership.id
          },
          sessionId
        },
        metadata.correlationId
      )
    };
  }

  async refresh(
    refreshToken: string,
    metadata: RequestMetadata
  ): Promise<IssuedAuthentication> {
    const sessionId = this.tokens.refreshSessionId(refreshToken);
    if (sessionId === null) {
      throw invalidToken();
    }

    const organizationId =
      await this.prisma.resolveAuthSessionTenant(sessionId);
    if (organizationId === null) {
      throw invalidToken();
    }
    const session = await this.withTenant(
      organizationId,
      null,
      metadata,
      (transaction) =>
        transaction.authSession.findUnique({
          where: { id: sessionId },
          include: sessionIdentityInclude
        })
    );
    if (session === null) {
      throw invalidToken();
    }

    const hashMatches = this.tokens.refreshTokenMatches(
      refreshToken,
      session.refreshTokenHash
    );
    if (!hashMatches) {
      await this.recordRefreshFailure(
        session,
        metadata,
        "TOKEN_MISMATCH",
        false
      );
      throw invalidToken();
    }
    if (session.revokedAt !== null) {
      await this.recordRefreshFailure(
        session,
        metadata,
        "TOKEN_REUSED",
        true
      );
      throw invalidToken();
    }
    if (session.expiresAt.getTime() <= Date.now()) {
      await this.recordRefreshFailure(
        session,
        metadata,
        "TOKEN_EXPIRED",
        false
      );
      throw invalidToken();
    }
    if (
      session.membership.user.status !== "ACTIVE" ||
      session.membership.status !== "ACTIVE" ||
      session.membership.organization.status !== "ACTIVE"
    ) {
      await this.recordRefreshFailure(
        session,
        metadata,
        "IDENTITY_INACTIVE",
        true
      );
      throw invalidToken();
    }

    const replacementId = randomUUID();
    const replacementToken = this.tokens.createRefreshToken(replacementId);
    const replacementExpiresAt = this.refreshExpiry();
    const now = new Date();

    try {
      await this.withTenant(
        session.organizationId,
        session.userId,
        metadata,
        async (transaction) => {
          await transaction.authSession.create({
            data: {
              id: replacementId,
              organizationId: session.organizationId,
              membershipId: session.membershipId,
              userId: session.userId,
              refreshTokenHash:
                this.tokens.hashRefreshToken(replacementToken),
              familyId: session.familyId,
              expiresAt: replacementExpiresAt
            }
          });
          const revoked = await transaction.authSession.updateMany({
            where: {
              id: session.id,
              revokedAt: null,
              expiresAt: { gt: now }
            },
            data: {
              revokedAt: now,
              lastUsedAt: now,
              replacedBySessionId: replacementId
            }
          });
          if (revoked.count !== 1) {
            throw new RefreshRotationConflict();
          }
          await this.audit.record(transaction, {
            organizationId: session.organizationId,
            actorId: session.userId,
            action: AUTH_AUDIT_ACTIONS.refreshSucceeded,
            resourceId: replacementId,
            outcome: "success",
            metadata,
            details: { previousSessionId: session.id }
          });
        }
      );
    } catch (error) {
      if (!(error instanceof RefreshRotationConflict)) {
        throw error;
      }
      await this.recordRefreshFailure(
        session,
        metadata,
        "TOKEN_REUSED",
        true
      );
      throw invalidToken();
    }

    return {
      refreshToken: replacementToken,
      response: await this.tokenResponse(
        {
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
          sessionId: replacementId
        },
        metadata.correlationId
      )
    };
  }

  async logout(
    refreshToken: string | null,
    metadata: RequestMetadata
  ): Promise<void> {
    if (refreshToken === null) {
      return;
    }
    const sessionId = this.tokens.refreshSessionId(refreshToken);
    if (sessionId === null) {
      return;
    }
    const organizationId =
      await this.prisma.resolveAuthSessionTenant(sessionId);
    if (organizationId === null) {
      return;
    }
    const session = await this.withTenant(
      organizationId,
      null,
      metadata,
      (transaction) =>
        transaction.authSession.findUnique({
          where: { id: sessionId }
        })
    );
    if (
      session === null ||
      !this.tokens.refreshTokenMatches(
        refreshToken,
        session.refreshTokenHash
      )
    ) {
      return;
    }

    await this.withTenant(
      session.organizationId,
      session.userId,
      metadata,
      async (transaction) => {
        await transaction.authSession.updateMany({
          where: { id: session.id, revokedAt: null },
          data: {
            revokedAt: new Date(),
            lastUsedAt: new Date()
          }
        });
        await this.audit.record(transaction, {
          organizationId: session.organizationId,
          actorId: session.userId,
          action: AUTH_AUDIT_ACTIONS.logout,
          resourceId: session.id,
          outcome: "success",
          metadata
        });
      }
    );
  }

  private async recordRefreshFailure(
    session: SessionIdentity,
    metadata: RequestMetadata,
    reason: string,
    revokeFamily: boolean
  ): Promise<void> {
    await this.withTenant(
      session.organizationId,
      session.userId,
      metadata,
      async (transaction) => {
        if (revokeFamily) {
          await transaction.authSession.updateMany({
            where: {
              familyId: session.familyId,
              revokedAt: null
            },
            data: { revokedAt: new Date() }
          });
        } else if (reason === "TOKEN_EXPIRED") {
          await transaction.authSession.updateMany({
            where: { id: session.id, revokedAt: null },
            data: { revokedAt: new Date() }
          });
        }
        await this.audit.record(transaction, {
          organizationId: session.organizationId,
          actorId: null,
          action: AUTH_AUDIT_ACTIONS.refreshFailed,
          resourceId: session.id,
          outcome: "failure",
          reason,
          metadata
        });
      }
    );
  }

  private withTenant<T>(
    organizationId: string,
    actorId: string | null,
    metadata: RequestMetadata,
    work: (transaction: Prisma.TransactionClient) => Promise<T>
  ): Promise<T> {
    const tenant: TenantContext = {
      organizationId,
      actorId,
      correlationId: metadata.correlationId
    };
    return this.prisma.withTenant(tenant, work);
  }

  private async tokenResponse(
    identity: {
      user: AuthenticatedUser;
      organization: AuthenticatedOrganization;
      sessionId: string;
    },
    correlationId: string
  ): Promise<AuthTokenResponse> {
    const accessToken = await this.tokens.issueAccessToken({
      userId: identity.user.id,
      sessionId: identity.sessionId,
      organizationId: identity.organization.id,
      membershipId: identity.organization.membershipId
    });

    return {
      data: {
        accessToken,
        tokenType: "Bearer",
        expiresInSeconds: this.config.AUTH_ACCESS_TOKEN_TTL_SECONDS,
        user: identity.user,
        organization: identity.organization
      },
      meta: { correlationId }
    };
  }

  private refreshExpiry(): Date {
    return new Date(
      Date.now() + this.config.AUTH_REFRESH_TOKEN_TTL_SECONDS * 1000
    );
  }

  private emailFingerprint(emailNormalized: string): string {
    return createHash("sha256")
      .update(emailNormalized, "utf8")
      .digest("hex")
      .slice(0, 16);
  }
}
