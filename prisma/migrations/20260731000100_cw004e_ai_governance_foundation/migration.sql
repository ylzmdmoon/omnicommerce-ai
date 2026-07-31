-- CW-004E-A.1: AI Governance persistence foundation only.
-- Earlier migrations remain immutable; no model execution or external provider is introduced.

CREATE TYPE "AITaskStatus" AS ENUM ('DRAFT', 'ACTIVE', 'SUSPENDED', 'RETIRED');
CREATE TYPE "AIRiskLevel" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');
CREATE TYPE "AIPromptStatus" AS ENUM ('DRAFT', 'APPROVED', 'SUPERSEDED', 'RETIRED');
CREATE TYPE "AIModelStatus" AS ENUM ('ACTIVE', 'RETIRED');
CREATE TYPE "AIRunStatus" AS ENUM ('REQUESTED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');
CREATE TYPE "AIOutputCandidateStatus" AS ENUM ('GENERATED', 'REVIEW_REQUIRED', 'ACCEPTED', 'REJECTED', 'ARCHIVED');

CREATE TABLE "ai_task_definition" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "input_schema" JSONB NOT NULL,
  "output_schema" JSONB NOT NULL,
  "risk_level" "AIRiskLevel" NOT NULL,
  "allowed_purposes" JSONB NOT NULL,
  "status" "AITaskStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "ai_task_definition_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_task_definition_key_check"
    CHECK ("key" ~ '^[a-z][a-z0-9._-]{1,63}$'),
  CONSTRAINT "ai_task_definition_name_check"
    CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "ai_task_definition_row_version_check"
    CHECK ("row_version" > 0)
);

CREATE TABLE "ai_prompt_version" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "task_definition_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "template_content" TEXT NOT NULL,
  "template_hash" TEXT NOT NULL,
  "variable_schema" JSONB NOT NULL,
  "status" "AIPromptStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "ai_prompt_version_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_prompt_version_number_check" CHECK ("version" > 0),
  CONSTRAINT "ai_prompt_version_content_check"
    CHECK (length(btrim("template_content")) BETWEEN 1 AND 100000),
  CONSTRAINT "ai_prompt_version_hash_check"
    CHECK ("template_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "ai_prompt_version_row_version_check"
    CHECK ("row_version" > 0)
);

CREATE TABLE "ai_model_registry" (
  "id" UUID NOT NULL,
  "provider_key" TEXT NOT NULL,
  "model_key" TEXT NOT NULL,
  "model_version" TEXT NOT NULL,
  "display_name" TEXT NOT NULL,
  "capabilities" JSONB NOT NULL,
  "status" "AIModelStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "ai_model_registry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_model_registry_provider_key_check"
    CHECK ("provider_key" ~ '^[a-z][a-z0-9._-]{1,63}$'),
  CONSTRAINT "ai_model_registry_model_key_check"
    CHECK ("model_key" ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$'),
  CONSTRAINT "ai_model_registry_version_check"
    CHECK (length(btrim("model_version")) BETWEEN 1 AND 64),
  CONSTRAINT "ai_model_registry_name_check"
    CHECK (length(btrim("display_name")) BETWEEN 1 AND 200)
);

CREATE TABLE "ai_context_snapshot" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "source_type" TEXT NOT NULL,
  "source_id" UUID NOT NULL,
  "snapshot_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_context_snapshot_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_context_snapshot_source_type_check"
    CHECK ("source_type" ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  CONSTRAINT "ai_context_snapshot_hash_check"
    CHECK ("snapshot_hash" ~ '^[0-9a-f]{64}$')
);

CREATE TABLE "ai_run" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "task_definition_id" UUID NOT NULL,
  "prompt_version_id" UUID NOT NULL,
  "model_registry_id" UUID NOT NULL,
  "context_snapshot_id" UUID NOT NULL,
  "correlation_id" UUID NOT NULL,
  "status" "AIRunStatus" NOT NULL DEFAULT 'REQUESTED',
  "failure_code" TEXT,
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "started_at" TIMESTAMPTZ(6),
  "completed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "ai_run_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_run_failure_code_check"
    CHECK ("failure_code" IS NULL OR "failure_code" ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  CONSTRAINT "ai_run_row_version_check" CHECK ("row_version" > 0)
);

CREATE TABLE "ai_output_candidate" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "candidate_type" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "payload_hash" TEXT NOT NULL,
  "status" "AIOutputCandidateStatus" NOT NULL DEFAULT 'GENERATED',
  "reviewed_by" UUID,
  "reviewed_at" TIMESTAMPTZ(6),
  "archived_at" TIMESTAMPTZ(6),
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "ai_output_candidate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_output_candidate_type_check"
    CHECK ("candidate_type" ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  CONSTRAINT "ai_output_candidate_hash_check"
    CHECK ("payload_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "ai_output_candidate_row_version_check"
    CHECK ("row_version" > 0)
);

CREATE TABLE "ai_usage_record" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "executor_type" TEXT NOT NULL,
  "input_units" INTEGER NOT NULL DEFAULT 0,
  "output_units" INTEGER NOT NULL DEFAULT 0,
  "latency_ms" INTEGER NOT NULL,
  "estimated_cost" DECIMAL(20,6) NOT NULL DEFAULT 0,
  "currency" CHAR(3) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_usage_record_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_usage_record_executor_type_check"
    CHECK ("executor_type" ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  CONSTRAINT "ai_usage_record_units_check"
    CHECK ("input_units" >= 0 AND "output_units" >= 0),
  CONSTRAINT "ai_usage_record_latency_check" CHECK ("latency_ms" >= 0),
  CONSTRAINT "ai_usage_record_cost_check" CHECK ("estimated_cost" >= 0),
  CONSTRAINT "ai_usage_record_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$')
);

CREATE UNIQUE INDEX "ai_task_definition_org_id_key"
  ON "ai_task_definition"("organization_id", "id");
CREATE UNIQUE INDEX "ai_task_definition_org_key_key"
  ON "ai_task_definition"("organization_id", "key");
CREATE INDEX "ai_task_definition_org_status_idx"
  ON "ai_task_definition"("organization_id", "status");

CREATE UNIQUE INDEX "ai_prompt_version_org_id_key"
  ON "ai_prompt_version"("organization_id", "id");
CREATE UNIQUE INDEX "ai_prompt_version_org_task_id_key"
  ON "ai_prompt_version"("organization_id", "task_definition_id", "id");
CREATE UNIQUE INDEX "ai_prompt_version_org_task_version_key"
  ON "ai_prompt_version"("organization_id", "task_definition_id", "version");
CREATE INDEX "ai_prompt_version_org_task_status_idx"
  ON "ai_prompt_version"("organization_id", "task_definition_id", "status");

CREATE UNIQUE INDEX "ai_model_registry_provider_model_version_key"
  ON "ai_model_registry"("provider_key", "model_key", "model_version");
CREATE INDEX "ai_model_registry_status_idx" ON "ai_model_registry"("status");

CREATE UNIQUE INDEX "ai_context_snapshot_org_id_key"
  ON "ai_context_snapshot"("organization_id", "id");
CREATE UNIQUE INDEX "ai_context_snapshot_org_source_hash_key"
  ON "ai_context_snapshot"("organization_id", "source_type", "source_id", "snapshot_hash");

CREATE UNIQUE INDEX "ai_run_org_id_key" ON "ai_run"("organization_id", "id");
CREATE INDEX "ai_run_org_status_created_idx"
  ON "ai_run"("organization_id", "status", "created_at");
CREATE INDEX "ai_run_model_registry_id_idx" ON "ai_run"("model_registry_id");

CREATE UNIQUE INDEX "ai_output_candidate_org_id_key"
  ON "ai_output_candidate"("organization_id", "id");
CREATE INDEX "ai_output_candidate_org_run_status_idx"
  ON "ai_output_candidate"("organization_id", "run_id", "status");

CREATE UNIQUE INDEX "ai_usage_record_org_id_key"
  ON "ai_usage_record"("organization_id", "id");
CREATE INDEX "ai_usage_record_org_run_created_idx"
  ON "ai_usage_record"("organization_id", "run_id", "created_at");

ALTER TABLE "ai_task_definition"
  ADD CONSTRAINT "ai_task_definition_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ai_prompt_version"
  ADD CONSTRAINT "ai_prompt_version_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ai_prompt_version_org_task_fkey"
  FOREIGN KEY ("organization_id", "task_definition_id")
  REFERENCES "ai_task_definition"("organization_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ai_context_snapshot"
  ADD CONSTRAINT "ai_context_snapshot_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ai_run"
  ADD CONSTRAINT "ai_run_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ai_run_org_task_fkey"
  FOREIGN KEY ("organization_id", "task_definition_id")
  REFERENCES "ai_task_definition"("organization_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ai_run_org_task_prompt_fkey"
  FOREIGN KEY ("organization_id", "task_definition_id", "prompt_version_id")
  REFERENCES "ai_prompt_version"("organization_id", "task_definition_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ai_run_model_registry_id_fkey"
  FOREIGN KEY ("model_registry_id") REFERENCES "ai_model_registry"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ai_run_org_context_fkey"
  FOREIGN KEY ("organization_id", "context_snapshot_id")
  REFERENCES "ai_context_snapshot"("organization_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ai_output_candidate"
  ADD CONSTRAINT "ai_output_candidate_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ai_output_candidate_org_run_fkey"
  FOREIGN KEY ("organization_id", "run_id")
  REFERENCES "ai_run"("organization_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ai_usage_record"
  ADD CONSTRAINT "ai_usage_record_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ai_usage_record_org_run_fkey"
  FOREIGN KEY ("organization_id", "run_id")
  REFERENCES "ai_run"("organization_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Prompt identity and content are immutable even for the database owner.
CREATE FUNCTION cw004e_enforce_prompt_version_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    OLD."organization_id",
    OLD."task_definition_id",
    OLD."version",
    OLD."template_content",
    OLD."template_hash",
    OLD."variable_schema"
  ) IS DISTINCT FROM (
    NEW."organization_id",
    NEW."task_definition_id",
    NEW."version",
    NEW."template_content",
    NEW."template_hash",
    NEW."variable_schema"
  ) THEN
    RAISE EXCEPTION 'CW004E_PROMPT_VERSION_IMMUTABLE'
      USING ERRCODE = '55000', CONSTRAINT = 'ai_prompt_version_immutable';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "ai_prompt_version_immutable"
BEFORE UPDATE ON "ai_prompt_version"
FOR EACH ROW EXECUTE FUNCTION cw004e_enforce_prompt_version_immutability();

CREATE FUNCTION cw004e_enforce_ai_run_state()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW."status" <> 'REQUESTED' THEN
    RAISE EXCEPTION 'CW004E_AI_RUN_STATE_CONFLICT'
      USING ERRCODE = '55000', CONSTRAINT = 'ai_run_state_transition';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."status" IS DISTINCT FROM NEW."status" AND NOT (
    (OLD."status" = 'REQUESTED' AND NEW."status" IN ('RUNNING', 'CANCELLED'))
    OR (OLD."status" = 'RUNNING' AND NEW."status" IN ('COMPLETED', 'FAILED'))
  ) THEN
    RAISE EXCEPTION 'CW004E_AI_RUN_STATE_CONFLICT'
      USING ERRCODE = '55000', CONSTRAINT = 'ai_run_state_transition';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "ai_run_state_guard"
BEFORE INSERT OR UPDATE ON "ai_run"
FOR EACH ROW EXECUTE FUNCTION cw004e_enforce_ai_run_state();

CREATE FUNCTION cw004e_enforce_ai_candidate_state()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW."status" <> 'GENERATED' THEN
    RAISE EXCEPTION 'CW004E_AI_CANDIDATE_STATE_CONFLICT'
      USING ERRCODE = '55000', CONSTRAINT = 'ai_output_candidate_state_transition';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."status" IS DISTINCT FROM NEW."status" AND NOT (
    (OLD."status" = 'GENERATED' AND NEW."status" = 'REVIEW_REQUIRED')
    OR (OLD."status" = 'REVIEW_REQUIRED' AND NEW."status" IN ('ACCEPTED', 'REJECTED'))
    OR (OLD."status" = 'ACCEPTED' AND NEW."status" = 'ARCHIVED')
  ) THEN
    RAISE EXCEPTION 'CW004E_AI_CANDIDATE_STATE_CONFLICT'
      USING ERRCODE = '55000', CONSTRAINT = 'ai_output_candidate_state_transition';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "ai_output_candidate_state_guard"
BEFORE INSERT OR UPDATE ON "ai_output_candidate"
FOR EACH ROW EXECUTE FUNCTION cw004e_enforce_ai_candidate_state();

-- All six tenant tables use the existing runtime role and tenant GUC boundary.
DO $$
DECLARE
  tenant_table TEXT;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'ai_task_definition',
    'ai_prompt_version',
    'ai_run',
    'ai_context_snapshot',
    'ai_output_candidate',
    'ai_usage_record'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL TO omnicommerce_app USING (organization_id = platform_current_tenant_id()) WITH CHECK (organization_id = platform_current_tenant_id())',
      'tenant_isolation_' || tenant_table,
      tenant_table
    );
    EXECUTE format(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO omnicommerce_app',
      tenant_table
    );
  END LOOP;
END
$$;

-- Model Registry is global metadata: tenant runtime may read, never mutate it.
GRANT SELECT ON TABLE "ai_model_registry" TO omnicommerce_app;
