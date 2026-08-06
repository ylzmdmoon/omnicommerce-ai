-- CW-004F-D1: governed adapter dispatch authorization and an internal QUEUED ticket only.
-- This migration deliberately introduces no network client, credential, execution attempt,
-- external response, retry, lease, or background execution runtime.

CREATE TYPE "CommerceAdapterDispatchStatus" AS ENUM ('DRAFT','READY','PENDING_REVIEW','APPROVED','REJECTED','QUEUED','CANCELLED');
CREATE TYPE "CommerceAdapterDispatchLineStatus" AS ENUM ('ACTIVE','REMOVED');
CREATE TYPE "CommerceExecutionTicketStatus" AS ENUM ('QUEUED','CANCELLED');

CREATE TABLE "commerce_adapter_dispatch" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "adapter_request_id" UUID NOT NULL,
  "dispatch_key" TEXT NOT NULL,
  "operation_key" TEXT NOT NULL,
  "target_key" TEXT NOT NULL,
  "dispatch_parameters" JSONB NOT NULL,
  "owner_member_id" UUID NOT NULL,
  "status" "CommerceAdapterDispatchStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "order_version" INTEGER NOT NULL,
  "order_status" "CommerceOrderStatus" NOT NULL,
  "order_content_hash" TEXT NOT NULL,
  "adapter_request_version" INTEGER NOT NULL,
  "adapter_request_status" "CommerceAdapterRequestStatus" NOT NULL,
  "adapter_request_payload_hash" TEXT NOT NULL,
  "dispatch_manifest_hash" TEXT NOT NULL,
  "dispatch_content_hash" TEXT NOT NULL,
  "reviewed_by_member_id" UUID,
  "review_reason" TEXT,
  "approved_at" TIMESTAMPTZ(6),
  "queued_at" TIMESTAMPTZ(6),
  "cancelled_at" TIMESTAMPTZ(6),
  "cancellation_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_adapter_dispatch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_adapter_dispatch_key_check" CHECK ("dispatch_key" ~ '^[a-z][a-z0-9._-]{0,99}$' AND "dispatch_key" = lower(normalize(btrim("dispatch_key"), NFKC))),
  CONSTRAINT "commerce_adapter_dispatch_operation_check" CHECK ("operation_key" ~ '^[a-z][a-z0-9._-]{0,99}$' AND "operation_key" = lower(normalize(btrim("operation_key"), NFKC))),
  CONSTRAINT "commerce_adapter_dispatch_target_check" CHECK ("target_key" ~ '^[a-z][a-z0-9._-]{0,99}$' AND "target_key" = lower(normalize(btrim("target_key"), NFKC))),
  CONSTRAINT "commerce_adapter_dispatch_parameters_check" CHECK (
    jsonb_typeof("dispatch_parameters") = 'object'
    AND NOT "dispatch_parameters" ?| ARRAY['url','uri','host','hostname','ip','port','username','password','token','apiKey','secret','authorization','cookie','privateKey','certificate','credential','externalPayload','rawRequest','rawResponse']
  ),
  CONSTRAINT "commerce_adapter_dispatch_version_check" CHECK ("row_version" > 0 AND "order_version" > 0 AND "adapter_request_version" > 0),
  CONSTRAINT "commerce_adapter_dispatch_hash_check" CHECK (
    "order_content_hash" ~ '^[0-9a-f]{64}$'
    AND "adapter_request_payload_hash" ~ '^[0-9a-f]{64}$'
    AND "dispatch_manifest_hash" ~ '^[0-9a-f]{64}$'
    AND "dispatch_content_hash" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "commerce_adapter_dispatch_review_reason_check" CHECK ("review_reason" IS NULL OR (length("review_reason") BETWEEN 1 AND 2000 AND "review_reason" = normalize(btrim("review_reason"), NFKC))),
  CONSTRAINT "commerce_adapter_dispatch_cancellation_reason_check" CHECK ("cancellation_reason" IS NULL OR (length("cancellation_reason") BETWEEN 1 AND 2000 AND "cancellation_reason" = normalize(btrim("cancellation_reason"), NFKC))),
  CONSTRAINT "commerce_adapter_dispatch_lifecycle_check" CHECK (
    ("status" IN ('DRAFT','READY','PENDING_REVIEW') AND "reviewed_by_member_id" IS NULL AND "review_reason" IS NULL AND "approved_at" IS NULL AND "queued_at" IS NULL AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'APPROVED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "approved_at" IS NOT NULL AND "queued_at" IS NULL AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'REJECTED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "approved_at" IS NULL AND "queued_at" IS NULL AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'QUEUED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "approved_at" IS NOT NULL AND "queued_at" IS NOT NULL AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'CANCELLED' AND "reviewed_by_member_id" IS NOT NULL AND "review_reason" IS NOT NULL AND "approved_at" IS NOT NULL AND "queued_at" IS NOT NULL AND "cancelled_at" IS NOT NULL AND "cancellation_reason" IS NOT NULL)
  )
);

CREATE TABLE "commerce_adapter_dispatch_line" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "dispatch_id" UUID NOT NULL,
  "order_line_id" UUID NOT NULL,
  "reservation_id" UUID NOT NULL,
  "line_no" INTEGER NOT NULL,
  "order_line_version" INTEGER NOT NULL,
  "order_line_status" "CommerceOrderLineStatus" NOT NULL,
  "order_line_source_snapshot_hash" TEXT NOT NULL,
  "order_line_content_hash" TEXT NOT NULL,
  "reservation_version" INTEGER NOT NULL,
  "reservation_status" "CommerceCapacityReservationStatus" NOT NULL,
  "reservation_hash" TEXT NOT NULL,
  "adapter_request_id" UUID NOT NULL,
  "dispatch_line_hash" TEXT NOT NULL,
  "status" "CommerceAdapterDispatchLineStatus" NOT NULL DEFAULT 'ACTIVE',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "removed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_adapter_dispatch_line_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_adapter_dispatch_line_number_check" CHECK ("line_no" > 0),
  CONSTRAINT "commerce_adapter_dispatch_line_version_check" CHECK ("row_version" > 0 AND "order_line_version" > 0 AND "reservation_version" > 0),
  CONSTRAINT "commerce_adapter_dispatch_line_source_state_check" CHECK ("order_line_status" = 'ACTIVE' AND "reservation_status" = 'ACTIVE'),
  CONSTRAINT "commerce_adapter_dispatch_line_hash_check" CHECK ("order_line_source_snapshot_hash" ~ '^[0-9a-f]{64}$' AND "order_line_content_hash" ~ '^[0-9a-f]{64}$' AND "reservation_hash" ~ '^[0-9a-f]{64}$' AND "dispatch_line_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_adapter_dispatch_line_lifecycle_check" CHECK (("status"='ACTIVE' AND "removed_at" IS NULL) OR ("status"='REMOVED' AND "removed_at" IS NOT NULL))
);

CREATE TABLE "commerce_execution_ticket" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "dispatch_id" UUID NOT NULL,
  "ticket_key" TEXT NOT NULL,
  "status" "CommerceExecutionTicketStatus" NOT NULL DEFAULT 'QUEUED',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "dispatch_version" INTEGER NOT NULL,
  "dispatch_content_hash" TEXT NOT NULL,
  "dispatch_manifest_hash" TEXT NOT NULL,
  "ticket_hash" TEXT NOT NULL,
  "queued_at" TIMESTAMPTZ(6) NOT NULL,
  "cancelled_at" TIMESTAMPTZ(6),
  "cancellation_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "commerce_execution_ticket_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commerce_execution_ticket_key_check" CHECK (length("ticket_key") BETWEEN 1 AND 100 AND "ticket_key" = normalize(btrim("ticket_key"), NFKC)),
  CONSTRAINT "commerce_execution_ticket_version_check" CHECK ("row_version" > 0 AND "dispatch_version" > 0),
  CONSTRAINT "commerce_execution_ticket_hash_check" CHECK ("dispatch_content_hash" ~ '^[0-9a-f]{64}$' AND "dispatch_manifest_hash" ~ '^[0-9a-f]{64}$' AND "ticket_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "commerce_execution_ticket_reason_check" CHECK ("cancellation_reason" IS NULL OR (length("cancellation_reason") BETWEEN 1 AND 2000 AND "cancellation_reason" = normalize(btrim("cancellation_reason"), NFKC))),
  CONSTRAINT "commerce_execution_ticket_lifecycle_check" CHECK (("status"='QUEUED' AND "cancelled_at" IS NULL AND "cancellation_reason" IS NULL) OR ("status"='CANCELLED' AND "cancelled_at" IS NOT NULL AND "cancellation_reason" IS NOT NULL))
);

CREATE UNIQUE INDEX "commerce_adapter_dispatch_org_id_key" ON "commerce_adapter_dispatch"("organization_id","id");
CREATE INDEX "commerce_adapter_dispatch_org_order_status_idx" ON "commerce_adapter_dispatch"("organization_id","order_id","status","created_at","id");
CREATE INDEX "commerce_adapter_dispatch_org_adapter_status_idx" ON "commerce_adapter_dispatch"("organization_id","adapter_request_id","status");
CREATE UNIQUE INDEX "commerce_adapter_dispatch_open_key" ON "commerce_adapter_dispatch"("organization_id","order_id","dispatch_key") WHERE "status" IN ('DRAFT','READY','PENDING_REVIEW','APPROVED','QUEUED');

CREATE UNIQUE INDEX "commerce_adapter_dispatch_line_org_id_key" ON "commerce_adapter_dispatch_line"("organization_id","id");
CREATE UNIQUE INDEX "commerce_adapter_dispatch_line_org_dispatch_line_no_key" ON "commerce_adapter_dispatch_line"("organization_id","dispatch_id","line_no");
CREATE UNIQUE INDEX "commerce_adapter_dispatch_line_org_dispatch_order_line_key" ON "commerce_adapter_dispatch_line"("organization_id","dispatch_id","order_line_id");
CREATE INDEX "commerce_adapter_dispatch_line_org_order_line_status_idx" ON "commerce_adapter_dispatch_line"("organization_id","order_line_id","status");

CREATE UNIQUE INDEX "commerce_execution_ticket_org_id_key" ON "commerce_execution_ticket"("organization_id","id");
CREATE UNIQUE INDEX "commerce_execution_ticket_dispatch_id_key" ON "commerce_execution_ticket"("dispatch_id");
CREATE UNIQUE INDEX "commerce_execution_ticket_org_dispatch_key" ON "commerce_execution_ticket"("organization_id","dispatch_id");
CREATE UNIQUE INDEX "commerce_execution_ticket_org_ticket_key" ON "commerce_execution_ticket"("organization_id","ticket_key");
CREATE INDEX "commerce_execution_ticket_org_status_queued_idx" ON "commerce_execution_ticket"("organization_id","status","queued_at","id");

ALTER TABLE "commerce_adapter_dispatch"
  ADD CONSTRAINT "commerce_adapter_dispatch_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_adapter_dispatch_org_order_fkey" FOREIGN KEY ("organization_id","order_id") REFERENCES "commerce_order"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_adapter_dispatch_org_adapter_fkey" FOREIGN KEY ("organization_id","adapter_request_id") REFERENCES "commerce_adapter_request"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_adapter_dispatch_org_owner_fkey" FOREIGN KEY ("organization_id","owner_member_id") REFERENCES "organization_member"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_adapter_dispatch_org_reviewer_fkey" FOREIGN KEY ("organization_id","reviewed_by_member_id") REFERENCES "organization_member"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "commerce_adapter_dispatch_line"
  ADD CONSTRAINT "commerce_adapter_dispatch_line_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_adapter_dispatch_line_org_dispatch_fkey" FOREIGN KEY ("organization_id","dispatch_id") REFERENCES "commerce_adapter_dispatch"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_adapter_dispatch_line_org_order_line_fkey" FOREIGN KEY ("organization_id","order_line_id") REFERENCES "commerce_order_line"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_adapter_dispatch_line_org_reservation_fkey" FOREIGN KEY ("organization_id","reservation_id") REFERENCES "commerce_capacity_reservation"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_adapter_dispatch_line_org_adapter_fkey" FOREIGN KEY ("organization_id","adapter_request_id") REFERENCES "commerce_adapter_request"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "commerce_execution_ticket"
  ADD CONSTRAINT "commerce_execution_ticket_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT "commerce_execution_ticket_org_dispatch_fkey" FOREIGN KEY ("organization_id","dispatch_id") REFERENCES "commerce_adapter_dispatch"("organization_id","id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION cw004fd_dispatch_lines_payload(target_tenant_id UUID, target_dispatch_id UUID) RETURNS JSONB LANGUAGE SQL STABLE PARALLEL SAFE AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('dispatchLineId',line."id",'orderLineId',line."order_line_id",'reservationId',line."reservation_id",'lineNo',line."line_no",'dispatchLineHash',line."dispatch_line_hash") ORDER BY line."line_no"), '[]'::jsonb)
  FROM "commerce_adapter_dispatch_line" line
  WHERE line."organization_id"=target_tenant_id AND line."dispatch_id"=target_dispatch_id AND line."status"='ACTIVE'
$$;

CREATE FUNCTION cw004fd_dispatch_manifest(row_value "commerce_adapter_dispatch") RETURNS JSONB LANGUAGE SQL STABLE PARALLEL SAFE AS $$
  SELECT jsonb_build_object(
    'orderId',row_value."order_id",'orderVersion',row_value."order_version",'orderStatus',row_value."order_status",'orderContentHash',row_value."order_content_hash",
    'adapterRequestId',row_value."adapter_request_id",'adapterRequestVersion',row_value."adapter_request_version",'adapterRequestStatus',row_value."adapter_request_status",'adapterRequestPayloadHash',row_value."adapter_request_payload_hash",
    'lines',cw004fd_dispatch_lines_payload(row_value."organization_id",row_value."id")
  )
$$;
CREATE FUNCTION cw004fd_dispatch_manifest_hash(row_value "commerce_adapter_dispatch") RETURNS TEXT LANGUAGE SQL STABLE PARALLEL SAFE AS $$ SELECT cw004fa_jsonb_hash(cw004fd_dispatch_manifest(row_value)) $$;

CREATE FUNCTION cw004fd_dispatch_content(row_value "commerce_adapter_dispatch") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object(
    'dispatchKey',row_value."dispatch_key",'operationKey',row_value."operation_key",'targetKey',row_value."target_key",'dispatchParameters',row_value."dispatch_parameters",'ownerMemberId',row_value."owner_member_id",'status',row_value."status",
    'dispatchManifestHash',row_value."dispatch_manifest_hash",'reviewedByMemberId',row_value."reviewed_by_member_id",'reviewReason',row_value."review_reason",'approvedAt',cw004fb_timestamp_text(row_value."approved_at"),'queuedAt',cw004fb_timestamp_text(row_value."queued_at"),'cancelledAt',cw004fb_timestamp_text(row_value."cancelled_at"),'cancellationReason',row_value."cancellation_reason"
  )
$$;
CREATE FUNCTION cw004fd_dispatch_content_hash(row_value "commerce_adapter_dispatch") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$ SELECT cw004fa_jsonb_hash(cw004fd_dispatch_content(row_value)) $$;

CREATE FUNCTION cw004fd_dispatch_line_content(row_value "commerce_adapter_dispatch_line") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object(
    'dispatchId',row_value."dispatch_id",'orderLineId',row_value."order_line_id",'reservationId',row_value."reservation_id",'lineNo',row_value."line_no",
    'orderLineVersion',row_value."order_line_version",'orderLineStatus',row_value."order_line_status",'orderLineSourceSnapshotHash',row_value."order_line_source_snapshot_hash",'orderLineContentHash',row_value."order_line_content_hash",
    'reservationVersion',row_value."reservation_version",'reservationStatus',row_value."reservation_status",'reservationHash',row_value."reservation_hash",'adapterRequestId',row_value."adapter_request_id",'status',row_value."status",'removedAt',cw004fb_timestamp_text(row_value."removed_at")
  )
$$;
CREATE FUNCTION cw004fd_dispatch_line_hash(row_value "commerce_adapter_dispatch_line") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$ SELECT cw004fa_jsonb_hash(cw004fd_dispatch_line_content(row_value)) $$;

CREATE FUNCTION cw004fd_ticket_content(row_value "commerce_execution_ticket") RETURNS JSONB LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT jsonb_build_object('dispatchId',row_value."dispatch_id",'ticketKey',row_value."ticket_key",'status',row_value."status",'dispatchVersion',row_value."dispatch_version",'dispatchContentHash',row_value."dispatch_content_hash",'dispatchManifestHash',row_value."dispatch_manifest_hash",'queuedAt',cw004fb_timestamp_text(row_value."queued_at"),'cancelledAt',cw004fb_timestamp_text(row_value."cancelled_at"),'cancellationReason',row_value."cancellation_reason")
$$;
CREATE FUNCTION cw004fd_ticket_hash(row_value "commerce_execution_ticket") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$ SELECT cw004fa_jsonb_hash(cw004fd_ticket_content(row_value)) $$;

CREATE FUNCTION cw004fd_dispatch_payload_hash(row_value "commerce_adapter_dispatch") RETURNS TEXT LANGUAGE SQL STABLE PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'dispatchContentHash',row_value."dispatch_content_hash") || cw004fd_dispatch_manifest(row_value) || cw004fd_dispatch_content(row_value))
$$;
CREATE FUNCTION cw004fd_dispatch_line_payload_hash(row_value "commerce_adapter_dispatch_line") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'dispatchLineHash',row_value."dispatch_line_hash") || cw004fd_dispatch_line_content(row_value))
$$;
CREATE FUNCTION cw004fd_ticket_payload_hash(row_value "commerce_execution_ticket") RETURNS TEXT LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT cw004fa_jsonb_hash(jsonb_build_object('id',row_value."id",'aggregateVersion',row_value."row_version",'ticketHash',row_value."ticket_hash") || cw004fd_ticket_content(row_value))
$$;

CREATE FUNCTION cw004fd_dispatch_sources_valid(row_value "commerce_adapter_dispatch", require_lines BOOLEAN) RETURNS BOOLEAN LANGUAGE plpgsql STABLE AS $$
DECLARE order_row "commerce_order"; adapter_row "commerce_adapter_request"; active_count INTEGER;
BEGIN
  SELECT * INTO order_row FROM "commerce_order" WHERE "organization_id"=row_value."organization_id" AND "id"=row_value."order_id";
  IF order_row."id" IS NULL OR order_row."status" <> 'COMMITTED' OR (order_row."row_version",order_row."status",order_row."order_content_hash") IS DISTINCT FROM (row_value."order_version",row_value."order_status",row_value."order_content_hash") OR order_row."order_content_hash" IS DISTINCT FROM cw004fc_order_content_hash(order_row) THEN RETURN FALSE; END IF;
  SELECT * INTO adapter_row FROM "commerce_adapter_request" WHERE "organization_id"=row_value."organization_id" AND "id"=row_value."adapter_request_id";
  IF adapter_row."id" IS NULL OR adapter_row."status" <> 'COMPLETED' OR (adapter_row."row_version",adapter_row."status") IS DISTINCT FROM (row_value."adapter_request_version",row_value."adapter_request_status") OR NOT EXISTS (
    SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=row_value."organization_id" AND revision."entity_type"='COMMERCE_ADAPTER_REQUEST' AND revision."entity_id"=adapter_row."id" AND revision."entity_version"=adapter_row."row_version" AND revision."payload_hash"=row_value."adapter_request_payload_hash"
  ) THEN RETURN FALSE; END IF;
  SELECT count(*) INTO active_count FROM "commerce_adapter_dispatch_line" line WHERE line."organization_id"=row_value."organization_id" AND line."dispatch_id"=row_value."id" AND line."status"='ACTIVE';
  IF require_lines AND active_count < 1 THEN RETURN FALSE; END IF;
  IF EXISTS (
    SELECT 1 FROM "commerce_adapter_dispatch_line" line
    LEFT JOIN "commerce_order_line" order_line ON order_line."organization_id"=line."organization_id" AND order_line."id"=line."order_line_id"
    LEFT JOIN "commerce_capacity_reservation" reservation ON reservation."organization_id"=line."organization_id" AND reservation."id"=line."reservation_id"
    LEFT JOIN "commerce_offer" offer ON offer."organization_id"=order_line."organization_id" AND offer."id"=order_line."offer_id"
    LEFT JOIN "commerce_catalog_item" catalog ON catalog."organization_id"=offer."organization_id" AND catalog."id"=offer."catalog_item_id"
    WHERE line."organization_id"=row_value."organization_id" AND line."dispatch_id"=row_value."id" AND line."status"='ACTIVE' AND (
      order_line."id" IS NULL OR order_line."order_id"<>row_value."order_id" OR order_line."status"<>'ACTIVE'
      OR (line."order_line_version",line."order_line_status",line."order_line_source_snapshot_hash",line."order_line_content_hash") IS DISTINCT FROM (order_line."row_version",order_line."status",order_line."source_snapshot_hash",order_line."line_content_hash")
      OR order_line."source_snapshot_hash" IS DISTINCT FROM cw004fc_line_source_hash(order_line) OR order_line."line_content_hash" IS DISTINCT FROM cw004fc_line_content_hash(order_line)
      OR reservation."id" IS NULL OR reservation."order_id"<>row_value."order_id" OR reservation."order_line_id"<>order_line."id" OR reservation."status"<>'ACTIVE'
      OR (line."reservation_version",line."reservation_status",line."reservation_hash") IS DISTINCT FROM (reservation."row_version",reservation."status",reservation."reservation_hash") OR reservation."reservation_hash" IS DISTINCT FROM cw004fc_reservation_hash(reservation)
      OR catalog."source_adapter_request_id" IS NULL OR catalog."source_adapter_request_id"<>row_value."adapter_request_id" OR line."adapter_request_id"<>row_value."adapter_request_id"
      OR line."dispatch_line_hash" IS DISTINCT FROM cw004fd_dispatch_line_hash(line)
    )
  ) THEN RETURN FALSE; END IF;
  RETURN row_value."dispatch_manifest_hash"=cw004fd_dispatch_manifest_hash(row_value) AND row_value."dispatch_content_hash"=cw004fd_dispatch_content_hash(row_value);
END $$;

CREATE FUNCTION cw004fd_dispatch_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE order_row "commerce_order"; adapter_row "commerce_adapter_request"; adapter_hash TEXT;
BEGIN
  IF NEW."status"<>'DRAFT' OR NEW."row_version"<>1 OR NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."approved_at" IS NOT NULL OR NEW."queued_at" IS NOT NULL OR NEW."cancelled_at" IS NOT NULL OR NEW."cancellation_reason" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD_DISPATCH_INITIAL_STATE_INVALID' USING ERRCODE='55000'; END IF;
  SELECT * INTO order_row FROM "commerce_order" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."order_id" FOR SHARE;
  IF order_row."id" IS NULL OR order_row."status"<>'COMMITTED' OR (NEW."order_version",NEW."order_status",NEW."order_content_hash") IS DISTINCT FROM (order_row."row_version",order_row."status",order_row."order_content_hash") THEN RAISE EXCEPTION 'CW004FD_ORDER_NOT_COMMITTED' USING ERRCODE='55000'; END IF;
  SELECT * INTO adapter_row FROM "commerce_adapter_request" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."adapter_request_id" FOR SHARE;
  SELECT revision."payload_hash" INTO adapter_hash FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_ADAPTER_REQUEST' AND revision."entity_id"=NEW."adapter_request_id" AND revision."entity_version"=NEW."adapter_request_version";
  IF adapter_row."id" IS NULL OR adapter_row."status"<>'COMPLETED' OR (NEW."adapter_request_version",NEW."adapter_request_status",NEW."adapter_request_payload_hash") IS DISTINCT FROM (adapter_row."row_version",adapter_row."status",adapter_hash) THEN RAISE EXCEPTION 'CW004FD_ADAPTER_NOT_COMPLETED' USING ERRCODE='55000'; END IF;
  IF NEW."dispatch_manifest_hash" IS DISTINCT FROM cw004fd_dispatch_manifest_hash(NEW) OR NEW."dispatch_content_hash" IS DISTINCT FROM cw004fd_dispatch_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD_DISPATCH_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_adapter_dispatch_insert_guard" BEFORE INSERT ON "commerce_adapter_dispatch" FOR EACH ROW EXECUTE FUNCTION cw004fd_dispatch_insert_guard();

CREATE FUNCTION cw004fd_dispatch_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CW004FD_DISPATCH_DELETE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  IF (OLD."id",OLD."organization_id",OLD."order_id",OLD."adapter_request_id",OLD."order_version",OLD."order_status",OLD."order_content_hash",OLD."adapter_request_version",OLD."adapter_request_status",OLD."adapter_request_payload_hash",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."order_id",NEW."adapter_request_id",NEW."order_version",NEW."order_status",NEW."order_content_hash",NEW."adapter_request_version",NEW."adapter_request_status",NEW."adapter_request_payload_hash",NEW."created_at") OR NEW."row_version"<>OLD."row_version"+1 THEN RAISE EXCEPTION 'CW004FD_DISPATCH_VERSION_CONFLICT' USING ERRCODE='40001'; END IF;
  IF OLD."status"<>'DRAFT' AND (OLD."dispatch_key",OLD."operation_key",OLD."target_key",OLD."dispatch_parameters",OLD."owner_member_id") IS DISTINCT FROM (NEW."dispatch_key",NEW."operation_key",NEW."target_key",NEW."dispatch_parameters",NEW."owner_member_id") THEN RAISE EXCEPTION 'CW004FD_DISPATCH_CONTENT_IMMUTABLE' USING ERRCODE='55000'; END IF;
  IF OLD."status"='DRAFT' AND NEW."status"='DRAFT' THEN
    IF (OLD."reviewed_by_member_id",OLD."review_reason",OLD."approved_at",OLD."queued_at",OLD."cancelled_at",OLD."cancellation_reason") IS DISTINCT FROM (NEW."reviewed_by_member_id",NEW."review_reason",NEW."approved_at",NEW."queued_at",NEW."cancelled_at",NEW."cancellation_reason") THEN RAISE EXCEPTION 'CW004FD_DISPATCH_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='DRAFT' AND NEW."status"='READY' THEN
    IF NOT cw004fd_dispatch_sources_valid(NEW,TRUE) THEN RAISE EXCEPTION 'CW004FD_DISPATCH_NOT_READY' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='READY' AND NEW."status"='PENDING_REVIEW' THEN
    IF NEW."reviewed_by_member_id" IS NOT NULL OR NEW."review_reason" IS NOT NULL OR NEW."approved_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD_DISPATCH_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='PENDING_REVIEW' AND NEW."status"='APPROVED' THEN
    IF NEW."reviewed_by_member_id" IS NULL OR NEW."review_reason" IS NULL OR NEW."approved_at" IS NULL THEN RAISE EXCEPTION 'CW004FD_DISPATCH_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='PENDING_REVIEW' AND NEW."status"='REJECTED' THEN
    IF NEW."reviewed_by_member_id" IS NULL OR NEW."review_reason" IS NULL OR NEW."approved_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD_DISPATCH_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='APPROVED' AND NEW."status"='QUEUED' THEN
    IF NEW."queued_at" IS NULL OR NOT cw004fd_dispatch_sources_valid(NEW,TRUE) THEN RAISE EXCEPTION 'CW004FD_DISPATCH_NOT_QUEUEABLE' USING ERRCODE='55000'; END IF;
  ELSIF OLD."status"='QUEUED' AND NEW."status"='CANCELLED' THEN
    IF NEW."cancelled_at" IS NULL OR NEW."cancellation_reason" IS NULL THEN RAISE EXCEPTION 'CW004FD_DISPATCH_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  ELSE RAISE EXCEPTION 'CW004FD_DISPATCH_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  IF OLD."review_reason" IS NOT NULL AND NEW."review_reason" IS DISTINCT FROM OLD."review_reason" THEN RAISE EXCEPTION 'CW004FD_DISPATCH_REASON_IMMUTABLE' USING ERRCODE='55000'; END IF;
  IF NEW."dispatch_manifest_hash" IS DISTINCT FROM cw004fd_dispatch_manifest_hash(NEW) OR NEW."dispatch_content_hash" IS DISTINCT FROM cw004fd_dispatch_content_hash(NEW) THEN RAISE EXCEPTION 'CW004FD_DISPATCH_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_adapter_dispatch_history_guard" BEFORE UPDATE OR DELETE ON "commerce_adapter_dispatch" FOR EACH ROW EXECUTE FUNCTION cw004fd_dispatch_history_guard();

CREATE FUNCTION cw004fd_dispatch_line_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE parent "commerce_adapter_dispatch"; order_line "commerce_order_line"; reservation "commerce_capacity_reservation"; adapter_id UUID;
BEGIN
  IF NEW."status"<>'ACTIVE' OR NEW."row_version"<>1 OR NEW."removed_at" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD_LINE_INITIAL_STATE_INVALID' USING ERRCODE='55000'; END IF;
  SELECT * INTO parent FROM "commerce_adapter_dispatch" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."dispatch_id" FOR SHARE;
  SELECT * INTO order_line FROM "commerce_order_line" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."order_line_id" FOR UPDATE;
  SELECT * INTO reservation FROM "commerce_capacity_reservation" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."reservation_id" FOR SHARE;
  SELECT catalog."source_adapter_request_id" INTO adapter_id FROM "commerce_offer" offer JOIN "commerce_catalog_item" catalog ON catalog."organization_id"=offer."organization_id" AND catalog."id"=offer."catalog_item_id" WHERE offer."organization_id"=NEW."organization_id" AND offer."id"=order_line."offer_id";
  IF parent."id" IS NULL OR parent."status"<>'DRAFT' OR order_line."id" IS NULL OR order_line."order_id"<>parent."order_id" OR order_line."status"<>'ACTIVE' OR reservation."id" IS NULL OR reservation."order_id"<>parent."order_id" OR reservation."order_line_id"<>order_line."id" OR reservation."status"<>'ACTIVE' OR adapter_id IS NULL OR adapter_id<>parent."adapter_request_id" OR NEW."adapter_request_id"<>parent."adapter_request_id" THEN RAISE EXCEPTION 'CW004FD_LINE_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF (NEW."line_no",NEW."order_line_version",NEW."order_line_status",NEW."order_line_source_snapshot_hash",NEW."order_line_content_hash",NEW."reservation_version",NEW."reservation_status",NEW."reservation_hash") IS DISTINCT FROM (order_line."line_no",order_line."row_version",order_line."status",order_line."source_snapshot_hash",order_line."line_content_hash",reservation."row_version",reservation."status",reservation."reservation_hash") THEN RAISE EXCEPTION 'CW004FD_LINE_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF EXISTS (SELECT 1 FROM "commerce_adapter_dispatch_line" existing JOIN "commerce_adapter_dispatch" open_parent ON open_parent."organization_id"=existing."organization_id" AND open_parent."id"=existing."dispatch_id" WHERE existing."organization_id"=NEW."organization_id" AND existing."order_line_id"=NEW."order_line_id" AND existing."status"='ACTIVE' AND open_parent."status" IN ('DRAFT','READY','PENDING_REVIEW','APPROVED','QUEUED')) THEN RAISE EXCEPTION 'CW004FD_ORDER_LINE_ALREADY_DISPATCHED' USING ERRCODE='23505'; END IF;
  IF NEW."dispatch_line_hash" IS DISTINCT FROM cw004fd_dispatch_line_hash(NEW) THEN RAISE EXCEPTION 'CW004FD_LINE_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_adapter_dispatch_line_insert_guard" BEFORE INSERT ON "commerce_adapter_dispatch_line" FOR EACH ROW EXECUTE FUNCTION cw004fd_dispatch_line_insert_guard();

CREATE FUNCTION cw004fd_dispatch_line_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ DECLARE parent_status "CommerceAdapterDispatchStatus";
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CW004FD_LINE_DELETE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  SELECT "status" INTO parent_status FROM "commerce_adapter_dispatch" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."dispatch_id" FOR SHARE;
  IF parent_status<>'DRAFT' THEN RAISE EXCEPTION 'CW004FD_DISPATCH_NOT_DRAFT' USING ERRCODE='55000'; END IF;
  IF (OLD."id",OLD."organization_id",OLD."dispatch_id",OLD."order_line_id",OLD."reservation_id",OLD."line_no",OLD."order_line_version",OLD."order_line_status",OLD."order_line_source_snapshot_hash",OLD."order_line_content_hash",OLD."reservation_version",OLD."reservation_status",OLD."reservation_hash",OLD."adapter_request_id",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."dispatch_id",NEW."order_line_id",NEW."reservation_id",NEW."line_no",NEW."order_line_version",NEW."order_line_status",NEW."order_line_source_snapshot_hash",NEW."order_line_content_hash",NEW."reservation_version",NEW."reservation_status",NEW."reservation_hash",NEW."adapter_request_id",NEW."created_at") OR NEW."row_version"<>OLD."row_version"+1 OR OLD."status"<>'ACTIVE' OR NEW."status"<>'REMOVED' OR NEW."removed_at" IS NULL THEN RAISE EXCEPTION 'CW004FD_LINE_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  IF NEW."dispatch_line_hash" IS DISTINCT FROM cw004fd_dispatch_line_hash(NEW) THEN RAISE EXCEPTION 'CW004FD_LINE_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_adapter_dispatch_line_history_guard" BEFORE UPDATE OR DELETE ON "commerce_adapter_dispatch_line" FOR EACH ROW EXECUTE FUNCTION cw004fd_dispatch_line_history_guard();

CREATE FUNCTION cw004fd_ticket_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ DECLARE parent "commerce_adapter_dispatch";
BEGIN
  IF NEW."status"<>'QUEUED' OR NEW."row_version"<>1 OR NEW."cancelled_at" IS NOT NULL OR NEW."cancellation_reason" IS NOT NULL THEN RAISE EXCEPTION 'CW004FD_TICKET_INITIAL_STATE_INVALID' USING ERRCODE='55000'; END IF;
  SELECT * INTO parent FROM "commerce_adapter_dispatch" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."dispatch_id" FOR SHARE;
  IF parent."id" IS NULL OR parent."status"<>'QUEUED' OR (NEW."dispatch_version",NEW."dispatch_content_hash",NEW."dispatch_manifest_hash",NEW."queued_at") IS DISTINCT FROM (parent."row_version",parent."dispatch_content_hash",parent."dispatch_manifest_hash",parent."queued_at") THEN RAISE EXCEPTION 'CW004FD_TICKET_SOURCE_INVALID' USING ERRCODE='55000'; END IF;
  IF NEW."ticket_hash" IS DISTINCT FROM cw004fd_ticket_hash(NEW) THEN RAISE EXCEPTION 'CW004FD_TICKET_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_ticket_insert_guard" BEFORE INSERT ON "commerce_execution_ticket" FOR EACH ROW EXECUTE FUNCTION cw004fd_ticket_insert_guard();

CREATE FUNCTION cw004fd_ticket_history_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ DECLARE parent_status "CommerceAdapterDispatchStatus";
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CW004FD_TICKET_DELETE_FORBIDDEN' USING ERRCODE='55000'; END IF;
  SELECT "status" INTO parent_status FROM "commerce_adapter_dispatch" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."dispatch_id" FOR SHARE;
  IF (OLD."id",OLD."organization_id",OLD."dispatch_id",OLD."ticket_key",OLD."dispatch_version",OLD."dispatch_content_hash",OLD."dispatch_manifest_hash",OLD."queued_at",OLD."created_at") IS DISTINCT FROM (NEW."id",NEW."organization_id",NEW."dispatch_id",NEW."ticket_key",NEW."dispatch_version",NEW."dispatch_content_hash",NEW."dispatch_manifest_hash",NEW."queued_at",NEW."created_at") OR NEW."row_version"<>OLD."row_version"+1 OR OLD."status"<>'QUEUED' OR NEW."status"<>'CANCELLED' OR NEW."cancelled_at" IS NULL OR NEW."cancellation_reason" IS NULL OR parent_status<>'CANCELLED' THEN RAISE EXCEPTION 'CW004FD_TICKET_STATE_CONFLICT' USING ERRCODE='55000'; END IF;
  IF NEW."ticket_hash" IS DISTINCT FROM cw004fd_ticket_hash(NEW) THEN RAISE EXCEPTION 'CW004FD_TICKET_HASH_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_execution_ticket_history_guard" BEFORE UPDATE OR DELETE ON "commerce_execution_ticket" FOR EACH ROW EXECUTE FUNCTION cw004fd_ticket_history_guard();

CREATE FUNCTION cw004fd_verify_dispatch_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."dispatch_manifest_hash" IS DISTINCT FROM cw004fd_dispatch_manifest_hash(NEW) OR NEW."dispatch_content_hash" IS DISTINCT FROM cw004fd_dispatch_content_hash(NEW) OR NOT EXISTS (SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_ADAPTER_DISPATCH' AND revision."entity_id"=NEW."id" AND revision."entity_version"=NEW."row_version" AND revision."payload_hash"=cw004fd_dispatch_payload_hash(NEW)) THEN RAISE EXCEPTION 'CW004FD_DISPATCH_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  IF NEW."status" IN ('QUEUED','CANCELLED') AND NOT EXISTS (SELECT 1 FROM "commerce_execution_ticket" ticket WHERE ticket."organization_id"=NEW."organization_id" AND ticket."dispatch_id"=NEW."id" AND ticket."status"=NEW."status"::text::"CommerceExecutionTicketStatus" AND ticket."dispatch_version" <= NEW."row_version") THEN RAISE EXCEPTION 'CW004FD_TICKET_REQUIRED' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_adapter_dispatch_revision_guard" AFTER INSERT OR UPDATE ON "commerce_adapter_dispatch" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd_verify_dispatch_revision();

CREATE FUNCTION cw004fd_verify_dispatch_line_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$ DECLARE parent "commerce_adapter_dispatch";
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_ADAPTER_DISPATCH_LINE' AND revision."entity_id"=NEW."id" AND revision."entity_version"=NEW."row_version" AND revision."payload_hash"=cw004fd_dispatch_line_payload_hash(NEW)) THEN RAISE EXCEPTION 'CW004FD_LINE_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  SELECT * INTO parent FROM "commerce_adapter_dispatch" WHERE "organization_id"=NEW."organization_id" AND "id"=NEW."dispatch_id";
  IF parent."dispatch_manifest_hash" IS DISTINCT FROM cw004fd_dispatch_manifest_hash(parent) OR parent."dispatch_content_hash" IS DISTINCT FROM cw004fd_dispatch_content_hash(parent) OR NOT EXISTS (SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=parent."organization_id" AND revision."entity_type"='COMMERCE_ADAPTER_DISPATCH' AND revision."entity_id"=parent."id" AND revision."entity_version"=parent."row_version" AND revision."payload_hash"=cw004fd_dispatch_payload_hash(parent)) THEN RAISE EXCEPTION 'CW004FD_LINE_PARENT_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_adapter_dispatch_line_revision_guard" AFTER INSERT OR UPDATE ON "commerce_adapter_dispatch_line" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd_verify_dispatch_line_revision();

CREATE FUNCTION cw004fd_verify_ticket_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."ticket_hash" IS DISTINCT FROM cw004fd_ticket_hash(NEW) OR NOT EXISTS (SELECT 1 FROM "platform_entity_revision" revision WHERE revision."organization_id"=NEW."organization_id" AND revision."entity_type"='COMMERCE_EXECUTION_TICKET' AND revision."entity_id"=NEW."id" AND revision."entity_version"=NEW."row_version" AND revision."payload_hash"=cw004fd_ticket_payload_hash(NEW)) THEN RAISE EXCEPTION 'CW004FD_TICKET_REVISION_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "commerce_execution_ticket_revision_guard" AFTER INSERT OR UPDATE ON "commerce_execution_ticket" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cw004fd_verify_ticket_revision();

CREATE FUNCTION cw004fd_order_cancel_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status"='COMMITTED' AND NEW."status"='CANCELLED' AND EXISTS (SELECT 1 FROM "commerce_adapter_dispatch" dispatch WHERE dispatch."organization_id"=NEW."organization_id" AND dispatch."order_id"=NEW."id" AND dispatch."status" IN ('DRAFT','READY','PENDING_REVIEW','APPROVED','QUEUED')) THEN RAISE EXCEPTION 'CW004FD_ORDER_HAS_OPEN_DISPATCH' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "commerce_order_adapter_dispatch_cancel_guard" BEFORE UPDATE ON "commerce_order" FOR EACH ROW EXECUTE FUNCTION cw004fd_order_cancel_guard();

DO $$ DECLARE tenant_table TEXT; BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['commerce_adapter_dispatch','commerce_adapter_dispatch_line','commerce_execution_ticket'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO omnicommerce_app USING (organization_id = platform_current_tenant_id()) WITH CHECK (organization_id = platform_current_tenant_id())', 'tenant_isolation_' || tenant_table, tenant_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO omnicommerce_app', tenant_table);
  END LOOP;
END $$;

INSERT INTO "permission" ("key","description") VALUES
  ('commerce-dispatch:view','Read governed Commerce Adapter Dispatch, Line and Execution Ticket records.'),
  ('commerce-dispatch:manage','Create and prepare governed Dispatches and cancel QUEUED Dispatches.'),
  ('commerce-dispatch:review','Approve or reject governed Dispatches.'),
  ('commerce-dispatch:queue','Queue an APPROVED Dispatch and create its immutable Execution Ticket.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" ("organization_id","role_id","permission_key")
SELECT legacy."organization_id",legacy."role_id",'commerce-dispatch:view' FROM "role_permission" legacy WHERE legacy."permission_key"='commerce-order:view' ON CONFLICT DO NOTHING;

INSERT INTO "role_permission" ("organization_id","role_id","permission_key")
SELECT legacy."organization_id",legacy."role_id",inherited.permission_key FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-dispatch:view'),('commerce-dispatch:manage')) inherited(permission_key) WHERE legacy."permission_key"='commerce-order:manage' ON CONFLICT DO NOTHING;

INSERT INTO "role_permission" ("organization_id","role_id","permission_key")
SELECT grants."organization_id",grants."role_id",inherited.permission_key FROM "role_permission" grants CROSS JOIN (VALUES ('commerce-dispatch:view'),('commerce-dispatch:review')) inherited(permission_key) WHERE grants."permission_key" IN ('commerce-order:review','commerce-adapter:review') GROUP BY grants."organization_id",grants."role_id",inherited.permission_key HAVING count(DISTINCT grants."permission_key")=2 ON CONFLICT DO NOTHING;

INSERT INTO "role_permission" ("organization_id","role_id","permission_key")
SELECT legacy."organization_id",legacy."role_id",inherited.permission_key FROM "role_permission" legacy CROSS JOIN (VALUES ('commerce-dispatch:view'),('commerce-dispatch:manage'),('commerce-dispatch:review'),('commerce-dispatch:queue')) inherited(permission_key) WHERE legacy."permission_key"='governance:manage' ON CONFLICT DO NOTHING;
