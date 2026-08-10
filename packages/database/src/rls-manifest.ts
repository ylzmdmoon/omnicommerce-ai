export const TENANT_GUC = "app.current_organization_id";
export const RLS_POLICY_ROLE = "omnicommerce_app";

export interface RlsManifestEntry {
  table: string;
  tenantColumn: "id" | "organization_id";
  policy?: string;
  commandPolicies?: {
    select: string;
    insert: string;
    update: string;
    delete: string;
  };
  visibility?: "TENANT_ONLY" | "TENANT_OR_GLOBAL";
}

export const RLS_MANIFEST: readonly RlsManifestEntry[] = [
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
  },
  {
    table: "platform_external_identifier",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_platform_external_identifier"
  },
  {
    table: "party_party",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_party_party"
  },
  {
    table: "party_facility",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_party_facility"
  },
  {
    table: "party_brand",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_party_brand"
  },
  {
    table: "catalog_product_family",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_catalog_product_family"
  },
  {
    table: "catalog_product_design",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_catalog_product_design"
  },
  {
    table: "catalog_product_design_revision",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_catalog_product_design_revision"
  },
  {
    table: "catalog_product_model",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_catalog_product_model"
  },
  {
    table: "catalog_product_variant",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_catalog_product_variant"
  },
  {
    table: "catalog_variant_axis_value",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_catalog_variant_axis_value"
  },
  {
    table: "catalog_trade_item",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_catalog_trade_item"
  },
  {
    table: "schema_attribute_definition",
    tenantColumn: "organization_id",
    commandPolicies: {
      select: "schema_attribute_definition_select",
      insert: "schema_attribute_definition_insert",
      update: "schema_attribute_definition_update",
      delete: "schema_attribute_definition_delete"
    },
    visibility: "TENANT_OR_GLOBAL"
  },
  {
    table: "schema_schema_pack",
    tenantColumn: "organization_id",
    commandPolicies: {
      select: "schema_schema_pack_select",
      insert: "schema_schema_pack_insert",
      update: "schema_schema_pack_update",
      delete: "schema_schema_pack_delete"
    },
    visibility: "TENANT_OR_GLOBAL"
  },
  {
    table: "schema_schema_pack_version",
    tenantColumn: "organization_id",
    commandPolicies: {
      select: "schema_schema_pack_version_select",
      insert: "schema_schema_pack_version_insert",
      update: "schema_schema_pack_version_update",
      delete: "schema_schema_pack_version_delete"
    },
    visibility: "TENANT_OR_GLOBAL"
  },
  {
    table: "schema_attribute_requirement",
    tenantColumn: "organization_id",
    commandPolicies: {
      select: "schema_attribute_requirement_select",
      insert: "schema_attribute_requirement_insert",
      update: "schema_attribute_requirement_update",
      delete: "schema_attribute_requirement_delete"
    },
    visibility: "TENANT_OR_GLOBAL"
  },
  {
    table: "asset_storage_object",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_asset_storage_object"
  },
  {
    table: "asset_digital_asset",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_asset_digital_asset"
  },
  {
    table: "asset_asset_version",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_asset_asset_version"
  },
  {
    table: "asset_asset_subject_link",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_asset_asset_subject_link"
  },
  {
    table: "asset_document",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_asset_document"
  },
  {
    table: "asset_document_version",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_asset_document_version"
  },
  {
    table: "asset_document_representation",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_asset_document_representation"
  },
  {
    table: "asset_source_anchor",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_asset_source_anchor"
  },
  {
    table: "ingestion_import_batch",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_ingestion_import_batch"
  },
  {
    table: "ingestion_import_row",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_ingestion_import_row"
  },
  {
    table: "ingestion_import_candidate",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_ingestion_import_candidate"
  },
  {
    table: "ingestion_import_issue",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_ingestion_import_issue"
  },
  {
    table: "knowledge_fact_record",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_knowledge_fact_record"
  },
  {
    table: "knowledge_fact_revision",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_knowledge_fact_revision"
  },
  {
    table: "knowledge_evidence",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_knowledge_evidence"
  },
  {
    table: "knowledge_evidence_revision",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_knowledge_evidence_revision"
  },
  {
    table: "knowledge_fact_evidence_link",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_knowledge_fact_evidence_link"
  },
  {
    table: "knowledge_evidence_document_link",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_knowledge_evidence_document_link"
  },
  {
    table: "governance_stewardship_assignment",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_governance_stewardship_assignment"
  },
  {
    table: "governance_review_task",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_governance_review_task"
  },
  {
    table: "governance_review_decision",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_governance_review_decision"
  },
  {
    table: "governance_data_quality_issue",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_governance_data_quality_issue"
  },
  {
    table: "ai_task_definition",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_ai_task_definition"
  },
  {
    table: "ai_prompt_version",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_ai_prompt_version"
  },
  {
    table: "ai_run",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_ai_run"
  },
  {
    table: "ai_context_snapshot",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_ai_context_snapshot"
  },
  {
    table: "ai_output_candidate",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_ai_output_candidate"
  },
  {
    table: "ai_usage_record",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_ai_usage_record"
  },
  {
    table: "market_market",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_market_market"
  },
  {
    table: "market_segment",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_market_segment"
  },
  {
    table: "market_channel",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_market_channel"
  },
  {
    table: "market_observation",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_market_observation"
  },
  {
    table: "opportunity_candidate",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_opportunity_candidate"
  },
  {
    table: "opportunity_hypothesis",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_opportunity_hypothesis"
  },
  {
    table: "opportunity_support_link",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_opportunity_support_link"
  },
  {
    table: "opportunity_assessment",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_opportunity_assessment"
  },
  {
    table: "experiment_experiment",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_experiment_experiment"
  },
  {
    table: "experiment_run",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_experiment_run"
  },
  {
    table: "experiment_measurement",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_experiment_measurement"
  },
  {
    table: "experiment_learning",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_experiment_learning"
  },
  {
    table: "commerce_intent",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_intent"
  },
  {
    table: "commerce_adapter_request",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_adapter_request"
  },
  {
    table: "commerce_catalog_item",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_catalog_item"
  },
  {
    table: "commerce_offer",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_offer"
  },
  {
    table: "commerce_price_definition",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_price_definition"
  },
  {
    table: "commerce_capacity_plan",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_capacity_plan"
  },
  {
    table: "commerce_order",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_order"
  },
  {
    table: "commerce_order_line",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_order_line"
  },
  {
    table: "commerce_capacity_reservation",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_capacity_reservation"
  },
  {
    table: "commerce_adapter_dispatch",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_adapter_dispatch"
  },
  {
    table: "commerce_adapter_dispatch_line",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_adapter_dispatch_line"
  },
  {
    table: "commerce_execution_ticket",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_execution_ticket"
  },
  {
    table: "commerce_execution_profile",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_execution_profile"
  },
  {
    table: "commerce_execution_attempt",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_execution_attempt"
  },
  {
    table: "commerce_execution_reconciliation_case",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_execution_reconciliation_case"
  },
  {
    table: "commerce_execution_reconciliation_evidence",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_execution_reconciliation_evidence"
  },
  {
    table: "commerce_execution_retry_authorization",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_execution_retry_authorization"
  },
  {
    table: "commerce_execution_retry_evidence",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_execution_retry_evidence"
  },
  {
    table: "commerce_execution_ticket_lineage",
    tenantColumn: "organization_id",
    policy: "tenant_isolation_commerce_execution_ticket_lineage"
  }
];
