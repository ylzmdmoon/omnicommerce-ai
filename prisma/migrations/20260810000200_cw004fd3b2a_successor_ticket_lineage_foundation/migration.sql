-- CW-004F-D3B2A: successor Ticket lineage and governed Retry Authorization consumption.
-- This migration creates only HELD Successors. It never creates an Attempt or network capability.

ALTER TABLE "commerce_execution_retry_authorization" DROP CONSTRAINT "commerce_execution_retry_authorization_lifecycle_check";
ALTER TYPE "CommerceExecutionRetryAuthorizationStatus" RENAME TO "CommerceExecutionRetryAuthorizationStatus_old";
CREATE TYPE "CommerceExecutionRetryAuthorizationStatus" AS ENUM ('OPEN','PENDING_REVIEW','APPROVED','REJECTED','REVOKED','CONSUMED');
ALTER TABLE "commerce_execution_retry_authorization" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "commerce_execution_retry_authorization" ALTER COLUMN "status" TYPE "CommerceExecutionRetryAuthorizationStatus" USING "status"::text::"CommerceExecutionRetryAuthorizationStatus";
ALTER TABLE "commerce_execution_retry_authorization" ALTER COLUMN "status" SET DEFAULT 'OPEN';
DROP TYPE "CommerceExecutionRetryAuthorizationStatus_old";
CREATE TYPE "CommerceExecutionTicketLineageKind" AS ENUM ('PRIMARY','SUCCESSOR');
CREATE TYPE "CommerceExecutionTicketLineageReleaseState" AS ENUM ('RELEASED','HELD');

DROP INDEX "commerce_execution_ticket_dispatch_id_key";
DROP INDEX "commerce_execution_ticket_org_dispatch_key";
CREATE INDEX "commerce_execution_ticket_org_dispatch_created_idx" ON "commerce_execution_ticket"("organization_id","dispatch_id","created_at","id");

DROP INDEX "commerce_execution_attempt_dispatch_id_key";
DROP INDEX "commerce_execution_attempt_org_dispatch_key";
CREATE INDEX "commerce_execution_attempt_org_dispatch_created_idx" ON "commerce_execution_attempt"("organization_id","dispatch_id","created_at","id");

ALTER TABLE "commerce_execution_retry_authorization"
  ADD COLUMN "consumption_reason" TEXT,
  ADD COLUMN "successor_ticket_id" UUID,
  ADD COLUMN "consumed_at" TIMESTAMPTZ(6),
  ADD CONSTRAINT "commerce_execution_retry_authorization_consumption_reason_check" CHECK (
    "consumption_reason" IS NULL OR (length("consumption_reason") BETWEEN 1 AND 2000 AND "consumption_reason"=normalize(btrim("consumption_reason"),NFKC) AND "consumption_reason" !~ '[[:cntrl:]]')
  );

ALTER TABLE "commerce_execution_retry_authorization" DROP CONSTRAINT "commerce_execution_retry_authorization_time_check";
ALTER TABLE "commerce_execution_retry_authorization"
  ADD CONSTRAINT "commerce_execution_retry_authorization_lifecycle_check" CHECK (
    ("status"='OPEN' AND "safety_basis" IS NULL AND "submission_reason" IS NULL AND "review_reason" IS NULL AND "revocation_reason" IS NULL AND "consumption_reason" IS NULL AND "successor_ticket_id" IS NULL AND "submitted_at" IS NULL AND "reviewed_at" IS NULL AND "revoked_at" IS NULL AND "consumed_at" IS NULL)
    OR ("status"='PENDING_REVIEW' AND "safety_basis" IS NULL AND "submission_reason" IS NOT NULL AND "review_reason" IS NULL AND "revocation_reason" IS NULL AND "consumption_reason" IS NULL AND "successor_ticket_id" IS NULL AND "submitted_at" IS NOT NULL AND "reviewed_at" IS NULL AND "revoked_at" IS NULL AND "consumed_at" IS NULL)
    OR ("status"='APPROVED' AND "safety_basis"='PARTNER_CONFIRMED_NOT_APPLIED' AND "submission_reason" IS NOT NULL AND "review_reason" IS NOT NULL AND "revocation_reason" IS NULL AND "consumption_reason" IS NULL AND "successor_ticket_id" IS NULL AND "submitted_at" IS NOT NULL AND "reviewed_at" IS NOT NULL AND "revoked_at" IS NULL AND "consumed_at" IS NULL)
    OR ("status"='REJECTED' AND "safety_basis" IS NULL AND "submission_reason" IS NOT NULL AND "review_reason" IS NOT NULL AND "revocation_reason" IS NULL AND "consumption_reason" IS NULL AND "successor_ticket_id" IS NULL AND "submitted_at" IS NOT NULL AND "reviewed_at" IS NOT NULL AND "revoked_at" IS NULL AND "consumed_at" IS NULL)
    OR ("status"='REVOKED' AND "safety_basis"='PARTNER_CONFIRMED_NOT_APPLIED' AND "submission_reason" IS NOT NULL AND "review_reason" IS NOT NULL AND "revocation_reason" IS NOT NULL AND "consumption_reason" IS NULL AND "successor_ticket_id" IS NULL AND "submitted_at" IS NOT NULL AND "reviewed_at" IS NOT NULL AND "revoked_at" IS NOT NULL AND "consumed_at" IS NULL)
    OR ("status"='CONSUMED' AND "safety_basis"='PARTNER_CONFIRMED_NOT_APPLIED' AND "submission_reason" IS NOT NULL AND "review_reason" IS NOT NULL AND "revocation_reason" IS NULL AND "consumption_reason" IS NOT NULL AND "successor_ticket_id" IS NOT NULL AND "submitted_at" IS NOT NULL AND "reviewed_at" IS NOT NULL AND "revoked_at" IS NULL AND "consumed_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "commerce_execution_retry_authorization_time_check" CHECK (
    ("submitted_at" IS NULL OR "submitted_at">="opened_at") AND ("reviewed_at" IS NULL OR "reviewed_at">="submitted_at")
    AND ("revoked_at" IS NULL OR "revoked_at">="reviewed_at") AND ("consumed_at" IS NULL OR "consumed_at">="reviewed_at")
  );

CREATE TABLE "commerce_execution_ticket_lineage" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "ticket_id" UUID NOT NULL,
  "dispatch_id" UUID NOT NULL,
  "kind" "CommerceExecutionTicketLineageKind" NOT NULL,
  "root_ticket_id" UUID NOT NULL,
  "predecessor_ticket_id" UUID,
  "retry_authorization_id" UUID,
  "generation" INTEGER NOT NULL,
  "release_state" "CommerceExecutionTicketLineageReleaseState" NOT NULL,
  "content_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "commerce_execution_ticket_lineage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_execution_ticket_lineage_hash_check" CHECK ("content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_execution_ticket_lineage_shape_check" CHECK (
    ("kind"='PRIMARY' AND "generation"=0 AND "root_ticket_id"="ticket_id" AND "predecessor_ticket_id" IS NULL AND "retry_authorization_id" IS NULL AND "release_state"='RELEASED')
    OR ("kind"='SUCCESSOR' AND "generation">=1 AND "predecessor_ticket_id" IS NOT NULL AND "retry_authorization_id" IS NOT NULL AND "release_state"='HELD')
  )
);

CREATE UNIQUE INDEX "commerce_execution_ticket_lineage_org_id_key" ON "commerce_execution_ticket_lineage"("organization_id","id");
CREATE UNIQUE INDEX "commerce_execution_ticket_lineage_org_ticket_key" ON "commerce_execution_ticket_lineage"("organization_id","ticket_id");
CREATE UNIQUE INDEX "commerce_execution_ticket_lineage_org_primary_dispatch_key" ON "commerce_execution_ticket_lineage"("organization_id","dispatch_id") WHERE "kind"='PRIMARY';
CREATE UNIQUE INDEX "commerce_execution_ticket_lineage_org_retry_authorization_key" ON "commerce_execution_ticket_lineage"("organization_id","retry_authorization_id") WHERE "retry_authorization_id" IS NOT NULL;
CREATE UNIQUE INDEX "commerce_execution_ticket_lineage_org_predecessor_key" ON "commerce_execution_ticket_lineage"("organization_id","predecessor_ticket_id") WHERE "predecessor_ticket_id" IS NOT NULL;
CREATE UNIQUE INDEX "commerce_execution_ticket_lineage_org_root_generation_key" ON "commerce_execution_ticket_lineage"("organization_id","root_ticket_id","generation");
CREATE INDEX "commerce_execution_ticket_lineage_org_dispatch_created_idx" ON "commerce_execution_ticket_lineage"("organization_id","dispatch_id","created_at","id");
CREATE UNIQUE INDEX "commerce_execution_retry_authorization_org_successor_ticket_key" ON "commerce_execution_retry_authorization"("organization_id","successor_ticket_id") WHERE "successor_ticket_id" IS NOT NULL;

ALTER TABLE "commerce_execution_ticket_lineage"
  ADD CONSTRAINT "commerce_execution_ticket_lineage_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_ticket_lineage_org_ticket_fkey" FOREIGN KEY ("organization_id","ticket_id") REFERENCES "commerce_execution_ticket"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_ticket_lineage_org_dispatch_fkey" FOREIGN KEY ("organization_id","dispatch_id") REFERENCES "commerce_adapter_dispatch"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_ticket_lineage_org_root_ticket_fkey" FOREIGN KEY ("organization_id","root_ticket_id") REFERENCES "commerce_execution_ticket"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_ticket_lineage_org_predecessor_ticket_fkey" FOREIGN KEY ("organization_id","predecessor_ticket_id") REFERENCES "commerce_execution_ticket"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_ticket_lineage_org_retry_authorization_fkey" FOREIGN KEY ("organization_id","retry_authorization_id") REFERENCES "commerce_execution_retry_authorization"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "commerce_execution_retry_authorization"
  ADD CONSTRAINT "commerce_execution_retry_auth_org_successor_fkey" FOREIGN KEY ("organization_id","successor_ticket_id") REFERENCES "commerce_execution_ticket"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION cw004fd3b2a_lineage_content(row_value "commerce_execution_ticket_lineage") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object(
    'ticketId',row_value."ticket_id",'dispatchId',row_value."dispatch_id",'kind',row_value."kind",
    'rootTicketId',row_value."root_ticket_id",'predecessorTicketId',row_value."predecessor_ticket_id",
    'retryAuthorizationId',row_value."retry_authorization_id",'generation',row_value."generation",'releaseState',row_value."release_state"
  )
$$;
CREATE FUNCTION cw004fd3b2a_lineage_content_hash(row_value "commerce_execution_ticket_lineage") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(cw004fd3b2a_lineage_content(row_value))
$$;
CREATE FUNCTION cw004fd3b2a_lineage_payload_hash(row_value "commerce_execution_ticket_lineage") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',1,'contentHash',row_value."content_hash") || cw004fd3b2a_lineage_content(row_value))
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "commerce_execution_ticket" ticket
    WHERE NOT EXISTS (SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=ticket."organization_id" AND revision."entity_type"='COMMERCE_EXECUTION_TICKET' AND revision."entity_id"=ticket."id" AND revision."entity_version"=1)
  ) THEN RAISE EXCEPTION 'CW004FD3B2A_PRIMARY_BACKFILL_TICKET_REVISION_MISSING' USING ERRCODE='23514'; END IF;
END $$;

INSERT INTO "commerce_execution_ticket_lineage" ("id","organization_id","ticket_id","dispatch_id","kind","root_ticket_id","predecessor_ticket_id","retry_authorization_id","generation","release_state","content_hash","created_at")
SELECT ticket."id",ticket."organization_id",ticket."id",ticket."dispatch_id",'PRIMARY',ticket."id",NULL,NULL,0,'RELEASED',
  cw004fa_jsonb_hash(jsonb_build_object('ticketId',ticket."id",'dispatchId',ticket."dispatch_id",'kind','PRIMARY','rootTicketId',ticket."id",'predecessorTicketId',NULL,'retryAuthorizationId',NULL,'generation',0,'releaseState','RELEASED')),
  ticket."created_at"
FROM "commerce_execution_ticket" ticket;

INSERT INTO "platform_entity_revision" ("id","organization_id","entity_type","entity_id","entity_version","payload_hash","change_summary","actor_id","correlation_id","causation_id","occurred_at")
SELECT gen_random_uuid(),lineage."organization_id",'COMMERCE_EXECUTION_TICKET_LINEAGE',lineage."id",1,cw004fd3b2a_lineage_payload_hash(lineage),
  jsonb_build_object('operation','PRIMARY_BACKFILL','kind','PRIMARY','releaseState','RELEASED'),revision."actor_id",revision."correlation_id",revision."causation_id",lineage."created_at"
FROM "commerce_execution_ticket_lineage" lineage
JOIN "platform_entity_revision" revision ON revision."organization_id"=lineage."organization_id" AND revision."entity_type"='COMMERCE_EXECUTION_TICKET' AND revision."entity_id"=lineage."ticket_id" AND revision."entity_version"=1;

CREATE OR REPLACE FUNCTION cw004fd3b1_authorization_content(row_value "commerce_execution_retry_authorization") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE WHEN row_value."status"='CONSUMED' THEN jsonb_build_object(
    'ticketId',row_value."ticket_id",'attemptId',row_value."attempt_id",'reconciliationCaseId',row_value."reconciliation_case_id",
    'status',row_value."status",'evidenceCount',row_value."evidence_count",'evidenceSetHash',row_value."evidence_set_hash",
    'safetyBasis',row_value."safety_basis",'submissionReason',row_value."submission_reason",'reviewReason',row_value."review_reason",
    'revocationReason',row_value."revocation_reason",'consumptionReason',row_value."consumption_reason",'successorTicketId',row_value."successor_ticket_id",
    'openedAt',cw004fb_timestamp_text(row_value."opened_at"),'submittedAt',cw004fb_timestamp_text(row_value."submitted_at"),
    'reviewedAt',cw004fb_timestamp_text(row_value."reviewed_at"),'revokedAt',cw004fb_timestamp_text(row_value."revoked_at"),'consumedAt',cw004fb_timestamp_text(row_value."consumed_at")
  ) ELSE jsonb_build_object(
    'ticketId',row_value."ticket_id",'attemptId',row_value."attempt_id",'reconciliationCaseId',row_value."reconciliation_case_id",
    'status',row_value."status",'evidenceCount',row_value."evidence_count",'evidenceSetHash',row_value."evidence_set_hash",
    'safetyBasis',row_value."safety_basis",'submissionReason',row_value."submission_reason",'reviewReason',row_value."review_reason",
    'revocationReason',row_value."revocation_reason",'openedAt',cw004fb_timestamp_text(row_value."opened_at"),
    'submittedAt',cw004fb_timestamp_text(row_value."submitted_at"),'reviewedAt',cw004fb_timestamp_text(row_value."reviewed_at"),
    'revokedAt',cw004fb_timestamp_text(row_value."revoked_at")
  ) END
$$;

CREATE OR REPLACE FUNCTION cw004fd3b1_authorization_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status"<>'OPEN' OR NEW."row_version"<>1 OR NEW."evidence_count"<>0 OR NEW."safety_basis" IS NOT NULL OR NEW."submission_reason" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."revocation_reason" IS NOT NULL OR NEW."consumption_reason" IS NOT NULL OR NEW."successor_ticket_id" IS NOT NULL OR NEW."submitted_at" IS NOT NULL OR NEW."reviewed_at" IS NOT NULL OR NEW."revoked_at" IS NOT NULL OR NEW."consumed_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_INITIAL_STATE_INVALID' USING ERRCODE='55000'; END IF;
  PERFORM 1 FROM "commerce_execution_ticket" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."ticket_id" FOR UPDATE;
  PERFORM 1 FROM "commerce_execution_attempt" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."attempt_id" FOR SHARE;
  PERFORM 1 FROM "commerce_execution_reconciliation_case" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."reconciliation_case_id" FOR SHARE;
  IF NOT cw004fd3b1_source_valid(NEW."organization_id",NEW."ticket_id",NEW."attempt_id",NEW."reconciliation_case_id") THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF NEW."evidence_set_hash" IS DISTINCT FROM cw004fd3b1_evidence_set_hash(NEW."organization_id",NEW."id") OR NEW."content_hash" IS DISTINCT FROM cw004fd3b1_authorization_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION cw004fd3b1_authorization_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE has_partner_not_applied BOOLEAN; has_applied BOOLEAN;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_DELETE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  IF (OLD."id",OLD."organization_id",OLD."ticket_id",OLD."attempt_id",OLD."reconciliation_case_id",OLD."opened_at",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."ticket_id",NEW."attempt_id",NEW."reconciliation_case_id",NEW."opened_at",NEW."created_at") OR NEW."row_version"<>OLD."row_version"+1 THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_VERSION_CONFLICT' USING ERRCODE='40001'; END IF;
  IF NOT cw004fd3b1_source_valid(NEW."organization_id",NEW."ticket_id",NEW."attempt_id",NEW."reconciliation_case_id") THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF OLD."status"='OPEN' AND NEW."status"='OPEN' THEN
    IF NEW."evidence_count"<>OLD."evidence_count"+1 OR NEW."safety_basis" IS NOT NULL OR NEW."submission_reason" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."revocation_reason" IS NOT NULL OR NEW."consumption_reason" IS NOT NULL OR NEW."successor_ticket_id" IS NOT NULL OR NEW."submitted_at" IS NOT NULL OR NEW."reviewed_at" IS NOT NULL OR NEW."revoked_at" IS NOT NULL OR NEW."consumed_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD3B1_EVIDENCE_UPDATE_INVALID' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='OPEN' AND NEW."status"='PENDING_REVIEW' THEN
    IF OLD."evidence_count"<1 OR (NEW."evidence_count",NEW."evidence_set_hash") IS DISTINCT FROM (OLD."evidence_count",OLD."evidence_set_hash") OR NEW."submission_reason" IS NULL OR NEW."submitted_at" IS NULL OR NEW."consumption_reason" IS NOT NULL OR NEW."successor_ticket_id" IS NOT NULL OR NEW."consumed_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD3B1_SUBMISSION_INVALID' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='PENDING_REVIEW' AND NEW."status" IN ('APPROVED','REJECTED') THEN
    IF (NEW."evidence_count",NEW."evidence_set_hash",NEW."submission_reason",NEW."submitted_at") IS DISTINCT FROM (OLD."evidence_count",OLD."evidence_set_hash",OLD."submission_reason",OLD."submitted_at") OR NEW."review_reason" IS NULL OR NEW."reviewed_at" IS NULL OR NEW."consumption_reason" IS NOT NULL OR NEW."successor_ticket_id" IS NOT NULL OR NEW."consumed_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD3B1_REVIEW_INVALID' USING ERRCODE='55000'; END IF;
    SELECT EXISTS (SELECT 1 FROM "commerce_execution_retry_evidence" evidence WHERE evidence."organization_id"=NEW."organization_id" AND evidence."retry_authorization_id"=NEW."id" AND evidence."source_type" IN ('PARTNER_PORTAL','PARTNER_SUPPORT') AND evidence."safety_claim"='REMOTE_CONFIRMED_NOT_APPLIED'), EXISTS (SELECT 1 FROM "commerce_execution_retry_evidence" evidence WHERE evidence."organization_id"=NEW."organization_id" AND evidence."retry_authorization_id"=NEW."id" AND evidence."safety_claim"='REMOTE_CONFIRMED_APPLIED') INTO has_partner_not_applied,has_applied;
    IF NEW."status"='APPROVED' AND has_applied THEN RAISE EXCEPTION 'CW004FD3B1_RETRY_SAFETY_EVIDENCE_CONFLICT' USING ERRCODE='55000'; END IF;
    IF NEW."status"='APPROVED' AND NOT has_partner_not_applied THEN RAISE EXCEPTION 'CW004FD3B1_PARTNER_NOT_APPLIED_EVIDENCE_REQUIRED' USING ERRCODE='55000'; END IF;
    IF (NEW."status"='APPROVED' AND NEW."safety_basis" IS DISTINCT FROM 'PARTNER_CONFIRMED_NOT_APPLIED') OR (NEW."status"='REJECTED' AND NEW."safety_basis" IS NOT NULL) THEN RAISE EXCEPTION 'CW004FD3B1_SAFETY_BASIS_INVALID' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='APPROVED' AND NEW."status"='REVOKED' THEN
    IF (NEW."evidence_count",NEW."evidence_set_hash",NEW."safety_basis",NEW."submission_reason",NEW."review_reason",NEW."submitted_at",NEW."reviewed_at") IS DISTINCT FROM (OLD."evidence_count",OLD."evidence_set_hash",OLD."safety_basis",OLD."submission_reason",OLD."review_reason",OLD."submitted_at",OLD."reviewed_at") OR NEW."revocation_reason" IS NULL OR NEW."revoked_at" IS NULL OR NEW."consumption_reason" IS NOT NULL OR NEW."successor_ticket_id" IS NOT NULL OR NEW."consumed_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD3B1_REVOCATION_INVALID' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='APPROVED' AND NEW."status"='CONSUMED' THEN
    IF (NEW."evidence_count",NEW."evidence_set_hash",NEW."safety_basis",NEW."submission_reason",NEW."review_reason",NEW."submitted_at",NEW."reviewed_at") IS DISTINCT FROM (OLD."evidence_count",OLD."evidence_set_hash",OLD."safety_basis",OLD."submission_reason",OLD."review_reason",OLD."submitted_at",OLD."reviewed_at") OR NEW."revocation_reason" IS NOT NULL OR NEW."revoked_at" IS NOT NULL OR NEW."consumption_reason" IS NULL OR NEW."successor_ticket_id" IS NULL OR NEW."consumed_at" IS NULL THEN RAISE EXCEPTION 'CW004FD3B2A_CONSUMPTION_INVALID' USING ERRCODE='55000'; END IF;
  ELSE RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  IF NEW."content_hash" IS DISTINCT FROM cw004fd3b1_authorization_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION cw004fd3b2a_lineage_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE ticket_row "commerce_execution_ticket"; root_row "commerce_execution_ticket"; predecessor_row "commerce_execution_ticket"; predecessor_lineage "commerce_execution_ticket_lineage"; authorization_row "commerce_execution_retry_authorization"; dispatch_row "commerce_adapter_dispatch";
BEGIN
  SELECT * INTO ticket_row FROM "commerce_execution_ticket" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."ticket_id" FOR UPDATE;
  SELECT * INTO dispatch_row FROM "commerce_adapter_dispatch" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."dispatch_id" FOR SHARE;
  IF ticket_row."id" IS NULL OR dispatch_row."id" IS NULL OR ticket_row."dispatch_id"<>NEW."dispatch_id" OR NEW."content_hash" IS DISTINCT FROM cw004fd3b2a_lineage_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD3B2A_LINEAGE_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF NEW."kind"='PRIMARY' THEN
    IF NEW."generation"<>0 OR NEW."root_ticket_id"<>NEW."ticket_id" OR NEW."predecessor_ticket_id" IS NOT NULL OR NEW."retry_authorization_id" IS NOT NULL OR NEW."release_state"<>'RELEASED' THEN RAISE EXCEPTION 'CW004FD3B2A_PRIMARY_LINEAGE_INVALID' USING ERRCODE='55000'; END IF;
  ELSE
    SELECT * INTO root_row FROM "commerce_execution_ticket" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."root_ticket_id" FOR SHARE;
    SELECT * INTO predecessor_row FROM "commerce_execution_ticket" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."predecessor_ticket_id" FOR SHARE;
    SELECT * INTO predecessor_lineage FROM "commerce_execution_ticket_lineage" WHERE "organization_id"=NEW."organization_id" AND "ticket_id"=NEW."predecessor_ticket_id" FOR SHARE;
    SELECT * INTO authorization_row FROM "commerce_execution_retry_authorization" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."retry_authorization_id" FOR UPDATE;
    IF ticket_row."status"<>'QUEUED' OR NEW."release_state"<>'HELD' OR predecessor_row."id" IS NULL OR root_row."id" IS NULL OR predecessor_lineage."id" IS NULL OR authorization_row."id" IS NULL
      OR predecessor_row."dispatch_id"<>NEW."dispatch_id" OR root_row."dispatch_id"<>NEW."dispatch_id" OR predecessor_lineage."dispatch_id"<>NEW."dispatch_id"
      OR NEW."root_ticket_id"<>predecessor_lineage."root_ticket_id" OR NEW."generation"<>predecessor_lineage."generation"+1
      OR authorization_row."ticket_id"<>NEW."predecessor_ticket_id" OR authorization_row."status" NOT IN ('APPROVED','CONSUMED') OR authorization_row."safety_basis" IS DISTINCT FROM 'PARTNER_CONFIRMED_NOT_APPLIED'
      OR (authorization_row."successor_ticket_id" IS NOT NULL AND authorization_row."successor_ticket_id"<>NEW."ticket_id")
      OR (ticket_row."dispatch_version",ticket_row."dispatch_content_hash",ticket_row."dispatch_manifest_hash") IS DISTINCT FROM (predecessor_row."dispatch_version",predecessor_row."dispatch_content_hash",predecessor_row."dispatch_manifest_hash")
      OR (ticket_row."dispatch_version",ticket_row."dispatch_content_hash",ticket_row."dispatch_manifest_hash") IS DISTINCT FROM (dispatch_row."row_version",dispatch_row."dispatch_content_hash",dispatch_row."dispatch_manifest_hash")
    THEN RAISE EXCEPTION 'CW004FD3B2A_SUCCESSOR_LINEAGE_INVALID' USING ERRCODE='55000'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_ticket_lineage_insert_guard" BEFORE INSERT ON "commerce_execution_ticket_lineage" FOR EACH ROW EXECUTE FUNCTION cw004fd3b2a_lineage_insert_guard();

CREATE FUNCTION cw004fd3b2a_lineage_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'CW004FD3B2A_LINEAGE_UPDATE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  RAISE EXCEPTION 'CW004FD3B2A_LINEAGE_DELETE_FORBIDDEN' USING ERRCODE='55000';
END $$;
CREATE TRIGGER "commerce_execution_ticket_lineage_history_guard" BEFORE UPDATE OR DELETE ON "commerce_execution_ticket_lineage" FOR EACH ROW EXECUTE FUNCTION cw004fd3b2a_lineage_history_guard();

CREATE FUNCTION cw004fd3b2a_verify_lineage_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."content_hash" IS DISTINCT FROM cw004fd3b2a_lineage_content_hash(NEW) OR NOT EXISTS (
    SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_EXECUTION_TICKET_LINEAGE' AND revision."entity_id"=NEW."id" AND revision."entity_version"=1 AND revision."payload_hash"=cw004fd3b2a_lineage_payload_hash(NEW)
  ) THEN RAISE EXCEPTION 'CW004FD3B2A_LINEAGE_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_ticket_lineage_revision_guard" AFTER INSERT ON "commerce_execution_ticket_lineage" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3b2a_verify_lineage_revision();

CREATE FUNCTION cw004fd3b2a_verify_ticket_lineage() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM "commerce_execution_ticket_lineage" lineage WHERE lineage."organization_id"=NEW."organization_id" AND lineage."ticket_id"=NEW."id")<>1 THEN RAISE EXCEPTION 'CW004FD3B2A_TICKET_LINEAGE_REQUIRED' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_ticket_lineage_required_guard" AFTER INSERT ON "commerce_execution_ticket" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3b2a_verify_ticket_lineage();

CREATE FUNCTION cw004fd3b2a_verify_lineage_consumption() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE authorization_row "commerce_execution_retry_authorization";
BEGIN
  IF NEW."kind"='SUCCESSOR' THEN
    SELECT * INTO authorization_row FROM "commerce_execution_retry_authorization" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."retry_authorization_id";
    IF authorization_row."status"<>'CONSUMED' OR authorization_row."successor_ticket_id"<>NEW."ticket_id" OR authorization_row."consumed_at" IS NULL OR authorization_row."consumption_reason" IS NULL THEN RAISE EXCEPTION 'CW004FD3B2A_SUCCESSOR_AUTHORIZATION_SYNC_CONFLICT' USING ERRCODE='55000'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_ticket_lineage_consumption_guard" AFTER INSERT ON "commerce_execution_ticket_lineage" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3b2a_verify_lineage_consumption();

CREATE FUNCTION cw004fd3b2a_verify_authorization_consumption() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status"='CONSUMED' AND NOT EXISTS (
    SELECT 1 FROM "commerce_execution_ticket_lineage" lineage JOIN "commerce_execution_ticket" ticket ON ticket."organization_id"=lineage."organization_id" AND ticket."id"=lineage."ticket_id"
    WHERE lineage."organization_id"=NEW."organization_id" AND lineage."retry_authorization_id"=NEW."id" AND lineage."ticket_id"=NEW."successor_ticket_id" AND lineage."predecessor_ticket_id"=NEW."ticket_id" AND lineage."kind"='SUCCESSOR' AND lineage."release_state"='HELD' AND ticket."status"='QUEUED'
  ) THEN RAISE EXCEPTION 'CW004FD3B2A_CONSUMED_SUCCESSOR_REQUIRED' USING ERRCODE='55000'; END IF;
  IF NEW."status"<>'CONSUMED' AND (NEW."consumption_reason" IS NOT NULL OR NEW."successor_ticket_id" IS NOT NULL OR NEW."consumed_at" IS NOT NULL) THEN RAISE EXCEPTION 'CW004FD3B2A_UNCONSUMED_SUCCESSOR_FORBIDDEN' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_retry_authorization_consumption_guard" AFTER INSERT OR UPDATE ON "commerce_execution_retry_authorization" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3b2a_verify_authorization_consumption();

CREATE OR REPLACE FUNCTION cw004fd2b_attempt_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE ticket_row "commerce_execution_ticket"; dispatch_row "commerce_adapter_dispatch"; profile_row "commerce_execution_profile"; lineage_row "commerce_execution_ticket_lineage";
BEGIN
  IF NEW."status"<>'CLAIMED' OR NEW."row_version"<>1 OR NEW."request_body_hash" IS NOT NULL OR NEW."request_bytes" IS NOT NULL OR NEW."resolved_address" IS NOT NULL OR NEW."resolved_address_family" IS NOT NULL OR NEW."network_started_at" IS NOT NULL OR NEW."response_status_code" IS NOT NULL OR NEW."response_body_hash" IS NOT NULL OR NEW."response_bytes" IS NOT NULL OR NEW."external_reference" IS NOT NULL OR NEW."result_code" IS NOT NULL OR NEW."completed_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_INITIAL_STATE_INVALID' USING ERRCODE='55000'; END IF;
  SELECT * INTO ticket_row FROM "commerce_execution_ticket" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."ticket_id" FOR UPDATE;
  SELECT * INTO dispatch_row FROM "commerce_adapter_dispatch" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."dispatch_id" FOR UPDATE;
  SELECT * INTO profile_row FROM "commerce_execution_profile" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."execution_profile_id" FOR UPDATE;
  SELECT * INTO lineage_row FROM "commerce_execution_ticket_lineage" WHERE "organization_id"=NEW."organization_id" AND "ticket_id"=NEW."ticket_id" FOR SHARE;
  IF ticket_row."id" IS NULL OR ticket_row."dispatch_id"<>NEW."dispatch_id" OR ticket_row."status"<>'QUEUED' OR dispatch_row."id" IS NULL OR dispatch_row."status"<>'QUEUED' OR lineage_row."id" IS NULL OR lineage_row."dispatch_id"<>NEW."dispatch_id" OR lineage_row."release_state"<>'RELEASED' THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF profile_row."id" IS NULL OR profile_row."status"<>'ACTIVE' OR (NEW."execution_profile_version",NEW."execution_profile_content_hash",NEW."request_builder_key",NEW."response_parser_key") IS DISTINCT FROM (profile_row."row_version",profile_row."content_hash",profile_row."request_builder_key",profile_row."response_parser_key") THEN RAISE EXCEPTION 'CW004FD2B_PROFILE_NOT_ACTIVE' USING ERRCODE='55000'; END IF;
  IF NEW."content_hash" IS DISTINCT FROM cw004fd2b_attempt_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION cw004fd_ticket_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE parent "commerce_adapter_dispatch";
BEGIN
  IF NEW."status"<>'QUEUED' OR NEW."row_version"<>1 OR NEW."cancelled_at" IS NOT NULL OR NEW."cancellation_reason" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD_TICKET_INITIAL_STATE_INVALID' USING ERRCODE='55000'; END IF;
  SELECT * INTO parent FROM "commerce_adapter_dispatch" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."dispatch_id" FOR SHARE;
  IF parent."id" IS NULL OR parent."status"<>'QUEUED' OR (NEW."dispatch_version",NEW."dispatch_content_hash",NEW."dispatch_manifest_hash") IS DISTINCT FROM (parent."row_version",parent."dispatch_content_hash",parent."dispatch_manifest_hash") THEN RAISE EXCEPTION 'CW004FD_TICKET_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF NEW."ticket_key"='dispatch-'||NEW."dispatch_id"::text THEN
    IF NEW."queued_at" IS DISTINCT FROM parent."queued_at" THEN RAISE EXCEPTION 'CW004FD_TICKET_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  ELSIF NEW."ticket_key" ~ '^retry-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    IF NEW."queued_at" IS DISTINCT FROM date_trunc('milliseconds',transaction_timestamp()) THEN RAISE EXCEPTION 'CW004FD3B2A_SUCCESSOR_QUEUE_TIME_INVALID' USING ERRCODE='55000'; END IF;
  ELSE RAISE EXCEPTION 'CW004FD3B2A_TICKET_KEY_INVALID' USING ERRCODE='55000'; END IF;
  IF NEW."ticket_hash" IS DISTINCT FROM cw004fd_ticket_hash(NEW) THEN RAISE EXCEPTION 'CW004FD_TICKET_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION cw004fd_verify_dispatch_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."dispatch_manifest_hash" IS DISTINCT FROM cw004fd_dispatch_manifest_hash(NEW) OR NEW."dispatch_content_hash" IS DISTINCT FROM cw004fd_dispatch_content_hash(NEW) OR NOT EXISTS (SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_ADAPTER_DISPATCH' AND revision."entity_id"=NEW."id" AND revision."entity_version"=NEW."row_version" AND revision."payload_hash"=cw004fd_dispatch_payload_hash(NEW)) THEN RAISE EXCEPTION 'CW004FD_DISPATCH_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  IF NEW."status"='QUEUED' AND NOT EXISTS (SELECT 1 FROM "commerce_execution_ticket" ticket JOIN "commerce_execution_ticket_lineage" lineage ON lineage."organization_id"=ticket."organization_id" AND lineage."ticket_id"=ticket."id" WHERE ticket."organization_id"=NEW."organization_id" AND ticket."dispatch_id"=NEW."id" AND lineage."kind"='PRIMARY' AND lineage."release_state"='RELEASED' AND ticket."status" IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','UNKNOWN','RECONCILED_SUCCEEDED','RECONCILED_FAILED') AND ticket."dispatch_version"<=NEW."row_version") THEN RAISE EXCEPTION 'CW004FD_TICKET_REQUIRED' USING ERRCODE='55000'; END IF;
  IF NEW."status"='CANCELLED' AND NOT EXISTS (SELECT 1 FROM "commerce_execution_ticket" ticket JOIN "commerce_execution_ticket_lineage" lineage ON lineage."organization_id"=ticket."organization_id" AND lineage."ticket_id"=ticket."id" WHERE ticket."organization_id"=NEW."organization_id" AND ticket."dispatch_id"=NEW."id" AND lineage."kind"='PRIMARY' AND ticket."status"='CANCELLED' AND ticket."dispatch_version"<=NEW."row_version") THEN RAISE EXCEPTION 'CW004FD_TICKET_REQUIRED' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;

ALTER TABLE "commerce_execution_ticket_lineage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "commerce_execution_ticket_lineage" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_commerce_execution_ticket_lineage" ON "commerce_execution_ticket_lineage" FOR ALL TO omnicommerce_app USING ("organization_id"=platform_current_tenant_id()) WITH CHECK ("organization_id"=platform_current_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "commerce_execution_ticket_lineage" TO omnicommerce_app;

INSERT INTO "permission" ("key","description") VALUES ('commerce-execution-retry:consume','Consume an APPROVED governed Retry Authorization into one HELD Successor Ticket.') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "role_permission" ("organization_id","role_id","permission_key")
SELECT legacy."organization_id",legacy."role_id",'commerce-execution-retry:consume' FROM "role_permission" legacy WHERE legacy."permission_key"='governance:manage' ON CONFLICT DO NOTHING;
