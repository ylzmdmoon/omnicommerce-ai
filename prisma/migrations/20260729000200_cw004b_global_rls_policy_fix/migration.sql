-- CW-004B forward fix: GLOBAL Schema Registry rows are readable but never
-- writable by the omnicommerce_app tenant policy role.

DROP POLICY "tenant_or_global_schema_attribute_definition"
ON "schema_attribute_definition";
DROP POLICY "tenant_or_global_schema_schema_pack"
ON "schema_schema_pack";
DROP POLICY "tenant_or_global_schema_schema_pack_version"
ON "schema_schema_pack_version";
DROP POLICY "tenant_or_global_schema_attribute_requirement"
ON "schema_attribute_requirement";

CREATE POLICY "schema_attribute_definition_select"
ON "schema_attribute_definition" FOR SELECT TO omnicommerce_app
USING (
  "organization_id" IS NULL
  OR "organization_id" = platform_current_tenant_id()
);
CREATE POLICY "schema_attribute_definition_insert"
ON "schema_attribute_definition" FOR INSERT TO omnicommerce_app
WITH CHECK (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);
CREATE POLICY "schema_attribute_definition_update"
ON "schema_attribute_definition" FOR UPDATE TO omnicommerce_app
USING (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
)
WITH CHECK (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);
CREATE POLICY "schema_attribute_definition_delete"
ON "schema_attribute_definition" FOR DELETE TO omnicommerce_app
USING (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);

CREATE POLICY "schema_schema_pack_select"
ON "schema_schema_pack" FOR SELECT TO omnicommerce_app
USING (
  "organization_id" IS NULL
  OR "organization_id" = platform_current_tenant_id()
);
CREATE POLICY "schema_schema_pack_insert"
ON "schema_schema_pack" FOR INSERT TO omnicommerce_app
WITH CHECK (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);
CREATE POLICY "schema_schema_pack_update"
ON "schema_schema_pack" FOR UPDATE TO omnicommerce_app
USING (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
)
WITH CHECK (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);
CREATE POLICY "schema_schema_pack_delete"
ON "schema_schema_pack" FOR DELETE TO omnicommerce_app
USING (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);

CREATE POLICY "schema_schema_pack_version_select"
ON "schema_schema_pack_version" FOR SELECT TO omnicommerce_app
USING (
  "organization_id" IS NULL
  OR "organization_id" = platform_current_tenant_id()
);
CREATE POLICY "schema_schema_pack_version_insert"
ON "schema_schema_pack_version" FOR INSERT TO omnicommerce_app
WITH CHECK (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);
CREATE POLICY "schema_schema_pack_version_update"
ON "schema_schema_pack_version" FOR UPDATE TO omnicommerce_app
USING (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
)
WITH CHECK (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);
CREATE POLICY "schema_schema_pack_version_delete"
ON "schema_schema_pack_version" FOR DELETE TO omnicommerce_app
USING (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);

CREATE POLICY "schema_attribute_requirement_select"
ON "schema_attribute_requirement" FOR SELECT TO omnicommerce_app
USING (
  "organization_id" IS NULL
  OR "organization_id" = platform_current_tenant_id()
);
CREATE POLICY "schema_attribute_requirement_insert"
ON "schema_attribute_requirement" FOR INSERT TO omnicommerce_app
WITH CHECK (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);
CREATE POLICY "schema_attribute_requirement_update"
ON "schema_attribute_requirement" FOR UPDATE TO omnicommerce_app
USING (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
)
WITH CHECK (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);
CREATE POLICY "schema_attribute_requirement_delete"
ON "schema_attribute_requirement" FOR DELETE TO omnicommerce_app
USING (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);
