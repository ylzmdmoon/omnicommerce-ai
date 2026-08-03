-- CW-004F-B: governed internal pricing and capacity definitions only.
-- No quotation, order, reservation, inventory, payment, or external execution is introduced.

CREATE TYPE "CommercePricingModel" AS ENUM ('FIXED', 'TIERED', 'USAGE_BASED', 'QUOTE_ONLY', 'INTERNAL_TRANSFER', 'OTHER');
CREATE TYPE "CommercePriceDefinitionStatus" AS ENUM ('DRAFT', 'READY', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'ARCHIVED');
CREATE TYPE "CommerceCapacityModel" AS ENUM ('FINITE', 'UNLIMITED', 'MANUAL_APPROVAL', 'OTHER');
CREATE TYPE "CommerceCapacityPlanStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'ACTIVE', 'REJECTED', 'RETIRED');

CREATE TABLE "commerce_price_definition" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "offer_id" UUID NOT NULL,
  "price_key" TEXT NOT NULL,
  "pricing_model" "CommercePricingModel" NOT NULL,
  "currency_code" CHAR(3),
  "amount_minor" BIGINT,
  "billing_unit_key" TEXT,
  "pricing_terms" JSONB NOT NULL,
  "valid_from" TIMESTAMPTZ(6),
  "valid_until" TIMESTAMPTZ(6),
  "owner_member_id" UUID NOT NULL,
  "status" "CommercePriceDefinitionStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "offer_version" INTEGER NOT NULL,
  "offer_status" "CommerceOfferStatus" NOT NULL,
  "offer_content_hash" TEXT NOT NULL,
  "offer_catalog_snapshot_hash" TEXT NOT NULL,
  "offer_snapshot_hash" TEXT NOT NULL,
  "price_content_hash" TEXT NOT NULL,
  "reviewed_by_member_id" UUID,
  "review_reason" TEXT,
  "approved_at" TIMESTAMPTZ(6),
  "archived_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_price_definition_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_price_definition_key_check" CHECK ("price_key" ~ '^[a-z][a-z0-9._-]{0,99}$'),
  CONSTRAINT "commerce_price_definition_currency_check" CHECK ("currency_code" IS NULL OR "currency_code" ~ '^[A-Z]{3}$'),
  CONSTRAINT "commerce_price_definition_billing_unit_check" CHECK ("billing_unit_key" IS NULL OR "billing_unit_key" ~ '^[a-z][a-z0-9._-]{0,99}$'),
  CONSTRAINT "commerce_price_definition_terms_check" CHECK (jsonb_typeof("pricing_terms") = 'object'),
  CONSTRAINT "commerce_price_definition_window_check" CHECK ("valid_until" IS NULL OR "valid_from" IS NULL OR "valid_until" > "valid_from"),
  CONSTRAINT "commerce_price_definition_model_check" CHECK (
    ("pricing_model" = 'FIXED' AND "currency_code" IS NOT NULL AND "amount_minor" > 0)
    OR ("pricing_model" = 'INTERNAL_TRANSFER' AND "currency_code" IS NOT NULL AND "amount_minor" >= 0)
    OR ("pricing_model" = 'TIERED' AND "currency_code" IS NOT NULL AND "amount_minor" IS NULL AND "pricing_terms" <> '{}'::jsonb)
    OR ("pricing_model" = 'USAGE_BASED' AND "currency_code" IS NOT NULL AND "billing_unit_key" IS NOT NULL AND "pricing_terms" <> '{}'::jsonb)
    OR ("pricing_model" = 'QUOTE_ONLY' AND "currency_code" IS NULL AND "amount_minor" IS NULL AND "pricing_terms" <> '{}'::jsonb)
    OR ("pricing_model" = 'OTHER' AND "pricing_terms" <> '{}'::jsonb AND (("currency_code" IS NULL AND "amount_minor" IS NULL) OR ("currency_code" IS NOT NULL AND "amount_minor" IS NOT NULL)))
  ),
  CONSTRAINT "commerce_price_definition_snapshot_check" CHECK (
    "offer_version" > 0 AND "offer_status" = 'APPROVED'
    AND "offer_content_hash" ~ '^[0-9a-f]{64}$'
    AND "offer_catalog_snapshot_hash" ~ '^[0-9a-f]{64}$'
    AND "offer_snapshot_hash" ~ '^[0-9a-f]{64}$'
    AND "price_content_hash" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "commerce_price_definition_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "commerce_price_definition_reason_check" CHECK ("review_reason" IS NULL OR (length("review_reason") BETWEEN 1 AND 2000 AND "review_reason" = normalize(btrim("review_reason"), NFKC))),
  CONSTRAINT "commerce_price_definition_lifecycle_check" CHECK (
    ("status" IN ('DRAFT', 'READY', 'PENDING_REVIEW') AND "reviewed_by_member_id" IS NULL AND "review_reason" IS NULL AND "approved_at" IS NULL AND "archived_at" IS NULL)
    OR ("status" = 'APPROVED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "approved_at" IS NOT NULL AND "archived_at" IS NULL)
    OR ("status" = 'REJECTED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "approved_at" IS NULL AND "archived_at" IS NULL)
    OR ("status" = 'ARCHIVED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "approved_at" IS NOT NULL AND "archived_at" IS NOT NULL)
  )
);

CREATE TABLE "commerce_capacity_plan" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "offer_id" UUID NOT NULL,
  "capacity_key" TEXT NOT NULL,
  "capacity_model" "CommerceCapacityModel" NOT NULL,
  "capacity_unit_key" TEXT NOT NULL,
  "capacity_limit" NUMERIC(30,6),
  "window_start" TIMESTAMPTZ(6),
  "window_end" TIMESTAMPTZ(6),
  "capacity_terms" JSONB NOT NULL,
  "owner_member_id" UUID NOT NULL,
  "status" "CommerceCapacityPlanStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "offer_version" INTEGER NOT NULL,
  "offer_status" "CommerceOfferStatus" NOT NULL,
  "offer_content_hash" TEXT NOT NULL,
  "offer_catalog_snapshot_hash" TEXT NOT NULL,
  "offer_snapshot_hash" TEXT NOT NULL,
  "capacity_content_hash" TEXT NOT NULL,
  "reviewed_by_member_id" UUID,
  "review_reason" TEXT,
  "activated_at" TIMESTAMPTZ(6),
  "retired_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_capacity_plan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_capacity_plan_key_check" CHECK ("capacity_key" ~ '^[a-z][a-z0-9._-]{0,99}$'),
  CONSTRAINT "commerce_capacity_plan_unit_check" CHECK ("capacity_unit_key" ~ '^[a-z][a-z0-9._-]{0,99}$'),
  CONSTRAINT "commerce_capacity_plan_terms_check" CHECK (jsonb_typeof("capacity_terms") = 'object'),
  CONSTRAINT "commerce_capacity_plan_window_check" CHECK ("window_end" IS NULL OR "window_start" IS NULL OR "window_end" > "window_start"),
  CONSTRAINT "commerce_capacity_plan_model_check" CHECK (
    ("capacity_model" = 'FINITE' AND "capacity_limit" > 0)
    OR ("capacity_model" IN ('UNLIMITED', 'MANUAL_APPROVAL') AND "capacity_limit" IS NULL)
    OR ("capacity_model" = 'OTHER' AND "capacity_terms" <> '{}'::jsonb AND ("capacity_limit" IS NULL OR "capacity_limit" > 0))
  ),
  CONSTRAINT "commerce_capacity_plan_snapshot_check" CHECK (
    "offer_version" > 0 AND "offer_status" = 'APPROVED'
    AND "offer_content_hash" ~ '^[0-9a-f]{64}$'
    AND "offer_catalog_snapshot_hash" ~ '^[0-9a-f]{64}$'
    AND "offer_snapshot_hash" ~ '^[0-9a-f]{64}$'
    AND "capacity_content_hash" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "commerce_capacity_plan_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "commerce_capacity_plan_reason_check" CHECK ("review_reason" IS NULL OR (length("review_reason") BETWEEN 1 AND 2000 AND "review_reason" = normalize(btrim("review_reason"), NFKC))),
  CONSTRAINT "commerce_capacity_plan_lifecycle_check" CHECK (
    ("status" IN ('DRAFT', 'PENDING_REVIEW') AND "reviewed_by_member_id" IS NULL AND "review_reason" IS NULL AND "activated_at" IS NULL AND "retired_at" IS NULL)
    OR ("status" = 'ACTIVE' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "activated_at" IS NOT NULL AND "retired_at" IS NULL)
    OR ("status" = 'REJECTED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "activated_at" IS NULL AND "retired_at" IS NULL)
    OR ("status" = 'RETIRED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "activated_at" IS NOT NULL AND "retired_at" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "commerce_price_definition_org_id_key" ON "commerce_price_definition"("organization_id", "id");
CREATE INDEX "commerce_price_definition_org_offer_status_idx" ON "commerce_price_definition"("organization_id", "offer_id", "status", "created_at", "id");
CREATE UNIQUE INDEX "commerce_price_definition_open_key" ON "commerce_price_definition"("organization_id", "offer_id", "price_key") WHERE "status" IN ('DRAFT', 'READY', 'PENDING_REVIEW', 'APPROVED');
CREATE UNIQUE INDEX "commerce_capacity_plan_org_id_key" ON "commerce_capacity_plan"("organization_id", "id");
CREATE INDEX "commerce_capacity_plan_org_offer_status_idx" ON "commerce_capacity_plan"("organization_id", "offer_id", "status", "created_at", "id");
CREATE UNIQUE INDEX "commerce_capacity_plan_open_key" ON "commerce_capacity_plan"("organization_id", "offer_id", "capacity_key") WHERE "status" IN ('DRAFT', 'PENDING_REVIEW', 'ACTIVE');

ALTER TABLE "commerce_price_definition"
  ADD CONSTRAINT "commerce_price_definition_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_price_definition_org_offer_fkey" FOREIGN KEY ("organization_id", "offer_id") REFERENCES "commerce_offer"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_price_definition_org_owner_fkey" FOREIGN KEY ("organization_id", "owner_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_price_definition_org_reviewer_fkey" FOREIGN KEY ("organization_id", "reviewed_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "commerce_capacity_plan"
  ADD CONSTRAINT "commerce_capacity_plan_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_capacity_plan_org_offer_fkey" FOREIGN KEY ("organization_id", "offer_id") REFERENCES "commerce_offer"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_capacity_plan_org_owner_fkey" FOREIGN KEY ("organization_id", "owner_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_capacity_plan_org_reviewer_fkey" FOREIGN KEY ("organization_id", "reviewed_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Reuse the canonical JSON and SHA-256 implementation established by CW-004F-A.
CREATE FUNCTION cw004fb_offer_snapshot(offer_id UUID, offer_version INTEGER, offer_status "CommerceOfferStatus", offer_content_hash TEXT, offer_catalog_snapshot_hash TEXT)
RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object('offerId', offer_id, 'offerVersion', offer_version, 'offerStatus', offer_status, 'offerContentHash', offer_content_hash, 'offerCatalogSnapshotHash', offer_catalog_snapshot_hash)
$$;
CREATE FUNCTION cw004fb_offer_snapshot_hash(offer_id UUID, offer_version INTEGER, offer_status "CommerceOfferStatus", offer_content_hash TEXT, offer_catalog_snapshot_hash TEXT)
RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(cw004fb_offer_snapshot(offer_id, offer_version, offer_status, offer_content_hash, offer_catalog_snapshot_hash))
$$;

CREATE FUNCTION cw004fb_timestamp_text(value TIMESTAMPTZ) RETURNS TEXT LANGUAGE SQL IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN value IS NULL THEN NULL ELSE to_char(value AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END
$$;
CREATE FUNCTION cw004fb_decimal_text(value NUMERIC) RETURNS TEXT LANGUAGE SQL IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN value IS NULL THEN NULL WHEN value = 0 THEN '0' ELSE trim_scale(value)::text END
$$;

CREATE FUNCTION cw004fb_price_content(row_value "commerce_price_definition") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object('priceKey', row_value."price_key", 'pricingModel', row_value."pricing_model", 'currencyCode', btrim(row_value."currency_code"), 'amountMinor', CASE WHEN row_value."amount_minor" IS NULL THEN NULL ELSE row_value."amount_minor"::text END, 'billingUnitKey', row_value."billing_unit_key", 'pricingTerms', row_value."pricing_terms", 'validFrom', cw004fb_timestamp_text(row_value."valid_from"), 'validUntil', cw004fb_timestamp_text(row_value."valid_until"), 'ownerMemberId', row_value."owner_member_id")
$$;
CREATE FUNCTION cw004fb_price_content_hash(row_value "commerce_price_definition") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$ SELECT cw004fa_jsonb_hash(cw004fb_price_content(row_value)) $$;
CREATE FUNCTION cw004fb_capacity_content(row_value "commerce_capacity_plan") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object('capacityKey', row_value."capacity_key", 'capacityModel', row_value."capacity_model", 'capacityUnitKey', row_value."capacity_unit_key", 'capacityLimit', cw004fb_decimal_text(row_value."capacity_limit"), 'windowStart', cw004fb_timestamp_text(row_value."window_start"), 'windowEnd', cw004fb_timestamp_text(row_value."window_end"), 'capacityTerms', row_value."capacity_terms", 'ownerMemberId', row_value."owner_member_id")
$$;
CREATE FUNCTION cw004fb_capacity_content_hash(row_value "commerce_capacity_plan") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$ SELECT cw004fa_jsonb_hash(cw004fb_capacity_content(row_value)) $$;

CREATE FUNCTION cw004fb_price_payload(row_value "commerce_price_definition") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object('id', row_value."id", 'offerId', row_value."offer_id", 'offerVersion', row_value."offer_version", 'offerStatus', row_value."offer_status", 'offerContentHash', row_value."offer_content_hash", 'offerCatalogSnapshotHash', row_value."offer_catalog_snapshot_hash", 'offerSnapshotHash', row_value."offer_snapshot_hash", 'priceContentHash', row_value."price_content_hash", 'priceKey', row_value."price_key", 'pricingModel', row_value."pricing_model", 'currencyCode', btrim(row_value."currency_code"), 'amountMinor', CASE WHEN row_value."amount_minor" IS NULL THEN NULL ELSE row_value."amount_minor"::text END, 'billingUnitKey', row_value."billing_unit_key", 'pricingTerms', row_value."pricing_terms", 'validFrom', cw004fb_timestamp_text(row_value."valid_from"), 'validUntil', cw004fb_timestamp_text(row_value."valid_until"), 'ownerMemberId', row_value."owner_member_id", 'status', row_value."status", 'aggregateVersion', row_value."row_version", 'reviewedByMemberId', row_value."reviewed_by_member_id", 'reviewReason', row_value."review_reason", 'approvedAt', cw004fb_timestamp_text(row_value."approved_at"), 'archivedAt', cw004fb_timestamp_text(row_value."archived_at"))
$$;
CREATE FUNCTION cw004fb_price_payload_hash(row_value "commerce_price_definition") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$ SELECT cw004fa_jsonb_hash(cw004fb_price_payload(row_value)) $$;
CREATE FUNCTION cw004fb_capacity_payload(row_value "commerce_capacity_plan") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object('id', row_value."id", 'offerId', row_value."offer_id", 'offerVersion', row_value."offer_version", 'offerStatus', row_value."offer_status", 'offerContentHash', row_value."offer_content_hash", 'offerCatalogSnapshotHash', row_value."offer_catalog_snapshot_hash", 'offerSnapshotHash', row_value."offer_snapshot_hash", 'capacityContentHash', row_value."capacity_content_hash", 'capacityKey', row_value."capacity_key", 'capacityModel', row_value."capacity_model", 'capacityUnitKey', row_value."capacity_unit_key", 'capacityLimit', cw004fb_decimal_text(row_value."capacity_limit"), 'windowStart', cw004fb_timestamp_text(row_value."window_start"), 'windowEnd', cw004fb_timestamp_text(row_value."window_end"), 'capacityTerms', row_value."capacity_terms", 'ownerMemberId', row_value."owner_member_id", 'status', row_value."status", 'aggregateVersion', row_value."row_version", 'reviewedByMemberId', row_value."reviewed_by_member_id", 'reviewReason', row_value."review_reason", 'activatedAt', cw004fb_timestamp_text(row_value."activated_at"), 'retiredAt', cw004fb_timestamp_text(row_value."retired_at"))
$$;
CREATE FUNCTION cw004fb_capacity_payload_hash(row_value "commerce_capacity_plan") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$ SELECT cw004fa_jsonb_hash(cw004fb_capacity_payload(row_value)) $$;

CREATE FUNCTION cw004fb_assert_offer_current(tenant_id UUID, parent_id UUID, frozen_version INTEGER, frozen_content_hash TEXT, frozen_catalog_hash TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE parent_status "CommerceOfferStatus"; parent_version INTEGER; parent_content_hash TEXT; parent_catalog_hash TEXT;
BEGIN
  SELECT offer."status", offer."row_version", offer."offer_content_hash", offer."catalog_snapshot_hash" INTO parent_status, parent_version, parent_content_hash, parent_catalog_hash
  FROM "commerce_offer" offer WHERE offer."organization_id" = tenant_id AND offer."id" = parent_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CW004FB_OFFER_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_pricing_capacity_offer_reference'; END IF;
  IF parent_status <> 'APPROVED' THEN RAISE EXCEPTION 'CW004FB_OFFER_NOT_APPROVED' USING ERRCODE = '55000', CONSTRAINT = 'commerce_pricing_capacity_offer_approved'; END IF;
  IF (frozen_version, frozen_content_hash, frozen_catalog_hash) IS DISTINCT FROM (parent_version, parent_content_hash, parent_catalog_hash) THEN RAISE EXCEPTION 'CW004FB_OFFER_SNAPSHOT_STALE' USING ERRCODE = '55000', CONSTRAINT = 'commerce_pricing_capacity_offer_snapshot'; END IF;
END $$;

CREATE FUNCTION cw004fb_validate_price_insert() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" <> 'DRAFT' OR NEW."row_version" <> 1 OR NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."approved_at" IS NOT NULL OR NEW."archived_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FB_PRICE_INITIAL_STATE_INVALID' USING ERRCODE = '55000', CONSTRAINT = 'commerce_price_definition_initial_state'; END IF;
  PERFORM cw004fb_assert_offer_current(NEW."organization_id", NEW."offer_id", NEW."offer_version", NEW."offer_content_hash", NEW."offer_catalog_snapshot_hash");
  IF NEW."offer_snapshot_hash" IS DISTINCT FROM cw004fb_offer_snapshot_hash(NEW."offer_id", NEW."offer_version", NEW."offer_status", NEW."offer_content_hash", NEW."offer_catalog_snapshot_hash") THEN RAISE EXCEPTION 'CW004FB_PRICE_OFFER_HASH_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_price_definition_offer_hash'; END IF;
  IF NEW."price_content_hash" IS DISTINCT FROM cw004fb_price_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FB_PRICE_CONTENT_HASH_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_price_definition_content_hash'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_price_definition_insert_guard" BEFORE INSERT ON "commerce_price_definition" FOR EACH ROW EXECUTE FUNCTION cw004fb_validate_price_insert();

CREATE FUNCTION cw004fb_validate_capacity_insert() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" <> 'DRAFT' OR NEW."row_version" <> 1 OR NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."activated_at" IS NOT NULL OR NEW."retired_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FB_CAPACITY_INITIAL_STATE_INVALID' USING ERRCODE = '55000', CONSTRAINT = 'commerce_capacity_plan_initial_state'; END IF;
  PERFORM cw004fb_assert_offer_current(NEW."organization_id", NEW."offer_id", NEW."offer_version", NEW."offer_content_hash", NEW."offer_catalog_snapshot_hash");
  IF NEW."offer_snapshot_hash" IS DISTINCT FROM cw004fb_offer_snapshot_hash(NEW."offer_id", NEW."offer_version", NEW."offer_status", NEW."offer_content_hash", NEW."offer_catalog_snapshot_hash") THEN RAISE EXCEPTION 'CW004FB_CAPACITY_OFFER_HASH_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_capacity_plan_offer_hash'; END IF;
  IF NEW."capacity_content_hash" IS DISTINCT FROM cw004fb_capacity_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FB_CAPACITY_CONTENT_HASH_INVALID' USING ERRCODE = '23514', CONSTRAINT = 'commerce_capacity_plan_content_hash'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_capacity_plan_insert_guard" BEFORE INSERT ON "commerce_capacity_plan" FOR EACH ROW EXECUTE FUNCTION cw004fb_validate_capacity_insert();

CREATE FUNCTION cw004fb_enforce_price_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'CW004FB_PRICE_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'commerce_price_definition_delete_forbidden'; END IF;
  IF (OLD."id", OLD."organization_id", OLD."offer_id", OLD."offer_version", OLD."offer_status", OLD."offer_content_hash", OLD."offer_catalog_snapshot_hash", OLD."offer_snapshot_hash", OLD."created_at") IS DISTINCT FROM (NEW."id", NEW."organization_id", NEW."offer_id", NEW."offer_version", NEW."offer_status", NEW."offer_content_hash", NEW."offer_catalog_snapshot_hash", NEW."offer_snapshot_hash", NEW."created_at") THEN RAISE EXCEPTION 'CW004FB_PRICE_SOURCE_IMMUTABLE' USING ERRCODE = '55000', CONSTRAINT = 'commerce_price_definition_source_immutable'; END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN RAISE EXCEPTION 'CW004FB_PRICE_VERSION_CONFLICT' USING ERRCODE = '40001', CONSTRAINT = 'commerce_price_definition_row_version_transition'; END IF;
  IF NEW."offer_snapshot_hash" IS DISTINCT FROM cw004fb_offer_snapshot_hash(NEW."offer_id", NEW."offer_version", NEW."offer_status", NEW."offer_content_hash", NEW."offer_catalog_snapshot_hash") THEN RAISE EXCEPTION 'CW004FB_PRICE_OFFER_HASH_INVALID' USING ERRCODE = '23514'; END IF;
  IF NEW."price_content_hash" IS DISTINCT FROM cw004fb_price_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FB_PRICE_CONTENT_HASH_INVALID' USING ERRCODE = '23514'; END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'DRAFT' THEN
    IF NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."approved_at" IS NOT NULL OR NEW."archived_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FB_PRICE_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
  ELSIF OLD."status" = 'DRAFT' AND NEW."status" = 'READY' THEN
    IF (OLD."price_key",OLD."pricing_model",OLD."currency_code",OLD."amount_minor",OLD."billing_unit_key",OLD."pricing_terms",OLD."valid_from",OLD."valid_until",OLD."owner_member_id",OLD."price_content_hash") IS DISTINCT FROM (NEW."price_key",NEW."pricing_model",NEW."currency_code",NEW."amount_minor",NEW."billing_unit_key",NEW."pricing_terms",NEW."valid_from",NEW."valid_until",NEW."owner_member_id",NEW."price_content_hash") THEN RAISE EXCEPTION 'CW004FB_PRICE_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
    PERFORM cw004fb_assert_offer_current(NEW."organization_id",NEW."offer_id",NEW."offer_version",NEW."offer_content_hash",NEW."offer_catalog_snapshot_hash");
  ELSIF OLD."status" = 'READY' AND NEW."status" = 'PENDING_REVIEW' THEN
    IF cw004fb_price_content(OLD) IS DISTINCT FROM cw004fb_price_content(NEW) THEN RAISE EXCEPTION 'CW004FB_PRICE_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
    PERFORM cw004fb_assert_offer_current(NEW."organization_id",NEW."offer_id",NEW."offer_version",NEW."offer_content_hash",NEW."offer_catalog_snapshot_hash");
  ELSIF OLD."status" = 'PENDING_REVIEW' AND NEW."status" IN ('APPROVED','REJECTED') THEN
    IF cw004fb_price_content(OLD) IS DISTINCT FROM cw004fb_price_content(NEW) OR NEW."reviewed_by_member_id" IS NULL OR NEW."review_reason" IS NULL THEN RAISE EXCEPTION 'CW004FB_PRICE_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
    IF NEW."status" = 'APPROVED' THEN
      PERFORM cw004fb_assert_offer_current(NEW."organization_id",NEW."offer_id",NEW."offer_version",NEW."offer_content_hash",NEW."offer_catalog_snapshot_hash");
      IF NEW."approved_at" IS NULL OR NEW."archived_at" IS NOT NULL OR (NEW."valid_until" IS NOT NULL AND NEW."valid_until" < CURRENT_TIMESTAMP) THEN RAISE EXCEPTION 'CW004FB_PRICE_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
    ELSIF NEW."approved_at" IS NOT NULL OR NEW."archived_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FB_PRICE_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
  ELSIF OLD."status" = 'APPROVED' AND NEW."status" = 'ARCHIVED' THEN
    IF cw004fb_price_content(OLD) IS DISTINCT FROM cw004fb_price_content(NEW) OR (OLD."reviewed_by_member_id",OLD."review_reason",OLD."approved_at") IS DISTINCT FROM (NEW."reviewed_by_member_id",NEW."review_reason",NEW."approved_at") OR NEW."archived_at" IS NULL THEN RAISE EXCEPTION 'CW004FB_PRICE_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
  ELSE RAISE EXCEPTION 'CW004FB_PRICE_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_price_definition_state_transition'; END IF;
  IF OLD."review_reason" IS NOT NULL AND NEW."review_reason" IS DISTINCT FROM OLD."review_reason" THEN RAISE EXCEPTION 'CW004FB_PRICE_REVIEW_IMMUTABLE' USING ERRCODE = '55000'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_price_definition_history_guard" BEFORE UPDATE OR DELETE ON "commerce_price_definition" FOR EACH ROW EXECUTE FUNCTION cw004fb_enforce_price_history();

CREATE FUNCTION cw004fb_enforce_capacity_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'CW004FB_CAPACITY_DELETE_FORBIDDEN' USING ERRCODE = '55000', CONSTRAINT = 'commerce_capacity_plan_delete_forbidden'; END IF;
  IF (OLD."id",OLD."organization_id",OLD."offer_id",OLD."offer_version",OLD."offer_status",OLD."offer_content_hash",OLD."offer_catalog_snapshot_hash",OLD."offer_snapshot_hash",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."offer_id",NEW."offer_version",NEW."offer_status",NEW."offer_content_hash",NEW."offer_catalog_snapshot_hash",NEW."offer_snapshot_hash",NEW."created_at") THEN RAISE EXCEPTION 'CW004FB_CAPACITY_SOURCE_IMMUTABLE' USING ERRCODE = '55000'; END IF;
  IF NEW."row_version" <> OLD."row_version" + 1 THEN RAISE EXCEPTION 'CW004FB_CAPACITY_VERSION_CONFLICT' USING ERRCODE = '40001'; END IF;
  IF NEW."offer_snapshot_hash" IS DISTINCT FROM cw004fb_offer_snapshot_hash(NEW."offer_id",NEW."offer_version",NEW."offer_status",NEW."offer_content_hash",NEW."offer_catalog_snapshot_hash") THEN RAISE EXCEPTION 'CW004FB_CAPACITY_OFFER_HASH_INVALID' USING ERRCODE = '23514'; END IF;
  IF NEW."capacity_content_hash" IS DISTINCT FROM cw004fb_capacity_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FB_CAPACITY_CONTENT_HASH_INVALID' USING ERRCODE = '23514'; END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'DRAFT' THEN
    IF NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."activated_at" IS NOT NULL OR NEW."retired_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FB_CAPACITY_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
  ELSIF OLD."status" = 'DRAFT' AND NEW."status" = 'PENDING_REVIEW' THEN
    IF cw004fb_capacity_content(OLD) IS DISTINCT FROM cw004fb_capacity_content(NEW) THEN RAISE EXCEPTION 'CW004FB_CAPACITY_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
    PERFORM cw004fb_assert_offer_current(NEW."organization_id",NEW."offer_id",NEW."offer_version",NEW."offer_content_hash",NEW."offer_catalog_snapshot_hash");
  ELSIF OLD."status" = 'PENDING_REVIEW' AND NEW."status" IN ('ACTIVE','REJECTED') THEN
    IF cw004fb_capacity_content(OLD) IS DISTINCT FROM cw004fb_capacity_content(NEW) OR NEW."reviewed_by_member_id" IS NULL OR NEW."review_reason" IS NULL THEN RAISE EXCEPTION 'CW004FB_CAPACITY_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
    IF NEW."status" = 'ACTIVE' THEN
      PERFORM cw004fb_assert_offer_current(NEW."organization_id",NEW."offer_id",NEW."offer_version",NEW."offer_content_hash",NEW."offer_catalog_snapshot_hash");
      IF NEW."activated_at" IS NULL OR NEW."retired_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FB_CAPACITY_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
    ELSIF NEW."activated_at" IS NOT NULL OR NEW."retired_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FB_CAPACITY_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
  ELSIF OLD."status" = 'ACTIVE' AND NEW."status" = 'RETIRED' THEN
    IF cw004fb_capacity_content(OLD) IS DISTINCT FROM cw004fb_capacity_content(NEW) OR (OLD."reviewed_by_member_id",OLD."review_reason",OLD."activated_at") IS DISTINCT FROM (NEW."reviewed_by_member_id",NEW."review_reason",NEW."activated_at") OR NEW."retired_at" IS NULL THEN RAISE EXCEPTION 'CW004FB_CAPACITY_STATE_CONFLICT' USING ERRCODE = '55000'; END IF;
  ELSE RAISE EXCEPTION 'CW004FB_CAPACITY_STATE_CONFLICT' USING ERRCODE = '55000', CONSTRAINT = 'commerce_capacity_plan_state_transition'; END IF;
  IF OLD."review_reason" IS NOT NULL AND NEW."review_reason" IS DISTINCT FROM OLD."review_reason" THEN RAISE EXCEPTION 'CW004FB_CAPACITY_REVIEW_IMMUTABLE' USING ERRCODE = '55000'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_capacity_plan_history_guard" BEFORE UPDATE OR DELETE ON "commerce_capacity_plan" FOR EACH ROW EXECUTE FUNCTION cw004fb_enforce_capacity_history();

CREATE FUNCTION cw004fb_verify_price_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN IF NOT EXISTS (SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_PRICE_DEFINITION' AND revision."entity_id"=NEW."id" AND revision."entity_version"=NEW."row_version" AND revision."payload_hash"=cw004fb_price_payload_hash(NEW)) THEN RAISE EXCEPTION 'CW004FB_PRICE_REVISION_HASH_INVALID' USING ERRCODE='23514'; END IF; RETURN NEW; END $$;
CREATE CONSTRAINT TRIGGER "commerce_price_definition_revision_guard" AFTER INSERT OR UPDATE ON "commerce_price_definition" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fb_verify_price_revision();
CREATE FUNCTION cw004fb_verify_capacity_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN IF NOT EXISTS (SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_CAPACITY_PLAN' AND revision."entity_id"=NEW."id" AND revision."entity_version"=NEW."row_version" AND revision."payload_hash"=cw004fb_capacity_payload_hash(NEW)) THEN RAISE EXCEPTION 'CW004FB_CAPACITY_REVISION_HASH_INVALID' USING ERRCODE='23514'; END IF; RETURN NEW; END $$;
CREATE CONSTRAINT TRIGGER "commerce_capacity_plan_revision_guard" AFTER INSERT OR UPDATE ON "commerce_capacity_plan" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fb_verify_capacity_revision();

CREATE FUNCTION cw004fb_offer_archive_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status"='APPROVED' AND NEW."status"='ARCHIVED' AND (EXISTS (SELECT 1 FROM "commerce_price_definition" p WHERE p."organization_id"=NEW."organization_id" AND p."offer_id"=NEW."id" AND p."status" IN ('DRAFT','READY','PENDING_REVIEW','APPROVED')) OR EXISTS (SELECT 1 FROM "commerce_capacity_plan" c WHERE c."organization_id"=NEW."organization_id" AND c."offer_id"=NEW."id" AND c."status" IN ('DRAFT','PENDING_REVIEW','ACTIVE'))) THEN RAISE EXCEPTION 'CW004FB_OFFER_HAS_OPEN_PRICING_OR_CAPACITY' USING ERRCODE='55000', CONSTRAINT='commerce_offer_open_pricing_capacity_guard'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_offer_pricing_capacity_archive_guard" BEFORE UPDATE ON "commerce_offer" FOR EACH ROW EXECUTE FUNCTION cw004fb_offer_archive_guard();

DO $$ DECLARE tenant_table TEXT; BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['commerce_price_definition','commerce_capacity_plan'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO omnicommerce_app USING (organization_id = platform_current_tenant_id()) WITH CHECK (organization_id = platform_current_tenant_id())', 'tenant_isolation_' || tenant_table, tenant_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO omnicommerce_app', tenant_table);
  END LOOP;
END $$;

INSERT INTO "permission" ("key","description") VALUES
 ('commerce-price:view','Read governed internal Commerce Price Definitions.'),
 ('commerce-price:manage','Create, update, prepare, submit and archive governed internal Commerce Price Definitions.'),
 ('commerce-price:review','Approve or reject governed internal Commerce Price Definitions.'),
 ('commerce-capacity:view','Read governed internal Commerce Capacity Plans.'),
 ('commerce-capacity:manage','Create, update, submit and retire governed internal Commerce Capacity Plans.'),
 ('commerce-capacity:review','Activate or reject governed internal Commerce Capacity Plans.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id","role_id","permission_key") SELECT legacy."organization_id",legacy."role_id",inherited.permission_key FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-price:view'),('commerce-capacity:view')) inherited(permission_key) WHERE legacy."permission_key"='commerce-offer:view' ON CONFLICT DO NOTHING;
INSERT INTO "role_permission" ("organization_id","role_id","permission_key") SELECT legacy."organization_id",legacy."role_id",inherited.permission_key FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-price:view'),('commerce-price:manage'),('commerce-capacity:view'),('commerce-capacity:manage')) inherited(permission_key) WHERE legacy."permission_key"='commerce-offer:manage' ON CONFLICT DO NOTHING;
INSERT INTO "role_permission" ("organization_id","role_id","permission_key") SELECT legacy."organization_id",legacy."role_id",inherited.permission_key FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-price:view'),('commerce-price:review'),('commerce-capacity:view'),('commerce-capacity:review')) inherited(permission_key) WHERE legacy."permission_key"='commerce-offer:review' ON CONFLICT DO NOTHING;
INSERT INTO "role_permission" ("organization_id","role_id","permission_key") SELECT legacy."organization_id",legacy."role_id",inherited.permission_key FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-price:view'),('commerce-price:manage'),('commerce-price:review'),('commerce-capacity:view'),('commerce-capacity:manage'),('commerce-capacity:review')) inherited(permission_key) WHERE legacy."permission_key"='governance:manage' ON CONFLICT DO NOTHING;
