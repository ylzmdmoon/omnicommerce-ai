-- CW-004F-D2A: governed HTTPS execution profiles and opaque credential references only.
-- This migration deliberately introduces no secret resolver, network client, execution attempt,
-- lease, retry, external response, worker, or other external execution runtime.

CREATE TYPE "CommerceExecutionProfileAuthMode" AS ENUM ('NONE','BEARER_TOKEN');
CREATE TYPE "CommerceExecutionProfileStatus" AS ENUM ('DRAFT','READY','PENDING_REVIEW','ACTIVE','REJECTED','DISABLED');

CREATE TABLE "commerce_execution_profile" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "target_key" TEXT NOT NULL,
  "operation_key" TEXT NOT NULL,
  "host" TEXT NOT NULL,
  "port" INTEGER NOT NULL DEFAULT 443,
  "path" TEXT NOT NULL,
  "auth_mode" "CommerceExecutionProfileAuthMode" NOT NULL,
  "credential_ref" TEXT,
  "request_builder_key" TEXT NOT NULL,
  "response_parser_key" TEXT NOT NULL,
  "request_timeout_ms" INTEGER NOT NULL DEFAULT 10000,
  "max_request_bytes" INTEGER NOT NULL DEFAULT 262144,
  "max_response_bytes" INTEGER NOT NULL DEFAULT 1048576,
  "status" "CommerceExecutionProfileStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "content_hash" TEXT NOT NULL,
  "owner_member_id" UUID NOT NULL,
  "reviewed_by_member_id" UUID,
  "review_reason" TEXT,
  "activated_at" TIMESTAMPTZ(6),
  "rejected_at" TIMESTAMPTZ(6),
  "disabled_at" TIMESTAMPTZ(6),
  "disable_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_execution_profile_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_execution_profile_target_key_check" CHECK ("target_key" ~ '^[a-z][a-z0-9._-]{0,99}$' AND "target_key" = lower(normalize(btrim("target_key"), NFKC))),
  CONSTRAINT "commerce_execution_profile_operation_key_check" CHECK ("operation_key" ~ '^[a-z][a-z0-9._-]{0,99}$' AND "operation_key" = lower(normalize(btrim("operation_key"), NFKC))),
  CONSTRAINT "commerce_execution_profile_host_check" CHECK (
    length("host") BETWEEN 1 AND 253
    AND "host" = lower(normalize(btrim("host"), NFKC))
    AND "host" ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$'
    AND "host" !~ '^(0x[0-9a-f]+|[0-9]+)(\.(0x[0-9a-f]+|[0-9]+)){0,3}$'
    AND "host" !~ '(^|\.)(localhost|local|lan|home|internal)$'
  ),
  CONSTRAINT "commerce_execution_profile_port_check" CHECK ("port" = 443),
  CONSTRAINT "commerce_execution_profile_path_check" CHECK (
    length("path") BETWEEN 1 AND 500
    AND "path" = normalize(btrim("path"), NFKC)
    AND left("path",1) = '/'
    AND position('//' in "path") = 0
    AND position('?' in "path") = 0
    AND position('#' in "path") = 0
    AND position(E'\\' in "path") = 0
    AND "path" !~ '[[:cntrl:]]'
    AND lower("path") !~ '(^|/)(\.|%2e)(\.|%2e)?(/|$)'
    AND lower("path") !~ '%(25)*(2e|2f|5c)'
    AND lower("path") !~ '%(25)*(0[0-9a-f]|1[0-9a-f]|7f)'
  ),
  CONSTRAINT "commerce_execution_profile_auth_check" CHECK (
    ("auth_mode"='NONE' AND "credential_ref" IS NULL)
    OR ("auth_mode"='BEARER_TOKEN' AND "credential_ref" ~ '^[a-z][a-z0-9._-]{0,99}$' AND "credential_ref" = lower(normalize(btrim("credential_ref"), NFKC)))
  ),
  CONSTRAINT "commerce_execution_profile_builder_key_check" CHECK ("request_builder_key" ~ '^[a-z][a-z0-9._-]{0,99}$' AND "request_builder_key" = lower(normalize(btrim("request_builder_key"), NFKC))),
  CONSTRAINT "commerce_execution_profile_parser_key_check" CHECK ("response_parser_key" ~ '^[a-z][a-z0-9._-]{0,99}$' AND "response_parser_key" = lower(normalize(btrim("response_parser_key"), NFKC))),
  CONSTRAINT "commerce_execution_profile_limits_check" CHECK ("request_timeout_ms" BETWEEN 1000 AND 30000 AND "max_request_bytes" BETWEEN 1024 AND 1048576 AND "max_response_bytes" BETWEEN 1024 AND 8388608),
  CONSTRAINT "commerce_execution_profile_version_hash_check" CHECK ("row_version" > 0 AND "content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_execution_profile_review_reason_check" CHECK ("review_reason" IS NULL OR (length("review_reason") BETWEEN 1 AND 2000 AND "review_reason" = normalize(btrim("review_reason"), NFKC))),
  CONSTRAINT "commerce_execution_profile_disable_reason_check" CHECK ("disable_reason" IS NULL OR (length("disable_reason") BETWEEN 1 AND 2000 AND "disable_reason" = normalize(btrim("disable_reason"), NFKC))),
  CONSTRAINT "commerce_execution_profile_lifecycle_check" CHECK (
    ("status" IN ('DRAFT','READY','PENDING_REVIEW') AND "reviewed_by_member_id" IS NULL AND "review_reason" IS NULL AND "activated_at" IS NULL AND "rejected_at" IS NULL AND "disabled_at" IS NULL AND "disable_reason" IS NULL)
    OR ("status"='ACTIVE' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "activated_at" IS NOT NULL AND "rejected_at" IS NULL AND "disabled_at" IS NULL AND "disable_reason" IS NULL)
    OR ("status"='REJECTED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "activated_at" IS NULL AND "rejected_at" IS NOT NULL AND "disabled_at" IS NULL AND "disable_reason" IS NULL)
    OR ("status"='DISABLED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "activated_at" IS NOT NULL AND "rejected_at" IS NULL AND "disabled_at" IS NOT NULL AND "disable_reason" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "commerce_execution_profile_org_id_key" ON "commerce_execution_profile"("organization_id","id");
CREATE INDEX "commerce_execution_profile_org_target_operation_status_idx" ON "commerce_execution_profile"("organization_id","target_key","operation_key","status");
CREATE INDEX "commerce_execution_profile_org_status_created_idx" ON "commerce_execution_profile"("organization_id","status","created_at","id");
CREATE UNIQUE INDEX "commerce_execution_profile_open_key" ON "commerce_execution_profile"("organization_id","target_key","operation_key") WHERE "status" IN ('DRAFT','READY','PENDING_REVIEW','ACTIVE');

ALTER TABLE "commerce_execution_profile"
  ADD CONSTRAINT "commerce_execution_profile_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_profile_org_owner_fkey" FOREIGN KEY ("organization_id","owner_member_id") REFERENCES "organization_member"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_profile_org_reviewer_fkey" FOREIGN KEY ("organization_id","reviewed_by_member_id") REFERENCES "organization_member"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION cw004fd2a_execution_profile_content(row_value "commerce_execution_profile") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object(
    'targetKey',row_value."target_key",'operationKey',row_value."operation_key",
    'host',row_value."host",'port',row_value."port",'path',row_value."path",
    'authMode',row_value."auth_mode",'credentialRef',row_value."credential_ref",
    'requestBuilderKey',row_value."request_builder_key",'responseParserKey',row_value."response_parser_key",
    'requestTimeoutMs',row_value."request_timeout_ms",'maxRequestBytes',row_value."max_request_bytes",'maxResponseBytes',row_value."max_response_bytes",
    'ownerMemberId',row_value."owner_member_id",'status',row_value."status",
    'reviewedByMemberId',row_value."reviewed_by_member_id",'reviewReason',row_value."review_reason",
    'activatedAt',cw004fb_timestamp_text(row_value."activated_at"),'rejectedAt',cw004fb_timestamp_text(row_value."rejected_at"),
    'disabledAt',cw004fb_timestamp_text(row_value."disabled_at"),'disableReason',row_value."disable_reason"
  )
$$;

CREATE FUNCTION cw004fd2a_execution_profile_content_hash(row_value "commerce_execution_profile") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(cw004fd2a_execution_profile_content(row_value))
$$;

CREATE FUNCTION cw004fd2a_execution_profile_payload_hash(row_value "commerce_execution_profile") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'contentHash',row_value."content_hash") || cw004fd2a_execution_profile_content(row_value))
$$;

CREATE FUNCTION cw004fd2a_execution_profile_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status"<>'DRAFT' OR NEW."row_version"<>1 OR NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."activated_at" IS NOT NULL OR NEW."rejected_at" IS NOT NULL OR NEW."disabled_at" IS NOT NULL OR NEW."disable_reason" IS NOT NULL THEN
    RAISE EXCEPTION 'CW004FD2A_PROFILE_INITIAL_STATE_INVALID' USING ERRCODE='55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "organization_member" member WHERE member."organization_id"=NEW."organization_id" AND member."id"=NEW."owner_member_id" AND member."status"='ACTIVE') THEN
    RAISE EXCEPTION 'CW004FD2A_PROFILE_OWNER_INVALID' USING ERRCODE='55000';
  END IF;
  IF NEW."content_hash" IS DISTINCT FROM cw004fd2a_execution_profile_content_hash(NEW) THEN
    RAISE EXCEPTION 'CW004FD2A_PROFILE_HASH_INVALID' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_profile_insert_guard" BEFORE INSERT ON "commerce_execution_profile" FOR EACH ROW EXECUTE FUNCTION cw004fd2a_execution_profile_insert_guard();

CREATE FUNCTION cw004fd2a_execution_profile_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CW004FD2A_PROFILE_DELETE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  IF (OLD."id",OLD."organization_id",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."created_at") OR NEW."row_version"<>OLD."row_version"+1 THEN
    RAISE EXCEPTION 'CW004FD2A_PROFILE_VERSION_CONFLICT' USING ERRCODE='40001';
  END IF;
  IF OLD."status"<>'DRAFT' AND (OLD."target_key",OLD."operation_key",OLD."host",OLD."port",OLD."path",OLD."auth_mode",OLD."credential_ref",OLD."request_builder_key",OLD."response_parser_key",OLD."request_timeout_ms",OLD."max_request_bytes",OLD."max_response_bytes",OLD."owner_member_id") IS DISTINCT FROM (NEW."target_key",NEW."operation_key",NEW."host",NEW."port",NEW."path",NEW."auth_mode",NEW."credential_ref",NEW."request_builder_key",NEW."response_parser_key",NEW."request_timeout_ms",NEW."max_request_bytes",NEW."max_response_bytes",NEW."owner_member_id") THEN
    RAISE EXCEPTION 'CW004FD2A_PROFILE_CONTENT_IMMUTABLE' USING ERRCODE='55000';
  END IF;
  IF OLD."status"='DRAFT' AND NEW."status"='DRAFT' THEN
    IF (OLD."reviewed_by_member_id",OLD."review_reason",OLD."activated_at",OLD."rejected_at",OLD."disabled_at",OLD."disable_reason") IS DISTINCT FROM (NEW."reviewed_by_member_id",NEW."review_reason",NEW."activated_at",NEW."rejected_at",NEW."disabled_at",NEW."disable_reason") THEN RAISE EXCEPTION 'CW004FD2A_PROFILE_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='DRAFT' AND NEW."status"='READY' THEN
    IF NOT EXISTS (SELECT 1 FROM "organization_member" member WHERE member."organization_id"=NEW."organization_id" AND member."id"=NEW."owner_member_id" AND member."status"='ACTIVE') THEN RAISE EXCEPTION 'CW004FD2A_PROFILE_NOT_READY' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='READY' AND NEW."status"='PENDING_REVIEW' THEN
    IF NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."activated_at" IS NOT NULL OR NEW."rejected_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD2A_PROFILE_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='PENDING_REVIEW' AND NEW."status"='ACTIVE' THEN
    IF NEW."reviewed_by_member_id" IS NULL OR NEW."review_reason" IS NULL OR NEW."activated_at" IS NULL OR NEW."rejected_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD2A_PROFILE_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='PENDING_REVIEW' AND NEW."status"='REJECTED' THEN
    IF NEW."reviewed_by_member_id" IS NULL OR NEW."review_reason" IS NULL OR NEW."rejected_at" IS NULL OR NEW."activated_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD2A_PROFILE_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='ACTIVE' AND NEW."status"='DISABLED' THEN
    IF NEW."disabled_at" IS NULL OR NEW."disable_reason" IS NULL THEN RAISE EXCEPTION 'CW004FD2A_PROFILE_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSE
    RAISE EXCEPTION 'CW004FD2A_PROFILE_STATE_CONFLICT' USING ERRCODE='55000';
  END IF;
  IF OLD."review_reason" IS NOT NULL AND NEW."review_reason" IS DISTINCT FROM OLD."review_reason" THEN RAISE EXCEPTION 'CW004FD2A_PROFILE_REASON_IMMUTABLE' USING ERRCODE='55000'; END IF;
  IF OLD."disable_reason" IS NOT NULL AND NEW."disable_reason" IS DISTINCT FROM OLD."disable_reason" THEN RAISE EXCEPTION 'CW004FD2A_PROFILE_REASON_IMMUTABLE' USING ERRCODE='55000'; END IF;
  IF NEW."content_hash" IS DISTINCT FROM cw004fd2a_execution_profile_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD2A_PROFILE_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_profile_history_guard" BEFORE UPDATE OR DELETE ON "commerce_execution_profile" FOR EACH ROW EXECUTE FUNCTION cw004fd2a_execution_profile_history_guard();

CREATE FUNCTION cw004fd2a_verify_execution_profile_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."content_hash" IS DISTINCT FROM cw004fd2a_execution_profile_content_hash(NEW) OR NOT EXISTS (
    SELECT 1 FROM "platform_entity_revision" revision
    WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_EXECUTION_PROFILE'
      AND revision."entity_id"=NEW."id" AND revision."entity_version"=NEW."row_version"
      AND revision."payload_hash"=cw004fd2a_execution_profile_payload_hash(NEW)
  ) THEN RAISE EXCEPTION 'CW004FD2A_PROFILE_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_profile_revision_guard" AFTER INSERT OR UPDATE ON "commerce_execution_profile" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd2a_verify_execution_profile_revision();

ALTER TABLE "commerce_execution_profile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "commerce_execution_profile" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_commerce_execution_profile" ON "commerce_execution_profile" FOR ALL TO omnicommerce_app USING ("organization_id" = platform_current_tenant_id()) WITH CHECK ("organization_id" = platform_current_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "commerce_execution_profile" TO omnicommerce_app;

INSERT INTO "permission" ("key","description") VALUES
  ('commerce-execution-config:view','Read governed Commerce Execution Profile configuration without credential values.'),
  ('commerce-execution-config:manage','Create and prepare governed Commerce Execution Profiles and disable ACTIVE Profiles.'),
  ('commerce-execution-config:review','Activate or reject governed Commerce Execution Profiles.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id","role_id","permission_key")
SELECT legacy."organization_id",legacy."role_id",inherited.permission_key
FROM "role_permission" legacy
CROSS JOIN (VALUES ('commerce-execution-config:view'),('commerce-execution-config:manage'),('commerce-execution-config:review')) inherited(permission_key)
WHERE legacy."permission_key"='governance:manage'
ON CONFLICT DO NOTHING;
