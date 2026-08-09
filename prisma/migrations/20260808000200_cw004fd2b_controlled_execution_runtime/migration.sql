-- CW-004F-D2B: one-shot, fail-closed external execution with no automatic retry.

ALTER TABLE "commerce_execution_ticket" DROP CONSTRAINT "commerce_execution_ticket_lifecycle_check";
ALTER TABLE "commerce_execution_ticket" ALTER COLUMN "status" DROP DEFAULT;
ALTER TYPE "CommerceExecutionTicketStatus" RENAME TO "CommerceExecutionTicketStatus_d2a";
CREATE TYPE "CommerceExecutionTicketStatus" AS ENUM ('QUEUED','RUNNING','SUCCEEDED','FAILED','UNKNOWN','CANCELLED');
ALTER TABLE "commerce_execution_ticket" ALTER COLUMN "status" TYPE "CommerceExecutionTicketStatus" USING ("status"::text::"CommerceExecutionTicketStatus");
ALTER TABLE "commerce_execution_ticket" ALTER COLUMN "status" SET DEFAULT 'QUEUED';
DROP TYPE "CommerceExecutionTicketStatus_d2a";
CREATE TYPE "CommerceExecutionAttemptStatus" AS ENUM ('CLAIMED','IN_FLIGHT','SUCCEEDED','FAILED','UNKNOWN');

ALTER TABLE "commerce_execution_ticket" ADD CONSTRAINT "commerce_execution_ticket_lifecycle_check" CHECK (
  ("status" IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','UNKNOWN') AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL)
  OR ("status"='CANCELLED' AND "cancelled_at" IS NOT NULL AND "cancellation_reason" IS NOT NULL)
);

CREATE TABLE "commerce_execution_attempt" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "ticket_id" UUID NOT NULL,
  "dispatch_id" UUID NOT NULL,
  "execution_profile_id" UUID NOT NULL,
  "execution_profile_version" INTEGER NOT NULL,
  "execution_profile_content_hash" TEXT NOT NULL,
  "status" "CommerceExecutionAttemptStatus" NOT NULL DEFAULT 'CLAIMED',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "lease_owner" TEXT NOT NULL,
  "lease_token" UUID NOT NULL,
  "lease_until" TIMESTAMPTZ(6) NOT NULL,
  "request_builder_key" TEXT NOT NULL,
  "response_parser_key" TEXT NOT NULL,
  "request_body_hash" TEXT,
  "request_bytes" INTEGER,
  "resolved_address" TEXT,
  "resolved_address_family" INTEGER,
  "network_started_at" TIMESTAMPTZ(6),
  "response_status_code" INTEGER,
  "response_body_hash" TEXT,
  "response_bytes" INTEGER,
  "external_reference" TEXT,
  "result_code" TEXT,
  "claimed_at" TIMESTAMPTZ(6) NOT NULL,
  "completed_at" TIMESTAMPTZ(6),
  "content_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_execution_attempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_execution_attempt_version_check" CHECK ("row_version">0 AND "execution_profile_version">0),
  CONSTRAINT "commerce_execution_attempt_hash_check" CHECK (
    "execution_profile_content_hash" ~ '^[0-9a-f]{64}$'
    AND "content_hash" ~ '^[0-9a-f]{64}$'
    AND ("request_body_hash" IS NULL OR "request_body_hash" ~ '^[0-9a-f]{64}$')
    AND ("response_body_hash" IS NULL OR "response_body_hash" ~ '^[0-9a-f]{64}$')
  ),
  CONSTRAINT "commerce_execution_attempt_lease_check" CHECK (length("lease_owner") BETWEEN 1 AND 200 AND "lease_until">="claimed_at"),
  CONSTRAINT "commerce_execution_attempt_keys_check" CHECK (
    "request_builder_key" ~ '^[a-z][a-z0-9._-]{0,99}$'
    AND "response_parser_key" ~ '^[a-z][a-z0-9._-]{0,99}$'
  ),
  CONSTRAINT "commerce_execution_attempt_request_check" CHECK (
    ("request_body_hash" IS NULL AND "request_bytes" IS NULL)
    OR ("request_body_hash" IS NOT NULL AND "request_bytes" BETWEEN 0 AND 1048576)
  ),
  CONSTRAINT "commerce_execution_attempt_address_check" CHECK (
    ("resolved_address" IS NULL AND "resolved_address_family" IS NULL)
    OR (length("resolved_address") BETWEEN 2 AND 64 AND "resolved_address_family" IN (4,6))
  ),
  CONSTRAINT "commerce_execution_attempt_response_check" CHECK (
    "response_status_code" IS NULL OR "response_status_code" BETWEEN 100 AND 599
  ),
  CONSTRAINT "commerce_execution_attempt_response_pair_check" CHECK (
    ("response_body_hash" IS NULL AND "response_bytes" IS NULL)
    OR ("response_body_hash" IS NOT NULL AND "response_bytes">=0)
  ),
  CONSTRAINT "commerce_execution_attempt_external_reference_check" CHECK ("external_reference" IS NULL OR length("external_reference") BETWEEN 1 AND 200),
  CONSTRAINT "commerce_execution_attempt_result_code_check" CHECK ("result_code" IS NULL OR "result_code" ~ '^[A-Z][A-Z0-9_]{0,99}$'),
  CONSTRAINT "commerce_execution_attempt_lifecycle_check" CHECK (
    ("status"='CLAIMED' AND "request_body_hash" IS NULL AND "request_bytes" IS NULL AND "resolved_address" IS NULL AND "resolved_address_family" IS NULL AND "network_started_at" IS NULL AND "response_status_code" IS NULL AND "response_body_hash" IS NULL AND "response_bytes" IS NULL AND "external_reference" IS NULL AND "result_code" IS NULL AND "completed_at" IS NULL)
    OR ("status"='IN_FLIGHT' AND "request_body_hash" IS NOT NULL AND "request_bytes" IS NOT NULL AND "resolved_address" IS NOT NULL AND "resolved_address_family" IS NOT NULL AND "network_started_at" IS NOT NULL AND "response_status_code" IS NULL AND "response_body_hash" IS NULL AND "response_bytes" IS NULL AND "external_reference" IS NULL AND "result_code" IS NULL AND "completed_at" IS NULL)
    OR ("status" IN ('SUCCEEDED','FAILED','UNKNOWN') AND "result_code" IS NOT NULL AND "completed_at" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "commerce_execution_attempt_ticket_id_key" ON "commerce_execution_attempt"("ticket_id");
CREATE UNIQUE INDEX "commerce_execution_attempt_dispatch_id_key" ON "commerce_execution_attempt"("dispatch_id");
CREATE UNIQUE INDEX "commerce_execution_attempt_org_id_key" ON "commerce_execution_attempt"("organization_id","id");
CREATE UNIQUE INDEX "commerce_execution_attempt_org_ticket_key" ON "commerce_execution_attempt"("organization_id","ticket_id");
CREATE UNIQUE INDEX "commerce_execution_attempt_org_dispatch_key" ON "commerce_execution_attempt"("organization_id","dispatch_id");
CREATE INDEX "commerce_execution_attempt_org_status_lease_idx" ON "commerce_execution_attempt"("organization_id","status","lease_until","id");
CREATE INDEX "commerce_execution_attempt_org_profile_status_idx" ON "commerce_execution_attempt"("organization_id","execution_profile_id","status");

ALTER TABLE "commerce_execution_attempt"
  ADD CONSTRAINT "commerce_execution_attempt_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_attempt_org_ticket_fkey" FOREIGN KEY ("organization_id","ticket_id") REFERENCES "commerce_execution_ticket"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_attempt_org_dispatch_fkey" FOREIGN KEY ("organization_id","dispatch_id") REFERENCES "commerce_adapter_dispatch"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_attempt_org_profile_fkey" FOREIGN KEY ("organization_id","execution_profile_id") REFERENCES "commerce_execution_profile"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION cw004fd2b_attempt_content(row_value "commerce_execution_attempt") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object(
    'ticketId',row_value."ticket_id",'dispatchId',row_value."dispatch_id",
    'executionProfileId',row_value."execution_profile_id",'executionProfileVersion',row_value."execution_profile_version",'executionProfileContentHash',row_value."execution_profile_content_hash",
    'status',row_value."status",'requestBuilderKey',row_value."request_builder_key",'responseParserKey',row_value."response_parser_key",
    'requestBodyHash',row_value."request_body_hash",'requestBytes',row_value."request_bytes",
    'resolvedAddress',row_value."resolved_address",'resolvedAddressFamily',row_value."resolved_address_family",'networkStartedAt',cw004fb_timestamp_text(row_value."network_started_at"),
    'responseStatusCode',row_value."response_status_code",'responseBodyHash',row_value."response_body_hash",'responseBytes',row_value."response_bytes",
    'externalReference',row_value."external_reference",'resultCode',row_value."result_code",
    'claimedAt',cw004fb_timestamp_text(row_value."claimed_at"),'completedAt',cw004fb_timestamp_text(row_value."completed_at")
  )
$$;
CREATE FUNCTION cw004fd2b_attempt_content_hash(row_value "commerce_execution_attempt") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(cw004fd2b_attempt_content(row_value))
$$;
CREATE FUNCTION cw004fd2b_attempt_payload_hash(row_value "commerce_execution_attempt") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'contentHash',row_value."content_hash") || cw004fd2b_attempt_content(row_value))
$$;

CREATE FUNCTION cw004fd2b_attempt_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE ticket_row "commerce_execution_ticket"; dispatch_row "commerce_adapter_dispatch"; profile_row "commerce_execution_profile";
BEGIN
  IF NEW."status"<>'CLAIMED' OR NEW."row_version"<>1 OR NEW."request_body_hash" IS NOT NULL OR NEW."request_bytes" IS NOT NULL OR NEW."resolved_address" IS NOT NULL OR NEW."resolved_address_family" IS NOT NULL OR NEW."network_started_at" IS NOT NULL OR NEW."response_status_code" IS NOT NULL OR NEW."response_body_hash" IS NOT NULL OR NEW."response_bytes" IS NOT NULL OR NEW."external_reference" IS NOT NULL OR NEW."result_code" IS NOT NULL OR NEW."completed_at" IS NOT NULL THEN
    RAISE EXCEPTION 'CW004FD2B_ATTEMPT_INITIAL_STATE_INVALID' USING ERRCODE='55000';
  END IF;
  SELECT * INTO ticket_row FROM "commerce_execution_ticket" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."ticket_id" FOR UPDATE;
  SELECT * INTO dispatch_row FROM "commerce_adapter_dispatch" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."dispatch_id" FOR UPDATE;
  SELECT * INTO profile_row FROM "commerce_execution_profile" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."execution_profile_id" FOR UPDATE;
  IF ticket_row."id" IS NULL OR ticket_row."dispatch_id"<>NEW."dispatch_id" OR ticket_row."status"<>'QUEUED' OR dispatch_row."id" IS NULL OR dispatch_row."status"<>'QUEUED' THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF profile_row."id" IS NULL OR profile_row."status"<>'ACTIVE' OR (NEW."execution_profile_version",NEW."execution_profile_content_hash",NEW."request_builder_key",NEW."response_parser_key") IS DISTINCT FROM (profile_row."row_version",profile_row."content_hash",profile_row."request_builder_key",profile_row."response_parser_key") THEN RAISE EXCEPTION 'CW004FD2B_PROFILE_NOT_ACTIVE' USING ERRCODE='55000'; END IF;
  IF NEW."content_hash" IS DISTINCT FROM cw004fd2b_attempt_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_attempt_insert_guard" BEFORE INSERT ON "commerce_execution_attempt" FOR EACH ROW EXECUTE FUNCTION cw004fd2b_attempt_insert_guard();

CREATE FUNCTION cw004fd2b_attempt_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_DELETE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  IF (OLD."id",OLD."organization_id",OLD."ticket_id",OLD."dispatch_id",OLD."execution_profile_id",OLD."execution_profile_version",OLD."execution_profile_content_hash",OLD."request_builder_key",OLD."response_parser_key",OLD."claimed_at",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."ticket_id",NEW."dispatch_id",NEW."execution_profile_id",NEW."execution_profile_version",NEW."execution_profile_content_hash",NEW."request_builder_key",NEW."response_parser_key",NEW."claimed_at",NEW."created_at") OR NEW."row_version"<>OLD."row_version"+1 THEN
    RAISE EXCEPTION 'CW004FD2B_ATTEMPT_VERSION_CONFLICT' USING ERRCODE='40001';
  END IF;
  IF OLD."status"='CLAIMED' AND NEW."status"='CLAIMED' THEN
    IF (OLD."request_body_hash",OLD."request_bytes",OLD."resolved_address",OLD."resolved_address_family",OLD."network_started_at",OLD."response_status_code",OLD."response_body_hash",OLD."response_bytes",OLD."external_reference",OLD."result_code",OLD."completed_at",OLD."content_hash") IS DISTINCT FROM (NEW."request_body_hash",NEW."request_bytes",NEW."resolved_address",NEW."resolved_address_family",NEW."network_started_at",NEW."response_status_code",NEW."response_body_hash",NEW."response_bytes",NEW."external_reference",NEW."result_code",NEW."completed_at",NEW."content_hash") THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_RECLAIM_INVALID' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='CLAIMED' AND NEW."status" IN ('IN_FLIGHT','FAILED') THEN
    NULL;
  ELSIF OLD."status"='IN_FLIGHT' AND NEW."status" IN ('SUCCEEDED','FAILED','UNKNOWN') THEN
    IF (OLD."request_body_hash",OLD."request_bytes",OLD."resolved_address",OLD."resolved_address_family",OLD."network_started_at") IS DISTINCT FROM (NEW."request_body_hash",NEW."request_bytes",NEW."resolved_address",NEW."resolved_address_family",NEW."network_started_at") THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_REQUEST_IMMUTABLE' USING ERRCODE='55000'; END IF;
  ELSE
    RAISE EXCEPTION 'CW004FD2B_ATTEMPT_STATE_CONFLICT' USING ERRCODE='55000';
  END IF;
  IF NEW."content_hash" IS DISTINCT FROM cw004fd2b_attempt_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_attempt_history_guard" BEFORE UPDATE OR DELETE ON "commerce_execution_attempt" FOR EACH ROW EXECUTE FUNCTION cw004fd2b_attempt_history_guard();

CREATE OR REPLACE FUNCTION cw004fd_ticket_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ DECLARE parent_status "CommerceAdapterDispatchStatus";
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
  ELSE RAISE EXCEPTION 'CW004FD_TICKET_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  IF NEW."ticket_hash" IS DISTINCT FROM cw004fd_ticket_hash(NEW) THEN RAISE EXCEPTION 'CW004FD_TICKET_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION cw004fd_verify_dispatch_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."dispatch_manifest_hash" IS DISTINCT FROM cw004fd_dispatch_manifest_hash(NEW) OR NEW."dispatch_content_hash" IS DISTINCT FROM cw004fd_dispatch_content_hash(NEW) OR NOT EXISTS (SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_ADAPTER_DISPATCH' AND revision."entity_id"=NEW."id" AND revision."entity_version"=NEW."row_version" AND revision."payload_hash"=cw004fd_dispatch_payload_hash(NEW)) THEN RAISE EXCEPTION 'CW004FD_DISPATCH_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  IF NEW."status"='QUEUED' AND NOT EXISTS (SELECT 1 FROM "commerce_execution_ticket" ticket WHERE ticket."organization_id"=NEW."organization_id" AND ticket."dispatch_id"=NEW."id" AND ticket."status" IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','UNKNOWN') AND ticket."dispatch_version"<=NEW."row_version") THEN RAISE EXCEPTION 'CW004FD_TICKET_REQUIRED' USING ERRCODE='55000'; END IF;
  IF NEW."status"='CANCELLED' AND NOT EXISTS (SELECT 1 FROM "commerce_execution_ticket" ticket WHERE ticket."organization_id"=NEW."organization_id" AND ticket."dispatch_id"=NEW."id" AND ticket."status"='CANCELLED' AND ticket."dispatch_version"<=NEW."row_version") THEN RAISE EXCEPTION 'CW004FD_TICKET_REQUIRED' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION cw004fd2b_verify_attempt_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."content_hash" IS DISTINCT FROM cw004fd2b_attempt_content_hash(NEW) OR NOT EXISTS (
    SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_EXECUTION_ATTEMPT' AND revision."entity_id"=NEW."id" AND revision."entity_version"=NEW."row_version" AND revision."payload_hash"=cw004fd2b_attempt_payload_hash(NEW)
  ) THEN RAISE EXCEPTION 'CW004FD2B_ATTEMPT_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_attempt_revision_guard" AFTER INSERT OR UPDATE ON "commerce_execution_attempt" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd2b_verify_attempt_revision();

CREATE FUNCTION cw004fd2b_verify_attempt_ticket_sync() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE ticket_status "CommerceExecutionTicketStatus";
BEGIN
  SELECT "status" INTO ticket_status FROM "commerce_execution_ticket" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."ticket_id";
  IF (NEW."status" IN ('CLAIMED','IN_FLIGHT') AND ticket_status<>'RUNNING')
    OR (NEW."status"='SUCCEEDED' AND ticket_status<>'SUCCEEDED')
    OR (NEW."status"='FAILED' AND ticket_status<>'FAILED')
    OR (NEW."status"='UNKNOWN' AND ticket_status<>'UNKNOWN') THEN RAISE EXCEPTION 'CW004FD2B_TICKET_ATTEMPT_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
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
  IF NEW."status"='CANCELLED' AND EXISTS (SELECT 1 FROM "commerce_execution_attempt" attempt WHERE attempt."organization_id"=NEW."organization_id" AND attempt."ticket_id"=NEW."id") THEN RAISE EXCEPTION 'CW004FD2B_CANCELLED_ATTEMPT_FORBIDDEN' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_ticket_attempt_sync_guard" AFTER INSERT OR UPDATE ON "commerce_execution_ticket" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd2b_verify_ticket_attempt_sync();

ALTER TABLE "commerce_execution_attempt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "commerce_execution_attempt" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_commerce_execution_attempt" ON "commerce_execution_attempt" FOR ALL TO omnicommerce_app USING ("organization_id"=platform_current_tenant_id()) WITH CHECK ("organization_id"=platform_current_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "commerce_execution_attempt" TO omnicommerce_app;

INSERT INTO "permission" ("key","description") VALUES
  ('commerce-execution-runtime:view','Read redacted Commerce Execution Attempt results.'),
  ('commerce-execution-runtime:execute','Explicitly execute one governed Commerce Execution Ticket once.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id","role_id","permission_key")
SELECT legacy."organization_id",legacy."role_id",inherited.permission_key
FROM "role_permission" legacy
CROSS JOIN (VALUES ('commerce-execution-runtime:view'),('commerce-execution-runtime:execute')) inherited(permission_key)
WHERE legacy."permission_key"='governance:manage'
ON CONFLICT DO NOTHING;
