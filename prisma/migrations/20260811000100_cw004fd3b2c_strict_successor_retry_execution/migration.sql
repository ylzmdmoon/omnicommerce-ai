-- CW-004F-D3B2C: strict Successor retry execution at the existing D2B Attempt boundary.
-- No schema shape changes are introduced. PRIMARY behavior remains the accepted D2B path.

CREATE OR REPLACE FUNCTION cw004fd2b_attempt_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  ticket_row "commerce_execution_ticket";
  dispatch_row "commerce_adapter_dispatch";
  profile_row "commerce_execution_profile";
  lineage_row "commerce_execution_ticket_lineage";
  authorization_row "commerce_execution_retry_authorization";
  predecessor_ticket "commerce_execution_ticket";
  predecessor_attempt "commerce_execution_attempt";
  reconciliation_row "commerce_execution_reconciliation_case";
  predecessor_lineage "commerce_execution_ticket_lineage";
  active_profile_count INTEGER;
BEGIN
  IF NEW."status"<>'CLAIMED' OR NEW."row_version"<>1
    OR NEW."request_body_hash" IS NOT NULL OR NEW."request_bytes" IS NOT NULL
    OR NEW."resolved_address" IS NOT NULL OR NEW."resolved_address_family" IS NOT NULL
    OR NEW."network_started_at" IS NOT NULL OR NEW."response_status_code" IS NOT NULL
    OR NEW."response_body_hash" IS NOT NULL OR NEW."response_bytes" IS NOT NULL
    OR NEW."external_reference" IS NOT NULL OR NEW."result_code" IS NOT NULL
    OR NEW."completed_at" IS NOT NULL
  THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_INITIAL_STATE_INVALID' USING ERRCODE='55000'; END IF;

  SELECT * INTO ticket_row FROM "commerce_execution_ticket"
    WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."ticket_id" FOR UPDATE;
  SELECT * INTO dispatch_row FROM "commerce_adapter_dispatch"
    WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."dispatch_id" FOR UPDATE;
  SELECT * INTO profile_row FROM "commerce_execution_profile"
    WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."execution_profile_id" FOR UPDATE;
  SELECT * INTO lineage_row FROM "commerce_execution_ticket_lineage"
    WHERE "organization_id"=NEW."organization_id" AND "ticket_id"=NEW."ticket_id" FOR SHARE;

  IF ticket_row."id" IS NULL OR ticket_row."dispatch_id"<>NEW."dispatch_id" OR ticket_row."status"<>'QUEUED'
    OR dispatch_row."id" IS NULL OR dispatch_row."status"<>'QUEUED'
    OR lineage_row."id" IS NULL OR lineage_row."dispatch_id"<>NEW."dispatch_id" OR lineage_row."release_state"<>'RELEASED'
  THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_SOURCE_INVALID' USING ERRCODE='55000'; END IF;

  IF lineage_row."kind"='SUCCESSOR' THEN
    SELECT * INTO authorization_row FROM "commerce_execution_retry_authorization"
      WHERE "organization_id"=NEW."organization_id" AND "id"=lineage_row."retry_authorization_id" FOR SHARE;
    SELECT * INTO predecessor_ticket FROM "commerce_execution_ticket"
      WHERE "organization_id"=NEW."organization_id" AND "id"=lineage_row."predecessor_ticket_id" FOR SHARE;
    SELECT * INTO predecessor_attempt FROM "commerce_execution_attempt"
      WHERE "organization_id"=NEW."organization_id" AND "id"=authorization_row."attempt_id" FOR SHARE;
    SELECT * INTO reconciliation_row FROM "commerce_execution_reconciliation_case"
      WHERE "organization_id"=NEW."organization_id" AND "id"=authorization_row."reconciliation_case_id" FOR SHARE;
    SELECT * INTO predecessor_lineage FROM "commerce_execution_ticket_lineage"
      WHERE "organization_id"=NEW."organization_id" AND "ticket_id"=predecessor_ticket."id" FOR SHARE;

    IF lineage_row."row_version"<>2 OR lineage_row."released_at" IS NULL
      OR lineage_row."release_reason" IS NULL OR lineage_row."released_by_member_id" IS NULL
      OR authorization_row."id" IS NULL OR authorization_row."status"<>'CONSUMED'
      OR authorization_row."successor_ticket_id" IS DISTINCT FROM ticket_row."id"
      OR authorization_row."safety_basis" IS DISTINCT FROM 'PARTNER_CONFIRMED_NOT_APPLIED'
      OR authorization_row."ticket_id" IS DISTINCT FROM predecessor_ticket."id"
      OR authorization_row."id" IS DISTINCT FROM lineage_row."retry_authorization_id"
      OR predecessor_ticket."id" IS NULL OR predecessor_ticket."status"<>'RECONCILED_FAILED'
      OR predecessor_attempt."id" IS NULL OR predecessor_attempt."status"<>'UNKNOWN'
      OR predecessor_attempt."id" IS DISTINCT FROM authorization_row."attempt_id"
      OR predecessor_attempt."ticket_id" IS DISTINCT FROM predecessor_ticket."id"
      OR reconciliation_row."id" IS NULL OR reconciliation_row."status"<>'RESOLVED_FAILED'
      OR reconciliation_row."id" IS DISTINCT FROM authorization_row."reconciliation_case_id"
      OR reconciliation_row."ticket_id" IS DISTINCT FROM predecessor_ticket."id"
      OR reconciliation_row."attempt_id" IS DISTINCT FROM predecessor_attempt."id"
      OR predecessor_lineage."id" IS NULL OR predecessor_lineage."ticket_id" IS DISTINCT FROM predecessor_ticket."id"
      OR predecessor_lineage."dispatch_id" IS DISTINCT FROM dispatch_row."id"
      OR predecessor_lineage."root_ticket_id" IS DISTINCT FROM lineage_row."root_ticket_id"
      OR lineage_row."generation"<>predecessor_lineage."generation"+1
      OR (ticket_row."dispatch_id",predecessor_ticket."dispatch_id",predecessor_attempt."dispatch_id",lineage_row."dispatch_id")
         IS DISTINCT FROM (dispatch_row."id",dispatch_row."id",dispatch_row."id",dispatch_row."id")
      OR (ticket_row."dispatch_version",ticket_row."dispatch_content_hash",ticket_row."dispatch_manifest_hash")
         IS DISTINCT FROM (predecessor_ticket."dispatch_version",predecessor_ticket."dispatch_content_hash",predecessor_ticket."dispatch_manifest_hash")
      OR (ticket_row."dispatch_version",ticket_row."dispatch_content_hash",ticket_row."dispatch_manifest_hash")
         IS DISTINCT FROM (dispatch_row."row_version",dispatch_row."dispatch_content_hash",dispatch_row."dispatch_manifest_hash")
    THEN RAISE EXCEPTION 'CW004FD3B2C_RETRY_SOURCE_INVALID' USING ERRCODE='55000'; END IF;

    IF predecessor_attempt."network_started_at" IS NULL OR predecessor_attempt."request_body_hash" IS NULL OR predecessor_attempt."request_bytes" IS NULL
    THEN RAISE EXCEPTION 'CW004FD3B2C_PREDECESSOR_EXECUTION_INCOMPLETE' USING ERRCODE='55000'; END IF;

    SELECT count(*) INTO active_profile_count FROM "commerce_execution_profile"
      WHERE "organization_id"=NEW."organization_id"
        AND "target_key"=dispatch_row."target_key" AND "operation_key"=dispatch_row."operation_key"
        AND "status"='ACTIVE';
    IF active_profile_count<>1 OR profile_row."id" IS NULL OR profile_row."status"<>'ACTIVE'
      OR profile_row."target_key" IS DISTINCT FROM dispatch_row."target_key"
      OR profile_row."operation_key" IS DISTINCT FROM dispatch_row."operation_key"
      OR (NEW."execution_profile_id",NEW."execution_profile_version",NEW."execution_profile_content_hash",NEW."request_builder_key",NEW."response_parser_key")
         IS DISTINCT FROM (predecessor_attempt."execution_profile_id",predecessor_attempt."execution_profile_version",predecessor_attempt."execution_profile_content_hash",predecessor_attempt."request_builder_key",predecessor_attempt."response_parser_key")
      OR (NEW."execution_profile_version",NEW."execution_profile_content_hash",NEW."request_builder_key",NEW."response_parser_key")
         IS DISTINCT FROM (profile_row."row_version",profile_row."content_hash",profile_row."request_builder_key",profile_row."response_parser_key")
    THEN RAISE EXCEPTION 'CW004FD3B2C_RETRY_PROFILE_CHANGED' USING ERRCODE='55000'; END IF;
  ELSE
    IF profile_row."id" IS NULL OR profile_row."status"<>'ACTIVE'
      OR (NEW."execution_profile_version",NEW."execution_profile_content_hash",NEW."request_builder_key",NEW."response_parser_key")
         IS DISTINCT FROM (profile_row."row_version",profile_row."content_hash",profile_row."request_builder_key",profile_row."response_parser_key")
    THEN RAISE EXCEPTION 'CW004FD2B_PROFILE_NOT_ACTIVE' USING ERRCODE='55000'; END IF;
  END IF;

  IF NEW."content_hash" IS DISTINCT FROM cw004fd2b_attempt_content_hash(NEW)
  THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
