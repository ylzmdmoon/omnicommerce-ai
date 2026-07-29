-- CW-004B forward fix: serialize Attribute Requirement membership changes
-- with Schema Pack Version publication. The parent row locks close the race
-- between the DRAFT status check and a concurrent DRAFT -> RELEASED update.

CREATE OR REPLACE FUNCTION cw004b_enforce_requirement_version_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  parent_version_id UUID;
  parent_version_ids UUID[];
  parent_version_status "RevisionStatus";
BEGIN
  IF TG_OP = 'INSERT' THEN
    parent_version_ids := ARRAY[NEW."schema_pack_version_id"];
  ELSIF TG_OP = 'DELETE' THEN
    parent_version_ids := ARRAY[OLD."schema_pack_version_id"];
  ELSE
    SELECT ARRAY_AGG(version_id ORDER BY version_id)
    INTO parent_version_ids
    FROM (
      SELECT DISTINCT version_id
      FROM UNNEST(
        ARRAY[
          OLD."schema_pack_version_id",
          NEW."schema_pack_version_id"
        ]
      ) AS version_ids(version_id)
    ) AS distinct_version_ids;
  END IF;

  FOREACH parent_version_id IN ARRAY parent_version_ids
  LOOP
    SELECT "status"
    INTO parent_version_status
    FROM "schema_schema_pack_version"
    WHERE "id" = parent_version_id
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'CW004B_REQUIREMENT_VERSION_NOT_FOUND'
        USING
          ERRCODE = '23503',
          CONSTRAINT = 'schema_attribute_requirement_pack_version_id_fkey',
          DETAIL = 'The Attribute Requirement references a missing Schema Pack Version.';
    END IF;

    IF parent_version_status <> 'DRAFT' THEN
      RAISE EXCEPTION 'CW004B_REQUIREMENT_VERSION_IMMUTABLE'
        USING
          ERRCODE = '55000',
          CONSTRAINT = 'schema_attribute_requirement_version_draft_only',
          DETAIL = 'Attribute Requirements can be changed only while their Schema Pack Version is DRAFT.';
    END IF;
  END LOOP;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
