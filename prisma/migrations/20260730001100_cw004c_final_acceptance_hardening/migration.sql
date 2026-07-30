-- CW-004C keeps authoritative storage and import histories until a later,
-- audited retention command defines an explicit physical-cleanup boundary.

CREATE OR REPLACE FUNCTION "cw004c_forbid_storage_object_delete"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'CW004C_STORAGE_DELETE_FORBIDDEN'
    USING ERRCODE = 'P0001';
END;
$$;

CREATE OR REPLACE FUNCTION "cw004c_forbid_import_batch_delete"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'CW004C_IMPORT_BATCH_DELETE_FORBIDDEN'
    USING ERRCODE = 'P0001';
END;
$$;

CREATE OR REPLACE FUNCTION "cw004c_forbid_import_candidate_delete"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'CW004C_IMPORT_CANDIDATE_DELETE_FORBIDDEN'
    USING ERRCODE = 'P0001';
END;
$$;

CREATE TRIGGER "asset_storage_object_delete_forbidden"
BEFORE DELETE ON "asset_storage_object"
FOR EACH ROW
EXECUTE FUNCTION "cw004c_forbid_storage_object_delete"();

CREATE TRIGGER "ingestion_import_batch_delete_forbidden"
BEFORE DELETE ON "ingestion_import_batch"
FOR EACH ROW
EXECUTE FUNCTION "cw004c_forbid_import_batch_delete"();

CREATE TRIGGER "ingestion_import_candidate_delete_forbidden"
BEFORE DELETE ON "ingestion_import_candidate"
FOR EACH ROW
EXECUTE FUNCTION "cw004c_forbid_import_candidate_delete"();
