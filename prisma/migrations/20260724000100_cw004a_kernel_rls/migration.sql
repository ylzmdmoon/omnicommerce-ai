-- CW-004A: Platform Kernel, durable jobs, transactional events, and tenant RLS.
-- Existing CW-001/CW-002/CW-003 migrations remain immutable.

CREATE TYPE "IdempotencyStatus" AS ENUM ('PROCESSING', 'COMPLETED');
CREATE TYPE "PlatformEventStatus" AS ENUM (
  'PENDING',
  'LEASED',
  'RETRY_WAIT',
  'PUBLISHED',
  'DEAD_LETTER'
);
CREATE TYPE "InboxMessageStatus" AS ENUM ('PROCESSING', 'PROCESSED');
CREATE TYPE "BackgroundJobStatus" AS ENUM (
  'PENDING',
  'LEASED',
  'RUNNING',
  'RETRY_WAIT',
  'SUCCEEDED',
  'DEAD_LETTER',
  'CANCELLED'
);
CREATE TYPE "JobAttemptOutcome" AS ENUM (
  'RUNNING',
  'SUCCEEDED',
  'RETRY_SCHEDULED',
  'PERMANENT_FAILURE',
  'DEAD_LETTER'
);

-- Tenant scope is made explicit on role_permission so direct reads and every
-- relationship are protected by both RLS and a tenant-composite foreign key.
ALTER TABLE "role_permission"
ADD COLUMN "organization_id" UUID;

UPDATE "role_permission" AS rp
SET "organization_id" = r."organization_id"
FROM "role" AS r
WHERE r."id" = rp."role_id";

ALTER TABLE "role_permission"
ALTER COLUMN "organization_id" SET NOT NULL;

ALTER TABLE "role_permission"
DROP CONSTRAINT "role_permission_role_id_fkey",
DROP CONSTRAINT "role_permission_pkey";

ALTER TABLE "role_permission"
ADD CONSTRAINT "role_permission_pkey"
PRIMARY KEY ("organization_id", "role_id", "permission_key"),
ADD CONSTRAINT "role_permission_organization_id_role_id_fkey"
FOREIGN KEY ("organization_id", "role_id")
REFERENCES "role"("organization_id", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "auth_session_organization_id_id_key"
ON "auth_session"("organization_id", "id");

CREATE UNIQUE INDEX "audit_event_organization_id_id_key"
ON "audit_event"("organization_id", "id");

-- Evolve the CW-001 outbox in place. Existing rows are preserved and receive
-- explicit legacy metadata; no historical migration is rewritten.
ALTER TABLE "outbox_event" RENAME TO "platform_outbox_event";
ALTER TABLE "platform_outbox_event" RENAME COLUMN "id" TO "event_id";
ALTER TABLE "platform_outbox_event" RENAME COLUMN "topic" TO "event_type";
ALTER TABLE "platform_outbox_event" RENAME COLUMN "attempts" TO "attempt_count";
ALTER TABLE "platform_outbox_event"
RENAME CONSTRAINT "outbox_event_pkey" TO "platform_outbox_event_pkey";
ALTER TABLE "platform_outbox_event"
RENAME CONSTRAINT "outbox_event_organization_id_fkey"
TO "platform_outbox_event_organization_id_fkey";
ALTER INDEX "outbox_event_published_at_occurred_at_idx"
RENAME TO "platform_outbox_event_legacy_published_at_occurred_at_idx";

ALTER TABLE "platform_outbox_event"
ADD COLUMN "spec_version" TEXT NOT NULL DEFAULT '1.0',
ADD COLUMN "source" TEXT,
ADD COLUMN "event_version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "subject" TEXT,
ADD COLUMN "aggregate_version" INTEGER,
ADD COLUMN "classification" TEXT NOT NULL DEFAULT 'INTERNAL',
ADD COLUMN "correlation_id" UUID,
ADD COLUMN "causation_id" UUID,
ADD COLUMN "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "lease_owner" TEXT,
ADD COLUMN "lease_until" TIMESTAMPTZ(6),
ADD COLUMN "last_error" TEXT,
ADD COLUMN "status" "PlatformEventStatus";

UPDATE "platform_outbox_event"
SET
  "source" = '/omnicommerce/legacy',
  "subject" = "aggregate_type" || '/' || "aggregate_id"::text,
  "aggregate_version" = 1,
  "correlation_id" = "event_id",
  "status" = CASE
    WHEN "published_at" IS NULL THEN 'PENDING'::"PlatformEventStatus"
    ELSE 'PUBLISHED'::"PlatformEventStatus"
  END;

ALTER TABLE "platform_outbox_event"
ALTER COLUMN "source" SET NOT NULL,
ALTER COLUMN "subject" SET NOT NULL,
ALTER COLUMN "aggregate_version" SET NOT NULL,
ALTER COLUMN "correlation_id" SET NOT NULL,
ALTER COLUMN "status" SET NOT NULL,
ALTER COLUMN "status" SET DEFAULT 'PENDING';

ALTER TABLE "platform_outbox_event"
ADD CONSTRAINT "platform_outbox_event_event_version_check"
CHECK ("event_version" > 0),
ADD CONSTRAINT "platform_outbox_event_aggregate_version_check"
CHECK ("aggregate_version" > 0),
ADD CONSTRAINT "platform_outbox_event_attempt_count_check"
CHECK ("attempt_count" >= 0),
ADD CONSTRAINT "platform_outbox_event_lease_check"
CHECK (
  ("lease_owner" IS NULL AND "lease_until" IS NULL)
  OR ("lease_owner" IS NOT NULL AND "lease_until" IS NOT NULL)
),
ADD CONSTRAINT "platform_outbox_event_published_check"
CHECK (
  ("status" = 'PUBLISHED' AND "published_at" IS NOT NULL)
  OR ("status" <> 'PUBLISHED' AND "published_at" IS NULL)
);

CREATE UNIQUE INDEX "platform_outbox_event_organization_id_event_id_key"
ON "platform_outbox_event"("organization_id", "event_id");
CREATE INDEX "platform_outbox_event_status_available_at_occurred_at_idx"
ON "platform_outbox_event"("status", "available_at", "occurred_at");
CREATE INDEX "platform_outbox_event_lease_until_idx"
ON "platform_outbox_event"("lease_until");
CREATE INDEX "platform_outbox_event_claimable_idx"
ON "platform_outbox_event"("available_at", "occurred_at")
WHERE "status" IN ('PENDING', 'RETRY_WAIT');

CREATE TABLE "platform_entity_revision" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" UUID NOT NULL,
  "entity_version" INTEGER NOT NULL,
  "payload_hash" TEXT NOT NULL,
  "change_summary" JSONB,
  "actor_id" UUID,
  "correlation_id" UUID NOT NULL,
  "causation_id" UUID,
  "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "platform_entity_revision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_entity_revision_version_check"
    CHECK ("entity_version" > 0),
  CONSTRAINT "platform_entity_revision_payload_hash_check"
    CHECK ("payload_hash" ~ '^[0-9a-f]{64}$')
);

CREATE TABLE "platform_idempotency_record" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "scope" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "status" "IdempotencyStatus" NOT NULL DEFAULT 'PROCESSING',
  "response_status" INTEGER,
  "response_payload" JSONB,
  "response_ref" TEXT,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "platform_idempotency_record_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_idempotency_record_request_hash_check"
    CHECK ("request_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "platform_idempotency_record_row_version_check"
    CHECK ("row_version" > 0),
  CONSTRAINT "platform_idempotency_record_expiry_check"
    CHECK ("expires_at" > "created_at"),
  CONSTRAINT "platform_idempotency_record_response_check"
    CHECK (
      ("status" = 'PROCESSING' AND "response_status" IS NULL)
      OR (
        "status" = 'COMPLETED'
        AND "response_status" BETWEEN 100 AND 599
        AND "response_payload" IS NOT NULL
      )
    )
);

CREATE TABLE "platform_inbox_message" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "consumer_name" TEXT NOT NULL,
  "event_id" UUID NOT NULL,
  "business_key" TEXT,
  "status" "InboxMessageStatus" NOT NULL DEFAULT 'PROCESSING',
  "payload_hash" TEXT NOT NULL,
  "correlation_id" UUID NOT NULL,
  "processed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "platform_inbox_message_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_inbox_message_payload_hash_check"
    CHECK ("payload_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "platform_inbox_message_processed_check"
    CHECK (
      ("status" = 'PROCESSING' AND "processed_at" IS NULL)
      OR ("status" = 'PROCESSED' AND "processed_at" IS NOT NULL)
    )
);

CREATE TABLE "platform_background_job" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "job_type" TEXT NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "status" "BackgroundJobStatus" NOT NULL DEFAULT 'PENDING',
  "priority" INTEGER NOT NULL DEFAULT 100,
  "payload" JSONB NOT NULL,
  "payload_ref" TEXT,
  "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lease_owner" TEXT,
  "lease_until" TIMESTAMPTZ(6),
  "heartbeat_at" TIMESTAMPTZ(6),
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 5,
  "last_error_class" TEXT,
  "last_error_code" TEXT,
  "last_error_message" TEXT,
  "correlation_id" UUID NOT NULL,
  "causation_id" UUID,
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "completed_at" TIMESTAMPTZ(6),
  CONSTRAINT "platform_background_job_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_background_job_attempts_check"
    CHECK ("attempt_count" >= 0 AND "max_attempts" > 0),
  CONSTRAINT "platform_background_job_priority_check"
    CHECK ("priority" BETWEEN 0 AND 1000),
  CONSTRAINT "platform_background_job_row_version_check"
    CHECK ("row_version" > 0),
  CONSTRAINT "platform_background_job_lease_check"
    CHECK (
      ("lease_owner" IS NULL AND "lease_until" IS NULL)
      OR ("lease_owner" IS NOT NULL AND "lease_until" IS NOT NULL)
    ),
  CONSTRAINT "platform_background_job_completed_check"
    CHECK (
      ("status" IN ('SUCCEEDED', 'DEAD_LETTER', 'CANCELLED') AND "completed_at" IS NOT NULL)
      OR ("status" NOT IN ('SUCCEEDED', 'DEAD_LETTER', 'CANCELLED') AND "completed_at" IS NULL)
    )
);

CREATE TABLE "platform_job_attempt" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "job_id" UUID NOT NULL,
  "attempt_no" INTEGER NOT NULL,
  "worker_id" TEXT NOT NULL,
  "outcome" "JobAttemptOutcome" NOT NULL DEFAULT 'RUNNING',
  "error_class" TEXT,
  "error_code" TEXT,
  "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "heartbeat_at" TIMESTAMPTZ(6),
  "finished_at" TIMESTAMPTZ(6),
  CONSTRAINT "platform_job_attempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_job_attempt_attempt_no_check"
    CHECK ("attempt_no" > 0),
  CONSTRAINT "platform_job_attempt_finished_check"
    CHECK (
      ("outcome" = 'RUNNING' AND "finished_at" IS NULL)
      OR ("outcome" <> 'RUNNING' AND "finished_at" IS NOT NULL)
    )
);

CREATE UNIQUE INDEX "platform_entity_revision_org_type_entity_version_key"
ON "platform_entity_revision"(
  "organization_id",
  "entity_type",
  "entity_id",
  "entity_version"
);
CREATE UNIQUE INDEX "platform_entity_revision_organization_id_id_key"
ON "platform_entity_revision"("organization_id", "id");
CREATE INDEX "platform_entity_revision_org_occurred_at_idx"
ON "platform_entity_revision"("organization_id", "occurred_at" DESC);

CREATE UNIQUE INDEX "platform_idempotency_record_org_scope_key_key"
ON "platform_idempotency_record"("organization_id", "scope", "key");
CREATE UNIQUE INDEX "platform_idempotency_record_organization_id_id_key"
ON "platform_idempotency_record"("organization_id", "id");
CREATE INDEX "platform_idempotency_record_expires_at_idx"
ON "platform_idempotency_record"("expires_at");

CREATE UNIQUE INDEX "platform_inbox_message_org_consumer_event_key"
ON "platform_inbox_message"("organization_id", "consumer_name", "event_id");
CREATE UNIQUE INDEX "platform_inbox_message_organization_id_id_key"
ON "platform_inbox_message"("organization_id", "id");
CREATE INDEX "platform_inbox_message_org_business_key_idx"
ON "platform_inbox_message"("organization_id", "business_key");

CREATE UNIQUE INDEX "platform_background_job_org_idempotency_key"
ON "platform_background_job"("organization_id", "idempotency_key");
CREATE UNIQUE INDEX "platform_background_job_organization_id_id_key"
ON "platform_background_job"("organization_id", "id");
CREATE INDEX "platform_background_job_status_available_priority_idx"
ON "platform_background_job"("status", "available_at", "priority");
CREATE INDEX "platform_background_job_lease_until_idx"
ON "platform_background_job"("lease_until");
CREATE INDEX "platform_background_job_claimable_idx"
ON "platform_background_job"("priority", "available_at", "created_at")
WHERE "status" IN ('PENDING', 'RETRY_WAIT', 'LEASED', 'RUNNING');

CREATE UNIQUE INDEX "platform_job_attempt_org_job_attempt_key"
ON "platform_job_attempt"("organization_id", "job_id", "attempt_no");
CREATE UNIQUE INDEX "platform_job_attempt_organization_id_id_key"
ON "platform_job_attempt"("organization_id", "id");
CREATE INDEX "platform_job_attempt_org_started_at_idx"
ON "platform_job_attempt"("organization_id", "started_at" DESC);

ALTER TABLE "platform_entity_revision"
ADD CONSTRAINT "platform_entity_revision_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "platform_idempotency_record"
ADD CONSTRAINT "platform_idempotency_record_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "platform_inbox_message"
ADD CONSTRAINT "platform_inbox_message_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "platform_background_job"
ADD CONSTRAINT "platform_background_job_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "platform_job_attempt"
ADD CONSTRAINT "platform_job_attempt_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "platform_job_attempt_organization_id_job_id_fkey"
FOREIGN KEY ("organization_id", "job_id")
REFERENCES "platform_background_job"("organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

-- The application assumes this NOLOGIN policy role inside every tenant
-- transaction. Runtime LOGIN roles are provisioned outside migrations and are
-- members of this role. The migration owner is granted membership for tests.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'omnicommerce_app') THEN
    CREATE ROLE omnicommerce_app
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;

GRANT omnicommerce_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO omnicommerce_app;

CREATE FUNCTION platform_current_tenant_id()
RETURNS UUID
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
  SELECT NULLIF(current_setting('app.current_organization_id', true), '')::UUID
$$;

REVOKE ALL ON FUNCTION platform_current_tenant_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_current_tenant_id() TO omnicommerce_app;

-- Refresh/logout have only an opaque session id before tenant context exists.
-- This function discloses only the tenant id for that unguessable session id.
CREATE FUNCTION platform_resolve_auth_session_tenant(p_session_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT s.organization_id
  FROM public.auth_session AS s
  WHERE s.id = p_session_id
$$;

REVOKE ALL ON FUNCTION platform_resolve_auth_session_tenant(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_resolve_auth_session_tenant(UUID)
TO omnicommerce_app;

-- Narrow cross-tenant claim functions allow a worker to discover durable work
-- without granting the application role tenant-independent table access.
CREATE FUNCTION platform_claim_background_jobs(
  p_worker_id TEXT,
  p_batch_size INTEGER,
  p_lease_seconds INTEGER
)
RETURNS TABLE(job_id UUID, organization_id UUID, attempt_no INTEGER)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH candidates AS (
    SELECT j.id
    FROM public.platform_background_job AS j
    WHERE (
      (j.status IN ('PENDING', 'RETRY_WAIT') AND j.available_at <= clock_timestamp())
      OR (
        j.status IN ('LEASED', 'RUNNING')
        AND j.lease_until <= clock_timestamp()
      )
    )
    AND j.attempt_count < j.max_attempts
    ORDER BY j.priority ASC, j.available_at ASC, j.created_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT LEAST(GREATEST(p_batch_size, 1), 100)
  ),
  claimed AS (
    UPDATE public.platform_background_job AS j
    SET
      status = 'LEASED',
      lease_owner = p_worker_id,
      lease_until = clock_timestamp()
        + make_interval(secs => LEAST(GREATEST(p_lease_seconds, 5), 300)),
      heartbeat_at = clock_timestamp(),
      attempt_count = j.attempt_count + 1,
      row_version = j.row_version + 1,
      updated_at = clock_timestamp()
    FROM candidates AS c
    WHERE j.id = c.id
    RETURNING j.id, j.organization_id, j.attempt_count
  ),
  attempts AS (
    INSERT INTO public.platform_job_attempt (
      id,
      organization_id,
      job_id,
      attempt_no,
      worker_id,
      outcome,
      started_at,
      heartbeat_at
    )
    SELECT
      gen_random_uuid(),
      c.organization_id,
      c.id,
      c.attempt_count,
      p_worker_id,
      'RUNNING',
      clock_timestamp(),
      clock_timestamp()
    FROM claimed AS c
  )
  SELECT c.id, c.organization_id, c.attempt_count
  FROM claimed AS c
$$;

REVOKE ALL ON FUNCTION platform_claim_background_jobs(TEXT, INTEGER, INTEGER)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
platform_claim_background_jobs(TEXT, INTEGER, INTEGER)
TO omnicommerce_app;

CREATE FUNCTION platform_claim_outbox_events(
  p_worker_id TEXT,
  p_batch_size INTEGER,
  p_lease_seconds INTEGER
)
RETURNS TABLE(event_id UUID, organization_id UUID)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH candidates AS (
    SELECT e.event_id
    FROM public.platform_outbox_event AS e
    WHERE (
      (e.status IN ('PENDING', 'RETRY_WAIT') AND e.available_at <= clock_timestamp())
      OR (e.status = 'LEASED' AND e.lease_until <= clock_timestamp())
    )
    ORDER BY e.available_at ASC, e.occurred_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT LEAST(GREATEST(p_batch_size, 1), 100)
  )
  UPDATE public.platform_outbox_event AS e
  SET
    status = 'LEASED',
    lease_owner = p_worker_id,
    lease_until = clock_timestamp()
      + make_interval(secs => LEAST(GREATEST(p_lease_seconds, 5), 300)),
    attempt_count = e.attempt_count + 1
  FROM candidates AS c
  WHERE e.event_id = c.event_id
  RETURNING e.event_id, e.organization_id
$$;

REVOKE ALL ON FUNCTION platform_claim_outbox_events(TEXT, INTEGER, INTEGER)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
platform_claim_outbox_events(TEXT, INTEGER, INTEGER)
TO omnicommerce_app;

-- Explicit application privileges. Global identity/reference tables are read
-- only except for user login metadata; tenant tables are constrained by RLS.
GRANT SELECT, UPDATE ON "user_account" TO omnicommerce_app;
GRANT SELECT ON "external_identity", "permission" TO omnicommerce_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "organization",
  "organization_member",
  "role",
  "role_permission",
  "member_role",
  "auth_session",
  "audit_event",
  "platform_outbox_event",
  "platform_entity_revision",
  "platform_idempotency_record",
  "platform_inbox_message",
  "platform_background_job",
  "platform_job_attempt"
TO omnicommerce_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO omnicommerce_app;

-- Tenant policies: no GUC means platform_current_tenant_id() is NULL, so every
-- tenant table denies reads and writes by default.
ALTER TABLE "organization" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organization" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_organization" ON "organization"
USING ("id" = platform_current_tenant_id())
WITH CHECK ("id" = platform_current_tenant_id());

ALTER TABLE "organization_member" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organization_member" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_organization_member" ON "organization_member"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "role" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_role" ON "role"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "role_permission" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role_permission" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_role_permission" ON "role_permission"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "member_role" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "member_role" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_member_role" ON "member_role"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "auth_session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auth_session" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_auth_session" ON "auth_session"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "audit_event" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_event" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_audit_event" ON "audit_event"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "platform_outbox_event" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_outbox_event" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_platform_outbox_event"
ON "platform_outbox_event"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "platform_entity_revision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_entity_revision" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_platform_entity_revision"
ON "platform_entity_revision"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "platform_idempotency_record" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_idempotency_record" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_platform_idempotency_record"
ON "platform_idempotency_record"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "platform_inbox_message" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_inbox_message" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_platform_inbox_message"
ON "platform_inbox_message"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "platform_background_job" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_background_job" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_platform_background_job"
ON "platform_background_job"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "platform_job_attempt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_job_attempt" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_platform_job_attempt"
ON "platform_job_attempt"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());
