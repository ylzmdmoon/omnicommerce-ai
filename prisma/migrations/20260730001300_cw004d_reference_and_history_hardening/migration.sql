-- CW-004D forward-only hardening:
-- - validate polymorphic governance subjects in PostgreSQL;
-- - protect referenced Product/Facility subjects from physical deletion;
-- - make stewardship and review-task history append-only;
-- - constrain the declared Fact source vocabulary.

ALTER TABLE "knowledge_fact_revision"
  ADD CONSTRAINT "knowledge_fact_revision_source_type_check"
  CHECK ("source_type" IN ('MANUAL', 'IMPORT_CANDIDATE'));

CREATE OR REPLACE FUNCTION cw004d_validate_governance_subject()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  subject_exists boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'governance_stewardship_assignment' THEN
    IF NEW."subject_type" = 'FACT_RECORD' THEN
      SELECT EXISTS (
        SELECT 1 FROM "knowledge_fact_record"
        WHERE "organization_id" = NEW."organization_id"
          AND "id" = NEW."subject_id"
      ) INTO subject_exists;
    ELSIF NEW."subject_type" = 'EVIDENCE' THEN
      SELECT EXISTS (
        SELECT 1 FROM "knowledge_evidence"
        WHERE "organization_id" = NEW."organization_id"
          AND "id" = NEW."subject_id"
      ) INTO subject_exists;
    END IF;
  ELSIF TG_TABLE_NAME = 'governance_review_task' THEN
    IF NEW."subject_type" = 'FACT_REVISION' THEN
      SELECT EXISTS (
        SELECT 1 FROM "knowledge_fact_revision"
        WHERE "organization_id" = NEW."organization_id"
          AND "id" = NEW."subject_id"
      ) INTO subject_exists;
    ELSIF NEW."subject_type" = 'EVIDENCE_REVISION' THEN
      SELECT EXISTS (
        SELECT 1 FROM "knowledge_evidence_revision"
        WHERE "organization_id" = NEW."organization_id"
          AND "id" = NEW."subject_id"
      ) INTO subject_exists;
    END IF;
  ELSIF TG_TABLE_NAME = 'governance_data_quality_issue' THEN
    IF NEW."subject_type" = 'FACT_RECORD' THEN
      SELECT EXISTS (
        SELECT 1 FROM "knowledge_fact_record"
        WHERE "organization_id" = NEW."organization_id"
          AND "id" = NEW."subject_id"
      ) INTO subject_exists;
    ELSIF NEW."subject_type" = 'FACT_REVISION' THEN
      SELECT EXISTS (
        SELECT 1 FROM "knowledge_fact_revision"
        WHERE "organization_id" = NEW."organization_id"
          AND "id" = NEW."subject_id"
      ) INTO subject_exists;
    ELSIF NEW."subject_type" = 'EVIDENCE' THEN
      SELECT EXISTS (
        SELECT 1 FROM "knowledge_evidence"
        WHERE "organization_id" = NEW."organization_id"
          AND "id" = NEW."subject_id"
      ) INTO subject_exists;
    ELSIF NEW."subject_type" = 'EVIDENCE_REVISION' THEN
      SELECT EXISTS (
        SELECT 1 FROM "knowledge_evidence_revision"
        WHERE "organization_id" = NEW."organization_id"
          AND "id" = NEW."subject_id"
      ) INTO subject_exists;
    END IF;
  END IF;

  IF NOT subject_exists THEN
    RAISE EXCEPTION 'CW004D_INVALID_GOVERNANCE_SUBJECT'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER cw004d_stewardship_subject_guard
BEFORE INSERT OR UPDATE ON "governance_stewardship_assignment"
FOR EACH ROW EXECUTE FUNCTION cw004d_validate_governance_subject();

CREATE TRIGGER cw004d_review_task_subject_guard
BEFORE INSERT OR UPDATE ON "governance_review_task"
FOR EACH ROW EXECUTE FUNCTION cw004d_validate_governance_subject();

CREATE TRIGGER cw004d_data_quality_subject_guard
BEFORE INSERT OR UPDATE ON "governance_data_quality_issue"
FOR EACH ROW EXECUTE FUNCTION cw004d_validate_governance_subject();

CREATE OR REPLACE FUNCTION cw004d_protect_fact_subject_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  locked boolean := false;
  subject_kind "FactSubjectType";
BEGIN
  subject_kind := CASE TG_TABLE_NAME
    WHEN 'catalog_product_family' THEN 'PRODUCT_FAMILY'::"FactSubjectType"
    WHEN 'catalog_product_model' THEN 'PRODUCT_MODEL'::"FactSubjectType"
    WHEN 'catalog_product_variant' THEN 'PRODUCT_VARIANT'::"FactSubjectType"
    WHEN 'catalog_trade_item' THEN 'TRADE_ITEM'::"FactSubjectType"
    WHEN 'party_facility' THEN 'FACILITY'::"FactSubjectType"
  END;

  SELECT
    EXISTS (
      SELECT 1
      FROM "knowledge_fact_record"
      WHERE "organization_id" = OLD."organization_id"
        AND "subject_type" = subject_kind
        AND "subject_id" = OLD."id"
    )
    OR EXISTS (
      SELECT 1
      FROM "knowledge_evidence_revision"
      WHERE "organization_id" = OLD."organization_id"
        AND "scope"::text = subject_kind::text
        AND "scope_subject_id" = OLD."id"
    )
  INTO locked;

  IF locked THEN
    RAISE EXCEPTION 'CW004D_REFERENCED_SUBJECT_DELETE_FORBIDDEN'
      USING ERRCODE = '55000';
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER cw004d_product_family_delete_guard
BEFORE DELETE ON "catalog_product_family"
FOR EACH ROW EXECUTE FUNCTION cw004d_protect_fact_subject_delete();

CREATE TRIGGER cw004d_product_model_delete_guard
BEFORE DELETE ON "catalog_product_model"
FOR EACH ROW EXECUTE FUNCTION cw004d_protect_fact_subject_delete();

CREATE TRIGGER cw004d_product_variant_delete_guard
BEFORE DELETE ON "catalog_product_variant"
FOR EACH ROW EXECUTE FUNCTION cw004d_protect_fact_subject_delete();

CREATE TRIGGER cw004d_trade_item_delete_guard
BEFORE DELETE ON "catalog_trade_item"
FOR EACH ROW EXECUTE FUNCTION cw004d_protect_fact_subject_delete();

CREATE TRIGGER cw004d_facility_delete_guard
BEFORE DELETE ON "party_facility"
FOR EACH ROW EXECUTE FUNCTION cw004d_protect_fact_subject_delete();

CREATE OR REPLACE FUNCTION cw004d_forbid_governance_history_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'CW004D_HISTORY_IMMUTABLE'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER cw004d_stewardship_no_delete
BEFORE DELETE ON "governance_stewardship_assignment"
FOR EACH ROW EXECUTE FUNCTION cw004d_forbid_governance_history_delete();

CREATE TRIGGER cw004d_review_task_no_delete
BEFORE DELETE ON "governance_review_task"
FOR EACH ROW EXECUTE FUNCTION cw004d_forbid_governance_history_delete();
