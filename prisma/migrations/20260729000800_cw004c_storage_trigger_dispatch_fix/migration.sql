-- Preserve the applied review-hardening migration and keep table-specific NEW
-- fields behind a PL/pgSQL branch so DocumentRepresentation never resolves
-- AssetVersion.content_hash.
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

  IF TG_TABLE_NAME = 'asset_asset_version' THEN
    IF storage_hash IS DISTINCT FROM NEW."content_hash" THEN
      RAISE EXCEPTION 'CW004C_STORAGE_HASH_MISMATCH'
        USING ERRCODE = '23514', CONSTRAINT = 'asset_asset_version_content_hash_matches';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
