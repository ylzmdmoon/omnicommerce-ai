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

export interface SystemInfoResponse {
  data: {
    version: string;
    environment: string;
    commit: string | null;
  };
  meta: ResponseMeta;
}
