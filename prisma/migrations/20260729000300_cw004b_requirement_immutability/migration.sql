-- CW-004B forward fix: Attribute Requirement membership is part of an
-- immutable Schema Pack Version. Requirements may change only while both the
-- old and new referenced versions are DRAFT.

CREATE FUNCTION cw004b_enforce_requirement_version_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  old_version_status "RevisionStatus";
  new_version_status "RevisionStatus";
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT "status"
    INTO old_version_status
    FROM "schema_schema_pack_version"
    WHERE "id" = OLD."schema_pack_version_id";

    IF old_version_status IS NULL THEN
      RAISE EXCEPTION 'CW004B_REQUIREMENT_VERSION_NOT_FOUND'
        USING
          ERRCODE = '23503',
          CONSTRAINT = 'schema_attribute_requirement_pack_version_id_fkey',
          DETAIL = 'The existing Attribute Requirement references a missing Schema Pack Version.';
    END IF;

    IF old_version_status <> 'DRAFT' THEN
      RAISE EXCEPTION 'CW004B_REQUIREMENT_VERSION_IMMUTABLE'
        USING
          ERRCODE = '55000',
          CONSTRAINT = 'schema_attribute_requirement_version_draft_only',
          DETAIL = 'Attribute Requirements can be changed only while their Schema Pack Version is DRAFT.';
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT "status"
    INTO new_version_status
    FROM "schema_schema_pack_version"
    WHERE "id" = NEW."schema_pack_version_id";

    IF new_version_status IS NULL THEN
      RAISE EXCEPTION 'CW004B_REQUIREMENT_VERSION_NOT_FOUND'
        USING
          ERRCODE = '23503',
          CONSTRAINT = 'schema_attribute_requirement_pack_version_id_fkey',
          DETAIL = 'The target Attribute Requirement references a missing Schema Pack Version.';
    END IF;

    IF new_version_status <> 'DRAFT' THEN
      RAISE EXCEPTION 'CW004B_REQUIREMENT_VERSION_IMMUTABLE'
        USING
          ERRCODE = '55000',
          CONSTRAINT = 'schema_attribute_requirement_version_draft_only',
          DETAIL = 'Attribute Requirements can be changed only while their Schema Pack Version is DRAFT.';
    END IF;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;

CREATE TRIGGER "schema_attribute_requirement_version_immutability"
BEFORE INSERT OR UPDATE OR DELETE ON "schema_attribute_requirement"
FOR EACH ROW
EXECUTE FUNCTION cw004b_enforce_requirement_version_immutability();
