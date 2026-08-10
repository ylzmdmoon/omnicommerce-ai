-- CW-004F-D3B1: governed retry eligibility and authorization foundation.
-- This migration never creates execution Tickets or Attempts and adds no network capability.

CREATE TYPE "CommerceExecutionRetryAuthorizationStatus" AS ENUM ('OPEN','PENDING_REVIEW','APPROVED','REJECTED','REVOKED');
CREATE TYPE "CommerceExecutionRetryEvidenceSourceType" AS ENUM ('PARTNER_PORTAL','PARTNER_SUPPORT','INTERNAL_SYSTEM','OPERATOR_OBSERVATION');
CREATE TYPE "CommerceExecutionRetrySafetyClaim" AS ENUM ('REMOTE_CONFIRMED_NOT_APPLIED','REMOTE_CONFIRMED_APPLIED','REMOTE_STATE_UNKNOWN');
CREATE TYPE "CommerceExecutionRetrySafetyBasis" AS ENUM ('PARTNER_CONFIRMED_NOT_APPLIED');

CREATE TABLE "commerce_execution_retry_authorization" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "ticket_id" UUID NOT NULL,
  "attempt_id" UUID NOT NULL,
  "reconciliation_case_id" UUID NOT NULL,
  "status" "CommerceExecutionRetryAuthorizationStatus" NOT NULL DEFAULT 'OPEN',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "evidence_count" INTEGER NOT NULL DEFAULT 0,
  "evidence_set_hash" TEXT NOT NULL,
  "safety_basis" "CommerceExecutionRetrySafetyBasis",
  "submission_reason" TEXT,
  "review_reason" TEXT,
  "revocation_reason" TEXT,
  "opened_at" TIMESTAMPTZ(6) NOT NULL,
  "submitted_at" TIMESTAMPTZ(6),
  "reviewed_at" TIMESTAMPTZ(6),
  "revoked_at" TIMESTAMPTZ(6),
  "content_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_execution_retry_authorization_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_execution_retry_authorization_version_check" CHECK ("row_version">0 AND "evidence_count">=0),
  CONSTRAINT "commerce_execution_retry_authorization_hash_check" CHECK ("evidence_set_hash" ~ '^[0-9a-f]{64}$' AND "content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_execution_retry_authorization_submission_reason_check" CHECK (
    "submission_reason" IS NULL OR (length("submission_reason") BETWEEN 1 AND 1000 AND "submission_reason"=normalize(btrim("submission_reason"),NFKC) AND "submission_reason" !~ '[[:cntrl:]]')
  ),
  CONSTRAINT "commerce_execution_retry_authorization_review_reason_check" CHECK (
    "review_reason" IS NULL OR (length("review_reason") BETWEEN 1 AND 2000 AND "review_reason"=normalize(btrim("review_reason"),NFKC) AND "review_reason" !~ '[[:cntrl:]]')
  ),
  CONSTRAINT "commerce_execution_retry_authorization_revocation_reason_check" CHECK (
    "revocation_reason" IS NULL OR (length("revocation_reason") BETWEEN 1 AND 2000 AND "revocation_reason"=normalize(btrim("revocation_reason"),NFKC) AND "revocation_reason" !~ '[[:cntrl:]]')
  ),
  CONSTRAINT "commerce_execution_retry_authorization_lifecycle_check" CHECK (
    ("status"='OPEN' AND "safety_basis" IS NULL AND "submission_reason" IS NULL AND "review_reason" IS NULL AND "revocation_reason" IS NULL AND "submitted_at" IS NULL AND "reviewed_at" IS NULL AND "revoked_at" IS NULL)
    OR ("status"='PENDING_REVIEW' AND "safety_basis" IS NULL AND "submission_reason" IS NOT NULL AND "review_reason" IS NULL AND "revocation_reason" IS NULL AND "submitted_at" IS NOT NULL AND "reviewed_at" IS NULL AND "revoked_at" IS NULL)
    OR ("status"='APPROVED' AND "safety_basis"='PARTNER_CONFIRMED_NOT_APPLIED' AND "submission_reason" IS NOT NULL AND "review_reason" IS NOT NULL AND "revocation_reason" IS NULL AND "submitted_at" IS NOT NULL AND "reviewed_at" IS NOT NULL AND "revoked_at" IS NULL)
    OR ("status"='REJECTED' AND "safety_basis" IS NULL AND "submission_reason" IS NOT NULL AND "review_reason" IS NOT NULL AND "revocation_reason" IS NULL AND "submitted_at" IS NOT NULL AND "reviewed_at" IS NOT NULL AND "revoked_at" IS NULL)
    OR ("status"='REVOKED' AND "safety_basis"='PARTNER_CONFIRMED_NOT_APPLIED' AND "submission_reason" IS NOT NULL AND "review_reason" IS NOT NULL AND "revocation_reason" IS NOT NULL AND "submitted_at" IS NOT NULL AND "reviewed_at" IS NOT NULL AND "revoked_at" IS NOT NULL)
  ),
  CONSTRAINT "commerce_execution_retry_authorization_time_check" CHECK (
    ("submitted_at" IS NULL OR "submitted_at">="opened_at")
    AND ("reviewed_at" IS NULL OR "reviewed_at">="submitted_at")
    AND ("revoked_at" IS NULL OR "revoked_at">="reviewed_at")
  )
);

CREATE TABLE "commerce_execution_retry_evidence" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "retry_authorization_id" UUID NOT NULL,
  "source_type" "CommerceExecutionRetryEvidenceSourceType" NOT NULL,
  "safety_claim" "CommerceExecutionRetrySafetyClaim" NOT NULL,
  "observed_at" TIMESTAMPTZ(6) NOT NULL,
  "external_reference" TEXT,
  "source_reference" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "content_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "commerce_execution_retry_evidence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_execution_retry_evidence_version_hash_check" CHECK ("row_version"=1 AND "content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_execution_retry_evidence_source_reference_check" CHECK (
    length("source_reference") BETWEEN 1 AND 256
    AND "source_reference" ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$'
    AND "source_reference" !~ '[?&=]'
    AND "source_reference" !~ '[[:cntrl:]]'
  ),
  CONSTRAINT "commerce_execution_retry_evidence_external_reference_check" CHECK (
    "external_reference" IS NULL OR (length("external_reference") BETWEEN 1 AND 200 AND "external_reference"=normalize(btrim("external_reference"),NFKC) AND "external_reference" !~ '[[:cntrl:]]')
  ),
  CONSTRAINT "commerce_execution_retry_evidence_summary_check" CHECK (
    length("summary") BETWEEN 1 AND 1000 AND "summary"=normalize(btrim("summary"),NFKC) AND "summary" !~ '[[:cntrl:]]'
  )
);

CREATE UNIQUE INDEX "commerce_execution_retry_authorization_org_id_key" ON "commerce_execution_retry_authorization"("organization_id","id");
CREATE UNIQUE INDEX "commerce_execution_retry_authorization_org_ticket_key" ON "commerce_execution_retry_authorization"("organization_id","ticket_id");
CREATE UNIQUE INDEX "commerce_execution_retry_authorization_org_attempt_key" ON "commerce_execution_retry_authorization"("organization_id","attempt_id");
CREATE UNIQUE INDEX "commerce_execution_retry_authorization_org_case_key" ON "commerce_execution_retry_authorization"("organization_id","reconciliation_case_id");
CREATE INDEX "commerce_execution_retry_authorization_org_status_opened_idx" ON "commerce_execution_retry_authorization"("organization_id","status","opened_at","id");
CREATE UNIQUE INDEX "commerce_execution_retry_evidence_org_id_key" ON "commerce_execution_retry_evidence"("organization_id","id");
CREATE INDEX "commerce_execution_retry_evidence_org_authorization_created_idx" ON "commerce_execution_retry_evidence"("organization_id","retry_authorization_id","created_at","id");

ALTER TABLE "commerce_execution_retry_authorization"
  ADD CONSTRAINT "commerce_execution_retry_authorization_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_retry_authorization_org_ticket_fkey" FOREIGN KEY ("organization_id","ticket_id") REFERENCES "commerce_execution_ticket"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_retry_authorization_org_attempt_fkey" FOREIGN KEY ("organization_id","attempt_id") REFERENCES "commerce_execution_attempt"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_retry_authorization_org_case_fkey" FOREIGN KEY ("organization_id","reconciliation_case_id") REFERENCES "commerce_execution_reconciliation_case"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "commerce_execution_retry_evidence"
  ADD CONSTRAINT "commerce_execution_retry_evidence_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_retry_evidence_org_authorization_fkey" FOREIGN KEY ("organization_id","retry_authorization_id") REFERENCES "commerce_execution_retry_authorization"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION cw004fd3b1_evidence_set_hash(organization_value UUID, authorization_value UUID) RETURNS TEXT LANGUAGE SQL STABLE PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(COALESCE(
    jsonb_agg(jsonb_build_object('id',evidence."id",'contentHash',evidence."content_hash") ORDER BY evidence."id"),
    '[]'::jsonb
  ))
  FROM "commerce_execution_retry_evidence" evidence
  WHERE evidence."organization_id"=organization_value AND evidence."retry_authorization_id"=authorization_value
$$;

CREATE FUNCTION cw004fd3b1_authorization_content(row_value "commerce_execution_retry_authorization") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object(
    'ticketId',row_value."ticket_id",'attemptId',row_value."attempt_id",'reconciliationCaseId',row_value."reconciliation_case_id",
    'status',row_value."status",'evidenceCount',row_value."evidence_count",'evidenceSetHash',row_value."evidence_set_hash",
    'safetyBasis',row_value."safety_basis",'submissionReason',row_value."submission_reason",'reviewReason',row_value."review_reason",
    'revocationReason',row_value."revocation_reason",'openedAt',cw004fb_timestamp_text(row_value."opened_at"),
    'submittedAt',cw004fb_timestamp_text(row_value."submitted_at"),'reviewedAt',cw004fb_timestamp_text(row_value."reviewed_at"),
    'revokedAt',cw004fb_timestamp_text(row_value."revoked_at")
  )
$$;
CREATE FUNCTION cw004fd3b1_authorization_content_hash(row_value "commerce_execution_retry_authorization") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(cw004fd3b1_authorization_content(row_value))
$$;
CREATE FUNCTION cw004fd3b1_authorization_payload_hash(row_value "commerce_execution_retry_authorization") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'contentHash',row_value."content_hash") || cw004fd3b1_authorization_content(row_value))
$$;

CREATE FUNCTION cw004fd3b1_evidence_content(row_value "commerce_execution_retry_evidence") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object(
    'retryAuthorizationId',row_value."retry_authorization_id",'sourceType',row_value."source_type",'safetyClaim',row_value."safety_claim",
    'observedAt',cw004fb_timestamp_text(row_value."observed_at"),'externalReference',row_value."external_reference",
    'sourceReference',row_value."source_reference",'summary',row_value."summary"
  )
$$;
CREATE FUNCTION cw004fd3b1_evidence_content_hash(row_value "commerce_execution_retry_evidence") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(cw004fd3b1_evidence_content(row_value))
$$;
CREATE FUNCTION cw004fd3b1_evidence_payload_hash(row_value "commerce_execution_retry_evidence") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'contentHash',row_value."content_hash") || cw004fd3b1_evidence_content(row_value))
$$;

CREATE FUNCTION cw004fd3b1_source_valid(organization_value UUID, ticket_value UUID, attempt_value UUID, case_value UUID) RETURNS BOOLEAN LANGUAGE SQL STABLE PARALLEL SAFE AS $$
  SELECT EXISTS (
    SELECT 1
    FROM "commerce_execution_ticket" ticket
    JOIN "commerce_execution_attempt" attempt ON attempt."organization_id"=ticket."organization_id" AND attempt."ticket_id"=ticket."id"
    JOIN "commerce_execution_reconciliation_case" reconciliation ON reconciliation."organization_id"=ticket."organization_id" AND reconciliation."ticket_id"=ticket."id" AND reconciliation."attempt_id"=attempt."id"
    WHERE ticket."organization_id"=organization_value AND ticket."id"=ticket_value AND attempt."id"=attempt_value AND reconciliation."id"=case_value
      AND ticket."status"='RECONCILED_FAILED' AND attempt."status"='UNKNOWN' AND reconciliation."status"='RESOLVED_FAILED'
  )
$$;

CREATE FUNCTION cw004fd3b1_authorization_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status"<>'OPEN' OR NEW."row_version"<>1 OR NEW."evidence_count"<>0 OR NEW."safety_basis" IS NOT NULL OR NEW."submission_reason" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."revocation_reason" IS NOT NULL OR NEW."submitted_at" IS NOT NULL OR NEW."reviewed_at" IS NOT NULL OR NEW."revoked_at" IS NOT NULL THEN
    RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_INITIAL_STATE_INVALID' USING ERRCODE='55000';
  END IF;
  PERFORM 1 FROM "commerce_execution_ticket" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."ticket_id" FOR UPDATE;
  PERFORM 1 FROM "commerce_execution_attempt" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."attempt_id" FOR SHARE;
  PERFORM 1 FROM "commerce_execution_reconciliation_case" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."reconciliation_case_id" FOR SHARE;
  IF NOT cw004fd3b1_source_valid(NEW."organization_id",NEW."ticket_id",NEW."attempt_id",NEW."reconciliation_case_id") THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF NEW."evidence_set_hash" IS DISTINCT FROM cw004fd3b1_evidence_set_hash(NEW."organization_id",NEW."id") OR NEW."content_hash" IS DISTINCT FROM cw004fd3b1_authorization_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_retry_authorization_insert_guard" BEFORE INSERT ON "commerce_execution_retry_authorization" FOR EACH ROW EXECUTE FUNCTION cw004fd3b1_authorization_insert_guard();

CREATE FUNCTION cw004fd3b1_authorization_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE has_partner_not_applied BOOLEAN; has_applied BOOLEAN;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_DELETE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  IF (OLD."id",OLD."organization_id",OLD."ticket_id",OLD."attempt_id",OLD."reconciliation_case_id",OLD."opened_at",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."ticket_id",NEW."attempt_id",NEW."reconciliation_case_id",NEW."opened_at",NEW."created_at") OR NEW."row_version"<>OLD."row_version"+1 THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_VERSION_CONFLICT' USING ERRCODE='40001'; END IF;
  IF NOT cw004fd3b1_source_valid(NEW."organization_id",NEW."ticket_id",NEW."attempt_id",NEW."reconciliation_case_id") THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF OLD."status"='OPEN' AND NEW."status"='OPEN' THEN
    IF NEW."evidence_count"<>OLD."evidence_count"+1 OR NEW."safety_basis" IS NOT NULL OR NEW."submission_reason" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."revocation_reason" IS NOT NULL OR NEW."submitted_at" IS NOT NULL OR NEW."reviewed_at" IS NOT NULL OR NEW."revoked_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD3B1_EVIDENCE_UPDATE_INVALID' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='OPEN' AND NEW."status"='PENDING_REVIEW' THEN
    IF OLD."evidence_count"<1 OR (NEW."evidence_count",NEW."evidence_set_hash") IS DISTINCT FROM (OLD."evidence_count",OLD."evidence_set_hash") OR NEW."submission_reason" IS NULL OR NEW."submitted_at" IS NULL THEN RAISE EXCEPTION 'CW004FD3B1_SUBMISSION_INVALID' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='PENDING_REVIEW' AND NEW."status" IN ('APPROVED','REJECTED') THEN
    IF (NEW."evidence_count",NEW."evidence_set_hash",NEW."submission_reason",NEW."submitted_at") IS DISTINCT FROM (OLD."evidence_count",OLD."evidence_set_hash",OLD."submission_reason",OLD."submitted_at") OR NEW."review_reason" IS NULL OR NEW."reviewed_at" IS NULL THEN RAISE EXCEPTION 'CW004FD3B1_REVIEW_INVALID' USING ERRCODE='55000'; END IF;
    SELECT EXISTS (SELECT 1 FROM "commerce_execution_retry_evidence" evidence WHERE evidence."organization_id"=NEW."organization_id" AND evidence."retry_authorization_id"=NEW."id" AND evidence."source_type" IN ('PARTNER_PORTAL','PARTNER_SUPPORT') AND evidence."safety_claim"='REMOTE_CONFIRMED_NOT_APPLIED'), EXISTS (SELECT 1 FROM "commerce_execution_retry_evidence" evidence WHERE evidence."organization_id"=NEW."organization_id" AND evidence."retry_authorization_id"=NEW."id" AND evidence."safety_claim"='REMOTE_CONFIRMED_APPLIED') INTO has_partner_not_applied,has_applied;
    IF NEW."status"='APPROVED' AND has_applied THEN RAISE EXCEPTION 'CW004FD3B1_RETRY_SAFETY_EVIDENCE_CONFLICT' USING ERRCODE='55000'; END IF;
    IF NEW."status"='APPROVED' AND NOT has_partner_not_applied THEN RAISE EXCEPTION 'CW004FD3B1_PARTNER_NOT_APPLIED_EVIDENCE_REQUIRED' USING ERRCODE='55000'; END IF;
    IF (NEW."status"='APPROVED' AND NEW."safety_basis" IS DISTINCT FROM 'PARTNER_CONFIRMED_NOT_APPLIED') OR (NEW."status"='REJECTED' AND NEW."safety_basis" IS NOT NULL) THEN RAISE EXCEPTION 'CW004FD3B1_SAFETY_BASIS_INVALID' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='APPROVED' AND NEW."status"='REVOKED' THEN
    IF (NEW."evidence_count",NEW."evidence_set_hash",NEW."safety_basis",NEW."submission_reason",NEW."review_reason",NEW."submitted_at",NEW."reviewed_at") IS DISTINCT FROM (OLD."evidence_count",OLD."evidence_set_hash",OLD."safety_basis",OLD."submission_reason",OLD."review_reason",OLD."submitted_at",OLD."reviewed_at") OR NEW."revocation_reason" IS NULL OR NEW."revoked_at" IS NULL THEN RAISE EXCEPTION 'CW004FD3B1_REVOCATION_INVALID' USING ERRCODE='55000'; END IF;
  ELSE
    RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_STATE_CONFLICT' USING ERRCODE='55000';
  END IF;
  IF NEW."content_hash" IS DISTINCT FROM cw004fd3b1_authorization_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_retry_authorization_history_guard" BEFORE UPDATE OR DELETE ON "commerce_execution_retry_authorization" FOR EACH ROW EXECUTE FUNCTION cw004fd3b1_authorization_history_guard();

CREATE FUNCTION cw004fd3b1_evidence_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE authorization_row "commerce_execution_retry_authorization"; resolved_value TIMESTAMPTZ;
BEGIN
  IF NEW."row_version"<>1 THEN RAISE EXCEPTION 'CW004FD3B1_EVIDENCE_INITIAL_STATE_INVALID' USING ERRCODE='55000'; END IF;
  SELECT * INTO authorization_row FROM "commerce_execution_retry_authorization" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."retry_authorization_id" FOR UPDATE;
  IF authorization_row."id" IS NULL OR authorization_row."status"<>'OPEN' THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_NOT_OPEN' USING ERRCODE='55000'; END IF;
  SELECT "resolved_at" INTO resolved_value FROM "commerce_execution_reconciliation_case" WHERE "organization_id"=authorization_row."organization_id" AND "id"=authorization_row."reconciliation_case_id" FOR SHARE;
  IF resolved_value IS NULL OR NEW."observed_at"<resolved_value THEN RAISE EXCEPTION 'CW004FD3B1_EVIDENCE_OBSERVED_AT_INVALID' USING ERRCODE='55000'; END IF;
  IF NEW."content_hash" IS DISTINCT FROM cw004fd3b1_evidence_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD3B1_EVIDENCE_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_retry_evidence_insert_guard" BEFORE INSERT ON "commerce_execution_retry_evidence" FOR EACH ROW EXECUTE FUNCTION cw004fd3b1_evidence_insert_guard();

CREATE FUNCTION cw004fd3b1_evidence_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'CW004FD3B1_EVIDENCE_UPDATE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  RAISE EXCEPTION 'CW004FD3B1_EVIDENCE_DELETE_FORBIDDEN' USING ERRCODE='55000';
END $$;
CREATE TRIGGER "commerce_execution_retry_evidence_history_guard" BEFORE UPDATE OR DELETE ON "commerce_execution_retry_evidence" FOR EACH ROW EXECUTE FUNCTION cw004fd3b1_evidence_history_guard();

CREATE FUNCTION cw004fd3b1_verify_authorization_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."content_hash" IS DISTINCT FROM cw004fd3b1_authorization_content_hash(NEW) OR NOT EXISTS (
    SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_EXECUTION_RETRY_AUTHORIZATION' AND revision."entity_id"=NEW."id" AND revision."entity_version"=NEW."row_version" AND revision."payload_hash"=cw004fd3b1_authorization_payload_hash(NEW)
  ) THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_retry_authorization_revision_guard" AFTER INSERT OR UPDATE ON "commerce_execution_retry_authorization" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3b1_verify_authorization_revision();

CREATE FUNCTION cw004fd3b1_verify_evidence_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."content_hash" IS DISTINCT FROM cw004fd3b1_evidence_content_hash(NEW) OR NOT EXISTS (
    SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_EXECUTION_RETRY_EVIDENCE' AND revision."entity_id"=NEW."id" AND revision."entity_version"=1 AND revision."payload_hash"=cw004fd3b1_evidence_payload_hash(NEW)
  ) THEN RAISE EXCEPTION 'CW004FD3B1_EVIDENCE_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_retry_evidence_revision_guard" AFTER INSERT ON "commerce_execution_retry_evidence" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3b1_verify_evidence_revision();

CREATE FUNCTION cw004fd3b1_verify_authorization_consistency() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE actual_count INTEGER; actual_hash TEXT;
BEGIN
  SELECT count(*)::integer,cw004fd3b1_evidence_set_hash(NEW."organization_id",NEW."id") INTO actual_count,actual_hash FROM "commerce_execution_retry_evidence" WHERE "organization_id"=NEW."organization_id" AND "retry_authorization_id"=NEW."id";
  IF NOT cw004fd3b1_source_valid(NEW."organization_id",NEW."ticket_id",NEW."attempt_id",NEW."reconciliation_case_id") THEN RAISE EXCEPTION 'CW004FD3B1_AUTHORIZATION_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF (NEW."evidence_count",NEW."evidence_set_hash") IS DISTINCT FROM (actual_count,actual_hash) THEN RAISE EXCEPTION 'CW004FD3B1_EVIDENCE_SET_CONFLICT' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_retry_authorization_consistency_guard" AFTER INSERT OR UPDATE ON "commerce_execution_retry_authorization" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3b1_verify_authorization_consistency();

CREATE FUNCTION cw004fd3b1_verify_evidence_set_consistency() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE authorization_row "commerce_execution_retry_authorization"; actual_count INTEGER; actual_hash TEXT;
BEGIN
  SELECT * INTO authorization_row FROM "commerce_execution_retry_authorization" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."retry_authorization_id";
  SELECT count(*)::integer,cw004fd3b1_evidence_set_hash(NEW."organization_id",NEW."retry_authorization_id") INTO actual_count,actual_hash FROM "commerce_execution_retry_evidence" WHERE "organization_id"=NEW."organization_id" AND "retry_authorization_id"=NEW."retry_authorization_id";
  IF authorization_row."id" IS NULL OR (authorization_row."evidence_count",authorization_row."evidence_set_hash") IS DISTINCT FROM (actual_count,actual_hash) THEN RAISE EXCEPTION 'CW004FD3B1_EVIDENCE_SET_CONFLICT' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_retry_evidence_set_guard" AFTER INSERT ON "commerce_execution_retry_evidence" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd3b1_verify_evidence_set_consistency();

ALTER TABLE "commerce_execution_retry_authorization" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "commerce_execution_retry_authorization" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_commerce_execution_retry_authorization" ON "commerce_execution_retry_authorization" FOR ALL TO omnicommerce_app USING ("organization_id"=platform_current_tenant_id()) WITH CHECK ("organization_id"=platform_current_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "commerce_execution_retry_authorization" TO omnicommerce_app;

ALTER TABLE "commerce_execution_retry_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "commerce_execution_retry_evidence" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_commerce_execution_retry_evidence" ON "commerce_execution_retry_evidence" FOR ALL TO omnicommerce_app USING ("organization_id"=platform_current_tenant_id()) WITH CHECK ("organization_id"=platform_current_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "commerce_execution_retry_evidence" TO omnicommerce_app;

INSERT INTO "permission" ("key","description") VALUES
  ('commerce-execution-retry:view','Read governed Commerce Execution Retry Authorizations and structured Retry Safety Evidence.'),
  ('commerce-execution-retry:record','Open, record Evidence for, and submit governed Commerce Execution Retry Authorizations.'),
  ('commerce-execution-retry:review','Approve, reject, or revoke governed Commerce Execution Retry Authorizations.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id","role_id","permission_key")
SELECT legacy."organization_id",legacy."role_id",inherited.permission_key
FROM "role_permission" legacy
CROSS JOIN (VALUES
  ('commerce-execution-retry:view'),
  ('commerce-execution-retry:record'),
  ('commerce-execution-retry:review')
) inherited(permission_key)
WHERE legacy."permission_key"='governance:manage'
ON CONFLICT DO NOTHING;
