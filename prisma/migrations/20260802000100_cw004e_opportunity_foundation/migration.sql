-- CW-004E-C: governed Opportunity candidates, hypotheses, support and assessments.

CREATE TYPE "OpportunityCandidateSourceType" AS ENUM ('HUMAN_PROPOSED', 'AI_GENERATED');
CREATE TYPE "OpportunityCandidateStatus" AS ENUM ('PROPOSED', 'PENDING_REVIEW', 'ACCEPTED', 'REJECTED', 'EXPIRED');
CREATE TYPE "OpportunitySupportSourceType" AS ENUM ('FACT_REVISION', 'EVIDENCE_REVISION', 'MARKET_OBSERVATION');
CREATE TYPE "OpportunitySupportRelation" AS ENUM ('SUPPORTS', 'CONTRADICTS', 'CONTEXT_ONLY');
CREATE TYPE "OpportunityHypothesisStatus" AS ENUM (
  'DRAFT', 'READY_FOR_ASSESSMENT', 'ACTIVE', 'SUPPORTED',
  'NOT_SUPPORTED', 'INCONCLUSIVE', 'RETIRED'
);

CREATE TABLE "opportunity_candidate" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "market_id" UUID NOT NULL,
  "segment_id" UUID,
  "source_type" "OpportunityCandidateSourceType" NOT NULL,
  "ai_output_candidate_id" UUID,
  "proposed_owner_member_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "hypothesis_statement" TEXT NOT NULL,
  "falsification_criteria" TEXT NOT NULL,
  "proposed_support_links" JSONB NOT NULL,
  "status" "OpportunityCandidateStatus" NOT NULL DEFAULT 'PROPOSED',
  "review_reason" TEXT,
  "reviewed_by_member_id" UUID,
  "reviewed_at" TIMESTAMPTZ(6),
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "opportunity_candidate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "opportunity_candidate_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 200),
  CONSTRAINT "opportunity_candidate_statement_check" CHECK (length(btrim("hypothesis_statement")) BETWEEN 20 AND 5000),
  CONSTRAINT "opportunity_candidate_falsification_check" CHECK (length(btrim("falsification_criteria")) BETWEEN 20 AND 4000),
  CONSTRAINT "opportunity_candidate_support_array_check" CHECK (
    jsonb_typeof("proposed_support_links") = 'array'
    AND jsonb_array_length("proposed_support_links") BETWEEN 1 AND 50
  ),
  CONSTRAINT "opportunity_candidate_source_check" CHECK (
    ("source_type" = 'HUMAN_PROPOSED' AND "ai_output_candidate_id" IS NULL)
    OR ("source_type" = 'AI_GENERATED' AND "ai_output_candidate_id" IS NOT NULL)
  ),
  CONSTRAINT "opportunity_candidate_review_check" CHECK (
    ("status" IN ('PROPOSED', 'PENDING_REVIEW') AND "reviewed_by_member_id" IS NULL AND "reviewed_at" IS NULL)
    OR ("status" IN ('ACCEPTED', 'REJECTED') AND "reviewed_by_member_id" IS NOT NULL AND "reviewed_at" IS NOT NULL AND length(btrim("review_reason")) BETWEEN 1 AND 2000)
    OR ("status" = 'EXPIRED' AND length(btrim("review_reason")) BETWEEN 1 AND 2000)
  ),
  CONSTRAINT "opportunity_candidate_row_version_check" CHECK ("row_version" > 0)
);

CREATE TABLE "opportunity_hypothesis" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "candidate_id" UUID NOT NULL,
  "market_id" UUID NOT NULL,
  "segment_id" UUID,
  "owner_member_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "hypothesis_statement" TEXT NOT NULL,
  "falsification_criteria" TEXT NOT NULL,
  "status" "OpportunityHypothesisStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "activated_at" TIMESTAMPTZ(6),
  "activation_reason" TEXT,
  "concluded_at" TIMESTAMPTZ(6),
  "conclusion_reason" TEXT,
  "retired_at" TIMESTAMPTZ(6),
  "retirement_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "opportunity_hypothesis_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "opportunity_hypothesis_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 200),
  CONSTRAINT "opportunity_hypothesis_statement_check" CHECK (length(btrim("hypothesis_statement")) BETWEEN 20 AND 5000),
  CONSTRAINT "opportunity_hypothesis_falsification_check" CHECK (length(btrim("falsification_criteria")) BETWEEN 20 AND 4000),
  CONSTRAINT "opportunity_hypothesis_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "opportunity_hypothesis_activation_reason_check" CHECK ("activation_reason" IS NULL OR (length("activation_reason") BETWEEN 1 AND 2000 AND "activation_reason" = normalize(btrim("activation_reason"), NFKC))),
  CONSTRAINT "opportunity_hypothesis_conclusion_reason_check" CHECK ("conclusion_reason" IS NULL OR (length("conclusion_reason") BETWEEN 1 AND 2000 AND "conclusion_reason" = normalize(btrim("conclusion_reason"), NFKC))),
  CONSTRAINT "opportunity_hypothesis_retirement_reason_check" CHECK ("retirement_reason" IS NULL OR (length("retirement_reason") BETWEEN 1 AND 2000 AND "retirement_reason" = normalize(btrim("retirement_reason"), NFKC))),
  CONSTRAINT "opportunity_hypothesis_lifecycle_time_check" CHECK (
    ("status" IN ('DRAFT', 'READY_FOR_ASSESSMENT') AND "activated_at" IS NULL AND "activation_reason" IS NULL AND "concluded_at" IS NULL AND "conclusion_reason" IS NULL AND "retired_at" IS NULL AND "retirement_reason" IS NULL)
    OR ("status" = 'ACTIVE' AND "activated_at" IS NOT NULL AND "activation_reason" IS NOT NULL AND "concluded_at" IS NULL AND "conclusion_reason" IS NULL AND "retired_at" IS NULL AND "retirement_reason" IS NULL)
    OR ("status" IN ('SUPPORTED', 'NOT_SUPPORTED', 'INCONCLUSIVE') AND "activated_at" IS NOT NULL AND "activation_reason" IS NOT NULL AND "concluded_at" IS NOT NULL AND "conclusion_reason" IS NOT NULL AND "retired_at" IS NULL AND "retirement_reason" IS NULL)
    OR ("status" = 'RETIRED' AND "retired_at" IS NOT NULL AND "retirement_reason" IS NOT NULL AND (("activated_at" IS NULL AND "activation_reason" IS NULL) OR ("activated_at" IS NOT NULL AND "activation_reason" IS NOT NULL)) AND (("concluded_at" IS NULL AND "conclusion_reason" IS NULL) OR ("concluded_at" IS NOT NULL AND "conclusion_reason" IS NOT NULL AND "activated_at" IS NOT NULL)))
  )
);

CREATE TABLE "opportunity_support_link" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "hypothesis_id" UUID NOT NULL,
  "source_type" "OpportunitySupportSourceType" NOT NULL,
  "fact_revision_id" UUID,
  "evidence_revision_id" UUID,
  "market_observation_id" UUID,
  "source_version" INTEGER NOT NULL,
  "relation" "OpportunitySupportRelation" NOT NULL,
  "created_by_member_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "opportunity_support_link_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "opportunity_support_source_version_check" CHECK ("source_version" > 0),
  CONSTRAINT "opportunity_support_exactly_one_source_check" CHECK (
    num_nonnulls("fact_revision_id", "evidence_revision_id", "market_observation_id") = 1
    AND (("source_type" = 'FACT_REVISION' AND "fact_revision_id" IS NOT NULL)
      OR ("source_type" = 'EVIDENCE_REVISION' AND "evidence_revision_id" IS NOT NULL)
      OR ("source_type" = 'MARKET_OBSERVATION' AND "market_observation_id" IS NOT NULL))
  )
);

CREATE TABLE "opportunity_assessment" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "hypothesis_id" UUID NOT NULL,
  "assessment_no" INTEGER NOT NULL,
  "hypothesis_version" INTEGER NOT NULL,
  "support_snapshot" JSONB NOT NULL,
  "support_snapshot_hash" TEXT NOT NULL,
  "potential_score" INTEGER NOT NULL,
  "evidence_confidence_score" INTEGER NOT NULL,
  "execution_risk_score" INTEGER NOT NULL,
  "compliance_blocked" BOOLEAN NOT NULL,
  "commercial_threshold_met" BOOLEAN NOT NULL,
  "summary" TEXT NOT NULL,
  "assessed_by_member_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "opportunity_assessment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "opportunity_assessment_no_check" CHECK ("assessment_no" > 0),
  CONSTRAINT "opportunity_assessment_hypothesis_version_check" CHECK ("hypothesis_version" > 0),
  CONSTRAINT "opportunity_assessment_snapshot_check" CHECK (jsonb_typeof("support_snapshot") = 'object'),
  CONSTRAINT "opportunity_assessment_snapshot_hash_check" CHECK ("support_snapshot_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "opportunity_assessment_scores_check" CHECK (
    "potential_score" BETWEEN 0 AND 100
    AND "evidence_confidence_score" BETWEEN 0 AND 100
    AND "execution_risk_score" BETWEEN 0 AND 100
  ),
  CONSTRAINT "opportunity_assessment_summary_check" CHECK (length(btrim("summary")) BETWEEN 1 AND 4000)
);

CREATE UNIQUE INDEX "opportunity_candidate_org_id_key" ON "opportunity_candidate"("organization_id", "id");
CREATE UNIQUE INDEX "opportunity_candidate_org_ai_output_key" ON "opportunity_candidate"("organization_id", "ai_output_candidate_id");
CREATE INDEX "opportunity_candidate_org_status_created_id_idx" ON "opportunity_candidate"("organization_id", "status", "created_at", "id");
CREATE INDEX "opportunity_candidate_org_market_status_idx" ON "opportunity_candidate"("organization_id", "market_id", "status");
CREATE UNIQUE INDEX "opportunity_hypothesis_org_id_key" ON "opportunity_hypothesis"("organization_id", "id");
CREATE UNIQUE INDEX "opportunity_hypothesis_org_candidate_key" ON "opportunity_hypothesis"("organization_id", "candidate_id");
CREATE INDEX "opportunity_hypothesis_org_market_status_created_id_idx" ON "opportunity_hypothesis"("organization_id", "market_id", "status", "created_at", "id");
CREATE UNIQUE INDEX "opportunity_support_org_id_key" ON "opportunity_support_link"("organization_id", "id");
CREATE INDEX "opportunity_support_org_hypothesis_created_id_idx" ON "opportunity_support_link"("organization_id", "hypothesis_id", "created_at", "id");
CREATE UNIQUE INDEX "opportunity_support_fact_relation_key" ON "opportunity_support_link"("organization_id", "hypothesis_id", "fact_revision_id", "relation") WHERE "source_type" = 'FACT_REVISION';
CREATE UNIQUE INDEX "opportunity_support_evidence_relation_key" ON "opportunity_support_link"("organization_id", "hypothesis_id", "evidence_revision_id", "relation") WHERE "source_type" = 'EVIDENCE_REVISION';
CREATE UNIQUE INDEX "opportunity_support_observation_relation_key" ON "opportunity_support_link"("organization_id", "hypothesis_id", "market_observation_id", "relation") WHERE "source_type" = 'MARKET_OBSERVATION';
CREATE UNIQUE INDEX "opportunity_assessment_org_id_key" ON "opportunity_assessment"("organization_id", "id");
CREATE UNIQUE INDEX "opportunity_assessment_org_hypothesis_no_key" ON "opportunity_assessment"("organization_id", "hypothesis_id", "assessment_no");
CREATE INDEX "opportunity_assessment_org_hypothesis_created_id_idx" ON "opportunity_assessment"("organization_id", "hypothesis_id", "created_at", "id");

ALTER TABLE "opportunity_candidate"
  ADD CONSTRAINT "opportunity_candidate_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_candidate_org_market_fkey" FOREIGN KEY ("organization_id", "market_id") REFERENCES "market_market"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_candidate_org_market_segment_fkey" FOREIGN KEY ("organization_id", "market_id", "segment_id") REFERENCES "market_segment"("organization_id", "market_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_candidate_org_ai_output_fkey" FOREIGN KEY ("organization_id", "ai_output_candidate_id") REFERENCES "ai_output_candidate"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_candidate_org_owner_fkey" FOREIGN KEY ("organization_id", "proposed_owner_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_candidate_org_reviewer_fkey" FOREIGN KEY ("organization_id", "reviewed_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "opportunity_hypothesis"
  ADD CONSTRAINT "opportunity_hypothesis_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_hypothesis_org_candidate_fkey" FOREIGN KEY ("organization_id", "candidate_id") REFERENCES "opportunity_candidate"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_hypothesis_org_market_fkey" FOREIGN KEY ("organization_id", "market_id") REFERENCES "market_market"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_hypothesis_org_market_segment_fkey" FOREIGN KEY ("organization_id", "market_id", "segment_id") REFERENCES "market_segment"("organization_id", "market_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_hypothesis_org_owner_fkey" FOREIGN KEY ("organization_id", "owner_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "opportunity_support_link"
  ADD CONSTRAINT "opportunity_support_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_support_org_hypothesis_fkey" FOREIGN KEY ("organization_id", "hypothesis_id") REFERENCES "opportunity_hypothesis"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_support_org_fact_revision_fkey" FOREIGN KEY ("organization_id", "fact_revision_id") REFERENCES "knowledge_fact_revision"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_support_org_evidence_revision_fkey" FOREIGN KEY ("organization_id", "evidence_revision_id") REFERENCES "knowledge_evidence_revision"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_support_org_market_observation_fkey" FOREIGN KEY ("organization_id", "market_observation_id") REFERENCES "market_observation"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_support_org_created_by_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "opportunity_assessment"
  ADD CONSTRAINT "opportunity_assessment_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_assessment_org_hypothesis_fkey" FOREIGN KEY ("organization_id", "hypothesis_id") REFERENCES "opportunity_hypothesis"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "opportunity_assessment_org_assessor_fkey" FOREIGN KEY ("organization_id", "assessed_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION cw004ec_enforce_candidate_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CW004EC_CANDIDATE_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_candidate_delete_forbidden';
  END IF;
  IF (OLD."organization_id", OLD."market_id", OLD."segment_id", OLD."source_type", OLD."ai_output_candidate_id", OLD."proposed_owner_member_id", OLD."title", OLD."hypothesis_statement", OLD."falsification_criteria", OLD."proposed_support_links", OLD."created_at") IS DISTINCT FROM
     (NEW."organization_id", NEW."market_id", NEW."segment_id", NEW."source_type", NEW."ai_output_candidate_id", NEW."proposed_owner_member_id", NEW."title", NEW."hypothesis_statement", NEW."falsification_criteria", NEW."proposed_support_links", NEW."created_at") THEN
    RAISE EXCEPTION 'CW004EC_CANDIDATE_CONTENT_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_candidate_content_immutable';
  END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN
    RAISE EXCEPTION 'CW004EC_CANDIDATE_VERSION_CONFLICT' USING ERRCODE = '40001', CONSTRAINT = 'opportunity_candidate_row_version_transition';
  END IF;
  IF NOT ((OLD."status" = 'PROPOSED' AND NEW."status" IN ('PENDING_REVIEW', 'EXPIRED')) OR (OLD."status" = 'PENDING_REVIEW' AND NEW."status" IN ('ACCEPTED', 'REJECTED', 'EXPIRED'))) THEN
    RAISE EXCEPTION 'CW004EC_CANDIDATE_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_candidate_state_transition';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "opportunity_candidate_history_guard" BEFORE UPDATE OR DELETE ON "opportunity_candidate" FOR EACH ROW EXECUTE FUNCTION cw004ec_enforce_candidate_history();

CREATE FUNCTION cw004ec_enforce_hypothesis_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CW004EC_HYPOTHESIS_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_hypothesis_delete_forbidden';
  END IF;
  IF (OLD."id", OLD."organization_id", OLD."candidate_id", OLD."market_id", OLD."segment_id", OLD."owner_member_id", OLD."title", OLD."hypothesis_statement", OLD."falsification_criteria", OLD."created_at") IS DISTINCT FROM
     (NEW."id", NEW."organization_id", NEW."candidate_id", NEW."market_id", NEW."segment_id", NEW."owner_member_id", NEW."title", NEW."hypothesis_statement", NEW."falsification_criteria", NEW."created_at") THEN
    RAISE EXCEPTION 'CW004EC_HYPOTHESIS_CONTENT_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_hypothesis_content_immutable';
  END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN
    RAISE EXCEPTION 'CW004EC_HYPOTHESIS_VERSION_CONFLICT' USING ERRCODE = '40001', CONSTRAINT = 'opportunity_hypothesis_row_version_transition';
  END IF;
  IF OLD."status" = NEW."status" THEN
    IF OLD."status" NOT IN ('DRAFT', 'READY_FOR_ASSESSMENT', 'ACTIVE')
      OR (NEW."activated_at", NEW."activation_reason", NEW."concluded_at", NEW."conclusion_reason", NEW."retired_at", NEW."retirement_reason") IS DISTINCT FROM
         (OLD."activated_at", OLD."activation_reason", OLD."concluded_at", OLD."conclusion_reason", OLD."retired_at", OLD."retirement_reason") THEN
      RAISE EXCEPTION 'CW004EC_HYPOTHESIS_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_hypothesis_state_transition';
    END IF;
  ELSIF OLD."status" = 'DRAFT' AND NEW."status" = 'READY_FOR_ASSESSMENT' THEN
    IF OLD."activated_at" IS NOT NULL OR NEW."activated_at" IS NOT NULL OR OLD."activation_reason" IS NOT NULL OR NEW."activation_reason" IS NOT NULL
      OR OLD."concluded_at" IS NOT NULL OR NEW."concluded_at" IS NOT NULL OR OLD."conclusion_reason" IS NOT NULL OR NEW."conclusion_reason" IS NOT NULL
      OR OLD."retired_at" IS NOT NULL OR NEW."retired_at" IS NOT NULL OR OLD."retirement_reason" IS NOT NULL OR NEW."retirement_reason" IS NOT NULL THEN
      RAISE EXCEPTION 'CW004EC_HYPOTHESIS_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_hypothesis_state_transition';
    END IF;
  ELSIF OLD."status" = 'READY_FOR_ASSESSMENT' AND NEW."status" = 'ACTIVE' THEN
    IF OLD."activated_at" IS NOT NULL OR OLD."activation_reason" IS NOT NULL OR NEW."activated_at" IS NULL OR NEW."activation_reason" IS NULL
      OR NEW."concluded_at" IS NOT NULL OR NEW."conclusion_reason" IS NOT NULL OR NEW."retired_at" IS NOT NULL OR NEW."retirement_reason" IS NOT NULL THEN
      RAISE EXCEPTION 'CW004EC_HYPOTHESIS_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_hypothesis_state_transition';
    END IF;
  ELSIF OLD."status" = 'ACTIVE' AND NEW."status" IN ('SUPPORTED', 'NOT_SUPPORTED', 'INCONCLUSIVE') THEN
    IF (NEW."activated_at", NEW."activation_reason") IS DISTINCT FROM (OLD."activated_at", OLD."activation_reason")
      OR OLD."concluded_at" IS NOT NULL OR OLD."conclusion_reason" IS NOT NULL OR NEW."concluded_at" IS NULL OR NEW."conclusion_reason" IS NULL
      OR NEW."retired_at" IS NOT NULL OR NEW."retirement_reason" IS NOT NULL THEN
      RAISE EXCEPTION 'CW004EC_HYPOTHESIS_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_hypothesis_state_transition';
    END IF;
  ELSIF NEW."status" = 'RETIRED' AND OLD."status" IN ('DRAFT', 'READY_FOR_ASSESSMENT', 'ACTIVE', 'SUPPORTED', 'NOT_SUPPORTED', 'INCONCLUSIVE') THEN
    IF OLD."retired_at" IS NOT NULL OR OLD."retirement_reason" IS NOT NULL OR NEW."retired_at" IS NULL OR NEW."retirement_reason" IS NULL
      OR (NEW."activated_at", NEW."activation_reason", NEW."concluded_at", NEW."conclusion_reason") IS DISTINCT FROM
         (OLD."activated_at", OLD."activation_reason", OLD."concluded_at", OLD."conclusion_reason") THEN
      RAISE EXCEPTION 'CW004EC_HYPOTHESIS_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_hypothesis_state_transition';
    END IF;
  ELSE
    RAISE EXCEPTION 'CW004EC_HYPOTHESIS_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_hypothesis_state_transition';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "opportunity_hypothesis_history_guard" BEFORE UPDATE OR DELETE ON "opportunity_hypothesis" FOR EACH ROW EXECUTE FUNCTION cw004ec_enforce_hypothesis_history();

CREATE FUNCTION cw004ec_validate_support_link() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE source_revision INTEGER; source_status TEXT; hypothesis_market UUID; observation_market UUID;
BEGIN
  IF NEW."source_type" = 'FACT_REVISION' THEN
    SELECT "revision_no", "status"::text INTO source_revision, source_status FROM "knowledge_fact_revision" WHERE "organization_id" = NEW."organization_id" AND "id" = NEW."fact_revision_id" FOR SHARE;
  ELSIF NEW."source_type" = 'EVIDENCE_REVISION' THEN
    SELECT "revision_no", "status"::text INTO source_revision, source_status FROM "knowledge_evidence_revision" WHERE "organization_id" = NEW."organization_id" AND "id" = NEW."evidence_revision_id" FOR SHARE;
  ELSE
    SELECT "revision_no", "status"::text, "market_id" INTO source_revision, source_status, observation_market FROM "market_observation" WHERE "organization_id" = NEW."organization_id" AND "id" = NEW."market_observation_id" FOR SHARE;
    SELECT "market_id" INTO hypothesis_market FROM "opportunity_hypothesis" WHERE "organization_id" = NEW."organization_id" AND "id" = NEW."hypothesis_id" FOR SHARE;
    IF observation_market IS DISTINCT FROM hypothesis_market THEN
      RAISE EXCEPTION 'CW004EC_SUPPORT_INVALID_REFERENCE' USING ERRCODE = '23514', CONSTRAINT = 'opportunity_support_market_match';
    END IF;
  END IF;
  IF source_revision IS NULL THEN
    RAISE EXCEPTION 'CW004EC_SUPPORT_INVALID_REFERENCE' USING ERRCODE = '23503', CONSTRAINT = 'opportunity_support_source_reference';
  END IF;
  IF source_revision <> NEW."source_version" THEN
    RAISE EXCEPTION 'CW004EC_SUPPORT_VERSION_MISMATCH' USING ERRCODE = '23514', CONSTRAINT = 'opportunity_support_source_version';
  END IF;
  IF source_status <> 'VERIFIED' AND NOT (NEW."source_type" = 'MARKET_OBSERVATION' AND source_status = 'PUBLISHED') THEN
    RAISE EXCEPTION 'CW004EC_SUPPORT_SOURCE_STALE' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_support_source_status';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "opportunity_support_source_guard" BEFORE INSERT ON "opportunity_support_link" FOR EACH ROW EXECUTE FUNCTION cw004ec_validate_support_link();

CREATE FUNCTION cw004ec_enforce_support_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'CW004EC_SUPPORT_UPDATE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_support_update_forbidden';
  END IF;
  RAISE EXCEPTION 'CW004EC_SUPPORT_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_support_delete_forbidden';
END $$;
CREATE TRIGGER "opportunity_support_history_guard" BEFORE UPDATE OR DELETE ON "opportunity_support_link" FOR EACH ROW EXECUTE FUNCTION cw004ec_enforce_support_history();

CREATE FUNCTION cw004ec_enforce_assessment_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'CW004EC_ASSESSMENT_UPDATE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_assessment_update_forbidden';
  END IF;
  RAISE EXCEPTION 'CW004EC_ASSESSMENT_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'opportunity_assessment_delete_forbidden';
END $$;
CREATE TRIGGER "opportunity_assessment_history_guard" BEFORE UPDATE OR DELETE ON "opportunity_assessment" FOR EACH ROW EXECUTE FUNCTION cw004ec_enforce_assessment_history();

DO $$ DECLARE tenant_table TEXT; BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['opportunity_candidate', 'opportunity_hypothesis', 'opportunity_support_link', 'opportunity_assessment'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO omnicommerce_app USING (organization_id = platform_current_tenant_id()) WITH CHECK (organization_id = platform_current_tenant_id())', 'tenant_isolation_' || tenant_table, tenant_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO omnicommerce_app', tenant_table);
  END LOOP;
END $$;

INSERT INTO "permission" ("key", "description") VALUES
  ('opportunity:view', 'Read Opportunity Candidate, Hypothesis, Support Link and Assessment metadata.'),
  ('opportunity:manage', 'Create and submit Opportunity Candidates, expire Candidates, prepare Hypotheses and add Support Links.'),
  ('opportunity:review', 'Accept or reject Opportunity Candidates and activate, conclude or retire Opportunity Hypotheses.'),
  ('opportunity:assess', 'Create immutable Opportunity Assessments.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT "organization_id", "role_id", 'opportunity:view' FROM "role_permission" WHERE "permission_key" = 'organization:view'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" AS legacy CROSS JOIN (VALUES ('opportunity:view'), ('opportunity:manage'), ('opportunity:assess')) AS inherited(permission_key)
WHERE legacy."permission_key" = 'governance:manage'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" AS legacy CROSS JOIN (VALUES ('opportunity:view'), ('opportunity:review')) AS inherited(permission_key)
WHERE legacy."permission_key" = 'review:decide'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;
