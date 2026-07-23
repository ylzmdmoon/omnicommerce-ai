export type HealthStatus = "ok" | "degraded" | "unavailable";

export interface HealthResponse {
  status: HealthStatus;
  checks: Record<string, string>;
}

export interface ResponseMeta {
  correlationId: string;
}

export interface TenantContext {
  organizationId: string;
  actorId: string | null;
  correlationId: string;
}

export type PermissionKey = `${string}:${string}`;

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
}

export interface AuthenticatedOrganization {
  id: string;
  name: string;
  membershipId: string;
}

export interface AuthTokenResponse {
  data: {
    accessToken: string;
    tokenType: "Bearer";
    expiresInSeconds: number;
    user: AuthenticatedUser;
    organization: AuthenticatedOrganization;
  };
  meta: ResponseMeta;
}

export interface CurrentUserResponse {
  data: {
    user: AuthenticatedUser;
    organization: AuthenticatedOrganization;
    permissions: PermissionKey[];
  };
  meta: ResponseMeta;
}

export interface CurrentOrganizationResponse {
  data: AuthenticatedOrganization;
  meta: ResponseMeta;
}

export interface SystemInfoResponse {
  data: {
    version: string;
    environment: string;
    commit: string | null;
  };
  meta: ResponseMeta;
}
