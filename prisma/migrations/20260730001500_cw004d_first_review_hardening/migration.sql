CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "knowledge_fact_revision"
  ADD COLUMN "value_canonical" text;

ALTER TABLE "governance_data_quality_issue"
  ADD COLUMN "acknowledged_by_member_id" uuid,
  ADD COLUMN "resolved_by_member_id" uuid,
  ADD COLUMN "resolution_reason" text;

ALTER TABLE "governance_data_quality_issue"
  ADD CONSTRAINT "governance_data_quality_issue_org_ack_by_fkey"
    FOREIGN KEY ("organization_id", "acknowledged_by_member_id")
    REFERENCES "organization_member"("organization_id", "id")
    ON DELETE RESTRICT,
  ADD CONSTRAINT "governance_data_quality_issue_org_resolved_by_fkey"
    FOREIGN KEY ("organization_id", "resolved_by_member_id")
    REFERENCES "organization_member"("organization_id", "id")
    ON DELETE RESTRICT,
  ADD CONSTRAINT "governance_data_quality_issue_resolution_reason_check"
    CHECK ("resolution_reason" IS NULL OR length(btrim("resolution_reason")) BETWEEN 1 AND 2000);

CREATE OR REPLACE FUNCTION cw004d_canonical_jsonb(value jsonb)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT CASE jsonb_typeof(value)
    WHEN 'object' THEN (
      SELECT '{' || COALESCE(
        string_agg(to_jsonb(entry.key)::text || ':' || cw004d_canonical_jsonb(entry.value), ',' ORDER BY entry.key),
        ''
      ) || '}'
      FROM jsonb_each(value) AS entry
    )
    WHEN 'array' THEN (
      SELECT '[' || COALESCE(
        string_agg(cw004d_canonical_jsonb(entry.value), ',' ORDER BY entry.ordinality),
        ''
      ) || ']'
      FROM jsonb_array_elements(value) WITH ORDINALITY AS entry(value, ordinality)
    )
    ELSE value::text
  END
$$;

CREATE OR REPLACE FUNCTION cw004d_fact_value_json(row_value "knowledge_fact_revision")
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT CASE row_value."value_type"
    WHEN 'TEXT' THEN jsonb_build_object(
      'valueType', 'TEXT', 'textValue', row_value."text_value"
    )
    WHEN 'INTEGER' THEN jsonb_build_object(
      'valueType', 'INTEGER', 'integerValue', row_value."integer_value"::text
    )
    WHEN 'DECIMAL' THEN jsonb_build_object(
      'valueType', 'DECIMAL', 'decimalValue', trim_scale(row_value."decimal_value")::text
    )
    WHEN 'BOOLEAN' THEN jsonb_build_object(
      'valueType', 'BOOLEAN', 'booleanValue', row_value."boolean_value"
    )
    WHEN 'DATE' THEN jsonb_build_object(
      'valueType', 'DATE', 'dateValue', row_value."date_value"::text
    )
    WHEN 'DURATION' THEN jsonb_build_object(
      'valueType', 'DURATION', 'durationSeconds', row_value."duration_seconds"::text
    )
    WHEN 'ENUM' THEN jsonb_build_object(
      'valueType', 'ENUM', 'enumValue', row_value."enum_value"
    )
    WHEN 'MEASUREMENT' THEN jsonb_build_object(
      'valueType', 'MEASUREMENT',
      'measurementValue', trim_scale(row_value."measurement_value")::text,
      'unitCode', row_value."unit_code"
    )
    WHEN 'RANGE' THEN jsonb_build_object(
      'valueType', 'RANGE',
      'rangeMin', trim_scale(row_value."range_min")::text,
      'rangeMax', trim_scale(row_value."range_max")::text,
      'unitCode', row_value."unit_code"
    )
    WHEN 'LIST' THEN jsonb_build_object(
      'valueType', 'LIST', 'jsonValue', row_value."json_value"
    )
    WHEN 'STRUCTURED_JSON' THEN jsonb_build_object(
      'valueType', 'STRUCTURED_JSON', 'jsonValue', row_value."json_value"
    )
    WHEN 'REFERENCE' THEN jsonb_build_object(
      'valueType', 'REFERENCE',
      'referenceType', row_value."reference_type",
      'referenceId', row_value."reference_id"::text
    )
  END
$$;

UPDATE "knowledge_fact_revision"
SET "value_canonical" = cw004d_canonical_jsonb(
  cw004d_fact_value_json("knowledge_fact_revision")
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "knowledge_fact_revision"
    WHERE "value_hash" <> encode(digest("value_canonical", 'sha256'), 'hex')
  ) THEN
    RAISE EXCEPTION 'CW004D_EXISTING_VALUE_HASH_MISMATCH';
  END IF;
END
$$;

ALTER TABLE "knowledge_fact_revision"
  ALTER COLUMN "value_canonical" SET NOT NULL;

CREATE OR REPLACE FUNCTION cw004d_reference_exists(
  target_organization_id uuid,
  target_reference_type text,
  target_reference_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  RETURN CASE target_reference_type
    WHEN 'PARTY' THEN EXISTS (
      SELECT 1 FROM "party_party" WHERE "organization_id" = target_organization_id AND "id" = target_reference_id
    )
    WHEN 'FACILITY' THEN EXISTS (
      SELECT 1 FROM "party_facility" WHERE "organization_id" = target_organization_id AND "id" = target_reference_id
    )
    WHEN 'BRAND' THEN EXISTS (
      SELECT 1 FROM "party_brand" WHERE "organization_id" = target_organization_id AND "id" = target_reference_id
    )
    WHEN 'PRODUCT_FAMILY' THEN EXISTS (
      SELECT 1 FROM "catalog_product_family" WHERE "organization_id" = target_organization_id AND "id" = target_reference_id
    )
    WHEN 'PRODUCT_DESIGN' THEN EXISTS (
      SELECT 1 FROM "catalog_product_design" WHERE "organization_id" = target_organization_id AND "id" = target_reference_id
    )
    WHEN 'PRODUCT_MODEL' THEN EXISTS (
      SELECT 1 FROM "catalog_product_model" WHERE "organization_id" = target_organization_id AND "id" = target_reference_id
    )
    WHEN 'PRODUCT_VARIANT' THEN EXISTS (
      SELECT 1 FROM "catalog_product_variant" WHERE "organization_id" = target_organization_id AND "id" = target_reference_id
    )
    WHEN 'TRADE_ITEM' THEN EXISTS (
      SELECT 1 FROM "catalog_trade_item" WHERE "organization_id" = target_organization_id AND "id" = target_reference_id
    )
    WHEN 'DIGITAL_ASSET' THEN EXISTS (
      SELECT 1 FROM "asset_digital_asset" WHERE "organization_id" = target_organization_id AND "id" = target_reference_id
    )
    WHEN 'DOCUMENT' THEN EXISTS (
      SELECT 1 FROM "asset_document" WHERE "organization_id" = target_organization_id AND "id" = target_reference_id
    )
    ELSE false
  END;
END
$$;

CREATE OR REPLACE FUNCTION cw004d_validate_reference_schema()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."value_type" = 'REFERENCE' AND (
    jsonb_typeof(NEW."json_schema"->'referenceTypes') <> 'array'
    OR jsonb_array_length(NEW."json_schema"->'referenceTypes') = 0
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements_text(NEW."json_schema"->'referenceTypes') AS entry(value)
      WHERE entry.value NOT IN (
        'PARTY', 'FACILITY', 'BRAND', 'PRODUCT_FAMILY', 'PRODUCT_DESIGN',
        'PRODUCT_MODEL', 'PRODUCT_VARIANT', 'TRADE_ITEM', 'DIGITAL_ASSET', 'DOCUMENT'
      )
    )
  ) THEN
    RAISE EXCEPTION 'CW004D_REFERENCE_SCHEMA_INVALID' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER cw004d_reference_schema_guard
BEFORE INSERT OR UPDATE ON "schema_attribute_definition"
FOR EACH ROW EXECUTE FUNCTION cw004d_validate_reference_schema();

CREATE OR REPLACE FUNCTION cw004d_validate_fact_value()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  attribute_type "AttributeValueType";
  attribute_schema jsonb;
  expected_canonical text;
  expected_hash text;
BEGIN
  SELECT a."value_type", a."json_schema"
    INTO attribute_type, attribute_schema
  FROM "knowledge_fact_record" f
  JOIN "schema_attribute_definition" a
    ON a."id" = f."attribute_definition_id"
  WHERE f."organization_id" = NEW."organization_id"
    AND f."id" = NEW."fact_record_id"
  FOR SHARE OF f, a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CW004D_INVALID_FACT_REFERENCE' USING ERRCODE = '23503';
  END IF;
  IF NEW."value_type" <> attribute_type THEN
    RAISE EXCEPTION 'CW004D_ATTRIBUTE_TYPE_MISMATCH' USING ERRCODE = '23514';
  END IF;
  IF NEW."value_type" = 'ENUM' AND (
    jsonb_typeof(attribute_schema->'enum') <> 'array'
    OR NOT (attribute_schema->'enum' ? NEW."enum_value")
  ) THEN
    RAISE EXCEPTION 'CW004D_ENUM_VALUE_INVALID' USING ERRCODE = '23514';
  END IF;
  IF NEW."value_type" = 'REFERENCE' AND (
    jsonb_typeof(attribute_schema->'referenceTypes') <> 'array'
    OR jsonb_array_length(attribute_schema->'referenceTypes') = 0
    OR NOT (attribute_schema->'referenceTypes' ? NEW."reference_type")
  ) THEN
    RAISE EXCEPTION 'CW004D_REFERENCE_TYPE_NOT_ALLOWED' USING ERRCODE = '23514';
  END IF;
  IF NEW."value_type" = 'REFERENCE' AND NOT cw004d_reference_exists(
    NEW."organization_id", NEW."reference_type", NEW."reference_id"
  ) THEN
    RAISE EXCEPTION 'CW004D_INVALID_REFERENCE_TARGET' USING ERRCODE = '23503';
  END IF;

  expected_canonical := cw004d_canonical_jsonb(cw004d_fact_value_json(NEW));
  expected_hash := encode(digest(expected_canonical, 'sha256'), 'hex');
  IF NEW."value_canonical" IS DISTINCT FROM expected_canonical
     OR NEW."value_hash" IS DISTINCT FROM expected_hash THEN
    RAISE EXCEPTION 'CW004D_VALUE_HASH_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;

CREATE UNIQUE INDEX "knowledge_fact_revision_one_verified_per_record"
  ON "knowledge_fact_revision"("organization_id", "fact_record_id")
  WHERE "status" = 'VERIFIED';

CREATE UNIQUE INDEX "knowledge_evidence_revision_one_verified_per_evidence"
  ON "knowledge_evidence_revision"("organization_id", "evidence_id")
  WHERE "status" = 'VERIFIED';

CREATE OR REPLACE FUNCTION cw004d_guard_fact_root()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW."organization_id", NEW."subject_type", NEW."subject_id",
    NEW."attribute_definition_id", NEW."attribute_scope",
    NEW."attribute_organization_id", NEW."created_at"
  ) IS DISTINCT FROM (
    OLD."organization_id", OLD."subject_type", OLD."subject_id",
    OLD."attribute_definition_id", OLD."attribute_scope",
    OLD."attribute_organization_id", OLD."created_at"
  ) THEN
    RAISE EXCEPTION 'CW004D_FACT_ROOT_IMMUTABLE' USING ERRCODE = '55000';
  END IF;
  IF NEW."current_revision_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM "knowledge_fact_revision" revision
    WHERE revision."organization_id" = NEW."organization_id"
      AND revision."fact_record_id" = NEW."id"
      AND revision."id" = NEW."current_revision_id"
  ) THEN
    RAISE EXCEPTION 'CW004D_FACT_CURRENT_REVISION_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER cw004d_fact_root_guard
BEFORE INSERT OR UPDATE ON "knowledge_fact_record"
FOR EACH ROW EXECUTE FUNCTION cw004d_guard_fact_root();

CREATE OR REPLACE FUNCTION cw004d_guard_evidence_root()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW."organization_id", NEW."code", NEW."evidence_type", NEW."created_at"
  ) IS DISTINCT FROM (
    OLD."organization_id", OLD."code", OLD."evidence_type", OLD."created_at"
  ) THEN
    RAISE EXCEPTION 'CW004D_EVIDENCE_ROOT_IMMUTABLE' USING ERRCODE = '55000';
  END IF;
  IF NEW."current_revision_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM "knowledge_evidence_revision" revision
    WHERE revision."organization_id" = NEW."organization_id"
      AND revision."evidence_id" = NEW."id"
      AND revision."id" = NEW."current_revision_id"
  ) THEN
    RAISE EXCEPTION 'CW004D_EVIDENCE_CURRENT_REVISION_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER cw004d_evidence_root_guard
BEFORE INSERT OR UPDATE ON "knowledge_evidence"
FOR EACH ROW EXECUTE FUNCTION cw004d_guard_evidence_root();

CREATE OR REPLACE FUNCTION cw004d_freeze_fact_revision()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    NEW."organization_id", NEW."fact_record_id", NEW."revision_no",
    NEW."value_type", NEW."text_value", NEW."integer_value", NEW."decimal_value",
    NEW."boolean_value", NEW."date_value", NEW."duration_seconds", NEW."enum_value",
    NEW."measurement_value", NEW."range_min", NEW."range_max", NEW."unit_code",
    NEW."json_value", NEW."reference_type", NEW."reference_id",
    NEW."value_canonical", NEW."value_hash", NEW."source_type",
    NEW."source_reference", NEW."valid_from", NEW."valid_until", NEW."created_at"
  ) IS DISTINCT FROM (
    OLD."organization_id", OLD."fact_record_id", OLD."revision_no",
    OLD."value_type", OLD."text_value", OLD."integer_value", OLD."decimal_value",
    OLD."boolean_value", OLD."date_value", OLD."duration_seconds", OLD."enum_value",
    OLD."measurement_value", OLD."range_min", OLD."range_max", OLD."unit_code",
    OLD."json_value", OLD."reference_type", OLD."reference_id",
    OLD."value_canonical", OLD."value_hash", OLD."source_type",
    OLD."source_reference", OLD."valid_from", OLD."valid_until", OLD."created_at"
  ) THEN
    RAISE EXCEPTION 'CW004D_FACT_REVISION_IMMUTABLE' USING ERRCODE = '55000';
  END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN
    RAISE EXCEPTION 'CW004D_FACT_STATE_TRANSITION_FORBIDDEN' USING ERRCODE = '55000';
  END IF;
  IF NOT (
    (OLD."status" = 'DRAFT' AND NEW."status" IN ('CANDIDATE', 'PENDING_REVIEW'))
    OR (OLD."status" = 'CANDIDATE' AND NEW."status" = 'PENDING_REVIEW')
    OR (OLD."status" = 'PENDING_REVIEW' AND NEW."status" IN ('VERIFIED', 'REJECTED', 'CONFLICTED'))
    OR (OLD."status" = 'CONFLICTED' AND NEW."status" IN ('VERIFIED', 'REJECTED'))
    OR (OLD."status" = 'VERIFIED' AND NEW."status" IN ('SUPERSEDED', 'EXPIRED'))
  ) THEN
    RAISE EXCEPTION 'CW004D_FACT_STATE_TRANSITION_FORBIDDEN' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION cw004d_freeze_evidence_revision()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    NEW."organization_id", NEW."evidence_id", NEW."revision_no", NEW."scope",
    NEW."scope_subject_id", NEW."summary", NEW."valid_from", NEW."valid_until",
    NEW."created_at"
  ) IS DISTINCT FROM (
    OLD."organization_id", OLD."evidence_id", OLD."revision_no", OLD."scope",
    OLD."scope_subject_id", OLD."summary", OLD."valid_from", OLD."valid_until",
    OLD."created_at"
  ) THEN
    RAISE EXCEPTION 'CW004D_EVIDENCE_REVISION_IMMUTABLE' USING ERRCODE = '55000';
  END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN
    RAISE EXCEPTION 'CW004D_EVIDENCE_STATE_TRANSITION_FORBIDDEN' USING ERRCODE = '55000';
  END IF;
  IF NOT (
    (OLD."status" = 'DRAFT' AND NEW."status" = 'PENDING_REVIEW')
    OR (OLD."status" = 'PENDING_REVIEW' AND NEW."status" IN ('VERIFIED', 'REJECTED'))
    OR (OLD."status" = 'VERIFIED' AND NEW."status" IN ('SUPERSEDED', 'EXPIRED'))
  ) THEN
    RAISE EXCEPTION 'CW004D_EVIDENCE_STATE_TRANSITION_FORBIDDEN' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION cw004d_validate_evidence_document_link()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  anchor_document_id uuid;
  revision_status "EvidenceRevisionStatus";
BEGIN
  SELECT "status" INTO revision_status
  FROM "knowledge_evidence_revision"
  WHERE "organization_id" = NEW."organization_id"
    AND "id" = NEW."evidence_revision_id"
  FOR SHARE;
  IF revision_status IS DISTINCT FROM 'DRAFT'::"EvidenceRevisionStatus" THEN
    RAISE EXCEPTION 'CW004D_EVIDENCE_LINK_STATE_FORBIDDEN' USING ERRCODE = '55000';
  END IF;
  SELECT "document_version_id" INTO anchor_document_id
  FROM "asset_source_anchor"
  WHERE "organization_id" = NEW."organization_id"
    AND "id" = NEW."source_anchor_id"
  FOR SHARE;
  IF anchor_document_id IS NULL OR anchor_document_id <> NEW."document_version_id" THEN
    RAISE EXCEPTION 'CW004D_EVIDENCE_ANCHOR_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION cw004d_validate_fact_evidence_link()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  revision_status "FactRevisionStatus";
BEGIN
  SELECT "status" INTO revision_status
  FROM "knowledge_fact_revision"
  WHERE "organization_id" = NEW."organization_id"
    AND "id" = NEW."fact_revision_id"
  FOR SHARE;
  IF revision_status NOT IN ('DRAFT', 'CANDIDATE') THEN
    RAISE EXCEPTION 'CW004D_FACT_LINK_STATE_FORBIDDEN' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER cw004d_fact_evidence_link_state_guard
BEFORE INSERT ON "knowledge_fact_evidence_link"
FOR EACH ROW EXECUTE FUNCTION cw004d_validate_fact_evidence_link();

CREATE OR REPLACE FUNCTION cw004d_guard_stewardship()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    NEW."organization_id", NEW."subject_type", NEW."subject_id", NEW."member_id",
    NEW."role", NEW."valid_from", NEW."valid_until", NEW."created_at"
  ) IS DISTINCT FROM (
    OLD."organization_id", OLD."subject_type", OLD."subject_id", OLD."member_id",
    OLD."role", OLD."valid_from", OLD."valid_until", OLD."created_at"
  ) OR NEW."row_version" <> OLD."row_version" + 1 THEN
    RAISE EXCEPTION 'CW004D_STEWARDSHIP_IMMUTABLE' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER cw004d_stewardship_identity_guard
BEFORE UPDATE ON "governance_stewardship_assignment"
FOR EACH ROW EXECUTE FUNCTION cw004d_guard_stewardship();

ALTER TABLE "governance_stewardship_assignment"
  ADD CONSTRAINT "governance_stewardship_no_overlap"
  EXCLUDE USING gist (
    "organization_id" WITH =,
    "subject_type" WITH =,
    "subject_id" WITH =,
    "member_id" WITH =,
    "role" WITH =,
    tstzrange("valid_from", COALESCE("valid_until", 'infinity'::timestamptz), '[]') WITH &&
  ) WHERE ("revoked_at" IS NULL);

CREATE OR REPLACE FUNCTION cw004d_guard_review_task()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    NEW."organization_id", NEW."subject_type", NEW."subject_id", NEW."created_at"
  ) IS DISTINCT FROM (
    OLD."organization_id", OLD."subject_type", OLD."subject_id", OLD."created_at"
  ) OR NEW."row_version" <> OLD."row_version" + 1 THEN
    RAISE EXCEPTION 'CW004D_REVIEW_TASK_IMMUTABLE' USING ERRCODE = '55000';
  END IF;
  IF NOT (
    (OLD."status" = 'OPEN' AND NEW."status" IN ('OPEN', 'PARTIALLY_APPROVED', 'DECIDED', 'CANCELLED'))
    OR (OLD."status" = 'PARTIALLY_APPROVED' AND NEW."status" IN ('PARTIALLY_APPROVED', 'DECIDED', 'CANCELLED'))
  ) THEN
    RAISE EXCEPTION 'CW004D_REVIEW_STATE_TRANSITION_FORBIDDEN' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER cw004d_review_task_identity_guard
BEFORE UPDATE ON "governance_review_task"
FOR EACH ROW EXECUTE FUNCTION cw004d_guard_review_task();

CREATE OR REPLACE FUNCTION cw004d_guard_data_quality_issue()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    NEW."organization_id", NEW."subject_type", NEW."subject_id", NEW."code",
    NEW."severity", NEW."details", NEW."created_at"
  ) IS DISTINCT FROM (
    OLD."organization_id", OLD."subject_type", OLD."subject_id", OLD."code",
    OLD."severity", OLD."details", OLD."created_at"
  ) OR NEW."row_version" <> OLD."row_version" + 1 THEN
    RAISE EXCEPTION 'CW004D_DATA_QUALITY_IDENTITY_IMMUTABLE' USING ERRCODE = '55000';
  END IF;
  IF NEW."acknowledged_by_member_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "organization_member"
    WHERE "organization_id" = NEW."organization_id"
      AND "id" = NEW."acknowledged_by_member_id"
      AND "status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'CW004D_DATA_QUALITY_ACTOR_INVALID' USING ERRCODE = '23503';
  END IF;
  IF NEW."resolved_by_member_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "organization_member"
    WHERE "organization_id" = NEW."organization_id"
      AND "id" = NEW."resolved_by_member_id"
      AND "status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'CW004D_DATA_QUALITY_ACTOR_INVALID' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER cw004d_data_quality_identity_guard
BEFORE UPDATE ON "governance_data_quality_issue"
FOR EACH ROW EXECUTE FUNCTION cw004d_guard_data_quality_issue();

CREATE OR REPLACE FUNCTION cw004d_protect_fact_subject_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_type text;
BEGIN
  target_type := CASE TG_TABLE_NAME
    WHEN 'party_party' THEN 'PARTY'
    WHEN 'party_facility' THEN 'FACILITY'
    WHEN 'party_brand' THEN 'BRAND'
    WHEN 'catalog_product_family' THEN 'PRODUCT_FAMILY'
    WHEN 'catalog_product_design' THEN 'PRODUCT_DESIGN'
    WHEN 'catalog_product_model' THEN 'PRODUCT_MODEL'
    WHEN 'catalog_product_variant' THEN 'PRODUCT_VARIANT'
    WHEN 'catalog_trade_item' THEN 'TRADE_ITEM'
    WHEN 'asset_digital_asset' THEN 'DIGITAL_ASSET'
    WHEN 'asset_document' THEN 'DOCUMENT'
  END;
  IF EXISTS (
    SELECT 1 FROM "knowledge_fact_record"
    WHERE "organization_id" = OLD."organization_id"
      AND "subject_type"::text = target_type
      AND "subject_id" = OLD."id"
  ) OR EXISTS (
    SELECT 1 FROM "knowledge_evidence_revision"
    WHERE "organization_id" = OLD."organization_id"
      AND "scope"::text = target_type
      AND "scope_subject_id" = OLD."id"
  ) OR EXISTS (
    SELECT 1 FROM "knowledge_fact_revision"
    WHERE "organization_id" = OLD."organization_id"
      AND "value_type" = 'REFERENCE'
      AND "reference_type" = target_type
      AND "reference_id" = OLD."id"
  ) THEN
    RAISE EXCEPTION 'CW004D_FACT_SUBJECT_REFERENCED' USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END
$$;

CREATE TRIGGER cw004d_party_reference_delete_guard
BEFORE DELETE ON "party_party"
FOR EACH ROW EXECUTE FUNCTION cw004d_protect_fact_subject_delete();
CREATE TRIGGER cw004d_brand_reference_delete_guard
BEFORE DELETE ON "party_brand"
FOR EACH ROW EXECUTE FUNCTION cw004d_protect_fact_subject_delete();
CREATE TRIGGER cw004d_product_design_reference_delete_guard
BEFORE DELETE ON "catalog_product_design"
FOR EACH ROW EXECUTE FUNCTION cw004d_protect_fact_subject_delete();
CREATE TRIGGER cw004d_digital_asset_reference_delete_guard
BEFORE DELETE ON "asset_digital_asset"
FOR EACH ROW EXECUTE FUNCTION cw004d_protect_fact_subject_delete();
CREATE TRIGGER cw004d_document_reference_delete_guard
BEFORE DELETE ON "asset_document"
FOR EACH ROW EXECUTE FUNCTION cw004d_protect_fact_subject_delete();
