-- CW-004F-D3A: governed, no-network reconciliation of UNKNOWN external execution facts.
-- Commerce Execution Attempts remain immutable UNKNOWN facts and are never resent.

DROP TRIGGER "commerce_execution_attempt_ticket_sync_guard" ON "commerce_execution_attempt";
DROP TRIGGER "commerce_execution_ticket_attempt_sync_guard" ON "commerce_execution_ticket";
DROP FUNCTION cw004fd2b_verify_attempt_ticket_sync();
DROP FUNCTION cw004fd2b_verify_ticket_attempt_sync();

ALTER TABLE "commerce_execution_ticket" DROP CONSTRAINT "commerce_execution_ticket_lifecycle_check";
ALTER TABLE "commerce_execution_ticket" ALTER COLUMN "status" DROP DEFAULT;
ALTER TYPE "CommerceExecutionTicketStatus" RENAME TO "CommerceExecutionTicketStatus_d2b";
CREATE TYPE "CommerceExecutionTicketStatus" AS ENUM ('QUEUED','RUNNING','SUCCEEDED','FAILED','UNKNOWN','RECONCILED_SUCCEEDED','RECONCILED_FAILED','CANCELLED');
ALTER TABLE "commerce_execution_ticket" ALTER COLUMN "status" TYPE "CommerceExecutionTicketStatus" USING ("status"::text::"CommerceExecutionTicketStatus");
ALTER TABLE "commerce_execution_ticket" ALTER COLUMN "status" SET DEFAULT 'QUEUED';
DROP TYPE "CommerceExecutionTicketStatus_d2b";

ALTER TABLE "commerce_execution_ticket" ADD CONSTRAINT "commerce_execution_ticket_lifecycle_check" CHECK (
  ("status" IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','UNKNOWN','RECONCILED_SUCCEEDED','RECONCILED_FAILED') AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL)
  OR ("status"='CANCELLED' AND "cancelled_at" IS NOT NULL AND "cancellation_reason" IS NOT NULL)
);

CREATE TYPE "CommerceExecutionReconciliationCaseStatus" AS ENUM ('OPEN','RESOLVED_SUCCEEDED','RESOLVED_FAILED');
CREATE TYPE "CommerceExecutionReconciliationEvidenceSourceType" AS ENUM ('PARTNER_PORTAL','PARTNER_SUPPORT','INTERNAL_SYSTEM','OPERATOR_OBSERVATION');
CREATE TYPE "CommerceExecutionReconciliationObservedOutcome" AS ENUM ('SUCCEEDED','FAILED','NOT_FOUND','INDETERMINATE');
CREATE TYPE "CommerceExecutionReconciliationResolutionCode" AS ENUM ('CONFIRMED_SUCCEEDED','CONFIRMED_FAILED');

CREATE TABLE "commerce_execution_reconciliation_case" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "ticket_id" UUID NOT NULL,
  "attempt_id" UUID NOT NULL,
  "status" "CommerceExecutionReconciliationCaseStatus" NOT NULL DEFAULT 'OPEN',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "evidence_count" INTEGER NOT NULL DEFAULT 0,
  "evidence_set_hash" TEXT NOT NULL,
  "resolution_code" "CommerceExecutionReconciliationResolutionCode",
  "resolution_reason" TEXT,
  "resolved_external_reference" TEXT,
  "opened_at" TIMESTAMPTZ(6) NOT NULL,
  "resolved_at" TIMESTAMPTZ(6),
  "content_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_execution_reconciliation_case_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_execution_reconciliation_case_version_check" CHECK ("row_version">0 AND "evidence_count">=0),
  CONSTRAINT "commerce_execution_reconciliation_case_hash_check" CHECK ("evidence_set_hash" ~ '^[0-9a-f]{64}$' AND "content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_execution_reconciliation_case_reason_check" CHECK (
    "resolution_reason" IS NULL OR (
      length("resolution_reason") BETWEEN 1 AND 2000
      AND "resolution_reason"=normalize(btrim("resolution_reason"),NFKC)
      AND "resolution_reason" !~ '[[:cntrl:]]'
    )
  ),
  CONSTRAINT "commerce_execution_reconciliation_case_external_reference_check" CHECK (
    "resolved_external_reference" IS NULL OR (
      length("resolved_external_reference") BETWEEN 1 AND 200
      AND "resolved_external_reference"=normalize(btrim("resolved_external_reference"),NFKC)
      AND "resolved_external_reference" !~ '[[:cntrl:]]'
    )
  ),
  CONSTRAINT "commerce_execution_reconciliation_case_lifecycle_check" CHECK (
    ("status"='OPEN' AND "resolution_code" IS NULL AND "resolution_reason" IS NULL AND "resolved_external_reference" IS NULL AND "resolved_at" IS NULL)
    OR ("status"='RESOLVED_SUCCEEDED' AND "resolution_code"='CONFIRMED_SUCCEEDED' AND "resolution_reason" IS NOT NULL AND "resolved_at" IS NOT NULL)
    OR ("status"='RESOLVED_FAILED' AND "resolution_code"='CONFIRMED_FAILED' AND "resolution_reason" IS NOT NULL AND "resolved_at" IS NOT NULL)
  )
);

CREATE TABLE "commerce_execution_reconciliation_evidence" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "case_id" UUID NOT NULL,
  "source_type" "CommerceExecutionReconciliationEvidenceSourceType" NOT NULL,
  "observed_outcome" "CommerceExecutionReconciliationObservedOutcome" NOT NULL,
  "observed_at" TIMESTAMPTZ(6) NOT NULL,
  "external_reference" TEXT,
  "source_reference" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "content_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "commerce_execution_reconciliation_evidence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_execution_reconciliation_evidence_version_hash_check" CHECK ("row_version"=1 AND "content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_execution_reconciliation_evidence_source_reference_check" CHECK (
    length("source_reference") BETWEEN 1 AND 256
    AND "source_reference" ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$'
    AND "source_reference" !~ '[?&=]'
    AND "source_reference" !~ '[[:cntrl:]]'
  ),
  CONSTRAINT "commerce_execution_reconciliation_evidence_external_reference_check" CHECK (
    "external_reference" IS NULL OR (
      length("external_reference") BETWEEN 1 AND 200
      AND "external_reference"=normalize(btrim("external_reference"),NFKC)
      AND "external_reference" !~ '[[:cntrl:]]'
    )
  ),
  CONSTRAINT "commerce_execution_reconciliation_evidence_summary_check" CHECK (
    length("summary") BETWEEN 1 AND 1000
    AND "summary"=normalize(btrim("summary"),NFKC)
    AND "summary" !~ '[[:cntrl:]]'
  )
);

CREATE UNIQUE INDEX "commerce_execution_reconciliation_case_org_id_key" ON "commerce_execution_reconciliation_case"("organization_id","id");
CREATE UNIQUE INDEX "commerce_execution_reconciliation_case_org_ticket_key" ON "commerce_execution_reconciliation_case"("organization_id","ticket_id");
CREATE UNIQUE INDEX "commerce_execution_reconciliation_case_org_attempt_key" ON "commerce_execution_reconciliation_case"("organization_id","attempt_id");
CREATE INDEX "commerce_execution_reconciliation_case_org_status_opened_idx" ON "commerce_execution_reconciliation_case"("organization_id","status","opened_at","id");
CREATE UNIQUE INDEX "commerce_execution_reconciliation_evidence_org_id_key" ON "commerce_execution_reconciliation_evidence"("organization_id","id");
CREATE INDEX "commerce_execution_reconciliation_evidence_org_case_created_idx" ON "commerce_execution_reconciliation_evidence"("organization_id","case_id","created_at","id");

ALTER TABLE "commerce_execution_reconciliation_case"
  ADD CONSTRAINT "commerce_execution_reconciliation_case_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_reconciliation_case_org_ticket_fkey" FOREIGN KEY ("organization_id","ticket_id") REFERENCES "commerce_execution_ticket"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_reconciliation_case_org_attempt_fkey" FOREIGN KEY ("organization_id","attempt_id") REFERENCES "commerce_execution_attempt"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "commerce_execution_reconciliation_evidence"
  ADD CONSTRAINT "commerce_execution_reconciliation_evidence_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_reconciliation_evidence_org_case_fkey" FOREIGN KEY ("organization_id","case_id") REFERENCES "commerce_execution_reconciliation_case"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION cw004fd3a_evidence_set_hash(organization_value UUID, case_value UUID) RETURNS TEXT LANGUAGE SQL STABLE PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(COALESCE(
    jsonb_agg(jsonb_build_object('id',evidence."id",'contentHash',evidence."content_hash") ORDER BY evidence."id"),
    '[]'::jsonb
  ))
  FROM "commerce_execution_reconciliation_evidence" evidence
  WHERE evidence."organization_id"=organization_value AND evidence."case_id"=case_value
$$;

CREATE FUNCTION cw004fd3a_case_content(row_value "commerce_execution_reconciliation_case") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object(
    'ticketId',row_value."ticket_id",'attemptId',row_value."attempt_id",'status',row_value."status",
    'evidenceCount',row_value."evidence_count",'evidenceSetHash',row_value."evidence_set_hash",
    'resolutionCode',row_value."resolution_code",'resolutionReason',row_value."resolution_reason",
    'resolvedExternalReference',row_value."resolved_external_reference",
    'openedAt',cw004fb_timestamp_text(row_value."opened_at"),'resolvedAt',cw004fb_timestamp_text(row_value."resolved_at")
  )
$$;
CREATE FUNCTION cw004fd3a_case_content_hash(row_value "commerce_execution_reconciliation_case") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(cw004fd3a_case_content(row_value))
$$;
CREATE FUNCTION cw004fd3a_case_payload_hash(row_value "commerce_execution_reconciliation_case") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'contentHash',row_value."content_hash") || cw004fd3a_case_content(row_value))
$$;

CREATE FUNCTION cw004fd3a_evidence_content(row_value "commerce_execution_reconciliation_evidence") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object(
    'caseId',row_value."case_id",'sourceType',row_value."source_type",'observedOutcome',row_value."observed_outcome",
    'observedAt',cw004fb_timestamp_text(row_value."observed_at"),'externalReference',row_value."external_reference",
    'sourceReference',row_value."source_reference",'summary',row_value."summary"
  )
$$;
CREATE FUNCTION cw004fd3a_evidence_content_hash(row_value "commerce_execution_reconciliation_evidence") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(cw004fd3a_evidence_content(row_value))
$$;
CREATE FUNCTION cw004fd3a_evidence_payload_hash(row_value "commerce_execution_reconciliation_evidence") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'contentHash',row_value."content_hash") || cw004fd3a_evidence_content(row_value))
$$;

CREATE FUNCTION cw004fd3a_case_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE ticket_row "commerce_execution_ticket"; attempt_row "commerce_execution_attempt";
BEGIN
  IF NEW."status"<>'OPEN' OR NEW."row_version"<>1 OR NEW."evidence_count"<>0 OR NEW."resolution_code" IS NOT NULL OR NEW."resolution_reason" IS NOT NULL OR NEW."resolved_external_reference" IS NOT NULL OR NEW."resolved_at" IS NOT NULL THEN
    RAISE EXCEPTION 'CW004FD3A_CASE_INITIAL_STATE_INVALID' USING ERRCODE='55000';
  END IF;
  SELECT * INTO ticket_row FROM "commerce_execution_ticket" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."ticket_id" FOR UPDATE;
  SELECT * INTO attempt_row FROM "commerce_execution_attempt" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."attempt_id" FOR UPDATE;
  IF ticket_row."id" IS NULL OR attempt_row."id" IS NULL OR ticket_row."status"<>'UNKNOWN' OR attempt_row."status"<>'UNKNOWN' OR attempt_row."ticket_id"<>ticket_row."id" OR attempt_row."network_started_at" IS NULL THEN
    RAISE EXCEPTION 'CW004FD3A_CASE_SOURCE_INVALID' USING ERRCODE='55000';
  END IF;
  IF NEW."evidence_set_hash" IS DISTINCT FROM cw004fd3a_evidence_set_hash(NEW."organization_id",NEW."id") OR NEW."content_hash" IS DISTINCT FROM cw004fd3a_case_content_hash(NEW) THEN
    RAISE EXCEPTION 'CW004FD3A_CASE_HASH_INVALID' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_reconciliation_case_insert_guard" BEFORE INSERT ON "commerce_execution_reconciliation_case" FOR EACH ROW EXECUTE FUNCTION cw004fd3a_case_insert_guard();

CREATE FUNCTION cw004fd3a_case_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CW004FD3A_CASE_DELETE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  IF (OLD."id",OLD."organization_id",OLD."ticket_id",OLD."attempt_id",OLD."opened_at",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."ticket_id",NEW."attempt_id",NEW."opened_at",NEW."created_at") OR NEW."row_version"<>OLD."row_version"+1 THEN
    RAISE EXCEPTION 'CW004FD3A_CASE_VERSION_CONFLICT' USING ERRCODE='40001';
  END IF;
  IF OLD."status"<>'OPEN' THEN RAISE EXCEPTION 'CW004FD3A_CASE_TERMINAL' USING ERRCODE='55000'; END IF;
  IF NEW."status"='OPEN' THEN
    IF NEW."evidence_count"<>OLD."evidence_count"+1 OR NEW."resolution_code" IS NOT NULL OR NEW."resolution_reason" IS NOT NULL OR NEW."resolved_external_reference" IS NOT NULL OR NEW."resolved_at" IS NOT NULL THEN
      RAISE EXCEPTION 'CW004FD3A_CASE_EVIDENCE_UPDATE_INVALID' USING ERRCODE='55000';
    END IF;
  ELSIF NEW."status" IN ('RESOLVED_SUCCEEDED','RESOLVED_FAILED') THEN
    IF (NEW."evidence_count",NEW."evidence_set_hash") IS DISTINCT FROM (OLD."evidence_count",OLD."evidence_set_hash") OR NEW."resolved_at" IS NULL OR NEW."resolved_at"<NEW."opened_at" THEN
      RAISE EXCEPTION 'CW004FD3A_CASE_RESOLUTION_INVALID' USING ERRCODE='55000';
    END IF;
    IF NEW."status"='RESOLVED_SUCCEEDED' AND NOT EXISTS (
      SELECT 1 FROM "commerce_execution_reconciliation_evidence" evidence WHERE evidence."organization_id"=NEW."organization_id" AND evidence."case_id"=NEW."id" AND evidence."observed_outcome"='SUCCEEDED'
    ) THEN RAISE EXCEPTION 'CW004FD3A_SUCCEEDED_EVIDENCE_REQUIRED' USING ERRCODE='55000'; END IF;
    IF NEW."status"='RESOLVED_FAILED' AND NOT EXISTS (
      SELECT 1 FROM "commerce_execution_reconciliation_evidence" evidence WHERE evidence."organization_id"=NEW."organization_id" AND evidence."case_id"=NEW."id" AND evidence."observed_outcome"='FAILED'
    ) THEN RAISE EXCEPTION 'CW004FD3A_FAILED_EVIDENCE_REQUIRED' USING ERRCODE='55000'; END IF;
    IF NEW."resolved_external_reference" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "commerce_execution_reconciliation_evidence" evidence WHERE evidence."organization_id"=NEW."organization_id" AND evidence."case_id"=NEW."id" AND evidence."external_reference"=NEW."resolved_external_reference"
    ) THEN RAISE EXCEPTION 'CW004FD3A_RESOLVED_REFERENCE_MISMATCH' USING ERRCODE='55000'; END IF;
  ELSE
    RAISE EXCEPTION 'CW004FD3A_CASE_STATE_CONFLICT' USING ERRCODE='55000';
  END IF;
  IF NEW."content_hash" IS DISTINCT FROM cw004fd3a_case_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD3A_CASE_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_reconciliation_case_history_guard" BEFORE UPDATE OR DELETE ON "commerce_execution_reconciliation_case" FOR EACH ROW EXECUTE FUNCTION cw004fd3a_case_history_guard();

CREATE FUNCTION cw004fd3a_evidence_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE case_row "commerce_execution_reconciliation_case"; attempt_started_at TIMESTAMPTZ;
BEGIN
  IF NEW."row_version"<>1 THEN RAISE EXCEPTION 'CW004FD3A_EVIDENCE_INITIAL_STATE_INVALID' USING ERRCODE='55000'; END IF;
  SELECT * INTO case_row FROM "commerce_execution_reconciliation_case" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."case_id" FOR UPDATE;
  IF case_row."id" IS NULL OR case_row."status"<>'OPEN' THEN RAISE EXCEPTION 'CW004FD3A_CASE_NOT_OPEN' USING ERRCODE='55000'; END IF;
  SELECT "network_started_at" INTO attempt_started_at FROM "commerce_execution_attempt" WHERE "organization_id"=case_row."organization_id" AND "id"=case_row."attempt_id" FOR SHARE;
  IF attempt_started_at IS NULL OR NEW."observed_at"<attempt_started_at THEN RAISE EXCEPTION 'CW004FD3A_EVIDENCE_OBSERVED_AT_INVALID' USING ERRCODE='55000'; END IF;
  IF NEW."content_hash" IS DISTINCT FROM cw004fd3a_evidence_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD3A_EVIDENCE_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_reconciliation_evidence_insert_guard" BEFORE INSERT ON "commerce_execution_reconciliation_evidence" FOR EACH ROW EXECUTE FUNCTION cw004fd3a_evidence_insert_guard();

CREATE FUNCTION cw004fd3a_evidence_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'CW004FD3A_EVIDENCE_UPDATE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  RAISE EXCEPTION 'CW004FD3A_EVIDENCE_DELETE_FORBIDDEN' USING ERRCODE='55000';
END $$;
CREATE TRIGGER "commerce_execution_reconciliation_evidence_history_guard" BEFORE UPDATE OR DELETE ON "commerce_execution_reconciliation_evidence" FOR EACH ROW EXECUTE FUNCTION cw004fd3a_evidence_history_guard();

CREATE FUNCTION cw004fd3a_verify_case_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."content_hash" IS DISTINCT FROM cw004fd3a_case_content_hash(NEW) OR NOT EXISTS (
    SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_EXECUTION_RECONCILIATION_CASE' AND revision."entity_id"=NEW."id" AND revision."entity_version"=NEW."row_version" AND revision."payload_hash"=cw004fd3a_case_payload_hash(NEW)
  ) THEN RAISE EXCEPTION 'CW004FD3A_CASE_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_reconciliation_case_revision_guard" AFTER INSERT OR UPDATE ON "commerce_execution_reconciliation_case" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3a_verify_case_revision();

CREATE FUNCTION cw004fd3a_verify_evidence_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."content_hash" IS DISTINCT FROM cw004fd3a_evidence_content_hash(NEW) OR NOT EXISTS (
    SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_EXECUTION_RECONCILIATION_EVIDENCE' AND revision."entity_id"=NEW."id" AND revision."entity_version"=1 AND revision."payload_hash"=cw004fd3a_evidence_payload_hash(NEW)
  ) THEN RAISE EXCEPTION 'CW004FD3A_EVIDENCE_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_reconciliation_evidence_revision_guard" AFTER INSERT ON "commerce_execution_reconciliation_evidence" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3a_verify_evidence_revision();

CREATE FUNCTION cw004fd3a_verify_case_consistency() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE ticket_status "CommerceExecutionTicketStatus"; attempt_status "CommerceExecutionAttemptStatus"; attempt_ticket_id UUID; actual_count INTEGER; actual_hash TEXT;
BEGIN
  SELECT "status" INTO ticket_status FROM "commerce_execution_ticket" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."ticket_id";
  SELECT "status","ticket_id" INTO attempt_status,attempt_ticket_id FROM "commerce_execution_attempt" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."attempt_id";
  SELECT count(*)::integer,cw004fd3a_evidence_set_hash(NEW."organization_id",NEW."id") INTO actual_count,actual_hash FROM "commerce_execution_reconciliation_evidence" WHERE "organization_id"=NEW."organization_id" AND "case_id"=NEW."id";
  IF attempt_status IS DISTINCT FROM 'UNKNOWN' OR attempt_ticket_id IS DISTINCT FROM NEW."ticket_id" THEN RAISE EXCEPTION 'CW004FD3A_CASE_ATTEMPT_CONFLICT' USING ERRCODE='55000'; END IF;
  IF (NEW."status"='OPEN' AND ticket_status<>'UNKNOWN')
    OR (NEW."status"='RESOLVED_SUCCEEDED' AND ticket_status<>'RECONCILED_SUCCEEDED')
    OR (NEW."status"='RESOLVED_FAILED' AND ticket_status<>'RECONCILED_FAILED') THEN RAISE EXCEPTION 'CW004FD3A_CASE_TICKET_SYNC_CONFLICT' USING ERRCODE='55000'; END IF;
  IF (NEW."evidence_count",NEW."evidence_set_hash") IS DISTINCT FROM (actual_count,actual_hash) THEN RAISE EXCEPTION 'CW004FD3A_EVIDENCE_SET_CONFLICT' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_reconciliation_case_consistency_guard" AFTER INSERT OR UPDATE ON "commerce_execution_reconciliation_case" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3a_verify_case_consistency();

CREATE FUNCTION cw004fd3a_verify_evidence_set_consistency() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE case_row "commerce_execution_reconciliation_case"; actual_count INTEGER; actual_hash TEXT;
BEGIN
  SELECT * INTO case_row FROM "commerce_execution_reconciliation_case" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."case_id";
  SELECT count(*)::integer,cw004fd3a_evidence_set_hash(NEW."organization_id",NEW."case_id") INTO actual_count,actual_hash FROM "commerce_execution_reconciliation_evidence" WHERE "organization_id"=NEW."organization_id" AND "case_id"=NEW."case_id";
  IF case_row."id" IS NULL OR case_row."status"<>'OPEN' OR (case_row."evidence_count",case_row."evidence_set_hash") IS DISTINCT FROM (actual_count,actual_hash) THEN RAISE EXCEPTION 'CW004FD3A_EVIDENCE_SET_CONFLICT' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_reconciliation_evidence_set_guard" AFTER INSERT ON "commerce_execution_reconciliation_evidence" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3a_verify_evidence_set_consistency();

CREATE OR REPLACE FUNCTION cw004fd_ticket_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE parent_status "CommerceAdapterDispatchStatus";
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CW004FD_TICKET_DELETE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  SELECT "status" INTO parent_status FROM "commerce_adapter_dispatch" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."dispatch_id" FOR SHARE;
  IF (OLD."id",OLD."organization_id",OLD."dispatch_id",OLD."ticket_key",OLD."dispatch_version",OLD."dispatch_content_hash",OLD."dispatch_manifest_hash",OLD."queued_at",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."dispatch_id",NEW."ticket_key",NEW."dispatch_version",NEW."dispatch_content_hash",NEW."dispatch_manifest_hash",NEW."queued_at",NEW."created_at") OR NEW."row_version"<>OLD."row_version"+1 THEN RAISE EXCEPTION 'CW004FD_TICKET_VERSION_CONFLICT' USING ERRCODE='40001'; END IF;
  IF OLD."status"='QUEUED' AND NEW."status"='CANCELLED' THEN
    IF NEW."cancelled_at" IS NULL OR NEW."cancellation_reason" IS NULL OR parent_status<>'CANCELLED' THEN RAISE EXCEPTION 'CW004FD_TICKET_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='QUEUED' AND NEW."status"='RUNNING' THEN
    IF NEW."cancelled_at" IS NOT NULL OR NEW."cancellation_reason" IS NOT NULL OR parent_status<>'QUEUED' THEN RAISE EXCEPTION 'CW004FD_TICKET_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='RUNNING' AND NEW."status" IN ('SUCCEEDED','FAILED','UNKNOWN') THEN
    IF NEW."cancelled_at" IS NOT NULL OR NEW."cancellation_reason" IS NOT NULL OR parent_status<>'QUEUED' THEN RAISE EXCEPTION 'CW004FD_TICKET_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='UNKNOWN' AND NEW."status" IN ('RECONCILED_SUCCEEDED','RECONCILED_FAILED') THEN
    IF NEW."cancelled_at" IS NOT NULL OR NEW."cancellation_reason" IS NOT NULL OR parent_status<>'QUEUED' OR NOT EXISTS (
      SELECT 1 FROM "commerce_execution_reconciliation_case" reconciliation
      WHERE reconciliation."organization_id"=NEW."organization_id" AND reconciliation."ticket_id"=NEW."id"
        AND ((NEW."status"='RECONCILED_SUCCEEDED' AND reconciliation."status"='RESOLVED_SUCCEEDED') OR (NEW."status"='RECONCILED_FAILED' AND reconciliation."status"='RESOLVED_FAILED'))
    ) THEN RAISE EXCEPTION 'CW004FD3A_RECONCILIATION_CASE_REQUIRED' USING ERRCODE='55000'; END IF;
  ELSE RAISE EXCEPTION 'CW004FD_TICKET_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  IF NEW."ticket_hash" IS DISTINCT FROM cw004fd_ticket_hash(NEW) THEN RAISE EXCEPTION 'CW004FD_TICKET_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION cw004fd_verify_dispatch_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."dispatch_manifest_hash" IS DISTINCT FROM cw004fd_dispatch_manifest_hash(NEW) OR NEW."dispatch_content_hash" IS DISTINCT FROM cw004fd_dispatch_content_hash(NEW) OR NOT EXISTS (SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_ADAPTER_DISPATCH' AND revision."entity_id"=NEW."id" AND revision."entity_version"=NEW."row_version" AND revision."payload_hash"=cw004fd_dispatch_payload_hash(NEW)) THEN RAISE EXCEPTION 'CW004FD_DISPATCH_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  IF NEW."status"='QUEUED' AND NOT EXISTS (SELECT 1 FROM "commerce_execution_ticket" ticket WHERE ticket."organization_id"=NEW."organization_id" AND ticket."dispatch_id"=NEW."id" AND ticket."status" IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','UNKNOWN','RECONCILED_SUCCEEDED','RECONCILED_FAILED') AND ticket."dispatch_version"<=NEW."row_version") THEN RAISE EXCEPTION 'CW004FD_TICKET_REQUIRED' USING ERRCODE='55000'; END IF;
  IF NEW."status"='CANCELLED' AND NOT EXISTS (SELECT 1 FROM "commerce_execution_ticket" ticket WHERE ticket."organization_id"=NEW."organization_id" AND ticket."dispatch_id"=NEW."id" AND ticket."status"='CANCELLED' AND ticket."dispatch_version"<=NEW."row_version") THEN RAISE EXCEPTION 'CW004FD_TICKET_REQUIRED' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION cw004fd2b_verify_attempt_ticket_sync() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE ticket_status "CommerceExecutionTicketStatus";
BEGIN
  SELECT "status" INTO ticket_status FROM "commerce_execution_ticket" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."ticket_id";
  IF (NEW."status" IN ('CLAIMED','IN_FLIGHT') AND ticket_status<>'RUNNING')
    OR (NEW."status"='SUCCEEDED' AND ticket_status<>'SUCCEEDED')
    OR (NEW."status"='FAILED' AND ticket_status<>'FAILED')
    OR (NEW."status"='UNKNOWN' AND NOT (
      ticket_status='UNKNOWN'
      OR (ticket_status='RECONCILED_SUCCEEDED' AND EXISTS (SELECT 1 FROM "commerce_execution_reconciliation_case" reconciliation WHERE reconciliation."organization_id"=NEW."organization_id" AND reconciliation."ticket_id"=NEW."ticket_id" AND reconciliation."attempt_id"=NEW."id" AND reconciliation."status"='RESOLVED_SUCCEEDED'))
      OR (ticket_status='RECONCILED_FAILED' AND EXISTS (SELECT 1 FROM "commerce_execution_reconciliation_case" reconciliation WHERE reconciliation."organization_id"=NEW."organization_id" AND reconciliation."ticket_id"=NEW."ticket_id" AND reconciliation."attempt_id"=NEW."id" AND reconciliation."status"='RESOLVED_FAILED'))
    )) THEN RAISE EXCEPTION 'CW004FD2B_TICKET_ATTEMPT_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_attempt_ticket_sync_guard" AFTER INSERT OR UPDATE ON "commerce_execution_attempt" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd2b_verify_attempt_ticket_sync();

CREATE FUNCTION cw004fd2b_verify_ticket_attempt_sync() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" IN ('RUNNING','SUCCEEDED','FAILED','UNKNOWN') AND NOT EXISTS (
    SELECT 1 FROM "commerce_execution_attempt" attempt WHERE attempt."organization_id"=NEW."organization_id" AND attempt."ticket_id"=NEW."id" AND (
      (NEW."status"='RUNNING' AND attempt."status" IN ('CLAIMED','IN_FLIGHT')) OR attempt."status"::text=NEW."status"::text
    )
  ) THEN RAISE EXCEPTION 'CW004FD2B_TICKET_ATTEMPT_REQUIRED' USING ERRCODE='55000'; END IF;
  IF NEW."status"='RECONCILED_SUCCEEDED' AND NOT EXISTS (
    SELECT 1 FROM "commerce_execution_attempt" attempt JOIN "commerce_execution_reconciliation_case" reconciliation ON reconciliation."organization_id"=attempt."organization_id" AND reconciliation."attempt_id"=attempt."id" AND reconciliation."ticket_id"=attempt."ticket_id"
    WHERE attempt."organization_id"=NEW."organization_id" AND attempt."ticket_id"=NEW."id" AND attempt."status"='UNKNOWN' AND reconciliation."status"='RESOLVED_SUCCEEDED'
  ) THEN RAISE EXCEPTION 'CW004FD3A_RECONCILED_SUCCEEDED_SYNC_CONFLICT' USING ERRCODE='55000'; END IF;
  IF NEW."status"='RECONCILED_FAILED' AND NOT EXISTS (
    SELECT 1 FROM "commerce_execution_attempt" attempt JOIN "commerce_execution_reconciliation_case" reconciliation ON reconciliation."organization_id"=attempt."organization_id" AND reconciliation."attempt_id"=attempt."id" AND reconciliation."ticket_id"=attempt."ticket_id"
    WHERE attempt."organization_id"=NEW."organization_id" AND attempt."ticket_id"=NEW."id" AND attempt."status"='UNKNOWN' AND reconciliation."status"='RESOLVED_FAILED'
  ) THEN RAISE EXCEPTION 'CW004FD3A_RECONCILED_FAILED_SYNC_CONFLICT' USING ERRCODE='55000'; END IF;
  IF NEW."status"='CANCELLED' AND EXISTS (SELECT 1 FROM "commerce_execution_attempt" attempt WHERE attempt."organization_id"=NEW."organization_id" AND attempt."ticket_id"=NEW."id") THEN RAISE EXCEPTION 'CW004FD2B_CANCELLED_ATTEMPT_FORBIDDEN' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_ticket_attempt_sync_guard" AFTER INSERT OR UPDATE ON "commerce_execution_ticket" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd2b_verify_ticket_attempt_sync();

ALTER TABLE "commerce_execution_reconciliation_case" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "commerce_execution_reconciliation_case" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_commerce_execution_reconciliation_case" ON "commerce_execution_reconciliation_case" FOR ALL TO omnicommerce_app USING ("organization_id"=platform_current_tenant_id()) WITH CHECK ("organization_id"=platform_current_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "commerce_execution_reconciliation_case" TO omnicommerce_app;

ALTER TABLE "commerce_execution_reconciliation_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "commerce_execution_reconciliation_evidence" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_commerce_execution_reconciliation_evidence" ON "commerce_execution_reconciliation_evidence" FOR ALL TO omnicommerce_app USING ("organization_id"=platform_current_tenant_id()) WITH CHECK ("organization_id"=platform_current_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "commerce_execution_reconciliation_evidence" TO omnicommerce_app;

INSERT INTO "permission" ("key","description") VALUES
  ('commerce-execution-reconciliation:view','Read governed Commerce Execution Reconciliation Cases and redacted Evidence.'),
  ('commerce-execution-reconciliation:record','Open a governed Reconciliation Case and append structured Evidence.'),
  ('commerce-execution-reconciliation:resolve','Resolve an UNKNOWN Commerce Execution Ticket from sufficient recorded Evidence.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id","role_id","permission_key")
SELECT legacy."organization_id",legacy."role_id",inherited.permission_key
FROM "role_permission" legacy
CROSS JOIN (VALUES
  ('commerce-execution-reconciliation:view'),
  ('commerce-execution-reconciliation:record'),
  ('commerce-execution-reconciliation:resolve')
) inherited(permission_key)
WHERE legacy."permission_key"='governance:manage'
ON CONFLICT DO NOTHING;
