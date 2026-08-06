-- CW-004F-C: governed internal order commitment and capacity reservation only.
-- No payment, invoice, inventory, fulfillment, shipment, or external execution is introduced.

CREATE TYPE "CommerceOrderStatus" AS ENUM ('DRAFT', 'READY', 'PENDING_REVIEW', 'COMMITTED', 'REJECTED', 'CANCELLED');
CREATE TYPE "CommerceOrderLineStatus" AS ENUM ('ACTIVE', 'REMOVED');
CREATE TYPE "CommerceCapacityReservationStatus" AS ENUM ('ACTIVE', 'RELEASED');

CREATE TABLE "commerce_order" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "customer_party_id" UUID NOT NULL,
  "customer_reference" TEXT,
  "order_purpose" TEXT NOT NULL,
  "currency_code" CHAR(3) NOT NULL,
  "total_amount_minor" BIGINT NOT NULL DEFAULT 0,
  "active_line_count" INTEGER NOT NULL DEFAULT 0,
  "owner_member_id" UUID NOT NULL,
  "status" "CommerceOrderStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "order_content_hash" TEXT NOT NULL,
  "reviewed_by_member_id" UUID,
  "review_reason" TEXT,
  "committed_at" TIMESTAMPTZ(6),
  "rejected_at" TIMESTAMPTZ(6),
  "cancelled_at" TIMESTAMPTZ(6),
  "cancellation_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_order_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_order_currency_check" CHECK ("currency_code" ~ '^[A-Z]{3}$'),
  CONSTRAINT "commerce_order_customer_reference_check" CHECK ("customer_reference" IS NULL OR (length("customer_reference") BETWEEN 1 AND 200 AND "customer_reference" = normalize(btrim("customer_reference"), NFKC))),
  CONSTRAINT "commerce_order_purpose_check" CHECK (length("order_purpose") BETWEEN 20 AND 4000 AND "order_purpose" = normalize(btrim("order_purpose"), NFKC)),
  CONSTRAINT "commerce_order_totals_check" CHECK ("total_amount_minor" >= 0 AND "active_line_count" >= 0),
  CONSTRAINT "commerce_order_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "commerce_order_hash_check" CHECK ("order_content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_order_review_reason_check" CHECK ("review_reason" IS NULL OR (length("review_reason") BETWEEN 1 AND 2000 AND "review_reason" = normalize(btrim("review_reason"), NFKC))),
  CONSTRAINT "commerce_order_cancellation_reason_check" CHECK ("cancellation_reason" IS NULL OR (length("cancellation_reason") BETWEEN 1 AND 2000 AND "cancellation_reason" = normalize(btrim("cancellation_reason"), NFKC))),
  CONSTRAINT "commerce_order_lifecycle_check" CHECK (
    ("status" IN ('DRAFT','READY','PENDING_REVIEW') AND "reviewed_by_member_id" IS NULL AND "review_reason" IS NULL AND "committed_at" IS NULL AND "rejected_at" IS NULL AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'COMMITTED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "committed_at" IS NOT NULL AND "rejected_at" IS NULL AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'REJECTED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "committed_at" IS NULL AND "rejected_at" IS NOT NULL AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'CANCELLED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "committed_at" IS NOT NULL AND "rejected_at" IS NULL AND "cancelled_at" IS NOT NULL AND "cancellation_reason" IS NOT NULL)
  )
);

CREATE TABLE "commerce_order_line" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "line_no" INTEGER NOT NULL,
  "offer_id" UUID NOT NULL,
  "price_definition_id" UUID NOT NULL,
  "capacity_plan_id" UUID NOT NULL,
  "unit_quantity" BIGINT NOT NULL,
  "capacity_quantity" NUMERIC(30,6) NOT NULL,
  "currency_code" CHAR(3) NOT NULL,
  "unit_amount_minor" BIGINT NOT NULL,
  "line_amount_minor" BIGINT NOT NULL,
  "offer_version" INTEGER NOT NULL,
  "offer_status" "CommerceOfferStatus" NOT NULL,
  "offer_content_hash" TEXT NOT NULL,
  "offer_catalog_snapshot_hash" TEXT NOT NULL,
  "price_version" INTEGER NOT NULL,
  "price_status" "CommercePriceDefinitionStatus" NOT NULL,
  "price_key" TEXT NOT NULL,
  "pricing_model" "CommercePricingModel" NOT NULL,
  "price_offer_snapshot_hash" TEXT NOT NULL,
  "price_content_hash" TEXT NOT NULL,
  "price_billing_unit_key" TEXT,
  "price_valid_from" TIMESTAMPTZ(6),
  "price_valid_until" TIMESTAMPTZ(6),
  "capacity_version" INTEGER NOT NULL,
  "capacity_status" "CommerceCapacityPlanStatus" NOT NULL,
  "capacity_key" TEXT NOT NULL,
  "capacity_model" "CommerceCapacityModel" NOT NULL,
  "capacity_unit_key" TEXT NOT NULL,
  "capacity_limit" NUMERIC(30,6),
  "capacity_offer_snapshot_hash" TEXT NOT NULL,
  "capacity_content_hash" TEXT NOT NULL,
  "capacity_window_start" TIMESTAMPTZ(6),
  "capacity_window_end" TIMESTAMPTZ(6),
  "source_snapshot_hash" TEXT NOT NULL,
  "line_content_hash" TEXT NOT NULL,
  "status" "CommerceOrderLineStatus" NOT NULL DEFAULT 'ACTIVE',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "removed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_order_line_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_order_line_number_check" CHECK ("line_no" > 0),
  CONSTRAINT "commerce_order_line_quantity_check" CHECK ("unit_quantity" > 0 AND "capacity_quantity" > 0),
  CONSTRAINT "commerce_order_line_amount_check" CHECK ("unit_amount_minor" >= 0 AND "line_amount_minor" = "unit_amount_minor" * "unit_quantity"),
  CONSTRAINT "commerce_order_line_currency_check" CHECK ("currency_code" ~ '^[A-Z]{3}$'),
  CONSTRAINT "commerce_order_line_source_state_check" CHECK ("offer_version" > 0 AND "offer_status" = 'APPROVED' AND "price_version" > 0 AND "price_status" = 'APPROVED' AND "pricing_model" IN ('FIXED','INTERNAL_TRANSFER') AND "capacity_version" > 0 AND "capacity_status" = 'ACTIVE'),
  CONSTRAINT "commerce_order_line_hash_check" CHECK ("offer_content_hash" ~ '^[0-9a-f]{64}$' AND "offer_catalog_snapshot_hash" ~ '^[0-9a-f]{64}$' AND "price_offer_snapshot_hash" ~ '^[0-9a-f]{64}$' AND "price_content_hash" ~ '^[0-9a-f]{64}$' AND "capacity_offer_snapshot_hash" ~ '^[0-9a-f]{64}$' AND "capacity_content_hash" ~ '^[0-9a-f]{64}$' AND "source_snapshot_hash" ~ '^[0-9a-f]{64}$' AND "line_content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_order_line_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "commerce_order_line_lifecycle_check" CHECK (("status" = 'ACTIVE' AND "removed_at" IS NULL) OR ("status" = 'REMOVED' AND "removed_at" IS NOT NULL))
);

CREATE TABLE "commerce_capacity_reservation" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "order_line_id" UUID NOT NULL,
  "capacity_plan_id" UUID NOT NULL,
  "capacity_model" "CommerceCapacityModel" NOT NULL,
  "capacity_unit_key" TEXT NOT NULL,
  "reserved_quantity" NUMERIC(30,6) NOT NULL,
  "status" "CommerceCapacityReservationStatus" NOT NULL DEFAULT 'ACTIVE',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "reservation_hash" TEXT NOT NULL,
  "released_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_capacity_reservation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_capacity_reservation_quantity_check" CHECK ("reserved_quantity" > 0),
  CONSTRAINT "commerce_capacity_reservation_version_check" CHECK ("row_version" > 0),
  CONSTRAINT "commerce_capacity_reservation_hash_check" CHECK ("reservation_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_capacity_reservation_lifecycle_check" CHECK (("status" = 'ACTIVE' AND "released_at" IS NULL) OR ("status" = 'RELEASED' AND "released_at" IS NOT NULL))
);

CREATE UNIQUE INDEX "commerce_order_org_id_key" ON "commerce_order"("organization_id", "id");
CREATE INDEX "commerce_order_org_customer_status_idx" ON "commerce_order"("organization_id", "customer_party_id", "status", "created_at", "id");
CREATE UNIQUE INDEX "commerce_order_line_org_id_key" ON "commerce_order_line"("organization_id", "id");
CREATE UNIQUE INDEX "commerce_order_line_org_order_line_no_key" ON "commerce_order_line"("organization_id", "order_id", "line_no");
CREATE INDEX "commerce_order_line_org_price_status_idx" ON "commerce_order_line"("organization_id", "price_definition_id", "status");
CREATE INDEX "commerce_order_line_org_capacity_status_idx" ON "commerce_order_line"("organization_id", "capacity_plan_id", "status");
CREATE UNIQUE INDEX "commerce_capacity_reservation_org_id_key" ON "commerce_capacity_reservation"("organization_id", "id");
CREATE UNIQUE INDEX "commerce_capacity_reservation_org_order_line_key" ON "commerce_capacity_reservation"("organization_id", "order_line_id");
CREATE INDEX "commerce_capacity_reservation_org_capacity_status_idx" ON "commerce_capacity_reservation"("organization_id", "capacity_plan_id", "status");
CREATE INDEX "commerce_capacity_reservation_org_order_status_idx" ON "commerce_capacity_reservation"("organization_id", "order_id", "status");

ALTER TABLE "commerce_order"
  ADD CONSTRAINT "commerce_order_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_order_org_customer_party_fkey" FOREIGN KEY ("organization_id", "customer_party_id") REFERENCES "party_party"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_order_org_owner_fkey" FOREIGN KEY ("organization_id", "owner_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_order_org_reviewer_fkey" FOREIGN KEY ("organization_id", "reviewed_by_member_id") REFERENCES "organization_member"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "commerce_order_line"
  ADD CONSTRAINT "commerce_order_line_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_order_line_org_order_fkey" FOREIGN KEY ("organization_id", "order_id") REFERENCES "commerce_order"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_order_line_org_offer_fkey" FOREIGN KEY ("organization_id", "offer_id") REFERENCES "commerce_offer"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_order_line_org_price_fkey" FOREIGN KEY ("organization_id", "price_definition_id") REFERENCES "commerce_price_definition"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_order_line_org_capacity_fkey" FOREIGN KEY ("organization_id", "capacity_plan_id") REFERENCES "commerce_capacity_plan"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "commerce_capacity_reservation"
  ADD CONSTRAINT "commerce_capacity_reservation_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_capacity_reservation_org_order_fkey" FOREIGN KEY ("organization_id", "order_id") REFERENCES "commerce_order"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_capacity_reservation_org_line_fkey" FOREIGN KEY ("organization_id", "order_line_id") REFERENCES "commerce_order_line"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_capacity_reservation_org_capacity_fkey" FOREIGN KEY ("organization_id", "capacity_plan_id") REFERENCES "commerce_capacity_plan"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION cw004fc_order_lines_payload(target_tenant_id UUID, target_order_id UUID) RETURNS JSONB LANGUAGE SQL STABLE PARALLEL SAFE AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('lineId', line."id", 'lineNo', line."line_no", 'lineContentHash', line."line_content_hash") ORDER BY line."line_no"), '[]'::jsonb)
  FROM "commerce_order_line" line WHERE line."organization_id" = target_tenant_id AND line."order_id" = target_order_id AND line."status" = 'ACTIVE'
$$;
CREATE FUNCTION cw004fc_order_content(row_value "commerce_order") RETURNS JSONB LANGUAGE SQL STABLE PARALLEL SAFE AS $$
  SELECT jsonb_build_object('customerPartyId',row_value."customer_party_id",'customerReference',row_value."customer_reference",'orderPurpose',row_value."order_purpose",'currencyCode',btrim(row_value."currency_code"),'totalAmountMinor',row_value."total_amount_minor"::text,'activeLineCount',row_value."active_line_count",'ownerMemberId',row_value."owner_member_id",'status',row_value."status",'lines',cw004fc_order_lines_payload(row_value."organization_id",row_value."id"),'reviewedByMemberId',row_value."reviewed_by_member_id",'reviewReason',row_value."review_reason",'committedAt',cw004fb_timestamp_text(row_value."committed_at"),'rejectedAt',cw004fb_timestamp_text(row_value."rejected_at"),'cancelledAt',cw004fb_timestamp_text(row_value."cancelled_at"),'cancellationReason',row_value."cancellation_reason")
$$;
CREATE FUNCTION cw004fc_order_content_hash(row_value "commerce_order") RETURNS TEXT LANGUAGE SQL STABLE PARALLEL SAFE AS $$ SELECT cw004fa_jsonb_hash(cw004fc_order_content(row_value)) $$;

CREATE FUNCTION cw004fc_line_source(row_value "commerce_order_line") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object('offerId',row_value."offer_id",'offerVersion',row_value."offer_version",'offerStatus',row_value."offer_status",'offerContentHash',row_value."offer_content_hash",'offerCatalogSnapshotHash',row_value."offer_catalog_snapshot_hash",'priceDefinitionId',row_value."price_definition_id",'priceVersion',row_value."price_version",'priceStatus',row_value."price_status",'priceKey',row_value."price_key",'pricingModel',row_value."pricing_model",'priceOfferSnapshotHash',row_value."price_offer_snapshot_hash",'priceContentHash',row_value."price_content_hash",'currencyCode',btrim(row_value."currency_code"),'unitAmountMinor',row_value."unit_amount_minor"::text,'priceBillingUnitKey',row_value."price_billing_unit_key",'priceValidFrom',cw004fb_timestamp_text(row_value."price_valid_from"),'priceValidUntil',cw004fb_timestamp_text(row_value."price_valid_until"),'capacityPlanId',row_value."capacity_plan_id",'capacityVersion',row_value."capacity_version",'capacityStatus',row_value."capacity_status",'capacityKey',row_value."capacity_key",'capacityModel',row_value."capacity_model",'capacityUnitKey',row_value."capacity_unit_key",'capacityLimit',cw004fb_decimal_text(row_value."capacity_limit"),'capacityOfferSnapshotHash',row_value."capacity_offer_snapshot_hash",'capacityContentHash',row_value."capacity_content_hash",'capacityWindowStart',cw004fb_timestamp_text(row_value."capacity_window_start"),'capacityWindowEnd',cw004fb_timestamp_text(row_value."capacity_window_end"))
$$;
CREATE FUNCTION cw004fc_line_source_hash(row_value "commerce_order_line") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$ SELECT cw004fa_jsonb_hash(cw004fc_line_source(row_value)) $$;
CREATE FUNCTION cw004fc_line_content(row_value "commerce_order_line") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object('orderId',row_value."order_id",'lineNo',row_value."line_no",'unitQuantity',row_value."unit_quantity"::text,'capacityQuantity',cw004fb_decimal_text(row_value."capacity_quantity"),'currencyCode',btrim(row_value."currency_code"),'unitAmountMinor',row_value."unit_amount_minor"::text,'lineAmountMinor',row_value."line_amount_minor"::text,'sourceSnapshotHash',row_value."source_snapshot_hash",'status',row_value."status")
$$;
CREATE FUNCTION cw004fc_line_content_hash(row_value "commerce_order_line") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$ SELECT cw004fa_jsonb_hash(cw004fc_line_content(row_value)) $$;
CREATE FUNCTION cw004fc_reservation_content(row_value "commerce_capacity_reservation") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object('orderId',row_value."order_id",'orderLineId',row_value."order_line_id",'capacityPlanId',row_value."capacity_plan_id",'capacityModel',row_value."capacity_model",'capacityUnitKey',row_value."capacity_unit_key",'reservedQuantity',cw004fb_decimal_text(row_value."reserved_quantity"),'status',row_value."status",'releasedAt',cw004fb_timestamp_text(row_value."released_at"))
$$;
CREATE FUNCTION cw004fc_reservation_hash(row_value "commerce_capacity_reservation") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$ SELECT cw004fa_jsonb_hash(cw004fc_reservation_content(row_value)) $$;

CREATE FUNCTION cw004fc_order_payload_hash(row_value "commerce_order") RETURNS TEXT LANGUAGE SQL STABLE PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'orderContentHash',row_value."order_content_hash") || cw004fc_order_content(row_value))
$$;
CREATE FUNCTION cw004fc_line_payload_hash(row_value "commerce_order_line") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'sourceSnapshotHash',row_value."source_snapshot_hash",'lineContentHash',row_value."line_content_hash",'removedAt',cw004fb_timestamp_text(row_value."removed_at")) || cw004fc_line_content(row_value))
$$;
CREATE FUNCTION cw004fc_reservation_payload_hash(row_value "commerce_capacity_reservation") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'reservationHash',row_value."reservation_hash") || cw004fc_reservation_content(row_value))
$$;

CREATE FUNCTION cw004fc_assert_line_sources(row_value "commerce_order_line") RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE parent_order "commerce_order"; offer_row "commerce_offer"; price_row "commerce_price_definition"; capacity_row "commerce_capacity_plan"; transaction_time TIMESTAMPTZ := CURRENT_TIMESTAMP;
BEGIN
  SELECT * INTO parent_order FROM "commerce_order" WHERE "organization_id"=row_value."organization_id" AND "id"=row_value."order_id" FOR SHARE;
  IF NOT FOUND OR parent_order."status" <> 'DRAFT' THEN RAISE EXCEPTION 'CW004FC_ORDER_NOT_DRAFT' USING ERRCODE='55000'; END IF;
  SELECT * INTO offer_row FROM "commerce_offer" WHERE "organization_id"=row_value."organization_id" AND "id"=row_value."offer_id" FOR SHARE;
  SELECT * INTO price_row FROM "commerce_price_definition" WHERE "organization_id"=row_value."organization_id" AND "id"=row_value."price_definition_id" FOR SHARE;
  SELECT * INTO capacity_row FROM "commerce_capacity_plan" WHERE "organization_id"=row_value."organization_id" AND "id"=row_value."capacity_plan_id" FOR SHARE;
  IF offer_row."id" IS NULL OR price_row."id" IS NULL OR capacity_row."id" IS NULL OR price_row."offer_id" <> offer_row."id" OR capacity_row."offer_id" <> offer_row."id" THEN RAISE EXCEPTION 'CW004FC_LINE_SOURCE_INVALID' USING ERRCODE='23514'; END IF;
  IF offer_row."status" <> 'APPROVED' OR price_row."status" <> 'APPROVED' OR capacity_row."status" <> 'ACTIVE' THEN RAISE EXCEPTION 'CW004FC_LINE_SOURCE_STATE_INVALID' USING ERRCODE='55000'; END IF;
  IF price_row."pricing_model" NOT IN ('FIXED','INTERNAL_TRANSFER') OR price_row."amount_minor" IS NULL OR btrim(price_row."currency_code") <> btrim(parent_order."currency_code") THEN RAISE EXCEPTION 'CW004FC_LINE_PRICE_INELIGIBLE' USING ERRCODE='55000'; END IF;
  IF (price_row."valid_from" IS NOT NULL AND transaction_time < price_row."valid_from") OR (price_row."valid_until" IS NOT NULL AND transaction_time > price_row."valid_until") OR (capacity_row."window_start" IS NOT NULL AND transaction_time < capacity_row."window_start") OR (capacity_row."window_end" IS NOT NULL AND transaction_time > capacity_row."window_end") THEN RAISE EXCEPTION 'CW004FC_LINE_SOURCE_WINDOW_INVALID' USING ERRCODE='55000'; END IF;
  IF (row_value."offer_version",row_value."offer_status",row_value."offer_content_hash",row_value."offer_catalog_snapshot_hash") IS DISTINCT FROM (offer_row."row_version",offer_row."status",offer_row."offer_content_hash",offer_row."catalog_snapshot_hash") OR (row_value."price_version",row_value."price_status",row_value."price_key",row_value."pricing_model",row_value."price_offer_snapshot_hash",row_value."price_content_hash",btrim(row_value."currency_code"),row_value."unit_amount_minor",row_value."price_billing_unit_key",row_value."price_valid_from",row_value."price_valid_until") IS DISTINCT FROM (price_row."row_version",price_row."status",price_row."price_key",price_row."pricing_model",price_row."offer_snapshot_hash",price_row."price_content_hash",btrim(price_row."currency_code"),price_row."amount_minor",price_row."billing_unit_key",price_row."valid_from",price_row."valid_until") OR (row_value."capacity_version",row_value."capacity_status",row_value."capacity_key",row_value."capacity_model",row_value."capacity_unit_key",row_value."capacity_limit",row_value."capacity_offer_snapshot_hash",row_value."capacity_content_hash",row_value."capacity_window_start",row_value."capacity_window_end") IS DISTINCT FROM (capacity_row."row_version",capacity_row."status",capacity_row."capacity_key",capacity_row."capacity_model",capacity_row."capacity_unit_key",capacity_row."capacity_limit",capacity_row."offer_snapshot_hash",capacity_row."capacity_content_hash",capacity_row."window_start",capacity_row."window_end") THEN RAISE EXCEPTION 'CW004FC_LINE_SOURCE_SNAPSHOT_STALE' USING ERRCODE='55000'; END IF;
END $$;

CREATE FUNCTION cw004fc_order_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF NEW."status" <> 'DRAFT' OR NEW."row_version" <> 1 OR NEW."total_amount_minor" <> 0 OR NEW."active_line_count" <> 0 OR NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."committed_at" IS NOT NULL OR NEW."rejected_at" IS NOT NULL OR NEW."cancelled_at" IS NOT NULL OR NEW."cancellation_reason" IS NOT NULL THEN RAISE EXCEPTION 'CW004FC_ORDER_INITIAL_STATE_INVALID' USING ERRCODE='55000'; END IF;
  IF NEW."order_content_hash" IS DISTINCT FROM cw004fc_order_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FC_ORDER_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_order_insert_guard" BEFORE INSERT ON "commerce_order" FOR EACH ROW EXECUTE FUNCTION cw004fc_order_insert_guard();

CREATE FUNCTION cw004fc_line_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF NEW."status" <> 'ACTIVE' OR NEW."row_version" <> 1 OR NEW."removed_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FC_LINE_INITIAL_STATE_INVALID' USING ERRCODE='55000'; END IF;
  PERFORM cw004fc_assert_line_sources(NEW);
  IF NEW."source_snapshot_hash" IS DISTINCT FROM cw004fc_line_source_hash(NEW) OR NEW."line_content_hash" IS DISTINCT FROM cw004fc_line_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FC_LINE_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_order_line_insert_guard" BEFORE INSERT ON "commerce_order_line" FOR EACH ROW EXECUTE FUNCTION cw004fc_line_insert_guard();

CREATE FUNCTION cw004fc_order_aggregate_valid(row_value "commerce_order") RETURNS BOOLEAN LANGUAGE plpgsql STABLE AS $$
DECLARE actual_count INTEGER; actual_total NUMERIC; invalid_count INTEGER;
BEGIN
  SELECT count(*)::integer, COALESCE(sum(line."line_amount_minor"),0), count(*) FILTER (WHERE btrim(line."currency_code") <> btrim(row_value."currency_code")) INTO actual_count,actual_total,invalid_count FROM "commerce_order_line" line WHERE line."organization_id"=row_value."organization_id" AND line."order_id"=row_value."id" AND line."status"='ACTIVE';
  RETURN actual_count = row_value."active_line_count" AND actual_total = row_value."total_amount_minor" AND invalid_count = 0;
END $$;

CREATE FUNCTION cw004fc_order_ready_valid(row_value "commerce_order") RETURNS BOOLEAN LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF row_value."active_line_count" < 1 OR NOT cw004fc_order_aggregate_valid(row_value) THEN RETURN FALSE; END IF;
  IF row_value."order_content_hash" IS DISTINCT FROM cw004fc_order_content_hash(row_value) THEN RETURN FALSE; END IF;
  RETURN NOT EXISTS (
    SELECT 1
    FROM "commerce_order_line" line
    JOIN "commerce_offer" offer ON offer."organization_id"=line."organization_id" AND offer."id"=line."offer_id"
    JOIN "commerce_price_definition" price ON price."organization_id"=line."organization_id" AND price."id"=line."price_definition_id"
    JOIN "commerce_capacity_plan" capacity ON capacity."organization_id"=line."organization_id" AND capacity."id"=line."capacity_plan_id"
    WHERE line."organization_id"=row_value."organization_id"
      AND line."order_id"=row_value."id"
      AND line."status"='ACTIVE'
      AND (
        offer."status" <> 'APPROVED'
        OR offer."row_version" <> line."offer_version"
        OR offer."offer_content_hash" <> line."offer_content_hash"
        OR offer."catalog_snapshot_hash" <> line."offer_catalog_snapshot_hash"
        OR price."status" <> 'APPROVED'
        OR price."row_version" <> line."price_version"
        OR price."price_content_hash" <> line."price_content_hash"
        OR (price."valid_from" IS NOT NULL AND transaction_timestamp() < price."valid_from")
        OR (price."valid_until" IS NOT NULL AND transaction_timestamp() > price."valid_until")
        OR capacity."status" <> 'ACTIVE'
        OR capacity."row_version" <> line."capacity_version"
        OR capacity."capacity_content_hash" <> line."capacity_content_hash"
        OR (capacity."window_start" IS NOT NULL AND transaction_timestamp() < capacity."window_start")
        OR (capacity."window_end" IS NOT NULL AND transaction_timestamp() > capacity."window_end")
      )
  );
END $$;

CREATE FUNCTION cw004fc_order_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CW004FC_ORDER_DELETE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  IF (OLD."id",OLD."organization_id",OLD."currency_code",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."currency_code",NEW."created_at") THEN RAISE EXCEPTION 'CW004FC_ORDER_IMMUTABLE' USING ERRCODE='55000'; END IF;
  IF NEW."row_version" <> OLD."row_version"+1 THEN RAISE EXCEPTION 'CW004FC_ORDER_VERSION_CONFLICT' USING ERRCODE='40001'; END IF;
  IF NEW."order_content_hash" IS DISTINCT FROM cw004fc_order_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FC_ORDER_HASH_INVALID' USING ERRCODE='23514'; END IF;
  IF OLD."status"='DRAFT' AND NEW."status"='DRAFT' THEN
    IF NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."committed_at" IS NOT NULL OR NEW."rejected_at" IS NOT NULL OR NEW."cancelled_at" IS NOT NULL OR NEW."cancellation_reason" IS NOT NULL THEN RAISE EXCEPTION 'CW004FC_ORDER_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='DRAFT' AND NEW."status"='READY' THEN
    IF (OLD."customer_party_id",OLD."customer_reference",OLD."order_purpose",OLD."currency_code",OLD."total_amount_minor",OLD."active_line_count",OLD."owner_member_id") IS DISTINCT FROM (NEW."customer_party_id",NEW."customer_reference",NEW."order_purpose",NEW."currency_code",NEW."total_amount_minor",NEW."active_line_count",NEW."owner_member_id") OR NOT cw004fc_order_ready_valid(NEW) THEN RAISE EXCEPTION 'CW004FC_ORDER_NOT_READY' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='READY' AND NEW."status"='PENDING_REVIEW' THEN
    IF NOT cw004fc_order_ready_valid(NEW) THEN RAISE EXCEPTION 'CW004FC_ORDER_NOT_READY' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='PENDING_REVIEW' AND NEW."status" IN ('COMMITTED','REJECTED') THEN
    IF NEW."reviewed_by_member_id" IS NULL OR NEW."review_reason" IS NULL THEN RAISE EXCEPTION 'CW004FC_ORDER_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
    IF NEW."status"='COMMITTED' AND (NEW."committed_at" IS NULL OR NEW."rejected_at" IS NOT NULL OR NOT cw004fc_order_ready_valid(NEW)) THEN RAISE EXCEPTION 'CW004FC_ORDER_NOT_COMMITTABLE' USING ERRCODE='55000'; END IF;
    IF NEW."status"='REJECTED' AND (NEW."rejected_at" IS NULL OR NEW."committed_at" IS NOT NULL) THEN RAISE EXCEPTION 'CW004FC_ORDER_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='COMMITTED' AND NEW."status"='CANCELLED' THEN
    IF NEW."cancelled_at" IS NULL OR NEW."cancellation_reason" IS NULL OR (OLD."reviewed_by_member_id",OLD."review_reason",OLD."committed_at") IS DISTINCT FROM (NEW."reviewed_by_member_id",NEW."review_reason",NEW."committed_at") THEN RAISE EXCEPTION 'CW004FC_ORDER_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSE RAISE EXCEPTION 'CW004FC_ORDER_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  IF OLD."status" <> 'DRAFT' AND (OLD."customer_party_id",OLD."customer_reference",OLD."order_purpose",OLD."owner_member_id",OLD."total_amount_minor",OLD."active_line_count") IS DISTINCT FROM (NEW."customer_party_id",NEW."customer_reference",NEW."order_purpose",NEW."owner_member_id",NEW."total_amount_minor",NEW."active_line_count") THEN RAISE EXCEPTION 'CW004FC_ORDER_CONTENT_IMMUTABLE' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_order_history_guard" BEFORE UPDATE OR DELETE ON "commerce_order" FOR EACH ROW EXECUTE FUNCTION cw004fc_order_history_guard();

CREATE FUNCTION cw004fc_line_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ DECLARE parent_status "CommerceOrderStatus"; BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CW004FC_LINE_DELETE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  SELECT "status" INTO parent_status FROM "commerce_order" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."order_id" FOR SHARE;
  IF parent_status <> 'DRAFT' THEN RAISE EXCEPTION 'CW004FC_ORDER_NOT_DRAFT' USING ERRCODE='55000'; END IF;
  IF (OLD."id",OLD."organization_id",OLD."order_id",OLD."line_no",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."order_id",NEW."line_no",NEW."created_at") OR NEW."row_version" <> OLD."row_version"+1 THEN RAISE EXCEPTION 'CW004FC_LINE_VERSION_CONFLICT' USING ERRCODE='40001'; END IF;
  IF OLD."status"='ACTIVE' AND NEW."status"='ACTIVE' THEN PERFORM cw004fc_assert_line_sources(NEW);
  ELSIF OLD."status"='ACTIVE' AND NEW."status"='REMOVED' THEN
    IF NEW."removed_at" IS NULL OR cw004fc_line_source(OLD) IS DISTINCT FROM cw004fc_line_source(NEW) OR (OLD."unit_quantity",OLD."capacity_quantity",OLD."currency_code",OLD."unit_amount_minor",OLD."line_amount_minor",OLD."source_snapshot_hash") IS DISTINCT FROM (NEW."unit_quantity",NEW."capacity_quantity",NEW."currency_code",NEW."unit_amount_minor",NEW."line_amount_minor",NEW."source_snapshot_hash") THEN RAISE EXCEPTION 'CW004FC_LINE_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSE RAISE EXCEPTION 'CW004FC_LINE_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  IF NEW."source_snapshot_hash" IS DISTINCT FROM cw004fc_line_source_hash(NEW) OR NEW."line_content_hash" IS DISTINCT FROM cw004fc_line_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FC_LINE_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_order_line_history_guard" BEFORE UPDATE OR DELETE ON "commerce_order_line" FOR EACH ROW EXECUTE FUNCTION cw004fc_line_history_guard();

CREATE FUNCTION cw004fc_reservation_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE order_status "CommerceOrderStatus"; line_row "commerce_order_line"; plan_row "commerce_capacity_plan"; active_total NUMERIC;
BEGIN
  IF NEW."status" <> 'ACTIVE' OR NEW."row_version" <> 1 OR NEW."released_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FC_RESERVATION_INITIAL_STATE_INVALID' USING ERRCODE='55000'; END IF;
  SELECT "status" INTO order_status FROM "commerce_order" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."order_id" FOR SHARE;
  SELECT * INTO line_row FROM "commerce_order_line" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."order_line_id" FOR SHARE;
  SELECT * INTO plan_row FROM "commerce_capacity_plan" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."capacity_plan_id" FOR UPDATE;
  IF order_status <> 'COMMITTED' OR line_row."id" IS NULL OR line_row."order_id" <> NEW."order_id" OR line_row."status" <> 'ACTIVE' OR line_row."capacity_plan_id" <> NEW."capacity_plan_id" OR plan_row."status" <> 'ACTIVE' OR (NEW."capacity_model",NEW."capacity_unit_key",NEW."reserved_quantity") IS DISTINCT FROM (line_row."capacity_model",line_row."capacity_unit_key",line_row."capacity_quantity") THEN RAISE EXCEPTION 'CW004FC_RESERVATION_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF plan_row."capacity_model"='FINITE' OR (plan_row."capacity_model"='OTHER' AND plan_row."capacity_limit" IS NOT NULL) THEN
    SELECT COALESCE(sum("reserved_quantity"),0) INTO active_total FROM "commerce_capacity_reservation" WHERE "organization_id"=NEW."organization_id" AND "capacity_plan_id"=NEW."capacity_plan_id" AND "status"='ACTIVE';
    IF active_total + NEW."reserved_quantity" > plan_row."capacity_limit" THEN RAISE EXCEPTION 'CW004FC_CAPACITY_LIMIT_EXCEEDED' USING ERRCODE='55000'; END IF;
  END IF;
  IF NEW."reservation_hash" IS DISTINCT FROM cw004fc_reservation_hash(NEW) THEN RAISE EXCEPTION 'CW004FC_RESERVATION_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_capacity_reservation_insert_guard" BEFORE INSERT ON "commerce_capacity_reservation" FOR EACH ROW EXECUTE FUNCTION cw004fc_reservation_insert_guard();

CREATE FUNCTION cw004fc_reservation_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ DECLARE order_status "CommerceOrderStatus"; BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CW004FC_RESERVATION_DELETE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  IF (OLD."id",OLD."organization_id",OLD."order_id",OLD."order_line_id",OLD."capacity_plan_id",OLD."capacity_model",OLD."capacity_unit_key",OLD."reserved_quantity",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."order_id",NEW."order_line_id",NEW."capacity_plan_id",NEW."capacity_model",NEW."capacity_unit_key",NEW."reserved_quantity",NEW."created_at") OR NEW."row_version" <> OLD."row_version"+1 THEN RAISE EXCEPTION 'CW004FC_RESERVATION_IMMUTABLE' USING ERRCODE='55000'; END IF;
  SELECT "status" INTO order_status FROM "commerce_order" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."order_id" FOR SHARE;
  IF OLD."status" <> 'ACTIVE' OR NEW."status" <> 'RELEASED' OR NEW."released_at" IS NULL OR order_status <> 'CANCELLED' THEN RAISE EXCEPTION 'CW004FC_RESERVATION_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  IF NEW."reservation_hash" IS DISTINCT FROM cw004fc_reservation_hash(NEW) THEN RAISE EXCEPTION 'CW004FC_RESERVATION_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_capacity_reservation_history_guard" BEFORE UPDATE OR DELETE ON "commerce_capacity_reservation" FOR EACH ROW EXECUTE FUNCTION cw004fc_reservation_history_guard();

CREATE FUNCTION cw004fc_verify_order_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF NOT cw004fc_order_aggregate_valid(NEW) THEN RAISE EXCEPTION 'CW004FC_ORDER_AGGREGATE_INVALID' USING ERRCODE='23514'; END IF;
  IF NEW."order_content_hash" IS DISTINCT FROM cw004fc_order_content_hash(NEW) OR NOT EXISTS (SELECT 1 FROM "platform_entity_revision" r WHERE r."organization_id"=NEW."organization_id" AND r."entity_type"='COMMERCE_ORDER' AND r."entity_id"=NEW."id" AND r."entity_version"=NEW."row_version" AND r."payload_hash"=cw004fc_order_payload_hash(NEW)) THEN RAISE EXCEPTION 'CW004FC_ORDER_REVISION_HASH_INVALID' USING ERRCODE='23514'; END IF;
  IF NEW."status"='COMMITTED' AND EXISTS (SELECT 1 FROM "commerce_order_line" line WHERE line."organization_id"=NEW."organization_id" AND line."order_id"=NEW."id" AND line."status"='ACTIVE' AND NOT EXISTS (SELECT 1 FROM "commerce_capacity_reservation" reservation WHERE reservation."organization_id"=line."organization_id" AND reservation."order_line_id"=line."id" AND reservation."status"='ACTIVE')) THEN RAISE EXCEPTION 'CW004FC_ORDER_RESERVATION_INCOMPLETE' USING ERRCODE='55000'; END IF;
  IF NEW."status"='CANCELLED' AND EXISTS (SELECT 1 FROM "commerce_capacity_reservation" reservation WHERE reservation."organization_id"=NEW."organization_id" AND reservation."order_id"=NEW."id" AND reservation."status"='ACTIVE') THEN RAISE EXCEPTION 'CW004FC_ORDER_RESERVATION_NOT_RELEASED' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_order_revision_guard" AFTER INSERT OR UPDATE ON "commerce_order" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fc_verify_order_revision();

CREATE FUNCTION cw004fc_verify_line_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE parent "commerce_order";
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "platform_entity_revision" r WHERE r."organization_id"=NEW."organization_id" AND r."entity_type"='COMMERCE_ORDER_LINE' AND r."entity_id"=NEW."id" AND r."entity_version"=NEW."row_version" AND r."payload_hash"=cw004fc_line_payload_hash(NEW)) THEN RAISE EXCEPTION 'CW004FC_LINE_REVISION_HASH_INVALID' USING ERRCODE='23514'; END IF;
  SELECT * INTO parent FROM "commerce_order" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."order_id";
  IF parent."order_content_hash" IS DISTINCT FROM cw004fc_order_content_hash(parent) OR NOT EXISTS (SELECT 1 FROM "platform_entity_revision" r WHERE r."organization_id"=parent."organization_id" AND r."entity_type"='COMMERCE_ORDER' AND r."entity_id"=parent."id" AND r."entity_version"=parent."row_version" AND r."payload_hash"=cw004fc_order_payload_hash(parent)) THEN RAISE EXCEPTION 'CW004FC_LINE_PARENT_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_order_line_revision_guard" AFTER INSERT OR UPDATE ON "commerce_order_line" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fc_verify_line_revision();

CREATE FUNCTION cw004fc_verify_reservation_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM "platform_entity_revision" r WHERE r."organization_id"=NEW."organization_id" AND r."entity_type"='COMMERCE_CAPACITY_RESERVATION' AND r."entity_id"=NEW."id" AND r."entity_version"=NEW."row_version" AND r."payload_hash"=cw004fc_reservation_payload_hash(NEW)) THEN RAISE EXCEPTION 'CW004FC_RESERVATION_REVISION_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_capacity_reservation_revision_guard" AFTER INSERT OR UPDATE ON "commerce_capacity_reservation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fc_verify_reservation_revision();

CREATE FUNCTION cw004fc_price_archive_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF OLD."status"='APPROVED' AND NEW."status"='ARCHIVED' AND EXISTS (SELECT 1 FROM "commerce_order_line" line JOIN "commerce_order" parent ON parent."organization_id"=line."organization_id" AND parent."id"=line."order_id" WHERE line."organization_id"=NEW."organization_id" AND line."price_definition_id"=NEW."id" AND line."status"='ACTIVE' AND parent."status" IN ('DRAFT','READY','PENDING_REVIEW')) THEN RAISE EXCEPTION 'CW004FC_PRICE_HAS_OPEN_ORDERS' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_price_order_archive_guard" BEFORE UPDATE ON "commerce_price_definition" FOR EACH ROW EXECUTE FUNCTION cw004fc_price_archive_guard();

CREATE FUNCTION cw004fc_capacity_retire_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF OLD."status"='ACTIVE' AND NEW."status"='RETIRED' AND (EXISTS (SELECT 1 FROM "commerce_order_line" line JOIN "commerce_order" parent ON parent."organization_id"=line."organization_id" AND parent."id"=line."order_id" WHERE line."organization_id"=NEW."organization_id" AND line."capacity_plan_id"=NEW."id" AND line."status"='ACTIVE' AND parent."status" IN ('DRAFT','READY','PENDING_REVIEW')) OR EXISTS (SELECT 1 FROM "commerce_capacity_reservation" reservation WHERE reservation."organization_id"=NEW."organization_id" AND reservation."capacity_plan_id"=NEW."id" AND reservation."status"='ACTIVE')) THEN RAISE EXCEPTION 'CW004FC_CAPACITY_HAS_OPEN_ORDERS_OR_RESERVATIONS' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_capacity_order_retire_guard" BEFORE UPDATE ON "commerce_capacity_plan" FOR EACH ROW EXECUTE FUNCTION cw004fc_capacity_retire_guard();

DO $$ DECLARE tenant_table TEXT; BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['commerce_order','commerce_order_line','commerce_capacity_reservation'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO omnicommerce_app USING (organization_id = platform_current_tenant_id()) WITH CHECK (organization_id = platform_current_tenant_id())', 'tenant_isolation_' || tenant_table, tenant_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO omnicommerce_app', tenant_table);
  END LOOP;
END $$;

INSERT INTO "permission" ("key","description") VALUES
 ('commerce-order:view','Read governed internal Commerce Orders and Order Lines.'),
 ('commerce-order:manage','Create, update, prepare, submit and cancel governed internal Commerce Orders and manage their Order Lines.'),
 ('commerce-order:review','Commit or reject governed internal Commerce Orders.'),
 ('commerce-capacity-reservation:view','Read internal Commerce Capacity Reservations.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id","role_id","permission_key") SELECT legacy."organization_id",legacy."role_id",'commerce-order:view' FROM "role_permission" legacy WHERE legacy."permission_key"='commerce-offer:view' ON CONFLICT DO NOTHING;
INSERT INTO "role_permission" ("organization_id","role_id","permission_key") SELECT grants."organization_id",grants."role_id",'commerce-order:view' FROM "role_permission" grants WHERE grants."permission_key" IN ('commerce-price:view','commerce-capacity:view') GROUP BY grants."organization_id",grants."role_id" HAVING count(DISTINCT grants."permission_key")=2 ON CONFLICT DO NOTHING;
INSERT INTO "role_permission" ("organization_id","role_id","permission_key") SELECT grants."organization_id",grants."role_id",inherited.permission_key FROM "role_permission" grants CROSS JOIN (VALUES ('commerce-order:view'),('commerce-order:manage')) inherited(permission_key) WHERE grants."permission_key" IN ('commerce-price:manage','commerce-capacity:manage') GROUP BY grants."organization_id",grants."role_id",inherited.permission_key HAVING count(DISTINCT grants."permission_key")=2 ON CONFLICT DO NOTHING;
INSERT INTO "role_permission" ("organization_id","role_id","permission_key") SELECT grants."organization_id",grants."role_id",inherited.permission_key FROM "role_permission" grants CROSS JOIN (VALUES ('commerce-order:view'),('commerce-order:review')) inherited(permission_key) WHERE grants."permission_key" IN ('commerce-price:review','commerce-capacity:review') GROUP BY grants."organization_id",grants."role_id",inherited.permission_key HAVING count(DISTINCT grants."permission_key")=2 ON CONFLICT DO NOTHING;
INSERT INTO "role_permission" ("organization_id","role_id","permission_key") SELECT legacy."organization_id",legacy."role_id",inherited.permission_key FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-order:view'),('commerce-order:manage'),('commerce-order:review'),('commerce-capacity-reservation:view')) inherited(permission_key) WHERE legacy."permission_key"='governance:manage' ON CONFLICT DO NOTHING;
