-- CW-004E-D: governed experiments, executions, measurements and learnings.

CREATE TYPE "ExperimentStatus" AS ENUM ('DRAFT', 'READY', 'ACTIVE', 'COMPLETED', 'CANCELLED');
CREATE TYPE "ExperimentRunStatus" AS ENUM ('PLANNED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');
CREATE TYPE "ExperimentLearningOutcome" AS ENUM ('SUPPORTS_HYPOTHESIS', 'WEAKENS_HYPOTHESIS', 'INCONCLUSIVE', 'OPERATIONAL_ONLY');
CREATE TYPE "ExperimentLearningStatus" AS ENUM ('PROPOSED', 'PENDING_REVIEW', 'ACCEPTED', 'REJECTED');

CREATE TABLE "experiment_experiment" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "hypothesis_id" UUID NOT NULL,
  "owner_member_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "objective" TEXT NOT NULL,
  "method" TEXT NOT NULL,
  "success_criteria" TEXT NOT NULL,
  "failure_criteria" TEXT NOT NULL,
  "measurement_plan" JSONB NOT NULL,
  "status" "ExperimentStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "hypothesis_version" INTEGER,
  "hypothesis_snapshot" JSONB,
  "hypothesis_snapshot_hash" TEXT,
  "started_at" TIMESTAMPTZ(6),
  "completed_at" TIMESTAMPTZ(6),
  "cancelled_at" TIMESTAMPTZ(6),
  "cancellation_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "experiment_experiment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "experiment_title_check" CHECK (length("title") BETWEEN 1 AND 200 AND "title" = normalize(btrim("title"), NFKC)),
  CONSTRAINT "experiment_objective_check" CHECK (length("objective") BETWEEN 20 AND 4000 AND "objective" = normalize(btrim("objective"), NFKC)),
  CONSTRAINT "experiment_method_check" CHECK (length("method") BETWEEN 20 AND 8000 AND "method" = normalize(btrim("method"), NFKC)),
  CONSTRAINT "experiment_success_check" CHECK (length("success_criteria") BETWEEN 20 AND 4000 AND "success_criteria" = normalize(btrim("success_criteria"), NFKC)),
  CONSTRAINT "experiment_failure_check" CHECK (length("failure_criteria") BETWEEN 20 AND 4000 AND "failure_criteria" = normalize(btrim("failure_criteria"), NFKC)),
  CONSTRAINT "experiment_measurement_plan_check" CHECK (jsonb_typeof("measurement_plan") = 'object'),
  CONSTRAINT "experiment_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "experiment_snapshot_check" CHECK (
    ("status" = 'DRAFT' AND "hypothesis_version" IS NULL AND "hypothesis_snapshot" IS NULL AND "hypothesis_snapshot_hash" IS NULL)
    OR ("status" <> 'DRAFT' AND "hypothesis_version" > 0 AND jsonb_typeof("hypothesis_snapshot") = 'object' AND "hypothesis_snapshot_hash" ~ '^[0-9a-f]{64}$')
  ),
  CONSTRAINT "experiment_cancellation_reason_check" CHECK ("cancellation_reason" IS NULL OR (length("cancellation_reason") BETWEEN 1 AND 2000 AND "cancellation_reason" = normalize(btrim("cancellation_reason"), NFKC))),
  CONSTRAINT "experiment_lifecycle_check" CHECK (
    ("status" IN ('DRAFT', 'READY') AND "started_at" IS NULL AND "completed_at" IS NULL AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'ACTIVE' AND "started_at" IS NOT NULL AND "completed_at" IS NULL AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'COMPLETED' AND "started_at" IS NOT NULL AND "completed_at" IS NOT NULL AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'CANCELLED' AND "completed_at" IS NULL AND "cancelled_at" IS NOT NULL AND "cancellation_reason" IS NOT NULL)
  )
);

CREATE TABLE "experiment_run" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "experiment_id" UUID NOT NULL,
  "run_no" INTEGER NOT NULL,
  "operator_member_id" UUID NOT NULL,
  "status" "ExperimentRunStatus" NOT NULL DEFAULT 'PLANNED',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "execution_context" JSONB NOT NULL,
  "started_at" TIMESTAMPTZ(6),
  "finished_at" TIMESTAMPTZ(6),
  "failure_reason" TEXT,
  "cancellation_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "experiment_run_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "experiment_run_no_check" CHECK ("run_no" > 0),
  CONSTRAINT "experiment_run_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "experiment_run_context_check" CHECK (jsonb_typeof("execution_context") = 'object'),
  CONSTRAINT "experiment_run_failure_reason_check" CHECK ("failure_reason" IS NULL OR (length("failure_reason") BETWEEN 1 AND 2000 AND "failure_reason" = normalize(btrim("failure_reason"), NFKC))),
  CONSTRAINT "experiment_run_cancellation_reason_check" CHECK ("cancellation_reason" IS NULL OR (length("cancellation_reason") BETWEEN 1 AND 2000 AND "cancellation_reason" = normalize(btrim("cancellation_reason"), NFKC))),
  CONSTRAINT "experiment_run_lifecycle_check" CHECK (
    ("status" = 'PLANNED' AND "started_at" IS NULL AND "finished_at" IS NULL AND "failure_reason" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'RUNNING' AND "started_at" IS NOT NULL AND "finished_at" IS NULL AND "failure_reason" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'SUCCEEDED' AND "started_at" IS NOT NULL AND "finished_at" IS NOT NULL AND "failure_reason" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'FAILED' AND "started_at" IS NOT NULL AND "finished_at" IS NOT NULL AND "failure_reason" IS NOT NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'CANCELLED' AND "finished_at" IS NOT NULL AND "failure_reason" IS NULL AND "cancellation_reason" IS NOT NULL)
  )
);

CREATE TABLE "experiment_measurement" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "experiment_id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "measurement_no" INTEGER NOT NULL,
  "metric_key" TEXT NOT NULL,
  "metric_label" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  "unit" TEXT,
  "observed_at" TIMESTAMPTZ(6) NOT NULL,
  "recorded_by_member_id" UUID NOT NULL,
  "payload_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "experiment_measurement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "experiment_measurement_no_check" CHECK ("measurement_no" > 0),
  CONSTRAINT "experiment_measurement_metric_key_check" CHECK ("metric_key" ~ '^[a-z][a-z0-9._-]{0,99}$'),
  CONSTRAINT "experiment_measurement_metric_label_check" CHECK (length("metric_label") BETWEEN 1 AND 200 AND "metric_label" = normalize(btrim("metric_label"), NFKC)),
  CONSTRAINT "experiment_measurement_value_check" CHECK (jsonb_typeof("value") IS NOT NULL),
  CONSTRAINT "experiment_measurement_unit_check" CHECK ("unit" IS NULL OR (length("unit") BETWEEN 1 AND 100 AND "unit" = normalize(btrim("unit"), NFKC))),
  CONSTRAINT "experiment_measurement_hash_check" CHECK ("payload_hash" ~ '^[0-9a-f]{64}$')
);

CREATE TABLE "experiment_learning" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "experiment_id" UUID NOT NULL,
  "hypothesis_id" UUID NOT NULL,
  "learning_no" INTEGER NOT NULL,
  "proposed_by_member_id" UUID NOT NULL,
  "reviewed_by_member_id" UUID,
  "outcome" "ExperimentLearningOutcome" NOT NULL,
  "statement" TEXT NOT NULL,
  "implication" TEXT NOT NULL,
  "status" "ExperimentLearningStatus" NOT NULL DEFAULT 'PROPOSED',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "submitted_at" TIMESTAMPTZ(6),
  "reviewed_at" TIMESTAMPTZ(6),
  "acceptance_reason" TEXT,
  "rejection_reason" TEXT,
  "experiment_snapshot" JSONB NOT NULL,
  "experiment_snapshot_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "experiment_learning_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "experiment_learning_no_check" CHECK ("learning_no" > 0),
  CONSTRAINT "experiment_learning_statement_check" CHECK (length("statement") BETWEEN 20 AND 5000 AND "statement" = normalize(btrim("statement"), NFKC)),
  CONSTRAINT "experiment_learning_implication_check" CHECK (length("implication") BETWEEN 20 AND 5000 AND "implication" = normalize(btrim("implication"), NFKC)),
  CONSTRAINT "experiment_learning_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "experiment_learning_snapshot_check" CHECK (jsonb_typeof("experiment_snapshot") = 'object' AND "experiment_snapshot_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "experiment_learning_accept_reason_check" CHECK ("acceptance_reason" IS NULL OR (length("acceptance_reason") BETWEEN 1 AND 2000 AND "acceptance_reason" = normalize(btrim("acceptance_reason"), NFKC))),
  CONSTRAINT "experiment_learning_reject_reason_check" CHECK ("rejection_reason" IS NULL OR (length("rejection_reason") BETWEEN 1 AND 2000 AND "rejection_reason" = normalize(btrim("rejection_reason"), NFKC))),
  CONSTRAINT "experiment_learning_lifecycle_check" CHECK (
    ("status" = 'PROPOSED' AND "submitted_at" IS NULL AND "reviewed_at" IS NULL AND "reviewed_by_member_id" IS NULL AND "acceptance_reason" IS NULL AND "rejection_reason" IS NULL)
    OR ("status" = 'PENDING_REVIEW' AND "submitted_at" IS NOT NULL AND "reviewed_at" IS NULL AND "reviewed_by_member_id" IS NULL AND "acceptance_reason" IS NULL AND "rejection_reason" IS NULL)
    OR ("status" = 'ACCEPTED' AND "submitted_at" IS NOT NULL AND "reviewed_at" IS NOT NULL AND "reviewed_by_member_id" IS NOT NULL AND "acceptance_reason" IS NOT NULL AND "rejection_reason" IS NULL)
    OR ("status" = 'REJECTED' AND "submitted_at" IS NOT NULL AND "reviewed_at" IS NOT NULL AND "reviewed_by_member_id" IS NOT NULL AND "acceptance_reason" IS NULL AND "rejection_reason" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "experiment_experiment_org_id_key" ON "experiment_experiment"("organization_id", "id");
CREATE INDEX "experiment_experiment_org_hypothesis_status_idx" ON "experiment_experiment"("organization_id", "hypothesis_id", "status", "created_at", "id");
CREATE UNIQUE INDEX "experiment_run_org_id_key" ON "experiment_run"("organization_id", "id");
CREATE UNIQUE INDEX "experiment_run_org_experiment_no_key" ON "experiment_run"("organization_id", "experiment_id", "run_no");
CREATE UNIQUE INDEX "experiment_run_org_experiment_id_key" ON "experiment_run"("organization_id", "experiment_id", "id");
CREATE INDEX "experiment_run_org_experiment_status_idx" ON "experiment_run"("organization_id", "experiment_id", "status", "run_no");
CREATE UNIQUE INDEX "experiment_measurement_org_id_key" ON "experiment_measurement"("organization_id", "id");
CREATE UNIQUE INDEX "experiment_measurement_org_run_no_key" ON "experiment_measurement"("organization_id", "run_id", "measurement_no");
CREATE INDEX "experiment_measurement_org_experiment_run_idx" ON "experiment_measurement"("organization_id", "experiment_id", "run_id", "measurement_no");
CREATE UNIQUE INDEX "experiment_learning_org_id_key" ON "experiment_learning"("organization_id", "id");
CREATE UNIQUE INDEX "experiment_learning_org_experiment_no_key" ON "experiment_learning"("organization_id", "experiment_id", "learning_no");
CREATE INDEX "experiment_learning_org_experiment_status_idx" ON "experiment_learning"("organization_id", "experiment_id", "status", "learning_no");

ALTER TABLE "experiment_experiment"
  ADD CONSTRAINT "experiment_experiment_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "experiment_experiment_org_hypothesis_fkey" FOREIGN KEY ("organization_id", "hypothesis_id") REFERENCES "opportunity_hypothesis"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "experiment_experiment_org_owner_fkey" FOREIGN KEY ("organization_id", "owner_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "experiment_run"
  ADD CONSTRAINT "experiment_run_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "experiment_run_org_experiment_fkey" FOREIGN KEY ("organization_id", "experiment_id") REFERENCES "experiment_experiment"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "experiment_run_org_operator_fkey" FOREIGN KEY ("organization_id", "operator_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "experiment_measurement"
  ADD CONSTRAINT "experiment_measurement_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "experiment_measurement_org_experiment_fkey" FOREIGN KEY ("organization_id", "experiment_id") REFERENCES "experiment_experiment"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "experiment_measurement_org_run_fkey" FOREIGN KEY ("organization_id", "experiment_id", "run_id") REFERENCES "experiment_run"("organization_id", "experiment_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "experiment_measurement_org_recorder_fkey" FOREIGN KEY ("organization_id", "recorded_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "experiment_learning"
  ADD CONSTRAINT "experiment_learning_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "experiment_learning_org_experiment_fkey" FOREIGN KEY ("organization_id", "experiment_id") REFERENCES "experiment_experiment"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "experiment_learning_org_hypothesis_fkey" FOREIGN KEY ("organization_id", "hypothesis_id") REFERENCES "opportunity_hypothesis"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "experiment_learning_org_proposer_fkey" FOREIGN KEY ("organization_id", "proposed_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "experiment_learning_org_reviewer_fkey" FOREIGN KEY ("organization_id", "reviewed_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION cw004ed_validate_experiment_transition() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  parent_status "OpportunityHypothesisStatus";
BEGIN
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'READY' THEN
    SELECT hypothesis."status" INTO parent_status
    FROM "opportunity_hypothesis" hypothesis
    WHERE hypothesis."organization_id" = NEW."organization_id"
      AND hypothesis."id" = NEW."hypothesis_id"
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'CW004ED_PARENT_REFERENCE_MISMATCH' USING ERRCODE = '55000', CONSTRAINT = 'experiment_ready_hypothesis_reference';
    END IF;
    IF parent_status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'CW004ED_READY_HYPOTHESIS_NOT_ACTIVE' USING ERRCODE = '55000', CONSTRAINT = 'experiment_ready_hypothesis_active';
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM "opportunity_support_link" support
      LEFT JOIN "knowledge_fact_revision" fact
        ON support."source_type" = 'FACT_REVISION'
       AND fact."organization_id" = support."organization_id"
       AND fact."id" = support."fact_revision_id"
      LEFT JOIN "knowledge_evidence_revision" evidence
        ON support."source_type" = 'EVIDENCE_REVISION'
       AND evidence."organization_id" = support."organization_id"
       AND evidence."id" = support."evidence_revision_id"
      LEFT JOIN "market_observation" observation
        ON support."source_type" = 'MARKET_OBSERVATION'
       AND observation."organization_id" = support."organization_id"
       AND observation."id" = support."market_observation_id"
      WHERE support."organization_id" = NEW."organization_id"
        AND support."hypothesis_id" = NEW."hypothesis_id"
        AND support."relation" = 'SUPPORTS'
        AND (
          fact."status" = 'VERIFIED'
          OR evidence."status" = 'VERIFIED'
          OR observation."status" = 'PUBLISHED'
        )
    ) THEN
      RAISE EXCEPTION 'CW004ED_READY_SUPPORT_REQUIRED' USING ERRCODE = '55000', CONSTRAINT = 'experiment_ready_support_required';
    END IF;
  ELSIF OLD."status" = 'ACTIVE' AND NEW."status" = 'COMPLETED' THEN
    IF NOT EXISTS (
      SELECT 1 FROM "experiment_run" run
      WHERE run."organization_id" = NEW."organization_id"
        AND run."experiment_id" = NEW."id"
        AND run."status" IN ('SUCCEEDED', 'FAILED', 'CANCELLED')
    ) OR NOT EXISTS (
      SELECT 1 FROM "experiment_measurement" measurement
      WHERE measurement."organization_id" = NEW."organization_id"
        AND measurement."experiment_id" = NEW."id"
    ) THEN
      RAISE EXCEPTION 'CW004ED_COMPLETE_RESULTS_REQUIRED' USING ERRCODE = '55000', CONSTRAINT = 'experiment_complete_results_required';
    END IF;
    IF EXISTS (
      SELECT 1 FROM "experiment_run" run
      WHERE run."organization_id" = NEW."organization_id"
        AND run."experiment_id" = NEW."id"
        AND run."status" NOT IN ('SUCCEEDED', 'FAILED', 'CANCELLED')
    ) THEN
      RAISE EXCEPTION 'CW004ED_COMPLETE_NONTERMINAL_RUN' USING ERRCODE = '55000', CONSTRAINT = 'experiment_complete_terminal_runs';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "experiment_experiment_cross_table_guard" BEFORE UPDATE ON "experiment_experiment" FOR EACH ROW EXECUTE FUNCTION cw004ed_validate_experiment_transition();

CREATE FUNCTION cw004ed_validate_run_parent() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  parent_status "ExperimentStatus";
BEGIN
  SELECT experiment."status" INTO parent_status
  FROM "experiment_experiment" experiment
  WHERE experiment."organization_id" = NEW."organization_id"
    AND experiment."id" = NEW."experiment_id"
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CW004ED_PARENT_REFERENCE_MISMATCH' USING ERRCODE = '55000', CONSTRAINT = 'experiment_run_parent_reference';
  END IF;
  IF parent_status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'CW004ED_RUN_PARENT_NOT_ACTIVE' USING ERRCODE = '55000', CONSTRAINT = 'experiment_run_parent_active';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "experiment_run_parent_guard" BEFORE INSERT ON "experiment_run" FOR EACH ROW EXECUTE FUNCTION cw004ed_validate_run_parent();

CREATE FUNCTION cw004ed_validate_measurement_parent() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  parent_status "ExperimentRunStatus";
  parent_experiment_id UUID;
BEGIN
  SELECT run."status", run."experiment_id" INTO parent_status, parent_experiment_id
  FROM "experiment_run" run
  WHERE run."organization_id" = NEW."organization_id"
    AND run."id" = NEW."run_id"
  FOR SHARE;

  IF NOT FOUND OR parent_experiment_id IS DISTINCT FROM NEW."experiment_id" THEN
    RAISE EXCEPTION 'CW004ED_PARENT_REFERENCE_MISMATCH' USING ERRCODE = '55000', CONSTRAINT = 'experiment_measurement_parent_reference';
  END IF;
  IF parent_status NOT IN ('RUNNING', 'SUCCEEDED') THEN
    RAISE EXCEPTION 'CW004ED_MEASUREMENT_RUN_NOT_MEASURABLE' USING ERRCODE = '55000', CONSTRAINT = 'experiment_measurement_run_status';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "experiment_measurement_parent_guard" BEFORE INSERT ON "experiment_measurement" FOR EACH ROW EXECUTE FUNCTION cw004ed_validate_measurement_parent();

CREATE FUNCTION cw004ed_validate_learning_parent() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  parent_status "ExperimentStatus";
  parent_hypothesis_id UUID;
BEGIN
  SELECT experiment."status", experiment."hypothesis_id" INTO parent_status, parent_hypothesis_id
  FROM "experiment_experiment" experiment
  WHERE experiment."organization_id" = NEW."organization_id"
    AND experiment."id" = NEW."experiment_id"
  FOR SHARE;

  IF NOT FOUND OR parent_hypothesis_id IS DISTINCT FROM NEW."hypothesis_id" THEN
    RAISE EXCEPTION 'CW004ED_PARENT_REFERENCE_MISMATCH' USING ERRCODE = '55000', CONSTRAINT = 'experiment_learning_parent_reference';
  END IF;
  IF parent_status <> 'COMPLETED' THEN
    RAISE EXCEPTION 'CW004ED_LEARNING_PARENT_NOT_COMPLETED' USING ERRCODE = '55000', CONSTRAINT = 'experiment_learning_parent_completed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "experiment_learning_parent_guard" BEFORE INSERT ON "experiment_learning" FOR EACH ROW EXECUTE FUNCTION cw004ed_validate_learning_parent();

CREATE FUNCTION cw004ed_enforce_experiment_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'CW004ED_EXPERIMENT_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'experiment_delete_forbidden'; END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN RAISE EXCEPTION 'CW004ED_EXPERIMENT_VERSION_CONFLICT' USING ERRCODE = '40001', CONSTRAINT = 'experiment_row_version_transition'; END IF;
  IF (OLD."id", OLD."organization_id", OLD."hypothesis_id", OLD."created_at") IS DISTINCT FROM (NEW."id", NEW."organization_id", NEW."hypothesis_id", NEW."created_at") THEN
    RAISE EXCEPTION 'CW004ED_EXPERIMENT_IDENTITY_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'experiment_identity_immutable';
  END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'DRAFT' THEN
    IF (NEW."hypothesis_version", NEW."hypothesis_snapshot", NEW."hypothesis_snapshot_hash", NEW."started_at", NEW."completed_at", NEW."cancelled_at", NEW."cancellation_reason") IS DISTINCT FROM
       (OLD."hypothesis_version", OLD."hypothesis_snapshot", OLD."hypothesis_snapshot_hash", OLD."started_at", OLD."completed_at", OLD."cancelled_at", OLD."cancellation_reason") THEN
      RAISE EXCEPTION 'CW004ED_EXPERIMENT_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_state_transition'; END IF;
  ELSE
    IF (OLD."owner_member_id", OLD."title", OLD."objective", OLD."method", OLD."success_criteria", OLD."failure_criteria", OLD."measurement_plan") IS DISTINCT FROM
       (NEW."owner_member_id", NEW."title", NEW."objective", NEW."method", NEW."success_criteria", NEW."failure_criteria", NEW."measurement_plan") THEN
      RAISE EXCEPTION 'CW004ED_EXPERIMENT_CONTENT_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'experiment_content_immutable'; END IF;
    IF OLD."status" = 'DRAFT' AND NEW."status" = 'READY' THEN
      IF NEW."hypothesis_version" IS NULL OR NEW."hypothesis_snapshot" IS NULL OR NEW."hypothesis_snapshot_hash" IS NULL OR NEW."started_at" IS NOT NULL OR NEW."completed_at" IS NOT NULL OR NEW."cancelled_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004ED_EXPERIMENT_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_state_transition'; END IF;
    ELSIF OLD."status" = 'READY' AND NEW."status" = 'ACTIVE' THEN
      IF NEW."started_at" IS NULL OR OLD."started_at" IS NOT NULL OR NEW."completed_at" IS NOT NULL OR NEW."cancelled_at" IS NOT NULL OR (NEW."hypothesis_version", NEW."hypothesis_snapshot", NEW."hypothesis_snapshot_hash") IS DISTINCT FROM (OLD."hypothesis_version", OLD."hypothesis_snapshot", OLD."hypothesis_snapshot_hash") THEN RAISE EXCEPTION 'CW004ED_EXPERIMENT_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_state_transition'; END IF;
    ELSIF OLD."status" = 'ACTIVE' AND NEW."status" = 'COMPLETED' THEN
      IF NEW."completed_at" IS NULL OR OLD."completed_at" IS NOT NULL OR NEW."cancelled_at" IS NOT NULL OR NEW."started_at" IS DISTINCT FROM OLD."started_at" OR (NEW."hypothesis_version", NEW."hypothesis_snapshot", NEW."hypothesis_snapshot_hash") IS DISTINCT FROM (OLD."hypothesis_version", OLD."hypothesis_snapshot", OLD."hypothesis_snapshot_hash") THEN RAISE EXCEPTION 'CW004ED_EXPERIMENT_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_state_transition'; END IF;
    ELSIF OLD."status" IN ('DRAFT', 'READY', 'ACTIVE') AND NEW."status" = 'CANCELLED' THEN
      IF OLD."cancelled_at" IS NOT NULL OR NEW."cancelled_at" IS NULL OR NEW."cancellation_reason" IS NULL OR NEW."completed_at" IS NOT NULL OR NEW."started_at" IS DISTINCT FROM OLD."started_at" OR (OLD."status" <> 'DRAFT' AND (NEW."hypothesis_version", NEW."hypothesis_snapshot", NEW."hypothesis_snapshot_hash") IS DISTINCT FROM (OLD."hypothesis_version", OLD."hypothesis_snapshot", OLD."hypothesis_snapshot_hash")) THEN RAISE EXCEPTION 'CW004ED_EXPERIMENT_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_state_transition'; END IF;
    ELSE RAISE EXCEPTION 'CW004ED_EXPERIMENT_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_state_transition'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "experiment_experiment_history_guard" BEFORE UPDATE OR DELETE ON "experiment_experiment" FOR EACH ROW EXECUTE FUNCTION cw004ed_enforce_experiment_history();

CREATE FUNCTION cw004ed_enforce_run_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'CW004ED_RUN_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'experiment_run_delete_forbidden'; END IF;
  IF (OLD."id", OLD."organization_id", OLD."experiment_id", OLD."run_no", OLD."operator_member_id", OLD."execution_context", OLD."created_at") IS DISTINCT FROM (NEW."id", NEW."organization_id", NEW."experiment_id", NEW."run_no", NEW."operator_member_id", NEW."execution_context", NEW."created_at") THEN RAISE EXCEPTION 'CW004ED_RUN_CONTENT_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'experiment_run_content_immutable'; END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN RAISE EXCEPTION 'CW004ED_RUN_VERSION_CONFLICT' USING ERRCODE = '40001', CONSTRAINT = 'experiment_run_row_version_transition'; END IF;
  IF OLD."status" = 'PLANNED' AND NEW."status" = 'RUNNING' THEN
    IF NEW."started_at" IS NULL OR NEW."finished_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004ED_RUN_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_run_state_transition'; END IF;
  ELSIF OLD."status" = 'RUNNING' AND NEW."status" = 'SUCCEEDED' THEN
    IF NEW."started_at" IS DISTINCT FROM OLD."started_at" OR NEW."finished_at" IS NULL OR NEW."failure_reason" IS NOT NULL OR NEW."cancellation_reason" IS NOT NULL THEN RAISE EXCEPTION 'CW004ED_RUN_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_run_state_transition'; END IF;
  ELSIF OLD."status" = 'RUNNING' AND NEW."status" = 'FAILED' THEN
    IF NEW."started_at" IS DISTINCT FROM OLD."started_at" OR NEW."finished_at" IS NULL OR NEW."failure_reason" IS NULL OR NEW."cancellation_reason" IS NOT NULL THEN RAISE EXCEPTION 'CW004ED_RUN_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_run_state_transition'; END IF;
  ELSIF OLD."status" IN ('PLANNED', 'RUNNING') AND NEW."status" = 'CANCELLED' THEN
    IF NEW."started_at" IS DISTINCT FROM OLD."started_at" OR NEW."finished_at" IS NULL OR NEW."failure_reason" IS NOT NULL OR NEW."cancellation_reason" IS NULL THEN RAISE EXCEPTION 'CW004ED_RUN_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_run_state_transition'; END IF;
  ELSE RAISE EXCEPTION 'CW004ED_RUN_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_run_state_transition'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "experiment_run_history_guard" BEFORE UPDATE OR DELETE ON "experiment_run" FOR EACH ROW EXECUTE FUNCTION cw004ed_enforce_run_history();

CREATE FUNCTION cw004ed_enforce_measurement_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'CW004ED_MEASUREMENT_UPDATE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'experiment_measurement_update_forbidden'; END IF;
  RAISE EXCEPTION 'CW004ED_MEASUREMENT_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'experiment_measurement_delete_forbidden';
END $$;
CREATE TRIGGER "experiment_measurement_history_guard" BEFORE UPDATE OR DELETE ON "experiment_measurement" FOR EACH ROW EXECUTE FUNCTION cw004ed_enforce_measurement_history();

CREATE FUNCTION cw004ed_enforce_learning_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'CW004ED_LEARNING_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'experiment_learning_delete_forbidden'; END IF;
  IF (OLD."id", OLD."organization_id", OLD."experiment_id", OLD."hypothesis_id", OLD."learning_no", OLD."proposed_by_member_id", OLD."outcome", OLD."statement", OLD."implication", OLD."experiment_snapshot", OLD."experiment_snapshot_hash", OLD."created_at") IS DISTINCT FROM (NEW."id", NEW."organization_id", NEW."experiment_id", NEW."hypothesis_id", NEW."learning_no", NEW."proposed_by_member_id", NEW."outcome", NEW."statement", NEW."implication", NEW."experiment_snapshot", NEW."experiment_snapshot_hash", NEW."created_at") THEN RAISE EXCEPTION 'CW004ED_LEARNING_CONTENT_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'experiment_learning_content_immutable'; END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN RAISE EXCEPTION 'CW004ED_LEARNING_VERSION_CONFLICT' USING ERRCODE = '40001', CONSTRAINT = 'experiment_learning_row_version_transition'; END IF;
  IF OLD."status" = 'PROPOSED' AND NEW."status" = 'PENDING_REVIEW' THEN
    IF NEW."submitted_at" IS NULL OR NEW."reviewed_at" IS NOT NULL OR NEW."reviewed_by_member_id" IS NOT NULL THEN RAISE EXCEPTION 'CW004ED_LEARNING_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_learning_state_transition'; END IF;
  ELSIF OLD."status" = 'PENDING_REVIEW' AND NEW."status" = 'ACCEPTED' THEN
    IF NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at" OR NEW."reviewed_at" IS NULL OR NEW."reviewed_by_member_id" IS NULL OR NEW."acceptance_reason" IS NULL OR NEW."rejection_reason" IS NOT NULL THEN RAISE EXCEPTION 'CW004ED_LEARNING_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_learning_state_transition'; END IF;
  ELSIF OLD."status" = 'PENDING_REVIEW' AND NEW."status" = 'REJECTED' THEN
    IF NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at" OR NEW."reviewed_at" IS NULL OR NEW."reviewed_by_member_id" IS NULL OR NEW."acceptance_reason" IS NOT NULL OR NEW."rejection_reason" IS NULL THEN RAISE EXCEPTION 'CW004ED_LEARNING_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_learning_state_transition'; END IF;
  ELSE RAISE EXCEPTION 'CW004ED_LEARNING_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'experiment_learning_state_transition'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "experiment_learning_history_guard" BEFORE UPDATE OR DELETE ON "experiment_learning" FOR EACH ROW EXECUTE FUNCTION cw004ed_enforce_learning_history();

DO $$ DECLARE tenant_table TEXT; BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['experiment_experiment', 'experiment_run', 'experiment_measurement', 'experiment_learning'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO omnicommerce_app USING (organization_id = platform_current_tenant_id()) WITH CHECK (organization_id = platform_current_tenant_id())', 'tenant_isolation_' || tenant_table, tenant_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO omnicommerce_app', tenant_table);
  END LOOP;
END $$;

INSERT INTO "permission" ("key", "description") VALUES
  ('experiment:view', 'Read governed Experiment, Run, Measurement and Learning records.'),
  ('experiment:manage', 'Create, prepare, start, complete and cancel governed Experiments.'),
  ('experiment:operate', 'Create and operate Experiment Runs and record immutable Measurements.'),
  ('experiment:review', 'Submit, accept and reject governed Experiment Learnings.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", 'experiment:view' FROM "role_permission" legacy WHERE legacy."permission_key" IN ('governance:view', 'opportunity:view')
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('experiment:view'), ('experiment:manage'), ('experiment:operate'), ('experiment:review')) inherited(permission_key)
WHERE legacy."permission_key" = 'governance:manage'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('experiment:view'), ('experiment:manage'), ('experiment:operate')) inherited(permission_key)
WHERE legacy."permission_key" = 'opportunity:manage'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('experiment:view'), ('experiment:review')) inherited(permission_key)
WHERE legacy."permission_key" = 'review:decide'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;
