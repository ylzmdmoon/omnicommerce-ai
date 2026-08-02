-- CW-004E-B: Market Intelligence persistence foundation.
-- This forward-only migration adds the global country registry, tenant market
-- aggregates, immutable observation revisions, RLS, and dedicated permissions.

CREATE TYPE "CountryStatus" AS ENUM ('ACTIVE', 'INACTIVE');
CREATE TYPE "MarketStatus" AS ENUM ('DRAFT', 'ACTIVE', 'RETIRED');
CREATE TYPE "MarketSegmentType" AS ENUM (
  'CUSTOMER',
  'USE_CASE',
  'PRICE_BAND',
  'GEOGRAPHY',
  'OTHER'
);
CREATE TYPE "MarketChannelType" AS ENUM (
  'DIRECT_SALES',
  'DISTRIBUTOR',
  'RETAIL',
  'MARKETPLACE',
  'SOCIAL_COMMERCE',
  'B2B_PLATFORM',
  'OTHER'
);
CREATE TYPE "MarketObservationSourceType" AS ENUM (
  'SYNTHETIC_DATASET',
  'MANUAL_RESEARCH',
  'PUBLIC_REPORT',
  'LICENSED_DATASET',
  'OTHER'
);
CREATE TYPE "MarketObservationStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'SUPERSEDED');

CREATE TABLE "market_country" (
  "id" UUID NOT NULL,
  "alpha2" CHAR(2) NOT NULL,
  "alpha3" CHAR(3) NOT NULL,
  "numeric_code" CHAR(3) NOT NULL,
  "name" TEXT NOT NULL,
  "official_name" TEXT,
  "region_code" TEXT,
  "subregion_code" TEXT,
  "status" "CountryStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "market_country_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "market_country_alpha2_check" CHECK ("alpha2" ~ '^[A-Z]{2}$'),
  CONSTRAINT "market_country_alpha3_check" CHECK ("alpha3" ~ '^[A-Z]{3}$'),
  CONSTRAINT "market_country_numeric_code_check" CHECK ("numeric_code" ~ '^[0-9]{3}$'),
  CONSTRAINT "market_country_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "market_country_official_name_check"
    CHECK ("official_name" IS NULL OR length(btrim("official_name")) BETWEEN 1 AND 300),
  CONSTRAINT "market_country_region_code_check"
    CHECK ("region_code" IS NULL OR "region_code" ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
  CONSTRAINT "market_country_subregion_code_check"
    CHECK ("subregion_code" IS NULL OR "subregion_code" ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$')
);

CREATE TABLE "market_market" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "country_id" UUID,
  "currency_code" CHAR(3) NOT NULL,
  "locale" TEXT NOT NULL,
  "timezone" TEXT NOT NULL,
  "status" "MarketStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "market_market_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "market_market_key_check" CHECK ("key" ~ '^[a-z][a-z0-9._-]{1,63}$'),
  CONSTRAINT "market_market_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "market_market_currency_check" CHECK ("currency_code" ~ '^[A-Z]{3}$'),
  CONSTRAINT "market_market_locale_check"
    CHECK ("locale" ~ '^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$' AND length("locale") <= 35),
  CONSTRAINT "market_market_timezone_check" CHECK (length(btrim("timezone")) BETWEEN 1 AND 100),
  CONSTRAINT "market_market_row_version_check" CHECK ("row_version" > 0)
);

CREATE TABLE "market_segment" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "market_id" UUID NOT NULL,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "segment_type" "MarketSegmentType" NOT NULL,
  "definition" TEXT NOT NULL,
  "criteria" JSONB NOT NULL,
  "status" "MarketStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "market_segment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "market_segment_key_check" CHECK ("key" ~ '^[a-z][a-z0-9._-]{1,63}$'),
  CONSTRAINT "market_segment_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "market_segment_definition_check" CHECK (length(btrim("definition")) BETWEEN 1 AND 4000),
  CONSTRAINT "market_segment_criteria_check" CHECK (jsonb_typeof("criteria") = 'object'),
  CONSTRAINT "market_segment_row_version_check" CHECK ("row_version" > 0)
);

CREATE TABLE "market_channel" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "market_id" UUID NOT NULL,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "channel_type" "MarketChannelType" NOT NULL,
  "status" "MarketStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "market_channel_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "market_channel_key_check" CHECK ("key" ~ '^[a-z][a-z0-9._-]{1,63}$'),
  CONSTRAINT "market_channel_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "market_channel_row_version_check" CHECK ("row_version" > 0)
);

CREATE TABLE "market_observation" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "market_id" UUID NOT NULL,
  "segment_id" UUID,
  "channel_id" UUID,
  "observation_key" TEXT NOT NULL,
  "revision_no" INTEGER NOT NULL,
  "supersedes_observation_id" UUID,
  "source_type" "MarketObservationSourceType" NOT NULL,
  "source_reference" TEXT NOT NULL,
  "source_snapshot_hash" TEXT NOT NULL,
  "metric_key" TEXT NOT NULL,
  "metric_value" NUMERIC(24,8) NOT NULL,
  "unit_code" TEXT NOT NULL,
  "geography_scope" TEXT NOT NULL,
  "geography_code" TEXT NOT NULL,
  "method" TEXT NOT NULL,
  "license_type" TEXT NOT NULL,
  "allowed_usage" JSONB NOT NULL,
  "observed_at" TIMESTAMPTZ(6) NOT NULL,
  "collected_at" TIMESTAMPTZ(6) NOT NULL,
  "status" "MarketObservationStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "published_at" TIMESTAMPTZ(6),
  "superseded_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "market_observation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "market_observation_key_check"
    CHECK ("observation_key" ~ '^[a-z][a-z0-9._-]{1,127}$'),
  CONSTRAINT "market_observation_revision_check" CHECK ("revision_no" > 0),
  CONSTRAINT "market_observation_source_reference_check"
    CHECK (length(btrim("source_reference")) BETWEEN 1 AND 1000),
  CONSTRAINT "market_observation_source_hash_check"
    CHECK ("source_snapshot_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "market_observation_metric_key_check"
    CHECK ("metric_key" ~ '^[a-z][a-z0-9._-]{1,127}$'),
  CONSTRAINT "market_observation_unit_code_check"
    CHECK ("unit_code" ~ '^[A-Za-z][A-Za-z0-9._/%-]{0,31}$'),
  CONSTRAINT "market_observation_geography_scope_check"
    CHECK ("geography_scope" ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  CONSTRAINT "market_observation_geography_code_check"
    CHECK (length(btrim("geography_code")) BETWEEN 1 AND 64),
  CONSTRAINT "market_observation_method_check"
    CHECK (length(btrim("method")) BETWEEN 1 AND 2000),
  CONSTRAINT "market_observation_license_type_check"
    CHECK (length(btrim("license_type")) BETWEEN 1 AND 128),
  CONSTRAINT "market_observation_allowed_usage_check"
    CHECK (jsonb_typeof("allowed_usage") = 'object' AND "allowed_usage" <> '{}'::jsonb),
  CONSTRAINT "market_observation_time_check" CHECK ("observed_at" <= "collected_at"),
  CONSTRAINT "market_observation_row_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "market_observation_status_time_check" CHECK (
    ("status" = 'DRAFT' AND "published_at" IS NULL AND "superseded_at" IS NULL)
    OR ("status" = 'PUBLISHED' AND "published_at" IS NOT NULL AND "superseded_at" IS NULL)
    OR ("status" = 'SUPERSEDED' AND "published_at" IS NOT NULL AND "superseded_at" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "market_country_alpha2_key" ON "market_country"("alpha2");
CREATE UNIQUE INDEX "market_country_alpha3_key" ON "market_country"("alpha3");
CREATE UNIQUE INDEX "market_country_numeric_code_key" ON "market_country"("numeric_code");
CREATE INDEX "market_country_status_alpha2_idx" ON "market_country"("status", "alpha2");

CREATE UNIQUE INDEX "market_market_org_id_key" ON "market_market"("organization_id", "id");
CREATE UNIQUE INDEX "market_market_org_key_key" ON "market_market"("organization_id", "key");
CREATE INDEX "market_market_org_status_created_id_idx"
  ON "market_market"("organization_id", "status", "created_at", "id");
CREATE INDEX "market_market_country_id_idx" ON "market_market"("country_id");

CREATE UNIQUE INDEX "market_segment_org_id_key" ON "market_segment"("organization_id", "id");
CREATE UNIQUE INDEX "market_segment_org_market_id_key"
  ON "market_segment"("organization_id", "market_id", "id");
CREATE UNIQUE INDEX "market_segment_org_market_key_key"
  ON "market_segment"("organization_id", "market_id", "key");
CREATE INDEX "market_segment_org_market_status_created_id_idx"
  ON "market_segment"("organization_id", "market_id", "status", "created_at", "id");

CREATE UNIQUE INDEX "market_channel_org_id_key" ON "market_channel"("organization_id", "id");
CREATE UNIQUE INDEX "market_channel_org_market_id_key"
  ON "market_channel"("organization_id", "market_id", "id");
CREATE UNIQUE INDEX "market_channel_org_market_key_key"
  ON "market_channel"("organization_id", "market_id", "key");
CREATE INDEX "market_channel_org_market_status_created_id_idx"
  ON "market_channel"("organization_id", "market_id", "status", "created_at", "id");

CREATE UNIQUE INDEX "market_observation_org_id_key"
  ON "market_observation"("organization_id", "id");
CREATE UNIQUE INDEX "market_observation_org_key_revision_key"
  ON "market_observation"("organization_id", "observation_key", "revision_no");
CREATE UNIQUE INDEX "market_observation_org_supersedes_key"
  ON "market_observation"("organization_id", "supersedes_observation_id");
CREATE INDEX "market_observation_org_market_status_created_id_idx"
  ON "market_observation"("organization_id", "market_id", "status", "created_at", "id");
CREATE INDEX "market_observation_org_key_revision_idx"
  ON "market_observation"("organization_id", "observation_key", "revision_no");

ALTER TABLE "market_market"
  ADD CONSTRAINT "market_market_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "market_market_country_id_fkey"
    FOREIGN KEY ("country_id") REFERENCES "market_country"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "market_segment"
  ADD CONSTRAINT "market_segment_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "market_segment_org_market_fkey"
    FOREIGN KEY ("organization_id", "market_id")
    REFERENCES "market_market"("organization_id", "id")
    ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "market_channel"
  ADD CONSTRAINT "market_channel_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "market_channel_org_market_fkey"
    FOREIGN KEY ("organization_id", "market_id")
    REFERENCES "market_market"("organization_id", "id")
    ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "market_observation"
  ADD CONSTRAINT "market_observation_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "market_observation_org_market_fkey"
    FOREIGN KEY ("organization_id", "market_id")
    REFERENCES "market_market"("organization_id", "id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "market_observation_org_market_segment_fkey"
    FOREIGN KEY ("organization_id", "market_id", "segment_id")
    REFERENCES "market_segment"("organization_id", "market_id", "id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "market_observation_org_market_channel_fkey"
    FOREIGN KEY ("organization_id", "market_id", "channel_id")
    REFERENCES "market_channel"("organization_id", "market_id", "id")
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "market_observation_org_supersedes_fkey"
    FOREIGN KEY ("organization_id", "supersedes_observation_id")
    REFERENCES "market_observation"("organization_id", "id")
    ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Market status changes are commands with optimistic row versions. Direct
-- content edits are not opened in CW-004E-B.
CREATE FUNCTION cw004e_enforce_market_status_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD."organization_id", OLD."key", OLD."name", OLD."country_id",
        OLD."currency_code", OLD."locale", OLD."timezone") IS DISTINCT FROM
       (NEW."organization_id", NEW."key", NEW."name", NEW."country_id",
        NEW."currency_code", NEW."locale", NEW."timezone") THEN
      RAISE EXCEPTION 'CW004E_MARKET_CONTENT_IMMUTABLE'
        USING ERRCODE = '55000', CONSTRAINT = 'market_market_content_immutable';
    END IF;

    IF NEW."row_version" <> OLD."row_version" + 1 THEN
      RAISE EXCEPTION 'CW004E_MARKET_VERSION_CONFLICT'
        USING ERRCODE = '40001', CONSTRAINT = 'market_market_row_version_transition';
    END IF;

    IF NOT (
      (OLD."status" = 'DRAFT' AND NEW."status" = 'ACTIVE')
      OR (OLD."status" = 'ACTIVE' AND NEW."status" = 'RETIRED')
    ) THEN
      RAISE EXCEPTION 'CW004E_MARKET_STATE_CONFLICT'
        USING ERRCODE = '55000', CONSTRAINT = 'market_market_state_transition';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "market_market_state_guard"
BEFORE UPDATE ON "market_market"
FOR EACH ROW EXECUTE FUNCTION cw004e_enforce_market_status_transition();

-- Each observation is an immutable historical row. Only controlled status,
-- row-version, and lifecycle timestamps may change after creation.
CREATE FUNCTION cw004e_enforce_observation_revision_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  previous_row "market_observation"%ROWTYPE;
BEGIN
  IF NEW."revision_no" = 1 THEN
    IF NEW."supersedes_observation_id" IS NOT NULL THEN
      RAISE EXCEPTION 'CW004E_OBSERVATION_REVISION_REFERENCE_INVALID'
        USING ERRCODE = '23514', CONSTRAINT = 'market_observation_revision_reference';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."supersedes_observation_id" IS NULL THEN
    RAISE EXCEPTION 'CW004E_OBSERVATION_REVISION_REFERENCE_INVALID'
      USING ERRCODE = '23514', CONSTRAINT = 'market_observation_revision_reference';
  END IF;

  SELECT * INTO previous_row
  FROM "market_observation"
  WHERE "organization_id" = NEW."organization_id"
    AND "id" = NEW."supersedes_observation_id"
  FOR SHARE;

  IF NOT FOUND OR previous_row."market_id" <> NEW."market_id"
      OR previous_row."observation_key" <> NEW."observation_key"
      OR previous_row."revision_no" + 1 <> NEW."revision_no"
      OR previous_row."status" <> 'PUBLISHED' THEN
    RAISE EXCEPTION 'CW004E_OBSERVATION_REVISION_REFERENCE_INVALID'
      USING ERRCODE = '23514', CONSTRAINT = 'market_observation_revision_reference';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER "market_observation_revision_insert_guard"
BEFORE INSERT ON "market_observation"
FOR EACH ROW EXECUTE FUNCTION cw004e_enforce_observation_revision_insert();

CREATE FUNCTION cw004e_enforce_observation_history()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CW004E_OBSERVATION_DELETE_FORBIDDEN'
      USING ERRCODE = '55000', CONSTRAINT = 'market_observation_delete_forbidden';
  END IF;

  IF (
    OLD."organization_id", OLD."market_id", OLD."segment_id", OLD."channel_id",
    OLD."observation_key", OLD."revision_no", OLD."supersedes_observation_id",
    OLD."source_type", OLD."source_reference", OLD."source_snapshot_hash",
    OLD."metric_key", OLD."metric_value", OLD."unit_code",
    OLD."geography_scope", OLD."geography_code", OLD."method",
    OLD."license_type", OLD."allowed_usage", OLD."observed_at",
    OLD."collected_at", OLD."created_at"
  ) IS DISTINCT FROM (
    NEW."organization_id", NEW."market_id", NEW."segment_id", NEW."channel_id",
    NEW."observation_key", NEW."revision_no", NEW."supersedes_observation_id",
    NEW."source_type", NEW."source_reference", NEW."source_snapshot_hash",
    NEW."metric_key", NEW."metric_value", NEW."unit_code",
    NEW."geography_scope", NEW."geography_code", NEW."method",
    NEW."license_type", NEW."allowed_usage", NEW."observed_at",
    NEW."collected_at", NEW."created_at"
  ) THEN
    RAISE EXCEPTION 'CW004E_OBSERVATION_CONTENT_IMMUTABLE'
      USING ERRCODE = '55000', CONSTRAINT = 'market_observation_content_immutable';
  END IF;

  IF NEW."row_version" <> OLD."row_version" + 1 THEN
    RAISE EXCEPTION 'CW004E_OBSERVATION_VERSION_CONFLICT'
      USING ERRCODE = '40001', CONSTRAINT = 'market_observation_row_version_transition';
  END IF;

  IF NOT (
    (OLD."status" = 'DRAFT' AND NEW."status" = 'PUBLISHED'
      AND NEW."published_at" IS NOT NULL AND NEW."superseded_at" IS NULL)
    OR (OLD."status" = 'PUBLISHED' AND NEW."status" = 'SUPERSEDED'
      AND NEW."published_at" = OLD."published_at" AND NEW."superseded_at" IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'CW004E_OBSERVATION_STATE_CONFLICT'
      USING ERRCODE = '55000', CONSTRAINT = 'market_observation_state_transition';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER "market_observation_history_guard"
BEFORE UPDATE OR DELETE ON "market_observation"
FOR EACH ROW EXECUTE FUNCTION cw004e_enforce_observation_history();

-- Tenant isolation is enforced by the accepted platform GUC and runtime role.
DO $$
DECLARE
  tenant_table TEXT;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'market_market',
    'market_segment',
    'market_channel',
    'market_observation'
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

-- Country is global reference data. Runtime tenants may only read it.
REVOKE ALL PRIVILEGES ON TABLE "market_country" FROM omnicommerce_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE "market_country" FROM omnicommerce_app;
GRANT SELECT ON TABLE "market_country" TO omnicommerce_app;

INSERT INTO "permission" ("key", "description") VALUES
  (
    'market-intelligence:view',
    'Read Country, Market, Segment, Channel and Market Observation metadata.'
  ),
  (
    'market-intelligence:manage',
    'Create and activate Markets and create Segments and Channels.'
  ),
  (
    'market-intelligence:observe',
    'Create, version and publish Market Observations.'
  )
ON CONFLICT ("key") DO NOTHING;

-- One-time inheritance snapshot. Future grants remain explicit.
INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT "organization_id", "role_id", 'market-intelligence:view'
FROM "role_permission"
WHERE "permission_key" = 'organization:view'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" AS legacy
CROSS JOIN (VALUES
  ('market-intelligence:view'),
  ('market-intelligence:manage'),
  ('market-intelligence:observe')
) AS inherited(permission_key)
WHERE legacy."permission_key" = 'governance:manage'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;
