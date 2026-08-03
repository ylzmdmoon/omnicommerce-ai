-- CW-004E-E: governed Commerce Intent and Adapter Request boundary only.
-- This migration deliberately contains no commerce execution objects or external calls.

CREATE TYPE "CommerceIntentType" AS ENUM ('PRODUCT_DISCOVERY', 'SERVICE_OFFER', 'CUSTOMER_ENGAGEMENT', 'INTERNAL_PROCESS', 'OTHER');
CREATE TYPE "CommerceIntentStatus" AS ENUM ('PROPOSED', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'ARCHIVED');
CREATE TYPE "CommerceAdapterType" AS ENUM ('ERP', 'CRM', 'ECOMMERCE', 'MES', 'OTHER');
CREATE TYPE "CommerceAdapterRequestStatus" AS ENUM ('DRAFT', 'READY', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'COMPLETED');

CREATE TABLE "commerce_intent" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "source_learning_id" UUID NOT NULL,
  "source_experiment_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "intent_type" "CommerceIntentType" NOT NULL,
  "status" "CommerceIntentStatus" NOT NULL DEFAULT 'PROPOSED',
  "owner_member_id" UUID NOT NULL,
  "approved_by_member_id" UUID,
  "approval_reason" TEXT,
  "snapshot_hash" TEXT NOT NULL,
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_intent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_intent_title_check" CHECK (length("title") BETWEEN 1 AND 200 AND "title" = normalize(btrim("title"), NFKC)),
  CONSTRAINT "commerce_intent_description_check" CHECK (length("description") BETWEEN 1 AND 5000 AND "description" = normalize(btrim("description"), NFKC)),
  CONSTRAINT "commerce_intent_reason_check" CHECK ("approval_reason" IS NULL OR (length("approval_reason") BETWEEN 1 AND 2000 AND "approval_reason" = normalize(btrim("approval_reason"), NFKC))),
  CONSTRAINT "commerce_intent_snapshot_hash_check" CHECK ("snapshot_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_intent_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "commerce_intent_review_check" CHECK (
    ("status" IN ('PROPOSED', 'PENDING_REVIEW') AND "approved_by_member_id" IS NULL AND "approval_reason" IS NULL)
    OR ("status" IN ('APPROVED', 'REJECTED', 'ARCHIVED') AND "approved_by_member_id" IS NOT NULL AND "approval_reason" IS NOT NULL)
  )
);

CREATE TABLE "commerce_adapter_request" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "commerce_intent_id" UUID NOT NULL,
  "adapter_type" "CommerceAdapterType" NOT NULL,
  "operation_type" TEXT NOT NULL,
  "request_schema" JSONB NOT NULL,
  "status" "CommerceAdapterRequestStatus" NOT NULL DEFAULT 'DRAFT',
  "requested_by_member_id" UUID NOT NULL,
  "reviewed_by_member_id" UUID,
  "review_reason" TEXT,
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_adapter_request_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_adapter_operation_type_check" CHECK ("operation_type" ~ '^[a-z][a-z0-9._-]{0,99}$'),
  CONSTRAINT "commerce_adapter_request_schema_check" CHECK (jsonb_typeof("request_schema") = 'object'),
  CONSTRAINT "commerce_adapter_review_reason_check" CHECK ("review_reason" IS NULL OR (length("review_reason") BETWEEN 1 AND 2000 AND "review_reason" = normalize(btrim("review_reason"), NFKC))),
  CONSTRAINT "commerce_adapter_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "commerce_adapter_review_check" CHECK (
    ("status" IN ('DRAFT', 'READY', 'SUBMITTED') AND "reviewed_by_member_id" IS NULL AND "review_reason" IS NULL)
    OR ("status" IN ('ACCEPTED', 'REJECTED', 'COMPLETED') AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "commerce_intent_org_id_key" ON "commerce_intent"("organization_id", "id");
CREATE INDEX "commerce_intent_org_status_created_id_idx" ON "commerce_intent"("organization_id", "status", "created_at", "id");
CREATE INDEX "commerce_intent_org_learning_idx" ON "commerce_intent"("organization_id", "source_learning_id");
CREATE UNIQUE INDEX "commerce_adapter_request_org_id_key" ON "commerce_adapter_request"("organization_id", "id");
CREATE INDEX "commerce_adapter_request_org_intent_status_idx" ON "commerce_adapter_request"("organization_id", "commerce_intent_id", "status", "created_at", "id");

ALTER TABLE "commerce_intent"
  ADD CONSTRAINT "commerce_intent_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_intent_org_learning_fkey" FOREIGN KEY ("organization_id", "source_learning_id") REFERENCES "experiment_learning"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_intent_org_experiment_fkey" FOREIGN KEY ("organization_id", "source_experiment_id") REFERENCES "experiment_experiment"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_intent_org_owner_fkey" FOREIGN KEY ("organization_id", "owner_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_intent_org_reviewer_fkey" FOREIGN KEY ("organization_id", "approved_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "commerce_adapter_request"
  ADD CONSTRAINT "commerce_adapter_request_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_adapter_request_org_intent_fkey" FOREIGN KEY ("organization_id", "commerce_intent_id") REFERENCES "commerce_intent"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_adapter_request_org_requester_fkey" FOREIGN KEY ("organization_id", "requested_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_adapter_request_org_reviewer_fkey" FOREIGN KEY ("organization_id", "reviewed_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION cw004ee_validate_intent_source() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE learning_status "ExperimentLearningStatus"; learning_experiment UUID;
BEGIN
  IF NEW."status" <> 'PROPOSED'
     OR NEW."row_version" <> 1
     OR NEW."approved_by_member_id" IS NOT NULL
     OR NEW."approval_reason" IS NOT NULL THEN
    RAISE EXCEPTION 'CW004EE_INTENT_INITIAL_STATE_INVALID'
      USING ERRCODE = '55000', CONSTRAINT = 'commerce_intent_initial_state';
  END IF;
  SELECT learning."status", learning."experiment_id" INTO learning_status, learning_experiment
  FROM "experiment_learning" learning
  WHERE learning."organization_id" = NEW."organization_id" AND learning."id" = NEW."source_learning_id"
  FOR SHARE;
  IF NOT FOUND OR learning_experiment IS DISTINCT FROM NEW."source_experiment_id" THEN
    RAISE EXCEPTION 'CW004EE_INTENT_SOURCE_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_intent_source_reference';
  END IF;
  IF learning_status <> 'ACCEPTED' THEN
    RAISE EXCEPTION 'CW004EE_LEARNING_NOT_ACCEPTED' USING ERRCODE = '55000', CONSTRAINT = 'commerce_intent_learning_accepted';
  END IF;
  PERFORM 1 FROM "experiment_experiment" experiment
  WHERE experiment."organization_id" = NEW."organization_id" AND experiment."id" = NEW."source_experiment_id"
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CW004EE_INTENT_SOURCE_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_intent_experiment_reference'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_intent_source_guard" BEFORE INSERT ON "commerce_intent" FOR EACH ROW EXECUTE FUNCTION cw004ee_validate_intent_source();

CREATE FUNCTION cw004ee_enforce_intent_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'CW004EE_INTENT_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'commerce_intent_delete_forbidden'; END IF;
  IF (OLD."id", OLD."organization_id", OLD."source_learning_id", OLD."source_experiment_id", OLD."title", OLD."description", OLD."intent_type", OLD."owner_member_id", OLD."snapshot_hash", OLD."created_at") IS DISTINCT FROM
     (NEW."id", NEW."organization_id", NEW."source_learning_id", NEW."source_experiment_id", NEW."title", NEW."description", NEW."intent_type", NEW."owner_member_id", NEW."snapshot_hash", NEW."created_at") THEN
    RAISE EXCEPTION 'CW004EE_INTENT_CONTENT_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'commerce_intent_content_immutable';
  END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN RAISE EXCEPTION 'CW004EE_INTENT_VERSION_CONFLICT' USING ERRCODE = '40001', CONSTRAINT = 'commerce_intent_row_version_transition'; END IF;
  IF OLD."status" = 'PROPOSED' AND NEW."status" = 'PENDING_REVIEW' THEN
    IF NEW."approved_by_member_id" IS NOT NULL OR NEW."approval_reason" IS NOT NULL THEN RAISE EXCEPTION 'CW004EE_INTENT_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_intent_state_transition'; END IF;
  ELSIF OLD."status" = 'PENDING_REVIEW' AND NEW."status" IN ('APPROVED', 'REJECTED') THEN
    IF NEW."approved_by_member_id" IS NULL OR NEW."approval_reason" IS NULL THEN RAISE EXCEPTION 'CW004EE_INTENT_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_intent_state_transition'; END IF;
  ELSIF OLD."status" = 'APPROVED' AND NEW."status" = 'ARCHIVED' THEN
    IF (NEW."approved_by_member_id", NEW."approval_reason") IS DISTINCT FROM (OLD."approved_by_member_id", OLD."approval_reason") THEN RAISE EXCEPTION 'CW004EE_INTENT_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_intent_state_transition'; END IF;
  ELSE RAISE EXCEPTION 'CW004EE_INTENT_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_intent_state_transition';
  END IF;
  IF OLD."approval_reason" IS NOT NULL AND NEW."approval_reason" IS DISTINCT FROM OLD."approval_reason" THEN RAISE EXCEPTION 'CW004EE_INTENT_REASON_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'commerce_intent_reason_immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_intent_history_guard" BEFORE UPDATE OR DELETE ON "commerce_intent" FOR EACH ROW EXECUTE FUNCTION cw004ee_enforce_intent_history();

CREATE FUNCTION cw004ee_validate_adapter_parent() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE intent_status "CommerceIntentStatus";
BEGIN
  IF NEW."status" <> 'DRAFT'
     OR NEW."row_version" <> 1
     OR NEW."reviewed_by_member_id" IS NOT NULL
     OR NEW."review_reason" IS NOT NULL THEN
    RAISE EXCEPTION 'CW004EE_ADAPTER_INITIAL_STATE_INVALID'
      USING ERRCODE = '55000', CONSTRAINT = 'commerce_adapter_request_initial_state';
  END IF;
  SELECT intent."status" INTO intent_status FROM "commerce_intent" intent
  WHERE intent."organization_id" = NEW."organization_id" AND intent."id" = NEW."commerce_intent_id"
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CW004EE_ADAPTER_INTENT_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_adapter_intent_reference'; END IF;
  IF intent_status <> 'APPROVED' THEN RAISE EXCEPTION 'CW004EE_INTENT_NOT_APPROVED' USING ERRCODE = '55000', CONSTRAINT = 'commerce_adapter_intent_approved'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_adapter_request_parent_guard" BEFORE INSERT ON "commerce_adapter_request" FOR EACH ROW EXECUTE FUNCTION cw004ee_validate_adapter_parent();

CREATE FUNCTION cw004ee_enforce_adapter_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'CW004EE_ADAPTER_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'commerce_adapter_delete_forbidden'; END IF;
  IF (OLD."id", OLD."organization_id", OLD."commerce_intent_id", OLD."adapter_type", OLD."operation_type", OLD."request_schema", OLD."requested_by_member_id", OLD."created_at") IS DISTINCT FROM
     (NEW."id", NEW."organization_id", NEW."commerce_intent_id", NEW."adapter_type", NEW."operation_type", NEW."request_schema", NEW."requested_by_member_id", NEW."created_at") THEN
    RAISE EXCEPTION 'CW004EE_ADAPTER_CONTENT_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'commerce_adapter_content_immutable';
  END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN RAISE EXCEPTION 'CW004EE_ADAPTER_VERSION_CONFLICT' USING ERRCODE = '40001', CONSTRAINT = 'commerce_adapter_row_version_transition'; END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'READY' THEN
    IF NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL THEN RAISE EXCEPTION 'CW004EE_ADAPTER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_adapter_state_transition'; END IF;
  ELSIF OLD."status" = 'READY' AND NEW."status" = 'SUBMITTED' THEN
    IF NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL THEN RAISE EXCEPTION 'CW004EE_ADAPTER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_adapter_state_transition'; END IF;
  ELSIF OLD."status" = 'SUBMITTED' AND NEW."status" IN ('ACCEPTED', 'REJECTED') THEN
    IF NEW."reviewed_by_member_id" IS NULL OR NEW."review_reason" IS NULL THEN RAISE EXCEPTION 'CW004EE_ADAPTER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_adapter_state_transition'; END IF;
  ELSIF OLD."status" = 'ACCEPTED' AND NEW."status" = 'COMPLETED' THEN
    IF (NEW."reviewed_by_member_id", NEW."review_reason") IS DISTINCT FROM (OLD."reviewed_by_member_id", OLD."review_reason") THEN RAISE EXCEPTION 'CW004EE_ADAPTER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_adapter_state_transition'; END IF;
  ELSE RAISE EXCEPTION 'CW004EE_ADAPTER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_adapter_state_transition';
  END IF;
  IF OLD."review_reason" IS NOT NULL AND NEW."review_reason" IS DISTINCT FROM OLD."review_reason" THEN RAISE EXCEPTION 'CW004EE_ADAPTER_REVIEW_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'commerce_adapter_review_immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_adapter_request_history_guard" BEFORE UPDATE OR DELETE ON "commerce_adapter_request" FOR EACH ROW EXECUTE FUNCTION cw004ee_enforce_adapter_history();

DO $$ DECLARE tenant_table TEXT; BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['commerce_intent', 'commerce_adapter_request'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO omnicommerce_app USING (organization_id = platform_current_tenant_id()) WITH CHECK (organization_id = platform_current_tenant_id())', 'tenant_isolation_' || tenant_table, tenant_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO omnicommerce_app', tenant_table);
  END LOOP;
END $$;

INSERT INTO "permission" ("key", "description") VALUES
  ('commerce-intent:view', 'Read governed Commerce Intent records.'),
  ('commerce-intent:manage', 'Create, submit and archive governed Commerce Intents.'),
  ('commerce-intent:review', 'Approve or reject governed Commerce Intents.'),
  ('commerce-adapter:view', 'Read governed Commerce Adapter Request records.'),
  ('commerce-adapter:manage', 'Create, prepare, submit and complete Commerce Adapter Requests without executing an adapter.'),
  ('commerce-adapter:review', 'Accept or reject governed Commerce Adapter Requests.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-intent:view'), ('commerce-adapter:view')) inherited(permission_key)
WHERE legacy."permission_key" IN ('governance:view', 'experiment:view')
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-intent:view'), ('commerce-intent:manage'), ('commerce-adapter:view'), ('commerce-adapter:manage')) inherited(permission_key)
WHERE legacy."permission_key" = 'experiment:manage'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-intent:view'), ('commerce-intent:review'), ('commerce-adapter:view'), ('commerce-adapter:review')) inherited(permission_key)
WHERE legacy."permission_key" = 'experiment:review'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-intent:view'), ('commerce-intent:manage'), ('commerce-intent:review'), ('commerce-adapter:view'), ('commerce-adapter:manage'), ('commerce-adapter:review')) inherited(permission_key)
WHERE legacy."permission_key" = 'governance:manage'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;
