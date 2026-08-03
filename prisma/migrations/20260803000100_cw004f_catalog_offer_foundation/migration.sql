-- CW-004F-A: internal Commercial Catalog Item and Offer Definition governance only.
-- No pricing, inventory, order, payment, external listing, or adapter execution is introduced.

CREATE TYPE "CommerceCatalogItemType" AS ENUM ('PRODUCT', 'SERVICE', 'HYBRID', 'INTERNAL_CAPABILITY', 'OTHER');
CREATE TYPE "CommerceCatalogItemStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'ACTIVE', 'REJECTED', 'RETIRED');
CREATE TYPE "CommerceOfferType" AS ENUM ('ONE_TIME', 'SUBSCRIPTION', 'USAGE_BASED', 'PROJECT_BASED', 'FRAMEWORK_AGREEMENT', 'OTHER');
CREATE TYPE "CommerceFulfillmentModel" AS ENUM ('DIGITAL', 'REMOTE_SERVICE', 'ON_SITE_SERVICE', 'PHYSICAL_DELIVERY', 'HYBRID', 'INTERNAL', 'OTHER');
CREATE TYPE "CommerceOfferStatus" AS ENUM ('DRAFT', 'READY', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'ARCHIVED');

CREATE TABLE "commerce_catalog_item" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "source_intent_id" UUID NOT NULL,
  "source_intent_version" INTEGER NOT NULL,
  "source_intent_status" "CommerceIntentStatus" NOT NULL,
  "source_intent_snapshot_hash" TEXT NOT NULL,
  "source_adapter_request_id" UUID,
  "source_adapter_request_version" INTEGER,
  "source_adapter_request_status" "CommerceAdapterRequestStatus",
  "item_type" "CommerceCatalogItemType" NOT NULL,
  "classification_key" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "specification_schema" JSONB NOT NULL,
  "owner_member_id" UUID NOT NULL,
  "status" "CommerceCatalogItemStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "source_snapshot_hash" TEXT NOT NULL,
  "reviewed_by_member_id" UUID,
  "review_reason" TEXT,
  "activated_at" TIMESTAMPTZ(6),
  "retired_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_catalog_item_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_catalog_item_source_version_check" CHECK ("source_intent_version" > 0 AND "source_intent_status" = 'APPROVED'),
  CONSTRAINT "commerce_catalog_item_adapter_snapshot_check" CHECK (
    ("source_adapter_request_id" IS NULL AND "source_adapter_request_version" IS NULL AND "source_adapter_request_status" IS NULL)
    OR ("source_adapter_request_id" IS NOT NULL AND "source_adapter_request_version" > 0 AND "source_adapter_request_status" = 'COMPLETED')
  ),
  CONSTRAINT "commerce_catalog_item_type_key_check" CHECK ("classification_key" ~ '^[a-z][a-z0-9._-]{0,99}$'),
  CONSTRAINT "commerce_catalog_item_title_check" CHECK (length("title") BETWEEN 1 AND 200 AND "title" = normalize(btrim("title"), NFKC)),
  CONSTRAINT "commerce_catalog_item_description_check" CHECK (length("description") BETWEEN 20 AND 8000 AND "description" = normalize(btrim("description"), NFKC)),
  CONSTRAINT "commerce_catalog_item_schema_check" CHECK (jsonb_typeof("specification_schema") = 'object'),
  CONSTRAINT "commerce_catalog_item_hash_check" CHECK (
    "source_intent_snapshot_hash" ~ '^[0-9a-f]{64}$' AND "source_snapshot_hash" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "commerce_catalog_item_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "commerce_catalog_item_reason_check" CHECK ("review_reason" IS NULL OR (length("review_reason") BETWEEN 1 AND 2000 AND "review_reason" = normalize(btrim("review_reason"), NFKC))),
  CONSTRAINT "commerce_catalog_item_lifecycle_check" CHECK (
    ("status" IN ('DRAFT', 'PENDING_REVIEW') AND "reviewed_by_member_id" IS NULL AND "review_reason" IS NULL AND "activated_at" IS NULL AND "retired_at" IS NULL)
    OR ("status" = 'ACTIVE' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "activated_at" IS NOT NULL AND "retired_at" IS NULL)
    OR ("status" = 'REJECTED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "activated_at" IS NULL AND "retired_at" IS NULL)
    OR ("status" = 'RETIRED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "activated_at" IS NOT NULL AND "retired_at" IS NOT NULL)
  )
);

CREATE TABLE "commerce_offer" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "catalog_item_id" UUID NOT NULL,
  "catalog_item_version" INTEGER NOT NULL,
  "catalog_item_status" "CommerceCatalogItemStatus" NOT NULL,
  "catalog_item_source_snapshot_hash" TEXT NOT NULL,
  "catalog_item_payload_hash" TEXT NOT NULL,
  "offer_type" "CommerceOfferType" NOT NULL,
  "fulfillment_model" "CommerceFulfillmentModel" NOT NULL,
  "title" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "scope_of_supply" TEXT NOT NULL,
  "eligibility_criteria" TEXT NOT NULL,
  "service_level_terms" TEXT NOT NULL,
  "customer_responsibilities" TEXT NOT NULL,
  "provider_responsibilities" TEXT NOT NULL,
  "exclusions" TEXT NOT NULL,
  "owner_member_id" UUID NOT NULL,
  "status" "CommerceOfferStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "catalog_snapshot_hash" TEXT NOT NULL,
  "offer_content_hash" TEXT NOT NULL,
  "reviewed_by_member_id" UUID,
  "review_reason" TEXT,
  "approved_at" TIMESTAMPTZ(6),
  "archived_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_offer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_offer_catalog_snapshot_check" CHECK (
    "catalog_item_version" > 0 AND "catalog_item_status" = 'ACTIVE'
    AND "catalog_item_source_snapshot_hash" ~ '^[0-9a-f]{64}$'
    AND "catalog_item_payload_hash" ~ '^[0-9a-f]{64}$'
    AND "catalog_snapshot_hash" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "commerce_offer_content_hash_check" CHECK ("offer_content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_offer_title_check" CHECK (length("title") BETWEEN 1 AND 200 AND "title" = normalize(btrim("title"), NFKC)),
  CONSTRAINT "commerce_offer_summary_check" CHECK (length("summary") BETWEEN 20 AND 4000 AND "summary" = normalize(btrim("summary"), NFKC)),
  CONSTRAINT "commerce_offer_scope_check" CHECK (length("scope_of_supply") BETWEEN 20 AND 8000 AND "scope_of_supply" = normalize(btrim("scope_of_supply"), NFKC)),
  CONSTRAINT "commerce_offer_eligibility_check" CHECK (length("eligibility_criteria") BETWEEN 20 AND 4000 AND "eligibility_criteria" = normalize(btrim("eligibility_criteria"), NFKC)),
  CONSTRAINT "commerce_offer_service_level_check" CHECK (length("service_level_terms") BETWEEN 20 AND 8000 AND "service_level_terms" = normalize(btrim("service_level_terms"), NFKC)),
  CONSTRAINT "commerce_offer_customer_responsibility_check" CHECK (length("customer_responsibilities") BETWEEN 20 AND 8000 AND "customer_responsibilities" = normalize(btrim("customer_responsibilities"), NFKC)),
  CONSTRAINT "commerce_offer_provider_responsibility_check" CHECK (length("provider_responsibilities") BETWEEN 20 AND 8000 AND "provider_responsibilities" = normalize(btrim("provider_responsibilities"), NFKC)),
  CONSTRAINT "commerce_offer_exclusions_check" CHECK (length("exclusions") BETWEEN 20 AND 8000 AND "exclusions" = normalize(btrim("exclusions"), NFKC)),
  CONSTRAINT "commerce_offer_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "commerce_offer_reason_check" CHECK ("review_reason" IS NULL OR (length("review_reason") BETWEEN 1 AND 2000 AND "review_reason" = normalize(btrim("review_reason"), NFKC))),
  CONSTRAINT "commerce_offer_lifecycle_check" CHECK (
    ("status" IN ('DRAFT', 'READY', 'PENDING_REVIEW') AND "reviewed_by_member_id" IS NULL AND "review_reason" IS NULL AND "approved_at" IS NULL AND "archived_at" IS NULL)
    OR ("status" = 'APPROVED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "approved_at" IS NOT NULL AND "archived_at" IS NULL)
    OR ("status" = 'REJECTED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "approved_at" IS NULL AND "archived_at" IS NULL)
    OR ("status" = 'ARCHIVED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "approved_at" IS NOT NULL AND "archived_at" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "commerce_catalog_item_org_id_key" ON "commerce_catalog_item"("organization_id", "id");
CREATE UNIQUE INDEX "commerce_catalog_item_org_classification_key" ON "commerce_catalog_item"("organization_id", "classification_key");
CREATE INDEX "commerce_catalog_item_org_status_created_id_idx" ON "commerce_catalog_item"("organization_id", "status", "created_at", "id");
CREATE INDEX "commerce_catalog_item_org_intent_idx" ON "commerce_catalog_item"("organization_id", "source_intent_id");
CREATE UNIQUE INDEX "commerce_offer_org_id_key" ON "commerce_offer"("organization_id", "id");
CREATE INDEX "commerce_offer_org_catalog_status_idx" ON "commerce_offer"("organization_id", "catalog_item_id", "status", "created_at", "id");

ALTER TABLE "commerce_catalog_item"
  ADD CONSTRAINT "commerce_catalog_item_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_catalog_item_org_intent_fkey" FOREIGN KEY ("organization_id", "source_intent_id") REFERENCES "commerce_intent"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_catalog_item_org_adapter_fkey" FOREIGN KEY ("organization_id", "source_adapter_request_id") REFERENCES "commerce_adapter_request"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_catalog_item_org_owner_fkey" FOREIGN KEY ("organization_id", "owner_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_catalog_item_org_reviewer_fkey" FOREIGN KEY ("organization_id", "reviewed_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "commerce_offer"
  ADD CONSTRAINT "commerce_offer_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_offer_org_catalog_item_fkey" FOREIGN KEY ("organization_id", "catalog_item_id") REFERENCES "commerce_catalog_item"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_offer_org_owner_fkey" FOREIGN KEY ("organization_id", "owner_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_offer_org_reviewer_fkey" FOREIGN KEY ("organization_id", "reviewed_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION cw004fa_canonical_jsonb(value JSONB)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT CASE jsonb_typeof(value)
    WHEN 'object' THEN (
      SELECT '{' || COALESCE(
        string_agg(to_jsonb(entry.key)::text || ':' || cw004fa_canonical_jsonb(entry.value), ',' ORDER BY entry.key COLLATE "und-x-icu"),
        ''
      ) || '}'
      FROM jsonb_each(value) AS entry
    )
    WHEN 'array' THEN (
      SELECT '[' || COALESCE(
        string_agg(cw004fa_canonical_jsonb(entry.value), ',' ORDER BY entry.ordinality),
        ''
      ) || ']'
      FROM jsonb_array_elements(value) WITH ORDINALITY AS entry(value, ordinality)
    )
    ELSE value::text
  END
$$;

CREATE FUNCTION cw004fa_jsonb_hash(value JSONB)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT encode(digest(cw004fa_canonical_jsonb(value), 'sha256'), 'hex')
$$;

CREATE FUNCTION cw004fa_catalog_source_snapshot(row_value "commerce_catalog_item")
RETURNS JSONB
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT jsonb_build_object(
    'sourceIntentId', row_value."source_intent_id",
    'sourceIntentVersion', row_value."source_intent_version",
    'sourceIntentStatus', row_value."source_intent_status",
    'sourceIntentSnapshotHash', row_value."source_intent_snapshot_hash",
    'sourceAdapterRequestId', row_value."source_adapter_request_id",
    'sourceAdapterRequestVersion', row_value."source_adapter_request_version",
    'sourceAdapterRequestStatus', row_value."source_adapter_request_status"
  )
$$;

CREATE FUNCTION cw004fa_catalog_source_snapshot_hash(row_value "commerce_catalog_item")
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT cw004fa_jsonb_hash(cw004fa_catalog_source_snapshot(row_value))
$$;

CREATE FUNCTION cw004fa_offer_catalog_snapshot(row_value "commerce_offer")
RETURNS JSONB
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT jsonb_build_object(
    'catalogItemId', row_value."catalog_item_id",
    'catalogItemVersion', row_value."catalog_item_version",
    'catalogItemStatus', row_value."catalog_item_status",
    'catalogItemSourceSnapshotHash', row_value."catalog_item_source_snapshot_hash",
    'catalogItemPayloadHash', row_value."catalog_item_payload_hash"
  )
$$;

CREATE FUNCTION cw004fa_offer_catalog_snapshot_hash(row_value "commerce_offer")
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT cw004fa_jsonb_hash(cw004fa_offer_catalog_snapshot(row_value))
$$;

CREATE FUNCTION cw004fa_offer_content(row_value "commerce_offer")
RETURNS JSONB
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT jsonb_build_object(
    'offerType', row_value."offer_type",
    'fulfillmentModel', row_value."fulfillment_model",
    'title', row_value."title",
    'summary', row_value."summary",
    'scopeOfSupply', row_value."scope_of_supply",
    'eligibilityCriteria', row_value."eligibility_criteria",
    'serviceLevelTerms', row_value."service_level_terms",
    'customerResponsibilities', row_value."customer_responsibilities",
    'providerResponsibilities', row_value."provider_responsibilities",
    'exclusions', row_value."exclusions",
    'ownerMemberId', row_value."owner_member_id"
  )
$$;

CREATE FUNCTION cw004fa_offer_content_hash(row_value "commerce_offer")
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT cw004fa_jsonb_hash(cw004fa_offer_content(row_value))
$$;

CREATE FUNCTION cw004fa_catalog_payload(row_value "commerce_catalog_item")
RETURNS JSONB
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT jsonb_build_object(
    'id', row_value."id",
    'sourceIntentId', row_value."source_intent_id",
    'sourceIntentVersion', row_value."source_intent_version",
    'sourceIntentStatus', row_value."source_intent_status",
    'sourceIntentSnapshotHash', row_value."source_intent_snapshot_hash",
    'sourceAdapterRequestId', row_value."source_adapter_request_id",
    'sourceAdapterRequestVersion', row_value."source_adapter_request_version",
    'sourceAdapterRequestStatus', row_value."source_adapter_request_status",
    'itemType', row_value."item_type",
    'classificationKey', row_value."classification_key",
    'title', row_value."title",
    'description', row_value."description",
    'specificationSchema', row_value."specification_schema",
    'ownerMemberId', row_value."owner_member_id",
    'sourceSnapshotHash', row_value."source_snapshot_hash",
    'status', row_value."status",
    'aggregateVersion', row_value."row_version",
    'reviewedByMemberId', row_value."reviewed_by_member_id",
    'reviewReason', row_value."review_reason",
    'activatedAt', CASE WHEN row_value."activated_at" IS NULL THEN NULL ELSE to_char(row_value."activated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
    'retiredAt', CASE WHEN row_value."retired_at" IS NULL THEN NULL ELSE to_char(row_value."retired_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END
  )
$$;

CREATE FUNCTION cw004fa_catalog_payload_hash(row_value "commerce_catalog_item")
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT cw004fa_jsonb_hash(cw004fa_catalog_payload(row_value))
$$;

CREATE FUNCTION cw004fa_offer_payload(row_value "commerce_offer")
RETURNS JSONB
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT jsonb_build_object(
    'id', row_value."id",
    'catalogItemId', row_value."catalog_item_id",
    'catalogItemVersion', row_value."catalog_item_version",
    'catalogItemStatus', row_value."catalog_item_status",
    'catalogItemSourceSnapshotHash', row_value."catalog_item_source_snapshot_hash",
    'catalogItemPayloadHash', row_value."catalog_item_payload_hash",
    'catalogSnapshotHash', row_value."catalog_snapshot_hash",
    'offerContentHash', row_value."offer_content_hash",
    'offerType', row_value."offer_type",
    'fulfillmentModel', row_value."fulfillment_model",
    'title', row_value."title",
    'summary', row_value."summary",
    'scopeOfSupply', row_value."scope_of_supply",
    'eligibilityCriteria', row_value."eligibility_criteria",
    'serviceLevelTerms', row_value."service_level_terms",
    'customerResponsibilities', row_value."customer_responsibilities",
    'providerResponsibilities', row_value."provider_responsibilities",
    'exclusions', row_value."exclusions",
    'ownerMemberId', row_value."owner_member_id",
    'status', row_value."status",
    'aggregateVersion', row_value."row_version",
    'reviewedByMemberId', row_value."reviewed_by_member_id",
    'reviewReason', row_value."review_reason",
    'approvedAt', CASE WHEN row_value."approved_at" IS NULL THEN NULL ELSE to_char(row_value."approved_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
    'archivedAt', CASE WHEN row_value."archived_at" IS NULL THEN NULL ELSE to_char(row_value."archived_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END
  )
$$;

CREATE FUNCTION cw004fa_offer_payload_hash(row_value "commerce_offer")
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT cw004fa_jsonb_hash(cw004fa_offer_payload(row_value))
$$;

CREATE FUNCTION cw004fa_validate_catalog_insert() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  intent_status "CommerceIntentStatus";
  intent_version INTEGER;
  intent_snapshot_hash TEXT;
  adapter_status "CommerceAdapterRequestStatus";
  adapter_version INTEGER;
  adapter_intent_id UUID;
  expected_source_snapshot_hash TEXT;
BEGIN
  IF NEW."status" <> 'DRAFT' OR NEW."row_version" <> 1
     OR NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL
     OR NEW."activated_at" IS NOT NULL OR NEW."retired_at" IS NOT NULL THEN
    RAISE EXCEPTION 'CW004FA_CATALOG_INITIAL_STATE_INVALID' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_initial_state';
  END IF;

  SELECT intent."status", intent."row_version", intent."snapshot_hash"
  INTO intent_status, intent_version, intent_snapshot_hash
  FROM "commerce_intent" intent
  WHERE intent."organization_id" = NEW."organization_id" AND intent."id" = NEW."source_intent_id"
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CW004FA_CATALOG_INTENT_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_catalog_item_intent_reference'; END IF;
  IF intent_status <> 'APPROVED' THEN RAISE EXCEPTION 'CW004FA_CATALOG_INTENT_NOT_APPROVED' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_intent_approved'; END IF;
  IF (NEW."source_intent_version", NEW."source_intent_status", NEW."source_intent_snapshot_hash") IS DISTINCT FROM
     (intent_version, intent_status, intent_snapshot_hash) THEN
    RAISE EXCEPTION 'CW004FA_CATALOG_SOURCE_SNAPSHOT_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_catalog_item_source_snapshot';
  END IF;

  IF NEW."source_adapter_request_id" IS NOT NULL THEN
    SELECT adapter."status", adapter."row_version", adapter."commerce_intent_id"
    INTO adapter_status, adapter_version, adapter_intent_id
    FROM "commerce_adapter_request" adapter
    WHERE adapter."organization_id" = NEW."organization_id" AND adapter."id" = NEW."source_adapter_request_id"
    FOR SHARE;
    IF NOT FOUND OR adapter_intent_id IS DISTINCT FROM NEW."source_intent_id" THEN
      RAISE EXCEPTION 'CW004FA_CATALOG_ADAPTER_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_catalog_item_adapter_reference';
    END IF;
    IF adapter_status <> 'COMPLETED' THEN RAISE EXCEPTION 'CW004FA_CATALOG_ADAPTER_NOT_COMPLETED' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_adapter_completed'; END IF;
    IF (NEW."source_adapter_request_version", NEW."source_adapter_request_status") IS DISTINCT FROM (adapter_version, adapter_status) THEN
      RAISE EXCEPTION 'CW004FA_CATALOG_SOURCE_SNAPSHOT_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_catalog_item_adapter_snapshot';
    END IF;
  END IF;
  expected_source_snapshot_hash := cw004fa_catalog_source_snapshot_hash(NEW);
  IF NEW."source_snapshot_hash" IS DISTINCT FROM expected_source_snapshot_hash THEN
    RAISE EXCEPTION 'CW004FA_CATALOG_SOURCE_HASH_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_catalog_item_source_hash';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_catalog_item_insert_guard" BEFORE INSERT ON "commerce_catalog_item" FOR EACH ROW EXECUTE FUNCTION cw004fa_validate_catalog_insert();

CREATE FUNCTION cw004fa_enforce_catalog_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'CW004FA_CATALOG_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_delete_forbidden'; END IF;
  IF (OLD."id", OLD."organization_id", OLD."source_intent_id", OLD."source_intent_version", OLD."source_intent_status", OLD."source_intent_snapshot_hash", OLD."source_adapter_request_id", OLD."source_adapter_request_version", OLD."source_adapter_request_status", OLD."source_snapshot_hash", OLD."created_at") IS DISTINCT FROM
     (NEW."id", NEW."organization_id", NEW."source_intent_id", NEW."source_intent_version", NEW."source_intent_status", NEW."source_intent_snapshot_hash", NEW."source_adapter_request_id", NEW."source_adapter_request_version", NEW."source_adapter_request_status", NEW."source_snapshot_hash", NEW."created_at") THEN
    RAISE EXCEPTION 'CW004FA_CATALOG_SOURCE_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_source_immutable';
  END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN RAISE EXCEPTION 'CW004FA_CATALOG_VERSION_CONFLICT' USING ERRCODE = '40001', CONSTRAINT = 'commerce_catalog_item_row_version_transition'; END IF;
  IF NEW."source_snapshot_hash" IS DISTINCT FROM cw004fa_catalog_source_snapshot_hash(NEW) THEN
    RAISE EXCEPTION 'CW004FA_CATALOG_SOURCE_HASH_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_catalog_item_source_hash';
  END IF;

  IF OLD."status" = 'DRAFT' AND NEW."status" = 'DRAFT' THEN
    IF NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."activated_at" IS NOT NULL OR NEW."retired_at" IS NOT NULL THEN
      RAISE EXCEPTION 'CW004FA_CATALOG_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_state_transition';
    END IF;
  ELSIF OLD."status" = 'DRAFT' AND NEW."status" = 'PENDING_REVIEW' THEN
    IF (OLD."item_type", OLD."classification_key", OLD."title", OLD."description", OLD."specification_schema", OLD."owner_member_id") IS DISTINCT FROM
       (NEW."item_type", NEW."classification_key", NEW."title", NEW."description", NEW."specification_schema", NEW."owner_member_id")
       OR NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."activated_at" IS NOT NULL OR NEW."retired_at" IS NOT NULL THEN
      RAISE EXCEPTION 'CW004FA_CATALOG_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_state_transition';
    END IF;
  ELSIF OLD."status" = 'PENDING_REVIEW' AND NEW."status" = 'ACTIVE' THEN
    IF (OLD."item_type", OLD."classification_key", OLD."title", OLD."description", OLD."specification_schema", OLD."owner_member_id") IS DISTINCT FROM
       (NEW."item_type", NEW."classification_key", NEW."title", NEW."description", NEW."specification_schema", NEW."owner_member_id")
       OR NEW."reviewed_by_member_id" IS NULL OR NEW."review_reason" IS NULL OR NEW."activated_at" IS NULL OR NEW."retired_at" IS NOT NULL THEN
      RAISE EXCEPTION 'CW004FA_CATALOG_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_state_transition';
    END IF;
  ELSIF OLD."status" = 'PENDING_REVIEW' AND NEW."status" = 'REJECTED' THEN
    IF (OLD."item_type", OLD."classification_key", OLD."title", OLD."description", OLD."specification_schema", OLD."owner_member_id") IS DISTINCT FROM
       (NEW."item_type", NEW."classification_key", NEW."title", NEW."description", NEW."specification_schema", NEW."owner_member_id")
       OR NEW."reviewed_by_member_id" IS NULL OR NEW."review_reason" IS NULL OR NEW."activated_at" IS NOT NULL OR NEW."retired_at" IS NOT NULL THEN
      RAISE EXCEPTION 'CW004FA_CATALOG_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_state_transition';
    END IF;
  ELSIF OLD."status" = 'ACTIVE' AND NEW."status" = 'RETIRED' THEN
    IF (OLD."item_type", OLD."classification_key", OLD."title", OLD."description", OLD."specification_schema", OLD."owner_member_id", OLD."reviewed_by_member_id", OLD."review_reason", OLD."activated_at") IS DISTINCT FROM
       (NEW."item_type", NEW."classification_key", NEW."title", NEW."description", NEW."specification_schema", NEW."owner_member_id", NEW."reviewed_by_member_id", NEW."review_reason", NEW."activated_at")
       OR NEW."retired_at" IS NULL THEN
      RAISE EXCEPTION 'CW004FA_CATALOG_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_state_transition';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM "commerce_offer" offer
      WHERE offer."organization_id" = NEW."organization_id"
        AND offer."catalog_item_id" = NEW."id"
        AND offer."status" IN ('DRAFT', 'READY', 'PENDING_REVIEW', 'APPROVED')
    ) THEN
      RAISE EXCEPTION 'CW004FA_CATALOG_HAS_OPEN_OFFERS' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_open_offer_guard';
    END IF;
  ELSE
    RAISE EXCEPTION 'CW004FA_CATALOG_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_state_transition';
  END IF;
  IF OLD."review_reason" IS NOT NULL AND NEW."review_reason" IS DISTINCT FROM OLD."review_reason" THEN RAISE EXCEPTION 'CW004FA_CATALOG_REVIEW_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'commerce_catalog_item_review_immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_catalog_item_history_guard" BEFORE UPDATE OR DELETE ON "commerce_catalog_item" FOR EACH ROW EXECUTE FUNCTION cw004fa_enforce_catalog_history();

CREATE FUNCTION cw004fa_assert_offer_catalog_current(
  tenant_id UUID, parent_id UUID, frozen_version INTEGER, frozen_source_hash TEXT, frozen_payload_hash TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE parent_status "CommerceCatalogItemStatus"; parent_version INTEGER; parent_source_hash TEXT; parent_payload_hash TEXT;
BEGIN
  SELECT item."status", item."row_version", item."source_snapshot_hash", revision."payload_hash"
  INTO parent_status, parent_version, parent_source_hash, parent_payload_hash
  FROM "commerce_catalog_item" item
  LEFT JOIN "platform_entity_revision" revision
    ON revision."organization_id" = item."organization_id"
   AND revision."entity_type" = 'COMMERCE_CATALOG_ITEM'
   AND revision."entity_id" = item."id"
   AND revision."entity_version" = item."row_version"
  WHERE item."organization_id" = tenant_id AND item."id" = parent_id
  FOR SHARE OF item;
  IF NOT FOUND THEN RAISE EXCEPTION 'CW004FA_OFFER_CATALOG_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_offer_catalog_reference'; END IF;
  IF parent_status <> 'ACTIVE' THEN RAISE EXCEPTION 'CW004FA_OFFER_CATALOG_NOT_ACTIVE' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_catalog_active'; END IF;
  IF parent_payload_hash IS NULL OR (frozen_version, frozen_source_hash, frozen_payload_hash) IS DISTINCT FROM (parent_version, parent_source_hash, parent_payload_hash) THEN
    RAISE EXCEPTION 'CW004FA_OFFER_CATALOG_STALE' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_catalog_snapshot';
  END IF;
END $$;

CREATE FUNCTION cw004fa_validate_offer_insert() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" <> 'DRAFT' OR NEW."row_version" <> 1
     OR NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL
     OR NEW."approved_at" IS NOT NULL OR NEW."archived_at" IS NOT NULL THEN
    RAISE EXCEPTION 'CW004FA_OFFER_INITIAL_STATE_INVALID' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_initial_state';
  END IF;
  PERFORM cw004fa_assert_offer_catalog_current(NEW."organization_id", NEW."catalog_item_id", NEW."catalog_item_version", NEW."catalog_item_source_snapshot_hash", NEW."catalog_item_payload_hash");
  IF NEW."catalog_snapshot_hash" IS DISTINCT FROM cw004fa_offer_catalog_snapshot_hash(NEW) THEN
    RAISE EXCEPTION 'CW004FA_OFFER_CATALOG_HASH_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_offer_catalog_snapshot_hash';
  END IF;
  IF NEW."offer_content_hash" IS DISTINCT FROM cw004fa_offer_content_hash(NEW) THEN
    RAISE EXCEPTION 'CW004FA_OFFER_CONTENT_HASH_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_offer_content_hash';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_offer_insert_guard" BEFORE INSERT ON "commerce_offer" FOR EACH ROW EXECUTE FUNCTION cw004fa_validate_offer_insert();

CREATE FUNCTION cw004fa_enforce_offer_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'CW004FA_OFFER_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_delete_forbidden'; END IF;
  IF (OLD."id", OLD."organization_id", OLD."catalog_item_id", OLD."catalog_item_version", OLD."catalog_item_status", OLD."catalog_item_source_snapshot_hash", OLD."catalog_item_payload_hash", OLD."catalog_snapshot_hash", OLD."created_at") IS DISTINCT FROM
     (NEW."id", NEW."organization_id", NEW."catalog_item_id", NEW."catalog_item_version", NEW."catalog_item_status", NEW."catalog_item_source_snapshot_hash", NEW."catalog_item_payload_hash", NEW."catalog_snapshot_hash", NEW."created_at") THEN
    RAISE EXCEPTION 'CW004FA_OFFER_SOURCE_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_source_immutable';
  END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN RAISE EXCEPTION 'CW004FA_OFFER_VERSION_CONFLICT' USING ERRCODE = '40001', CONSTRAINT = 'commerce_offer_row_version_transition'; END IF;
  IF NEW."catalog_snapshot_hash" IS DISTINCT FROM cw004fa_offer_catalog_snapshot_hash(NEW) THEN
    RAISE EXCEPTION 'CW004FA_OFFER_CATALOG_HASH_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_offer_catalog_snapshot_hash';
  END IF;
  IF NEW."offer_content_hash" IS DISTINCT FROM cw004fa_offer_content_hash(NEW) THEN
    RAISE EXCEPTION 'CW004FA_OFFER_CONTENT_HASH_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_offer_content_hash';
  END IF;

  IF OLD."status" = 'DRAFT' AND NEW."status" = 'DRAFT' THEN
    IF NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."approved_at" IS NOT NULL OR NEW."archived_at" IS NOT NULL THEN
      RAISE EXCEPTION 'CW004FA_OFFER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_state_transition';
    END IF;
  ELSIF OLD."status" = 'DRAFT' AND NEW."status" = 'READY' THEN
    IF (OLD."offer_type", OLD."fulfillment_model", OLD."title", OLD."summary", OLD."scope_of_supply", OLD."eligibility_criteria", OLD."service_level_terms", OLD."customer_responsibilities", OLD."provider_responsibilities", OLD."exclusions", OLD."owner_member_id", OLD."offer_content_hash") IS DISTINCT FROM
       (NEW."offer_type", NEW."fulfillment_model", NEW."title", NEW."summary", NEW."scope_of_supply", NEW."eligibility_criteria", NEW."service_level_terms", NEW."customer_responsibilities", NEW."provider_responsibilities", NEW."exclusions", NEW."owner_member_id", NEW."offer_content_hash") THEN
      RAISE EXCEPTION 'CW004FA_OFFER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_state_transition';
    END IF;
    PERFORM cw004fa_assert_offer_catalog_current(NEW."organization_id", NEW."catalog_item_id", NEW."catalog_item_version", NEW."catalog_item_source_snapshot_hash", NEW."catalog_item_payload_hash");
  ELSIF OLD."status" = 'READY' AND NEW."status" = 'PENDING_REVIEW' THEN
    IF (OLD."offer_type", OLD."fulfillment_model", OLD."title", OLD."summary", OLD."scope_of_supply", OLD."eligibility_criteria", OLD."service_level_terms", OLD."customer_responsibilities", OLD."provider_responsibilities", OLD."exclusions", OLD."owner_member_id", OLD."offer_content_hash") IS DISTINCT FROM
       (NEW."offer_type", NEW."fulfillment_model", NEW."title", NEW."summary", NEW."scope_of_supply", NEW."eligibility_criteria", NEW."service_level_terms", NEW."customer_responsibilities", NEW."provider_responsibilities", NEW."exclusions", NEW."owner_member_id", NEW."offer_content_hash") THEN
      RAISE EXCEPTION 'CW004FA_OFFER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_state_transition';
    END IF;
    PERFORM cw004fa_assert_offer_catalog_current(NEW."organization_id", NEW."catalog_item_id", NEW."catalog_item_version", NEW."catalog_item_source_snapshot_hash", NEW."catalog_item_payload_hash");
  ELSIF OLD."status" = 'PENDING_REVIEW' AND NEW."status" IN ('APPROVED', 'REJECTED') THEN
    IF (OLD."offer_type", OLD."fulfillment_model", OLD."title", OLD."summary", OLD."scope_of_supply", OLD."eligibility_criteria", OLD."service_level_terms", OLD."customer_responsibilities", OLD."provider_responsibilities", OLD."exclusions", OLD."owner_member_id", OLD."offer_content_hash") IS DISTINCT FROM
       (NEW."offer_type", NEW."fulfillment_model", NEW."title", NEW."summary", NEW."scope_of_supply", NEW."eligibility_criteria", NEW."service_level_terms", NEW."customer_responsibilities", NEW."provider_responsibilities", NEW."exclusions", NEW."owner_member_id", NEW."offer_content_hash")
       OR NEW."reviewed_by_member_id" IS NULL OR NEW."review_reason" IS NULL THEN
      RAISE EXCEPTION 'CW004FA_OFFER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_state_transition';
    END IF;
    IF NEW."status" = 'APPROVED' THEN
      PERFORM cw004fa_assert_offer_catalog_current(NEW."organization_id", NEW."catalog_item_id", NEW."catalog_item_version", NEW."catalog_item_source_snapshot_hash", NEW."catalog_item_payload_hash");
      IF NEW."approved_at" IS NULL OR NEW."archived_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FA_OFFER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_state_transition'; END IF;
    ELSIF NEW."approved_at" IS NOT NULL OR NEW."archived_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FA_OFFER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_state_transition'; END IF;
  ELSIF OLD."status" = 'APPROVED' AND NEW."status" = 'ARCHIVED' THEN
    IF (OLD."offer_type", OLD."fulfillment_model", OLD."title", OLD."summary", OLD."scope_of_supply", OLD."eligibility_criteria", OLD."service_level_terms", OLD."customer_responsibilities", OLD."provider_responsibilities", OLD."exclusions", OLD."owner_member_id", OLD."offer_content_hash", OLD."reviewed_by_member_id", OLD."review_reason", OLD."approved_at") IS DISTINCT FROM
       (NEW."offer_type", NEW."fulfillment_model", NEW."title", NEW."summary", NEW."scope_of_supply", NEW."eligibility_criteria", NEW."service_level_terms", NEW."customer_responsibilities", NEW."provider_responsibilities", NEW."exclusions", NEW."owner_member_id", NEW."offer_content_hash", NEW."reviewed_by_member_id", NEW."review_reason", NEW."approved_at")
       OR NEW."archived_at" IS NULL THEN
      RAISE EXCEPTION 'CW004FA_OFFER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_state_transition';
    END IF;
  ELSE
    RAISE EXCEPTION 'CW004FA_OFFER_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_state_transition';
  END IF;
  IF OLD."review_reason" IS NOT NULL AND NEW."review_reason" IS DISTINCT FROM OLD."review_reason" THEN RAISE EXCEPTION 'CW004FA_OFFER_REVIEW_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'commerce_offer_review_immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_offer_history_guard" BEFORE UPDATE OR DELETE ON "commerce_offer" FOR EACH ROW EXECUTE FUNCTION cw004fa_enforce_offer_history();

CREATE FUNCTION cw004fa_verify_catalog_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE expected_hash TEXT; actual_hash TEXT;
BEGIN
  expected_hash := cw004fa_catalog_payload_hash(NEW);
  SELECT revision."payload_hash" INTO actual_hash
    FROM "platform_entity_revision" revision
    WHERE revision."organization_id" = NEW."organization_id"
      AND revision."entity_type" = 'COMMERCE_CATALOG_ITEM'
      AND revision."entity_id" = NEW."id"
      AND revision."entity_version" = NEW."row_version";
  IF actual_hash IS DISTINCT FROM expected_hash THEN
    RAISE EXCEPTION 'CW004FA_CATALOG_REVISION_HASH_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_catalog_item_revision_hash';
  END IF;
  RETURN NEW;
END $$;

CREATE CONSTRAINT TRIGGER "commerce_catalog_item_revision_guard"
AFTER INSERT OR UPDATE ON "commerce_catalog_item"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cw004fa_verify_catalog_revision();

CREATE FUNCTION cw004fa_verify_offer_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "platform_entity_revision" revision
    WHERE revision."organization_id" = NEW."organization_id"
      AND revision."entity_type" = 'COMMERCE_OFFER'
      AND revision."entity_id" = NEW."id"
      AND revision."entity_version" = NEW."row_version"
      AND revision."payload_hash" = cw004fa_offer_payload_hash(NEW)
  ) THEN
    RAISE EXCEPTION 'CW004FA_OFFER_REVISION_HASH_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_offer_revision_hash';
  END IF;
  RETURN NEW;
END $$;

CREATE CONSTRAINT TRIGGER "commerce_offer_revision_guard"
AFTER INSERT OR UPDATE ON "commerce_offer"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cw004fa_verify_offer_revision();

DO $$ DECLARE tenant_table TEXT; BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['commerce_catalog_item', 'commerce_offer'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO omnicommerce_app USING (organization_id = platform_current_tenant_id()) WITH CHECK (organization_id = platform_current_tenant_id())', 'tenant_isolation_' || tenant_table, tenant_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO omnicommerce_app', tenant_table);
  END LOOP;
END $$;

INSERT INTO "permission" ("key", "description") VALUES
  ('commerce-catalog:view', 'Read governed internal Commercial Catalog Items.'),
  ('commerce-catalog:manage', 'Create, update, submit and retire governed internal Commercial Catalog Items.'),
  ('commerce-catalog:review', 'Activate or reject governed internal Commercial Catalog Items.'),
  ('commerce-offer:view', 'Read governed internal Commercial Offer Definitions.'),
  ('commerce-offer:manage', 'Create, update, prepare, submit and archive governed internal Commercial Offer Definitions.'),
  ('commerce-offer:review', 'Approve or reject governed internal Commercial Offer Definitions.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-catalog:view')) inherited(permission_key)
WHERE legacy."permission_key" = 'commerce-intent:view'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-catalog:view'), ('commerce-catalog:manage')) inherited(permission_key)
WHERE legacy."permission_key" = 'commerce-intent:manage'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-catalog:view'), ('commerce-catalog:review')) inherited(permission_key)
WHERE legacy."permission_key" = 'commerce-intent:review'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-offer:view')) inherited(permission_key)
WHERE legacy."permission_key" = 'commerce-adapter:view'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-offer:view'), ('commerce-offer:manage')) inherited(permission_key)
WHERE legacy."permission_key" = 'commerce-adapter:manage'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-offer:view'), ('commerce-offer:review')) inherited(permission_key)
WHERE legacy."permission_key" = 'commerce-adapter:review'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id", "role_id", "permission_key")
SELECT legacy."organization_id", legacy."role_id", inherited.permission_key
FROM "role_permission" legacy CROSS JOIN (VALUES
  ('commerce-catalog:view'), ('commerce-catalog:manage'), ('commerce-catalog:review'),
  ('commerce-offer:view'), ('commerce-offer:manage'), ('commerce-offer:review')
) inherited(permission_key)
WHERE legacy."permission_key" = 'governance:manage'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;
