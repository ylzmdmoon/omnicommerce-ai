-- Align CW-004D tenant policies with the accepted CW-004A tenant function.
-- The prior policies already denied missing/cross-tenant context; this
-- forward migration standardizes the predicate inspected by the RLS manifest.

DO $$
DECLARE
  table_name text;
  policy_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'knowledge_fact_record',
    'knowledge_fact_revision',
    'knowledge_evidence',
    'knowledge_evidence_revision',
    'knowledge_fact_evidence_link',
    'knowledge_evidence_document_link',
    'governance_stewardship_assignment',
    'governance_review_task',
    'governance_review_decision',
    'governance_data_quality_issue'
  ]
  LOOP
    policy_name := 'tenant_isolation_' || table_name;
    EXECUTE format('DROP POLICY %I ON %I', policy_name, table_name);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL TO omnicommerce_app
       USING (organization_id = platform_current_tenant_id())
       WITH CHECK (organization_id = platform_current_tenant_id())',
      policy_name,
      table_name
    );
  END LOOP;
END;
$$;
