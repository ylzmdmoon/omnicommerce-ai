-- CW-004C second-review forward-only hardening.
-- Previously applied CW-004C migrations remain immutable.

ALTER TABLE "asset_storage_object"
  ADD COLUMN "etag" TEXT,
  ADD COLUMN "uploaded_at" TIMESTAMPTZ(6),
  ADD CONSTRAINT "asset_storage_object_etag_check"
    CHECK ("etag" IS NULL OR length("etag") BETWEEN 1 AND 255);

CREATE OR REPLACE FUNCTION cw004c_enforce_storage_state()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    OLD."organization_id",
    OLD."bucket",
    OLD."object_key",
    OLD."expected_sha256",
    OLD."expected_size",
    OLD."expected_mime",
    OLD."upload_expires_at",
    OLD."created_at"
  ) IS DISTINCT FROM (
    NEW."organization_id",
    NEW."bucket",
    NEW."object_key",
    NEW."expected_sha256",
    NEW."expected_size",
    NEW."expected_mime",
    NEW."upload_expires_at",
    NEW."created_at"
  ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_IDENTITY_IMMUTABLE'
      USING ERRCODE = '55000',
            CONSTRAINT = 'asset_storage_object_identity_immutable';
  END IF;

  IF OLD."state" IS NOT DISTINCT FROM NEW."state" THEN
    RAISE EXCEPTION 'CW004C_STORAGE_STATE_COMMAND_REQUIRED'
      USING ERRCODE = '55000',
            CONSTRAINT = 'asset_storage_object_state_command_required';
  END IF;

  IF NOT (
    (OLD."state" = 'PREPARED' AND NEW."state" IN ('UPLOADED', 'MISSING_OBJECT'))
    OR (OLD."state" = 'UPLOADED' AND NEW."state" IN ('FINALIZED', 'REJECTED', 'MISSING_OBJECT'))
    OR (OLD."state" = 'FINALIZED' AND NEW."state" IN ('QUARANTINED', 'MISSING_OBJECT'))
    OR (OLD."state" = 'QUARANTINED' AND NEW."state" IN ('SCAN_PENDING', 'MISSING_OBJECT'))
    OR (OLD."state" = 'SCAN_PENDING' AND NEW."state" IN ('ACCEPTED', 'REJECTED', 'MISSING_OBJECT'))
    OR (OLD."state" = 'ACCEPTED' AND NEW."state" = 'MISSING_OBJECT')
  ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_STATE_CONFLICT'
      USING ERRCODE = '55000',
            CONSTRAINT = 'asset_storage_object_state_transition';
  END IF;

  IF NEW."row_version" <> OLD."row_version" + 1 THEN
    RAISE EXCEPTION 'CW004C_STORAGE_VERSION_CONFLICT'
      USING ERRCODE = '55000',
            CONSTRAINT = 'asset_storage_object_row_version_transition';
  END IF;

  IF NEW."updated_at" IS NOT DISTINCT FROM OLD."updated_at" THEN
    RAISE EXCEPTION 'CW004C_STORAGE_UPDATED_AT_REQUIRED'
      USING ERRCODE = '55000',
            CONSTRAINT = 'asset_storage_object_updated_at_transition';
  END IF;

  IF (
    OLD."version_id",
    OLD."etag",
    OLD."uploaded_at",
    OLD."actual_sha256",
    OLD."actual_size",
    OLD."actual_mime"
  ) IS DISTINCT FROM (
    NEW."version_id",
    NEW."etag",
    NEW."uploaded_at",
    NEW."actual_sha256",
    NEW."actual_size",
    NEW."actual_mime"
  ) THEN
    IF NOT (
      OLD."state" = 'PREPARED'
      AND NEW."state" = 'UPLOADED'
      AND OLD."version_id" IS NULL
      AND OLD."etag" IS NULL
      AND OLD."uploaded_at" IS NULL
      AND OLD."actual_sha256" IS NULL
      AND OLD."actual_size" IS NULL
      AND OLD."actual_mime" IS NULL
      AND NEW."version_id" IS NOT NULL
      AND NEW."etag" IS NOT NULL
      AND NEW."uploaded_at" IS NOT NULL
      AND NEW."actual_size" IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'CW004C_STORAGE_BINDING_IMMUTABLE'
        USING ERRCODE = '55000',
              CONSTRAINT = 'asset_storage_object_binding_immutable';
    END IF;
  ELSIF OLD."state" = 'PREPARED' AND NEW."state" = 'UPLOADED' THEN
    RAISE EXCEPTION 'CW004C_STORAGE_BINDING_REQUIRED'
      USING ERRCODE = '55000',
            CONSTRAINT = 'asset_storage_object_binding_required';
  END IF;

  IF OLD."finalized_at" IS DISTINCT FROM NEW."finalized_at"
     AND NOT (
       OLD."state" = 'UPLOADED'
       AND NEW."state" = 'FINALIZED'
       AND OLD."finalized_at" IS NULL
       AND NEW."finalized_at" IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_LIFECYCLE_IMMUTABLE'
      USING ERRCODE = '55000',
            CONSTRAINT = 'asset_storage_object_finalized_at_immutable';
  END IF;

  IF OLD."quarantine_until" IS DISTINCT FROM NEW."quarantine_until"
     AND NOT (
       OLD."state" = 'FINALIZED'
       AND NEW."state" = 'QUARANTINED'
       AND OLD."quarantine_until" IS NULL
       AND NEW."quarantine_until" IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_LIFECYCLE_IMMUTABLE'
      USING ERRCODE = '55000',
            CONSTRAINT = 'asset_storage_object_quarantine_until_immutable';
  END IF;

  IF OLD."accepted_at" IS DISTINCT FROM NEW."accepted_at"
     AND NOT (
       OLD."state" = 'SCAN_PENDING'
       AND NEW."state" = 'ACCEPTED'
       AND OLD."accepted_at" IS NULL
       AND NEW."accepted_at" IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_LIFECYCLE_IMMUTABLE'
      USING ERRCODE = '55000',
            CONSTRAINT = 'asset_storage_object_accepted_at_immutable';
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
      USING ERRCODE = '55000',
            CONSTRAINT = 'asset_storage_object_rejection_immutable';
  END IF;

  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION cw004c_enforce_import_state()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    OLD."organization_id",
    OLD."asset_version_id",
    OLD."document_version_id",
    OLD."created_at"
  ) IS DISTINCT FROM (
    NEW."organization_id",
    NEW."asset_version_id",
    NEW."document_version_id",
    NEW."created_at"
  ) THEN
    RAISE EXCEPTION 'CW004C_IMPORT_IDENTITY_IMMUTABLE'
      USING ERRCODE = '55000',
            CONSTRAINT = 'ingestion_import_batch_identity_immutable';
  END IF;

  IF OLD."status" IS NOT DISTINCT FROM NEW."status" THEN
    RAISE EXCEPTION 'CW004C_IMPORT_STATE_COMMAND_REQUIRED'
      USING ERRCODE = '55000',
            CONSTRAINT = 'ingestion_import_batch_state_command_required';
  END IF;

  IF NOT (
    (OLD."status" = 'PENDING' AND NEW."status" = 'PARSING')
    OR (
      OLD."status" = 'PARSING'
      AND NEW."status" IN ('COMPLETED', 'COMPLETED_WITH_ISSUES', 'FAILED')
    )
  ) THEN
    RAISE EXCEPTION 'CW004C_IMPORT_STATE_CONFLICT'
      USING ERRCODE = '55000',
            CONSTRAINT = 'ingestion_import_batch_state_transition';
  END IF;

  IF NEW."row_version" <> OLD."row_version" + 1 THEN
    RAISE EXCEPTION 'CW004C_IMPORT_VERSION_CONFLICT'
      USING ERRCODE = '55000',
            CONSTRAINT = 'ingestion_import_batch_row_version_transition';
  END IF;

  IF NEW."updated_at" IS NOT DISTINCT FROM OLD."updated_at" THEN
    RAISE EXCEPTION 'CW004C_IMPORT_UPDATED_AT_REQUIRED'
      USING ERRCODE = '55000',
            CONSTRAINT = 'ingestion_import_batch_updated_at_transition';
  END IF;

  IF OLD."status" = 'PENDING' AND NEW."status" = 'PARSING' THEN
    IF OLD."started_at" IS NOT NULL
       OR NEW."started_at" IS NULL
       OR OLD."completed_at" IS DISTINCT FROM NEW."completed_at"
       OR OLD."failure_code" IS DISTINCT FROM NEW."failure_code"
       OR OLD."failure_summary" IS DISTINCT FROM NEW."failure_summary" THEN
      RAISE EXCEPTION 'CW004C_IMPORT_LIFECYCLE_CONFLICT'
        USING ERRCODE = '55000',
              CONSTRAINT = 'ingestion_import_batch_parsing_transition';
    END IF;
  ELSE
    IF OLD."started_at" IS DISTINCT FROM NEW."started_at"
       OR OLD."completed_at" IS NOT NULL
       OR NEW."completed_at" IS NULL THEN
      RAISE EXCEPTION 'CW004C_IMPORT_LIFECYCLE_CONFLICT'
        USING ERRCODE = '55000',
              CONSTRAINT = 'ingestion_import_batch_terminal_transition';
    END IF;
    IF NEW."status" = 'FAILED' THEN
      IF NEW."failure_code" IS NULL OR NEW."failure_summary" IS NULL THEN
        RAISE EXCEPTION 'CW004C_IMPORT_FAILURE_EVIDENCE_REQUIRED'
          USING ERRCODE = '55000',
                CONSTRAINT = 'ingestion_import_batch_failure_evidence';
      END IF;
    ELSIF OLD."failure_code" IS DISTINCT FROM NEW."failure_code"
       OR OLD."failure_summary" IS DISTINCT FROM NEW."failure_summary" THEN
      RAISE EXCEPTION 'CW004C_IMPORT_FAILURE_EVIDENCE_FORBIDDEN'
        USING ERRCODE = '55000',
              CONSTRAINT = 'ingestion_import_batch_failure_evidence';
    END IF;
  END IF;

  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION cw004c_enforce_candidate_promotion()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    OLD."organization_id",
    OLD."batch_id",
    OLD."row_id",
    OLD."candidate_type",
    OLD."candidate_key",
    OLD."payload",
    OLD."payload_hash",
    OLD."created_at"
  ) IS DISTINCT FROM (
    NEW."organization_id",
    NEW."batch_id",
    NEW."row_id",
    NEW."candidate_type",
    NEW."candidate_key",
    NEW."payload",
    NEW."payload_hash",
    NEW."created_at"
  ) THEN
    RAISE EXCEPTION 'CW004C_CANDIDATE_IDENTITY_IMMUTABLE'
      USING ERRCODE = '55000',
            CONSTRAINT = 'ingestion_import_candidate_identity_immutable';
  END IF;

  IF NOT (
    OLD."status" = 'READY'
    AND NEW."status" = 'PROMOTED'
    AND OLD."promoted_at" IS NULL
    AND NEW."promoted_at" IS NOT NULL
    AND OLD."promoted_by" IS NULL
    AND NEW."promoted_by" IS NOT NULL
    AND NEW."row_version" = OLD."row_version" + 1
    AND NEW."updated_at" IS DISTINCT FROM OLD."updated_at"
  ) THEN
    RAISE EXCEPTION 'CW004C_CANDIDATE_STATE_CONFLICT'
      USING ERRCODE = '55000',
            CONSTRAINT = 'ingestion_import_candidate_state_transition';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER "ingestion_import_row_immutable"
BEFORE UPDATE OR DELETE ON "ingestion_import_row"
FOR EACH ROW EXECUTE FUNCTION cw004c_reject_immutable_change();

CREATE TRIGGER "ingestion_import_issue_immutable"
BEFORE UPDATE OR DELETE ON "ingestion_import_issue"
FOR EACH ROW EXECUTE FUNCTION cw004c_reject_immutable_change();
