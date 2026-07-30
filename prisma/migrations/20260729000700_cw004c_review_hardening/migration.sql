-- CW-004C forward-only hardening after the first human review.
-- The two previously applied CW-004C migrations remain immutable.

ALTER TABLE "ingestion_import_batch"
  ADD COLUMN "failure_code" TEXT,
  ADD COLUMN "failure_summary" TEXT,
  ADD CONSTRAINT "ingestion_import_batch_failure_check"
    CHECK (
      (
        "status" = 'FAILED'
        AND "failure_code" ~ '^[A-Z][A-Z0-9_]{1,63}$'
        AND length("failure_summary") BETWEEN 1 AND 512
        AND "completed_at" IS NOT NULL
      )
      OR (
        "status" <> 'FAILED'
        AND "failure_code" IS NULL
        AND "failure_summary" IS NULL
      )
    );

-- Prepared declarations remain capped, while a rejected upload may retain its
-- safely obtained stat size without turning an oversize rejection into a 500.
ALTER TABLE "asset_storage_object"
  DROP CONSTRAINT "asset_storage_object_size_check",
  ADD CONSTRAINT "asset_storage_object_size_check"
    CHECK (
      "expected_size" BETWEEN 1 AND 26214400
      AND (
        "expected_mime" <> 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        OR "expected_size" <= 5242880
      )
      AND (
        "actual_size" IS NULL
        OR "actual_size" BETWEEN 1 AND 5497558138880
      )
    );

CREATE OR REPLACE FUNCTION cw004c_enforce_storage_state()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  state_changed BOOLEAN := OLD."state" IS DISTINCT FROM NEW."state";
BEGIN
  IF (
    OLD."organization_id",
    OLD."bucket",
    OLD."object_key",
    OLD."expected_sha256",
    OLD."expected_size",
    OLD."expected_mime"
  ) IS DISTINCT FROM (
    NEW."organization_id",
    NEW."bucket",
    NEW."object_key",
    NEW."expected_sha256",
    NEW."expected_size",
    NEW."expected_mime"
  ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_IDENTITY_IMMUTABLE'
      USING ERRCODE = '55000', CONSTRAINT = 'asset_storage_object_identity_immutable';
  END IF;

  IF state_changed AND NOT (
    (OLD."state" = 'PREPARED' AND NEW."state" IN ('UPLOADED', 'MISSING_OBJECT'))
    OR (OLD."state" = 'UPLOADED' AND NEW."state" IN ('FINALIZED', 'REJECTED', 'MISSING_OBJECT'))
    OR (OLD."state" = 'FINALIZED' AND NEW."state" IN ('QUARANTINED', 'MISSING_OBJECT'))
    OR (OLD."state" = 'QUARANTINED' AND NEW."state" IN ('SCAN_PENDING', 'MISSING_OBJECT'))
    OR (OLD."state" = 'SCAN_PENDING' AND NEW."state" IN ('ACCEPTED', 'REJECTED', 'MISSING_OBJECT'))
    OR (OLD."state" = 'ACCEPTED' AND NEW."state" = 'MISSING_OBJECT')
  ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_STATE_CONFLICT'
      USING ERRCODE = '55000', CONSTRAINT = 'asset_storage_object_state_transition';
  END IF;

  IF state_changed AND NEW."row_version" <> OLD."row_version" + 1 THEN
    RAISE EXCEPTION 'CW004C_STORAGE_VERSION_CONFLICT'
      USING ERRCODE = '55000', CONSTRAINT = 'asset_storage_object_row_version_transition';
  END IF;

  -- Exact-version binding is written once, and only by PREPARED -> UPLOADED.
  IF (
    OLD."version_id",
    OLD."actual_sha256",
    OLD."actual_size",
    OLD."actual_mime"
  ) IS DISTINCT FROM (
    NEW."version_id",
    NEW."actual_sha256",
    NEW."actual_size",
    NEW."actual_mime"
  ) AND NOT (
    OLD."state" = 'PREPARED'
    AND NEW."state" = 'UPLOADED'
    AND OLD."version_id" IS NULL
    AND OLD."actual_sha256" IS NULL
    AND OLD."actual_size" IS NULL
    AND OLD."actual_mime" IS NULL
    AND NEW."version_id" IS NOT NULL
    AND NEW."actual_size" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_BINDING_IMMUTABLE'
      USING ERRCODE = '55000', CONSTRAINT = 'asset_storage_object_binding_immutable';
  END IF;

  IF OLD."finalized_at" IS DISTINCT FROM NEW."finalized_at"
     AND NOT (
       OLD."state" = 'UPLOADED'
       AND NEW."state" = 'FINALIZED'
       AND OLD."finalized_at" IS NULL
       AND NEW."finalized_at" IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_LIFECYCLE_IMMUTABLE'
      USING ERRCODE = '55000', CONSTRAINT = 'asset_storage_object_finalized_at_immutable';
  END IF;

  IF OLD."quarantine_until" IS DISTINCT FROM NEW."quarantine_until"
     AND NOT (
       OLD."state" = 'FINALIZED'
       AND NEW."state" = 'QUARANTINED'
       AND OLD."quarantine_until" IS NULL
       AND NEW."quarantine_until" IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_LIFECYCLE_IMMUTABLE'
      USING ERRCODE = '55000', CONSTRAINT = 'asset_storage_object_quarantine_until_immutable';
  END IF;

  IF OLD."accepted_at" IS DISTINCT FROM NEW."accepted_at"
     AND NOT (
       OLD."state" = 'SCAN_PENDING'
       AND NEW."state" = 'ACCEPTED'
       AND OLD."accepted_at" IS NULL
       AND NEW."accepted_at" IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_LIFECYCLE_IMMUTABLE'
      USING ERRCODE = '55000', CONSTRAINT = 'asset_storage_object_accepted_at_immutable';
  END IF;

  IF (
    OLD."rejected_at",
    OLD."rejection_code"
  ) IS DISTINCT FROM (
    NEW."rejected_at",
    NEW."rejection_code"
  ) AND NOT (
    NEW."state" IN ('REJECTED', 'MISSING_OBJECT')
    AND OLD."rejected_at" IS NULL
    AND OLD."rejection_code" IS NULL
    AND NEW."rejected_at" IS NOT NULL
    AND NEW."rejection_code" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_LIFECYCLE_IMMUTABLE'
      USING ERRCODE = '55000', CONSTRAINT = 'asset_storage_object_rejection_immutable';
  END IF;

  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION cw004c_require_accepted_storage()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  storage_state "StorageObjectState";
  storage_hash TEXT;
  storage_version_id TEXT;
BEGIN
  SELECT "state", "actual_sha256", "version_id"
  INTO storage_state, storage_hash, storage_version_id
  FROM "asset_storage_object"
  WHERE "id" = NEW."storage_object_id"
    AND "organization_id" = NEW."organization_id"
  FOR SHARE;

  IF NOT FOUND
     OR storage_state <> 'ACCEPTED'
     OR storage_version_id IS NULL
     OR storage_hash IS NULL THEN
    RAISE EXCEPTION 'CW004C_STORAGE_NOT_ACCEPTED'
      USING ERRCODE = '23514', CONSTRAINT = 'asset_version_storage_accepted';
  END IF;

  IF TG_TABLE_NAME = 'asset_asset_version'
     AND storage_hash IS DISTINCT FROM NEW."content_hash" THEN
    RAISE EXCEPTION 'CW004C_STORAGE_HASH_MISMATCH'
      USING ERRCODE = '23514', CONSTRAINT = 'asset_asset_version_content_hash_matches';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION cw004c_restrict_asset_subject_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  expected_type "AssetSubjectType";
BEGIN
  expected_type := CASE TG_TABLE_NAME
    WHEN 'party_party' THEN 'PARTY'::"AssetSubjectType"
    WHEN 'party_brand' THEN 'BRAND'::"AssetSubjectType"
    WHEN 'catalog_product_family' THEN 'PRODUCT_FAMILY'::"AssetSubjectType"
    WHEN 'catalog_product_design' THEN 'PRODUCT_DESIGN'::"AssetSubjectType"
    WHEN 'catalog_product_model' THEN 'PRODUCT_MODEL'::"AssetSubjectType"
    WHEN 'catalog_product_variant' THEN 'PRODUCT_VARIANT'::"AssetSubjectType"
    WHEN 'catalog_trade_item' THEN 'TRADE_ITEM'::"AssetSubjectType"
    ELSE NULL
  END;

  IF EXISTS (
    SELECT 1
    FROM "asset_asset_subject_link"
    WHERE "organization_id" = OLD."organization_id"
      AND "subject_type" = expected_type
      AND "subject_id" = OLD."id"
  ) THEN
    RAISE EXCEPTION 'CW004C_ASSET_SUBJECT_DELETE_RESTRICTED'
      USING ERRCODE = '23503', CONSTRAINT = TG_TABLE_NAME || '_asset_subject_link_restrict';
  END IF;
  RETURN OLD;
END
$$;

CREATE TRIGGER "party_party_asset_subject_restrict"
BEFORE DELETE ON "party_party"
FOR EACH ROW EXECUTE FUNCTION cw004c_restrict_asset_subject_delete();
CREATE TRIGGER "party_brand_asset_subject_restrict"
BEFORE DELETE ON "party_brand"
FOR EACH ROW EXECUTE FUNCTION cw004c_restrict_asset_subject_delete();
CREATE TRIGGER "catalog_product_family_asset_subject_restrict"
BEFORE DELETE ON "catalog_product_family"
FOR EACH ROW EXECUTE FUNCTION cw004c_restrict_asset_subject_delete();
CREATE TRIGGER "catalog_product_design_asset_subject_restrict"
BEFORE DELETE ON "catalog_product_design"
FOR EACH ROW EXECUTE FUNCTION cw004c_restrict_asset_subject_delete();
CREATE TRIGGER "catalog_product_model_asset_subject_restrict"
BEFORE DELETE ON "catalog_product_model"
FOR EACH ROW EXECUTE FUNCTION cw004c_restrict_asset_subject_delete();
CREATE TRIGGER "catalog_product_variant_asset_subject_restrict"
BEFORE DELETE ON "catalog_product_variant"
FOR EACH ROW EXECUTE FUNCTION cw004c_restrict_asset_subject_delete();
CREATE TRIGGER "catalog_trade_item_asset_subject_restrict"
BEFORE DELETE ON "catalog_trade_item"
FOR EACH ROW EXECUTE FUNCTION cw004c_restrict_asset_subject_delete();
