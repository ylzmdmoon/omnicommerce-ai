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
  causationId?: string | null;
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

export type OperationStatus =
  | "PENDING"
  | "RUNNING"
  | "SUCCEEDED"
  | "FAILED"
  | "CANCELLED";

export interface OperationStatusResponse {
  data: {
    operationId: string;
    operationType: string;
    status: OperationStatus;
    consistency: "EVENTUAL";
    createdAt: string;
    updatedAt: string;
    errorCode: string | null;
  };
  meta: ResponseMeta;
}

export interface IntegrationEventEnvelope {
  specversion: "1.0";
  id: string;
  source: string;
  type: string;
  subject: string;
  time: string;
  tenantid: string;
  eventversion: number;
  aggregateversion: number;
  correlationid: string;
  causationid: string | null;
  classification: string;
  data: unknown;
}

export interface SystemInfoResponse {
  data: {
    version: string;
    environment: string;
    commit: string | null;
  };
  meta: ResponseMeta;
}
