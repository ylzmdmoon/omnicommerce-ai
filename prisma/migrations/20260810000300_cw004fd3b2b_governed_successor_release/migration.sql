-- CW-004F-D3B2B: governed Successor release foundation.
-- This migration releases only an existing HELD Successor Lineage. It never creates an Attempt or network capability.

ALTER TABLE "commerce_execution_ticket_lineage"
  ADD COLUMN "row_version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "released_at" TIMESTAMPTZ(6),
  ADD COLUMN "release_reason" TEXT,
  ADD COLUMN "released_by_member_id" UUID;

ALTER TABLE "commerce_execution_ticket_lineage" DROP CONSTRAINT "commerce_execution_ticket_lineage_shape_check";
ALTER TABLE "commerce_execution_ticket_lineage"
  ADD CONSTRAINT "commerce_execution_ticket_lineage_release_reason_check" CHECK (
    "release_reason" IS NULL OR (
      length("release_reason") BETWEEN 1 AND 2000
      AND "release_reason"=normalize(btrim("release_reason"),NFKC)
      AND "release_reason" !~ '[[:cntrl:]]'
    )
  ),
  ADD CONSTRAINT "commerce_execution_ticket_lineage_shape_check" CHECK (
    (
      "kind"='PRIMARY' AND "generation"=0 AND "root_ticket_id"="ticket_id"
      AND "predecessor_ticket_id" IS NULL AND "retry_authorization_id" IS NULL
      AND "release_state"='RELEASED' AND "row_version"=1
      AND "released_at" IS NULL AND "release_reason" IS NULL AND "released_by_member_id" IS NULL
    ) OR (
      "kind"='SUCCESSOR' AND "generation">=1
      AND "predecessor_ticket_id" IS NOT NULL AND "retry_authorization_id" IS NOT NULL
      AND "release_state"='HELD' AND "row_version"=1
      AND "released_at" IS NULL AND "release_reason" IS NULL AND "released_by_member_id" IS NULL
    ) OR (
      "kind"='SUCCESSOR' AND "generation">=1
      AND "predecessor_ticket_id" IS NOT NULL AND "retry_authorization_id" IS NOT NULL
      AND "release_state"='RELEASED' AND "row_version"=2
      AND "released_at" IS NOT NULL AND "release_reason" IS NOT NULL AND "released_by_member_id" IS NOT NULL
      AND "released_at">="created_at"
    )
  ),
  ADD CONSTRAINT "commerce_execution_ticket_lineage_org_released_by_fkey"
    FOREIGN KEY ("organization_id","released_by_member_id")
    REFERENCES "organization_member"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Version 1 retains the exact accepted D3B2A canonical representation. Only released
-- Successor version 2 adds the governed release facts to canonical content.
CREATE OR REPLACE FUNCTION cw004fd3b2a_lineage_content(row_value "commerce_execution_ticket_lineage") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE WHEN row_value."row_version"=1 THEN jsonb_build_object(
    'ticketId',row_value."ticket_id",'dispatchId',row_value."dispatch_id",'kind',row_value."kind",
    'rootTicketId',row_value."root_ticket_id",'predecessorTicketId',row_value."predecessor_ticket_id",
    'retryAuthorizationId',row_value."retry_authorization_id",'generation',row_value."generation",'releaseState',row_value."release_state"
  ) ELSE jsonb_build_object(
    'ticketId',row_value."ticket_id",'dispatchId',row_value."dispatch_id",'kind',row_value."kind",
    'rootTicketId',row_value."root_ticket_id",'predecessorTicketId',row_value."predecessor_ticket_id",
    'retryAuthorizationId',row_value."retry_authorization_id",'generation',row_value."generation",'releaseState',row_value."release_state",
    'releasedAt',cw004fb_timestamp_text(row_value."released_at"),'releaseReason',row_value."release_reason",
    'releasedByMemberId',row_value."released_by_member_id"
  ) END
$$;
CREATE OR REPLACE FUNCTION cw004fd3b2a_lineage_content_hash(row_value "commerce_execution_ticket_lineage") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(cw004fd3b2a_lineage_content(row_value))
$$;
CREATE OR REPLACE FUNCTION cw004fd3b2a_lineage_payload_hash(row_value "commerce_execution_ticket_lineage") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'contentHash',row_value."content_hash") || cw004fd3b2a_lineage_content(row_value))
$$;

CREATE OR REPLACE FUNCTION cw004fd3b2a_lineage_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  successor_ticket "commerce_execution_ticket";
  authorization_row "commerce_execution_retry_authorization";
  predecessor_ticket "commerce_execution_ticket";
  predecessor_attempt "commerce_execution_attempt";
  reconciliation_row "commerce_execution_reconciliation_case";
  dispatch_row "commerce_adapter_dispatch";
  actor_member "organization_member";
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'CW004FD3B2A_LINEAGE_DELETE_FORBIDDEN' USING ERRCODE='55000';
  END IF;
  IF OLD."kind"<>'SUCCESSOR'
    OR OLD."release_state"<>'HELD' OR OLD."row_version"<>1
    OR OLD."released_at" IS NOT NULL OR OLD."release_reason" IS NOT NULL OR OLD."released_by_member_id" IS NOT NULL
    OR NEW."kind"<>'SUCCESSOR' OR NEW."release_state"<>'RELEASED' OR NEW."row_version"<>2
    OR NEW."released_at" IS NULL OR NEW."release_reason" IS NULL OR NEW."released_by_member_id" IS NULL
    OR (OLD."id",OLD."organization_id",OLD."ticket_id",OLD."dispatch_id",OLD."kind",OLD."root_ticket_id",OLD."predecessor_ticket_id",OLD."retry_authorization_id",OLD."generation",OLD."created_at")
       IS DISTINCT FROM
       (NEW."id",NEW."organization_id",NEW."ticket_id",NEW."dispatch_id",NEW."kind",NEW."root_ticket_id",NEW."predecessor_ticket_id",NEW."retry_authorization_id",NEW."generation",NEW."created_at")
  THEN RAISE EXCEPTION 'CW004FD3B2B_LINEAGE_RELEASE_TRANSITION_INVALID' USING ERRCODE='55000'; END IF;

  SELECT * INTO successor_ticket FROM "commerce_execution_ticket"
    WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."ticket_id" FOR UPDATE;
  SELECT * INTO authorization_row FROM "commerce_execution_retry_authorization"
    WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."retry_authorization_id" FOR UPDATE;
  SELECT * INTO predecessor_ticket FROM "commerce_execution_ticket"
    WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."predecessor_ticket_id" FOR UPDATE;
  SELECT * INTO predecessor_attempt FROM "commerce_execution_attempt"
    WHERE "organization_id"=NEW."organization_id" AND "id"=authorization_row."attempt_id" FOR UPDATE;
  SELECT * INTO reconciliation_row FROM "commerce_execution_reconciliation_case"
    WHERE "organization_id"=NEW."organization_id" AND "id"=authorization_row."reconciliation_case_id" FOR UPDATE;
  SELECT * INTO dispatch_row FROM "commerce_adapter_dispatch"
    WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."dispatch_id" FOR UPDATE;
  SELECT * INTO actor_member FROM "organization_member"
    WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."released_by_member_id" AND "status"='ACTIVE' FOR SHARE;

  IF successor_ticket."id" IS NULL OR successor_ticket."status"<>'QUEUED' OR successor_ticket."dispatch_id"<>NEW."dispatch_id"
    OR authorization_row."id" IS NULL OR authorization_row."status"<>'CONSUMED'
    OR authorization_row."successor_ticket_id"<>NEW."ticket_id"
    OR authorization_row."safety_basis" IS DISTINCT FROM 'PARTNER_CONFIRMED_NOT_APPLIED'
    OR authorization_row."id"<>NEW."retry_authorization_id" OR authorization_row."ticket_id"<>NEW."predecessor_ticket_id"
    OR predecessor_ticket."id" IS NULL OR predecessor_ticket."status"<>'RECONCILED_FAILED' OR predecessor_ticket."dispatch_id"<>NEW."dispatch_id"
    OR predecessor_attempt."id" IS NULL OR predecessor_attempt."status"<>'UNKNOWN'
    OR predecessor_attempt."id"<>authorization_row."attempt_id" OR predecessor_attempt."ticket_id"<>predecessor_ticket."id" OR predecessor_attempt."dispatch_id"<>NEW."dispatch_id"
    OR reconciliation_row."id" IS NULL OR reconciliation_row."status"<>'RESOLVED_FAILED'
    OR reconciliation_row."id"<>authorization_row."reconciliation_case_id"
    OR reconciliation_row."ticket_id"<>predecessor_ticket."id" OR reconciliation_row."attempt_id"<>predecessor_attempt."id"
    OR dispatch_row."id" IS NULL OR dispatch_row."status"<>'QUEUED'
    OR (successor_ticket."dispatch_version",successor_ticket."dispatch_content_hash",successor_ticket."dispatch_manifest_hash")
       IS DISTINCT FROM (predecessor_ticket."dispatch_version",predecessor_ticket."dispatch_content_hash",predecessor_ticket."dispatch_manifest_hash")
    OR (successor_ticket."dispatch_version",successor_ticket."dispatch_content_hash",successor_ticket."dispatch_manifest_hash")
       IS DISTINCT FROM (dispatch_row."row_version",dispatch_row."dispatch_content_hash",dispatch_row."dispatch_manifest_hash")
    OR actor_member."id" IS NULL
  THEN RAISE EXCEPTION 'CW004FD3B2B_LINEAGE_RELEASE_SOURCE_INVALID' USING ERRCODE='55000'; END IF;

  IF NEW."content_hash" IS DISTINCT FROM cw004fd3b2a_lineage_content_hash(NEW) THEN
    RAISE EXCEPTION 'CW004FD3B2B_LINEAGE_RELEASE_HASH_INVALID' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION cw004fd3b2a_verify_lineage_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."content_hash" IS DISTINCT FROM cw004fd3b2a_lineage_content_hash(NEW) OR NOT EXISTS (
    SELECT 1 FROM "platform_entity_revision" revision
    WHERE revision."organization_id"=NEW."organization_id"
      AND revision."entity_type"='COMMERCE_EXECUTION_TICKET_LINEAGE'
      AND revision."entity_id"=NEW."id"
      AND revision."entity_version"=NEW."row_version"
      AND revision."payload_hash"=cw004fd3b2a_lineage_payload_hash(NEW)
  ) THEN RAISE EXCEPTION 'CW004FD3B2A_LINEAGE_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER "commerce_execution_ticket_lineage_revision_guard" ON "commerce_execution_ticket_lineage";
CREATE CONSTRAINT TRIGGER "commerce_execution_ticket_lineage_revision_guard"
  AFTER INSERT OR UPDATE ON "commerce_execution_ticket_lineage"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3b2a_verify_lineage_revision();

DROP TRIGGER "commerce_execution_ticket_lineage_consumption_guard" ON "commerce_execution_ticket_lineage";
CREATE CONSTRAINT TRIGGER "commerce_execution_ticket_lineage_consumption_guard"
  AFTER INSERT OR UPDATE ON "commerce_execution_ticket_lineage"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3b2a_verify_lineage_consumption();

CREATE OR REPLACE FUNCTION cw004fd3b2a_verify_authorization_consumption() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status"='CONSUMED' AND NOT EXISTS (
    SELECT 1 FROM "commerce_execution_ticket_lineage" lineage
    JOIN "commerce_execution_ticket" ticket ON ticket."organization_id"=lineage."organization_id" AND ticket."id"=lineage."ticket_id"
    WHERE lineage."organization_id"=NEW."organization_id" AND lineage."retry_authorization_id"=NEW."id"
      AND lineage."ticket_id"=NEW."successor_ticket_id" AND lineage."predecessor_ticket_id"=NEW."ticket_id"
      AND lineage."kind"='SUCCESSOR' AND lineage."release_state" IN ('HELD','RELEASED') AND ticket."status"='QUEUED'
  ) THEN RAISE EXCEPTION 'CW004FD3B2A_CONSUMED_SUCCESSOR_REQUIRED' USING ERRCODE='55000'; END IF;
  IF NEW."status"<>'CONSUMED' AND (NEW."consumption_reason" IS NOT NULL OR NEW."successor_ticket_id" IS NOT NULL OR NEW."consumed_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'CW004FD3B2A_UNCONSUMED_SUCCESSOR_FORBIDDEN' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;

INSERT INTO "permission" ("key","description") VALUES
  ('commerce-execution-retry:release','Release one governed HELD Successor Ticket Lineage without creating an Execution Attempt or performing network execution.')
ON CONFLICT ("key") DO NOTHING;
INSERT INTO "role_permission" ("organization_id","role_id","permission_key")
SELECT legacy."organization_id",legacy."role_id",'commerce-execution-retry:release'
FROM "role_permission" legacy WHERE legacy."permission_key"='governance:manage'
ON CONFLICT DO NOTHING;
