import type {
  AuthenticatedOrganization,
  AuthenticatedUser,
  PermissionKey,
  TenantContext
} from "@omnicommerce/contracts";
import type { Request } from "express";

export interface AccessTokenClaims {
  userId: string;
  sessionId: string;
  organizationId: string;
  membershipId: string;
}

export interface AuthenticationContext {
  user: AuthenticatedUser;
  organization: AuthenticatedOrganization;
  sessionId: string;
  permissions: PermissionKey[];
  tenant: TenantContext;
}

export interface AuthenticatedRequest extends Request {
  authentication?: AuthenticationContext;
}

export interface RequestMetadata {
  correlationId: string;
  sourceIp: string | null;
  userAgent: string | null;
}
