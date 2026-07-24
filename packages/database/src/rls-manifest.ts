export const TENANT_GUC = "app.current_organization_id";
export const RLS_POLICY_ROLE = "omnicommerce_app";

export interface RlsManifestEntry {
  table: string;
  tenantColumn: "id" | "organization_id";
  policy: string;
}

export const RLS_MANIFEST = [
  {
    table: "organization",
    tenantColumn: "id",
    policy: "tenant_isolation_organization"
  },
  {
    table: "organization_member",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_organization_member"
  },
  {
    table: "role",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_role"
  },
  {
    table: "role_permission",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_role_permission"
  },
  {
    table: "member_role",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_member_role"
  },
  {
    table: "auth_session",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_auth_session"
  },
  {
    table: "audit_event",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_audit_event"
  },
  {
    table: "platform_outbox_event",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_platform_outbox_event"
  },
  {
    table: "platform_entity_revision",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_platform_entity_revision"
  },
  {
    table: "platform_idempotency_record",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_platform_idempotency_record"
  },
  {
    table: "platform_inbox_message",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_platform_inbox_message"
  },
  {
    table: "platform_background_job",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_platform_background_job"
  },
  {
    table: "platform_job_attempt",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_platform_job_attempt"
  }
] as const satisfies readonly RlsManifestEntry[];
