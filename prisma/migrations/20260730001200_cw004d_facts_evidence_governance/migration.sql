-- CW-004D Facts, Evidence and Governance Foundation.
-- This is an append-only forward migration. It does not modify CW-001 through CW-004C.

CREATE TYPE "FactSubjectType" AS ENUM (
  'PRODUCT_FAMILY', 'PRODUCT_MODEL', 'PRODUCT_VARIANT', 'TRADE_ITEM', 'FACILITY'
);
CREATE TYPE "FactRevisionStatus" AS ENUM (
  'DRAFT', 'CANDIDATE', 'PENDING_REVIEW', 'VERIFIED', 'REJECTED',
  'CONFLICTED', 'EXPIRED', 'SUPERSEDED'
);
CREATE TYPE "EvidenceType" AS ENUM (
  'DOCUMENT', 'CERTIFICATE', 'LAB_REPORT', 'TEST_REPORT', 'REGISTRATION',
  'DECLARATION', 'OTHER'
);
CREATE TYPE "EvidenceScope" AS ENUM (
  'GENERAL', 'FACILITY', 'PRODUCT_FAMILY', 'PRODUCT_MODEL', 'PRODUCT_VARIANT',
  'TRADE_ITEM'
);
CREATE TYPE "EvidenceRevisionStatus" AS ENUM (
  'DRAFT', 'PENDING_REVIEW', 'VERIFIED', 'REJECTED', 'EXPIRED', 'SUPERSEDED'
);
CREATE TYPE "EvidenceRelation" AS ENUM (
  'SUPPORTS', 'PARTIALLY_SUPPORTS', 'CONTRADICTS', 'SUPERSEDES', 'CONTEXT_ONLY'
);
CREATE TYPE "StewardshipSubjectType" AS ENUM ('FACT_RECORD', 'EVIDENCE');
CREATE TYPE "StewardshipRole" AS ENUM ('OWNER', 'STEWARD', 'REVIEWER');
CREATE TYPE "ReviewSubjectType" AS ENUM ('FACT_REVISION', 'EVIDENCE_REVISION');
CREATE TYPE "ReviewTaskStatus" AS ENUM (
  'OPEN', 'PARTIALLY_APPROVED', 'DECIDED', 'CANCELLED'
);
CREATE TYPE "ReviewDecisionType" AS ENUM (
  'PARTIAL_APPROVE', 'APPROVE', 'REJECT', 'REQUEST_CHANGES'
);
CREATE TYPE "DataQualitySubjectType" AS ENUM (
  'FACT_RECORD', 'FACT_REVISION', 'EVIDENCE', 'EVIDENCE_REVISION'
);
CREATE TYPE "DataQualitySeverity" AS ENUM ('INFO', 'WARNING', 'ERROR', 'BLOCKER');
CREATE TYPE "DataQualityStatus" AS ENUM (
  'OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'DISMISSED'
);

CREATE TABLE "knowledge_fact_record" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "subject_type" "FactSubjectType" NOT NULL,
  "subject_id" uuid NOT NULL,
  "attribute_definition_id" uuid NOT NULL,
  "attribute_scope" "AttributeScope" NOT NULL,
  "attribute_organization_id" uuid,
  "current_revision_id" uuid,
  "row_version" integer NOT NULL DEFAULT 1,
  "created_at" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamptz(6) NOT NULL,
  CONSTRAINT "knowledge_fact_record_organization_id_id_key"
    UNIQUE ("organization_id", "id"),
  CONSTRAINT "knowledge_fact_record_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "knowledge_fact_record_attribute_scope_check" CHECK (
    ("attribute_scope" = 'GLOBAL' AND "attribute_organization_id" IS NULL)
    OR
    ("attribute_scope" = 'TENANT' AND "attribute_organization_id" = "organization_id")
  ),
  CONSTRAINT "knowledge_fact_record_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT,
  CONSTRAINT "knowledge_fact_record_attribute_scope_org_id_fkey"
    FOREIGN KEY ("attribute_scope", "attribute_organization_id", "attribute_definition_id")
    REFERENCES "schema_attribute_definition"("scope", "organization_id", "id")
    ON DELETE RESTRICT,
  CONSTRAINT "knowledge_fact_record_attribute_id_fkey"
    FOREIGN KEY ("attribute_definition_id")
    REFERENCES "schema_attribute_definition"("id") ON DELETE RESTRICT
);

CREATE TABLE "knowledge_fact_revision" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "fact_record_id" uuid NOT NULL,
  "revision_no" integer NOT NULL,
  "value_type" "AttributeValueType" NOT NULL,
  "text_value" text,
  "integer_value" bigint,
  "decimal_value" numeric(24,8),
  "boolean_value" boolean,
  "date_value" date,
  "duration_seconds" bigint,
  "enum_value" text,
  "measurement_value" numeric(24,8),
  "range_min" numeric(24,8),
  "range_max" numeric(24,8),
  "unit_code" text,
  "json_value" jsonb,
  "reference_type" text,
  "reference_id" uuid,
  "value_hash" text NOT NULL,
  "source_type" text NOT NULL,
  "source_reference" text,
  "valid_from" timestamptz(6),
  "valid_until" timestamptz(6),
  "status" "FactRevisionStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" integer NOT NULL DEFAULT 1,
  "submitted_at" timestamptz(6),
  "verified_at" timestamptz(6),
  "created_at" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamptz(6) NOT NULL,
  CONSTRAINT "knowledge_fact_revision_organization_id_id_key"
    UNIQUE ("organization_id", "id"),
  CONSTRAINT "knowledge_fact_revision_revision_no_check" CHECK ("revision_no" > 0),
  CONSTRAINT "knowledge_fact_revision_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "knowledge_fact_revision_duration_check" CHECK (
    "duration_seconds" IS NULL OR "duration_seconds" >= 0
  ),
  CONSTRAINT "knowledge_fact_revision_range_check" CHECK (
    "range_min" IS NULL OR "range_max" IS NULL OR "range_min" <= "range_max"
  ),
  CONSTRAINT "knowledge_fact_revision_validity_check" CHECK (
    "valid_until" IS NULL OR "valid_from" IS NULL OR "valid_until" >= "valid_from"
  ),
  CONSTRAINT "knowledge_fact_revision_value_hash_check" CHECK (
    "value_hash" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "knowledge_fact_revision_typed_value_check" CHECK (
    (
      "value_type" = 'TEXT'
      AND "text_value" IS NOT NULL
      AND "integer_value" IS NULL AND "decimal_value" IS NULL
      AND "boolean_value" IS NULL AND "date_value" IS NULL
      AND "duration_seconds" IS NULL AND "enum_value" IS NULL
      AND "measurement_value" IS NULL AND "range_min" IS NULL
      AND "range_max" IS NULL AND "unit_code" IS NULL
      AND "json_value" IS NULL AND "reference_type" IS NULL
      AND "reference_id" IS NULL
    ) OR (
      "value_type" = 'INTEGER'
      AND "integer_value" IS NOT NULL
      AND "text_value" IS NULL AND "decimal_value" IS NULL
      AND "boolean_value" IS NULL AND "date_value" IS NULL
      AND "duration_seconds" IS NULL AND "enum_value" IS NULL
      AND "measurement_value" IS NULL AND "range_min" IS NULL
      AND "range_max" IS NULL AND "unit_code" IS NULL
      AND "json_value" IS NULL AND "reference_type" IS NULL
      AND "reference_id" IS NULL
    ) OR (
      "value_type" = 'DECIMAL'
      AND "decimal_value" IS NOT NULL
      AND "text_value" IS NULL AND "integer_value" IS NULL
      AND "boolean_value" IS NULL AND "date_value" IS NULL
      AND "duration_seconds" IS NULL AND "enum_value" IS NULL
      AND "measurement_value" IS NULL AND "range_min" IS NULL
      AND "range_max" IS NULL AND "unit_code" IS NULL
      AND "json_value" IS NULL AND "reference_type" IS NULL
      AND "reference_id" IS NULL
    ) OR (
      "value_type" = 'BOOLEAN'
      AND "boolean_value" IS NOT NULL
      AND "text_value" IS NULL AND "integer_value" IS NULL
      AND "decimal_value" IS NULL AND "date_value" IS NULL
      AND "duration_seconds" IS NULL AND "enum_value" IS NULL
      AND "measurement_value" IS NULL AND "range_min" IS NULL
      AND "range_max" IS NULL AND "unit_code" IS NULL
      AND "json_value" IS NULL AND "reference_type" IS NULL
      AND "reference_id" IS NULL
    ) OR (
      "value_type" = 'DATE'
      AND "date_value" IS NOT NULL
      AND "text_value" IS NULL AND "integer_value" IS NULL
      AND "decimal_value" IS NULL AND "boolean_value" IS NULL
      AND "duration_seconds" IS NULL AND "enum_value" IS NULL
      AND "measurement_value" IS NULL AND "range_min" IS NULL
      AND "range_max" IS NULL AND "unit_code" IS NULL
      AND "json_value" IS NULL AND "reference_type" IS NULL
      AND "reference_id" IS NULL
    ) OR (
      "value_type" = 'DURATION'
      AND "duration_seconds" IS NOT NULL
      AND "text_value" IS NULL AND "integer_value" IS NULL
      AND "decimal_value" IS NULL AND "boolean_value" IS NULL
      AND "date_value" IS NULL AND "enum_value" IS NULL
      AND "measurement_value" IS NULL AND "range_min" IS NULL
      AND "range_max" IS NULL AND "unit_code" IS NULL
      AND "json_value" IS NULL AND "reference_type" IS NULL
      AND "reference_id" IS NULL
    ) OR (
      "value_type" = 'ENUM'
      AND "enum_value" IS NOT NULL
      AND "text_value" IS NULL AND "integer_value" IS NULL
      AND "decimal_value" IS NULL AND "boolean_value" IS NULL
      AND "date_value" IS NULL AND "duration_seconds" IS NULL
      AND "measurement_value" IS NULL AND "range_min" IS NULL
      AND "range_max" IS NULL AND "unit_code" IS NULL
      AND "json_value" IS NULL AND "reference_type" IS NULL
      AND "reference_id" IS NULL
    ) OR (
      "value_type" = 'MEASUREMENT'
      AND "measurement_value" IS NOT NULL AND length("unit_code") > 0
      AND "text_value" IS NULL AND "integer_value" IS NULL
      AND "decimal_value" IS NULL AND "boolean_value" IS NULL
      AND "date_value" IS NULL AND "duration_seconds" IS NULL
      AND "enum_value" IS NULL AND "range_min" IS NULL
      AND "range_max" IS NULL AND "json_value" IS NULL
      AND "reference_type" IS NULL AND "reference_id" IS NULL
    ) OR (
      "value_type" = 'RANGE'
      AND "range_min" IS NOT NULL AND "range_max" IS NOT NULL
      AND length("unit_code") > 0
      AND "text_value" IS NULL AND "integer_value" IS NULL
      AND "decimal_value" IS NULL AND "boolean_value" IS NULL
      AND "date_value" IS NULL AND "duration_seconds" IS NULL
      AND "enum_value" IS NULL AND "measurement_value" IS NULL
      AND "json_value" IS NULL AND "reference_type" IS NULL
      AND "reference_id" IS NULL
    ) OR (
      "value_type" = 'LIST'
      AND jsonb_typeof("json_value") = 'array'
      AND "text_value" IS NULL AND "integer_value" IS NULL
      AND "decimal_value" IS NULL AND "boolean_value" IS NULL
      AND "date_value" IS NULL AND "duration_seconds" IS NULL
      AND "enum_value" IS NULL AND "measurement_value" IS NULL
      AND "range_min" IS NULL AND "range_max" IS NULL
      AND "unit_code" IS NULL AND "reference_type" IS NULL
      AND "reference_id" IS NULL
    ) OR (
      "value_type" = 'STRUCTURED_JSON'
      AND jsonb_typeof("json_value") = 'object'
      AND "text_value" IS NULL AND "integer_value" IS NULL
      AND "decimal_value" IS NULL AND "boolean_value" IS NULL
      AND "date_value" IS NULL AND "duration_seconds" IS NULL
      AND "enum_value" IS NULL AND "measurement_value" IS NULL
      AND "range_min" IS NULL AND "range_max" IS NULL
      AND "unit_code" IS NULL AND "reference_type" IS NULL
      AND "reference_id" IS NULL
    ) OR (
      "value_type" = 'REFERENCE'
      AND length("reference_type") > 0 AND "reference_id" IS NOT NULL
      AND "text_value" IS NULL AND "integer_value" IS NULL
      AND "decimal_value" IS NULL AND "boolean_value" IS NULL
      AND "date_value" IS NULL AND "duration_seconds" IS NULL
      AND "enum_value" IS NULL AND "measurement_value" IS NULL
      AND "range_min" IS NULL AND "range_max" IS NULL
      AND "unit_code" IS NULL AND "json_value" IS NULL
    )
  ),
  CONSTRAINT "knowledge_fact_revision_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT,
  CONSTRAINT "knowledge_fact_revision_org_record_fkey"
    FOREIGN KEY ("organization_id", "fact_record_id")
    REFERENCES "knowledge_fact_record"("organization_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "knowledge_evidence" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "code" text NOT NULL,
  "evidence_type" "EvidenceType" NOT NULL,
  "current_revision_id" uuid,
  "row_version" integer NOT NULL DEFAULT 1,
  "created_at" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamptz(6) NOT NULL,
  CONSTRAINT "knowledge_evidence_organization_id_id_key"
    UNIQUE ("organization_id", "id"),
  CONSTRAINT "knowledge_evidence_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "knowledge_evidence_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT
);

CREATE TABLE "knowledge_evidence_revision" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "evidence_id" uuid NOT NULL,
  "revision_no" integer NOT NULL,
  "scope" "EvidenceScope" NOT NULL,
  "scope_subject_id" uuid,
  "summary" text,
  "valid_from" timestamptz(6),
  "valid_until" timestamptz(6),
  "status" "EvidenceRevisionStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" integer NOT NULL DEFAULT 1,
  "submitted_at" timestamptz(6),
  "verified_at" timestamptz(6),
  "created_at" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamptz(6) NOT NULL,
  CONSTRAINT "knowledge_evidence_revision_organization_id_id_key"
    UNIQUE ("organization_id", "id"),
  CONSTRAINT "knowledge_evidence_revision_revision_no_check" CHECK ("revision_no" > 0),
  CONSTRAINT "knowledge_evidence_revision_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "knowledge_evidence_revision_scope_check" CHECK (
    ("scope" = 'GENERAL' AND "scope_subject_id" IS NULL)
    OR ("scope" <> 'GENERAL' AND "scope_subject_id" IS NOT NULL)
  ),
  CONSTRAINT "knowledge_evidence_revision_validity_check" CHECK (
    "valid_until" IS NULL OR "valid_from" IS NULL OR "valid_until" >= "valid_from"
  ),
  CONSTRAINT "knowledge_evidence_revision_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT,
  CONSTRAINT "knowledge_evidence_revision_org_evidence_fkey"
    FOREIGN KEY ("organization_id", "evidence_id")
    REFERENCES "knowledge_evidence"("organization_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "knowledge_fact_evidence_link" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "fact_revision_id" uuid NOT NULL,
  "evidence_revision_id" uuid NOT NULL,
  "relation" "EvidenceRelation" NOT NULL,
  "created_at" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "knowledge_fact_evidence_link_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT,
  CONSTRAINT "knowledge_fact_evidence_link_org_fact_revision_fkey"
    FOREIGN KEY ("organization_id", "fact_revision_id")
    REFERENCES "knowledge_fact_revision"("organization_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "knowledge_fact_evidence_link_org_evidence_revision_fkey"
    FOREIGN KEY ("organization_id", "evidence_revision_id")
    REFERENCES "knowledge_evidence_revision"("organization_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "knowledge_evidence_document_link" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "evidence_revision_id" uuid NOT NULL,
  "document_version_id" uuid NOT NULL,
  "source_anchor_id" uuid NOT NULL,
  "created_at" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "knowledge_evidence_document_link_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT,
  CONSTRAINT "knowledge_evidence_document_link_org_evidence_revision_fkey"
    FOREIGN KEY ("organization_id", "evidence_revision_id")
    REFERENCES "knowledge_evidence_revision"("organization_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "knowledge_evidence_document_link_org_document_version_fkey"
    FOREIGN KEY ("organization_id", "document_version_id")
    REFERENCES "asset_document_version"("organization_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "knowledge_evidence_document_link_org_source_anchor_fkey"
    FOREIGN KEY ("organization_id", "source_anchor_id")
    REFERENCES "asset_source_anchor"("organization_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "governance_stewardship_assignment" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "subject_type" "StewardshipSubjectType" NOT NULL,
  "subject_id" uuid NOT NULL,
  "member_id" uuid NOT NULL,
  "role" "StewardshipRole" NOT NULL,
  "valid_from" timestamptz(6) NOT NULL,
  "valid_until" timestamptz(6),
  "revoked_at" timestamptz(6),
  "row_version" integer NOT NULL DEFAULT 1,
  "created_at" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamptz(6) NOT NULL,
  CONSTRAINT "governance_stewardship_assignment_organization_id_id_key"
    UNIQUE ("organization_id", "id"),
  CONSTRAINT "governance_stewardship_validity_check" CHECK (
    "valid_until" IS NULL OR "valid_until" >= "valid_from"
  ),
  CONSTRAINT "governance_stewardship_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "governance_stewardship_assignment_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT,
  CONSTRAINT "governance_stewardship_assignment_org_member_fkey"
    FOREIGN KEY ("organization_id", "member_id")
    REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "governance_review_task" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "subject_type" "ReviewSubjectType" NOT NULL,
  "subject_id" uuid NOT NULL,
  "status" "ReviewTaskStatus" NOT NULL DEFAULT 'OPEN',
  "assignee_member_id" uuid,
  "due_at" timestamptz(6),
  "row_version" integer NOT NULL DEFAULT 1,
  "created_at" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamptz(6) NOT NULL,
  CONSTRAINT "governance_review_task_organization_id_id_key"
    UNIQUE ("organization_id", "id"),
  CONSTRAINT "governance_review_task_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "governance_review_task_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT,
  CONSTRAINT "governance_review_task_org_assignee_fkey"
    FOREIGN KEY ("organization_id", "assignee_member_id")
    REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "governance_review_decision" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "review_task_id" uuid NOT NULL,
  "decision_no" integer NOT NULL,
  "decision" "ReviewDecisionType" NOT NULL,
  "reason" text NOT NULL,
  "field_paths" jsonb,
  "decided_by" uuid NOT NULL,
  "created_at" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "governance_review_decision_no_check" CHECK ("decision_no" > 0),
  CONSTRAINT "governance_review_decision_reason_check" CHECK (
    length(btrim("reason")) BETWEEN 1 AND 2000
  ),
  CONSTRAINT "governance_review_decision_paths_check" CHECK (
    "field_paths" IS NULL OR jsonb_typeof("field_paths") = 'array'
  ),
  CONSTRAINT "governance_review_decision_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT,
  CONSTRAINT "governance_review_decision_org_task_fkey"
    FOREIGN KEY ("organization_id", "review_task_id")
    REFERENCES "governance_review_task"("organization_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "governance_review_decision_org_reviewer_fkey"
    FOREIGN KEY ("organization_id", "decided_by")
    REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT
);

CREATE TABLE "governance_data_quality_issue" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "subject_type" "DataQualitySubjectType" NOT NULL,
  "subject_id" uuid NOT NULL,
  "code" text NOT NULL,
  "severity" "DataQualitySeverity" NOT NULL,
  "status" "DataQualityStatus" NOT NULL DEFAULT 'OPEN',
  "details" jsonb,
  "row_version" integer NOT NULL DEFAULT 1,
  "acknowledged_at" timestamptz(6),
  "resolved_at" timestamptz(6),
  "created_at" timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamptz(6) NOT NULL,
  CONSTRAINT "governance_data_quality_issue_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "governance_data_quality_issue_code_check" CHECK (
    "code" IN (
      'FACT_VALUE_CONFLICT', 'CONTRADICTORY_EVIDENCE', 'EVIDENCE_EXPIRED',
      'EVIDENCE_MISSING_DOCUMENT', 'EVIDENCE_MISSING_ANCHOR',
      'ATTRIBUTE_TYPE_MISMATCH', 'REVIEW_REQUIRED'
    )
  ),
  CONSTRAINT "governance_data_quality_issue_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "knowledge_fact_record_org_subject_attribute_key"
  ON "knowledge_fact_record"(
    "organization_id", "subject_type", "subject_id", "attribute_definition_id"
  );
CREATE INDEX "knowledge_fact_record_attribute_reference_idx"
  ON "knowledge_fact_record"(
    "attribute_scope", "attribute_organization_id", "attribute_definition_id"
  );
CREATE UNIQUE INDEX "knowledge_fact_revision_org_record_revision_key"
  ON "knowledge_fact_revision"("organization_id", "fact_record_id", "revision_no");
CREATE INDEX "knowledge_fact_revision_org_record_status_idx"
  ON "knowledge_fact_revision"("organization_id", "fact_record_id", "status");
CREATE UNIQUE INDEX "knowledge_evidence_organization_id_code_key"
  ON "knowledge_evidence"("organization_id", "code");
CREATE UNIQUE INDEX "knowledge_evidence_revision_org_evidence_revision_key"
  ON "knowledge_evidence_revision"("organization_id", "evidence_id", "revision_no");
CREATE INDEX "knowledge_evidence_revision_org_evidence_status_idx"
  ON "knowledge_evidence_revision"("organization_id", "evidence_id", "status");
CREATE INDEX "knowledge_evidence_revision_org_expiry_idx"
  ON "knowledge_evidence_revision"("organization_id", "valid_until", "status");
CREATE UNIQUE INDEX "knowledge_fact_evidence_link_organization_id_id_key"
  ON "knowledge_fact_evidence_link"("organization_id", "id");
CREATE UNIQUE INDEX "knowledge_fact_evidence_link_org_fact_evidence_relation_key"
  ON "knowledge_fact_evidence_link"(
    "organization_id", "fact_revision_id", "evidence_revision_id", "relation"
  );
CREATE UNIQUE INDEX "knowledge_evidence_document_link_organization_id_id_key"
  ON "knowledge_evidence_document_link"("organization_id", "id");
CREATE UNIQUE INDEX "knowledge_evidence_doc_link_org_rev_doc_anchor_key"
  ON "knowledge_evidence_document_link"(
    "organization_id", "evidence_revision_id", "document_version_id", "source_anchor_id"
  );
CREATE INDEX "governance_stewardship_org_subject_role_idx"
  ON "governance_stewardship_assignment"(
    "organization_id", "subject_type", "subject_id", "role"
  );
CREATE INDEX "governance_review_task_org_status_due_idx"
  ON "governance_review_task"("organization_id", "status", "due_at");
CREATE UNIQUE INDEX "governance_review_task_active_subject_key"
  ON "governance_review_task"("organization_id", "subject_type", "subject_id")
  WHERE "status" IN ('OPEN', 'PARTIALLY_APPROVED');
CREATE UNIQUE INDEX "governance_review_decision_organization_id_id_key"
  ON "governance_review_decision"("organization_id", "id");
CREATE UNIQUE INDEX "governance_review_decision_org_task_no_key"
  ON "governance_review_decision"("organization_id", "review_task_id", "decision_no");
CREATE UNIQUE INDEX "governance_data_quality_issue_organization_id_id_key"
  ON "governance_data_quality_issue"("organization_id", "id");
CREATE INDEX "governance_data_quality_issue_org_status_severity_idx"
  ON "governance_data_quality_issue"("organization_id", "status", "severity");
CREATE UNIQUE INDEX "governance_data_quality_issue_active_key"
  ON "governance_data_quality_issue"(
    "organization_id", "subject_type", "subject_id", "code"
  ) WHERE "status" IN ('OPEN', 'ACKNOWLEDGED');

ALTER TABLE "knowledge_fact_record"
  ADD CONSTRAINT "knowledge_fact_record_org_current_revision_fkey"
  FOREIGN KEY ("organization_id", "current_revision_id")
  REFERENCES "knowledge_fact_revision"("organization_id", "id") ON DELETE RESTRICT;
ALTER TABLE "knowledge_evidence"
  ADD CONSTRAINT "knowledge_evidence_org_current_revision_fkey"
  FOREIGN KEY ("organization_id", "current_revision_id")
  REFERENCES "knowledge_evidence_revision"("organization_id", "id") ON DELETE RESTRICT;

CREATE FUNCTION cw004d_validate_fact_value() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  attribute_type "AttributeValueType";
  attribute_schema jsonb;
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
  IF NEW."value_type" = 'ENUM'
     AND (
       jsonb_typeof(attribute_schema->'enum') <> 'array'
       OR NOT (attribute_schema->'enum' ? NEW."enum_value")
     ) THEN
    RAISE EXCEPTION 'CW004D_ENUM_VALUE_INVALID' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cw004d_fact_value_guard
BEFORE INSERT OR UPDATE ON "knowledge_fact_revision"
FOR EACH ROW EXECUTE FUNCTION cw004d_validate_fact_value();

CREATE FUNCTION cw004d_validate_evidence_document_link() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  anchor_document_id uuid;
BEGIN
  SELECT "document_version_id" INTO anchor_document_id
  FROM "asset_source_anchor"
  WHERE "organization_id" = NEW."organization_id"
    AND "id" = NEW."source_anchor_id"
  FOR SHARE;
  IF anchor_document_id IS NULL OR anchor_document_id <> NEW."document_version_id" THEN
    RAISE EXCEPTION 'CW004D_EVIDENCE_ANCHOR_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cw004d_evidence_document_link_guard
BEFORE INSERT OR UPDATE ON "knowledge_evidence_document_link"
FOR EACH ROW EXECUTE FUNCTION cw004d_validate_evidence_document_link();

CREATE FUNCTION cw004d_freeze_fact_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" IN ('VERIFIED', 'EXPIRED', 'SUPERSEDED') AND (
    NEW."organization_id", NEW."fact_record_id", NEW."revision_no",
    NEW."value_type", NEW."text_value", NEW."integer_value", NEW."decimal_value",
    NEW."boolean_value", NEW."date_value", NEW."duration_seconds", NEW."enum_value",
    NEW."measurement_value", NEW."range_min", NEW."range_max", NEW."unit_code",
    NEW."json_value", NEW."reference_type", NEW."reference_id", NEW."value_hash",
    NEW."source_type", NEW."source_reference", NEW."valid_from", NEW."valid_until",
    NEW."created_at", NEW."submitted_at", NEW."verified_at"
  ) IS DISTINCT FROM (
    OLD."organization_id", OLD."fact_record_id", OLD."revision_no",
    OLD."value_type", OLD."text_value", OLD."integer_value", OLD."decimal_value",
    OLD."boolean_value", OLD."date_value", OLD."duration_seconds", OLD."enum_value",
    OLD."measurement_value", OLD."range_min", OLD."range_max", OLD."unit_code",
    OLD."json_value", OLD."reference_type", OLD."reference_id", OLD."value_hash",
    OLD."source_type", OLD."source_reference", OLD."valid_from", OLD."valid_until",
    OLD."created_at", OLD."submitted_at", OLD."verified_at"
  ) THEN
    RAISE EXCEPTION 'CW004D_VERIFIED_FACT_IMMUTABLE' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cw004d_fact_revision_freeze
BEFORE UPDATE ON "knowledge_fact_revision"
FOR EACH ROW EXECUTE FUNCTION cw004d_freeze_fact_revision();

CREATE FUNCTION cw004d_freeze_evidence_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" IN ('VERIFIED', 'EXPIRED', 'SUPERSEDED') AND (
    NEW."organization_id", NEW."evidence_id", NEW."revision_no", NEW."scope",
    NEW."scope_subject_id", NEW."summary", NEW."valid_from", NEW."valid_until",
    NEW."created_at", NEW."submitted_at", NEW."verified_at"
  ) IS DISTINCT FROM (
    OLD."organization_id", OLD."evidence_id", OLD."revision_no", OLD."scope",
    OLD."scope_subject_id", OLD."summary", OLD."valid_from", OLD."valid_until",
    OLD."created_at", OLD."submitted_at", OLD."verified_at"
  ) THEN
    RAISE EXCEPTION 'CW004D_VERIFIED_EVIDENCE_IMMUTABLE' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cw004d_evidence_revision_freeze
BEFORE UPDATE ON "knowledge_evidence_revision"
FOR EACH ROW EXECUTE FUNCTION cw004d_freeze_evidence_revision();

CREATE FUNCTION cw004d_forbid_history_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'CW004D_HISTORY_IMMUTABLE' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER cw004d_fact_revision_no_delete
BEFORE DELETE ON "knowledge_fact_revision"
FOR EACH ROW EXECUTE FUNCTION cw004d_forbid_history_change();
CREATE TRIGGER cw004d_evidence_revision_no_delete
BEFORE DELETE ON "knowledge_evidence_revision"
FOR EACH ROW EXECUTE FUNCTION cw004d_forbid_history_change();
CREATE TRIGGER cw004d_fact_evidence_link_append_only
BEFORE UPDATE OR DELETE ON "knowledge_fact_evidence_link"
FOR EACH ROW EXECUTE FUNCTION cw004d_forbid_history_change();
CREATE TRIGGER cw004d_evidence_document_link_append_only
BEFORE UPDATE OR DELETE ON "knowledge_evidence_document_link"
FOR EACH ROW EXECUTE FUNCTION cw004d_forbid_history_change();
CREATE TRIGGER cw004d_review_decision_append_only
BEFORE UPDATE OR DELETE ON "governance_review_decision"
FOR EACH ROW EXECUTE FUNCTION cw004d_forbid_history_change();
CREATE TRIGGER cw004d_data_quality_issue_no_delete
BEFORE DELETE ON "governance_data_quality_issue"
FOR EACH ROW EXECUTE FUNCTION cw004d_forbid_history_change();

CREATE FUNCTION cw004d_validate_subject() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  found_subject boolean := false;
  target_type text;
  target_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'knowledge_fact_record' THEN
    target_type := NEW."subject_type"::text;
    target_id := NEW."subject_id";
  ELSIF TG_TABLE_NAME = 'knowledge_evidence_revision' THEN
    IF NEW."scope" = 'GENERAL' THEN RETURN NEW; END IF;
    target_type := NEW."scope"::text;
    target_id := NEW."scope_subject_id";
  ELSE
    RETURN NEW;
  END IF;
  IF target_type = 'PRODUCT_FAMILY' THEN
    SELECT EXISTS(SELECT 1 FROM "catalog_product_family"
      WHERE "organization_id" = NEW."organization_id" AND "id" = target_id)
      INTO found_subject;
  ELSIF target_type = 'PRODUCT_MODEL' THEN
    SELECT EXISTS(SELECT 1 FROM "catalog_product_model"
      WHERE "organization_id" = NEW."organization_id" AND "id" = target_id)
      INTO found_subject;
  ELSIF target_type = 'PRODUCT_VARIANT' THEN
    SELECT EXISTS(SELECT 1 FROM "catalog_product_variant"
      WHERE "organization_id" = NEW."organization_id" AND "id" = target_id)
      INTO found_subject;
  ELSIF target_type = 'TRADE_ITEM' THEN
    SELECT EXISTS(SELECT 1 FROM "catalog_trade_item"
      WHERE "organization_id" = NEW."organization_id" AND "id" = target_id)
      INTO found_subject;
  ELSIF target_type = 'FACILITY' THEN
    SELECT EXISTS(SELECT 1 FROM "party_facility"
      WHERE "organization_id" = NEW."organization_id" AND "id" = target_id)
      INTO found_subject;
  END IF;
  IF NOT found_subject THEN
    RAISE EXCEPTION 'CW004D_INVALID_SUBJECT_REFERENCE' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cw004d_fact_subject_guard
BEFORE INSERT OR UPDATE ON "knowledge_fact_record"
FOR EACH ROW EXECUTE FUNCTION cw004d_validate_subject();
CREATE TRIGGER cw004d_evidence_scope_subject_guard
BEFORE INSERT OR UPDATE ON "knowledge_evidence_revision"
FOR EACH ROW EXECUTE FUNCTION cw004d_validate_subject();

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
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    policy_name := 'tenant_isolation_' || table_name;
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL TO omnicommerce_app USING (
        organization_id = NULLIF(current_setting(''app.current_organization_id'', true), '''')::uuid
      ) WITH CHECK (
        organization_id = NULLIF(current_setting(''app.current_organization_id'', true), '''')::uuid
      )',
      policy_name,
      table_name
    );
  END LOOP;
END;
$$;

INSERT INTO "permission" ("key", "description") VALUES
  ('fact:view', 'View product facts'),
  ('fact:edit', 'Create and edit draft product facts'),
  ('fact:verify', 'Verify or resolve product facts'),
  ('evidence:view', 'View evidence'),
  ('evidence:edit', 'Create and edit draft evidence'),
  ('evidence:verify', 'Verify or expire evidence'),
  ('review:view', 'View review tasks'),
  ('review:decide', 'Record review decisions'),
  ('governance:view', 'View governance assignments'),
  ('governance:manage', 'Manage governance assignments'),
  ('data-quality:view', 'View data quality issues'),
  ('data-quality:manage', 'Manage data quality issues')
ON CONFLICT ("key") DO NOTHING;
