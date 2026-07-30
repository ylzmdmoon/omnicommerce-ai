-- CreateEnum
CREATE TYPE "StorageObjectState" AS ENUM ('PREPARED', 'UPLOADED', 'FINALIZED', 'QUARANTINED', 'SCAN_PENDING', 'ACCEPTED', 'REJECTED', 'MISSING_OBJECT');

-- CreateEnum
CREATE TYPE "AssetType" AS ENUM ('FILE', 'IMAGE', 'DOCUMENT', 'IMPORT');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AssetSubjectType" AS ENUM ('PARTY', 'BRAND', 'PRODUCT_FAMILY', 'PRODUCT_DESIGN', 'PRODUCT_MODEL', 'PRODUCT_VARIANT', 'TRADE_ITEM');

-- CreateEnum
CREATE TYPE "AssetLinkRole" AS ENUM ('PRIMARY', 'SUPPORTING', 'SOURCE');

-- CreateEnum
CREATE TYPE "DocumentType" AS ENUM ('GENERAL', 'IMPORT_SOURCE');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "DocumentRepresentationType" AS ENUM ('ORIGINAL');

-- CreateEnum
CREATE TYPE "SourceAnchorType" AS ENUM ('SHEET', 'ROW', 'CELL', 'DOCUMENT_POSITION');

-- CreateEnum
CREATE TYPE "ImportBatchStatus" AS ENUM ('PENDING', 'PARSING', 'COMPLETED', 'COMPLETED_WITH_ISSUES', 'FAILED');

-- CreateEnum
CREATE TYPE "ImportRowStatus" AS ENUM ('READY', 'INVALID');

-- CreateEnum
CREATE TYPE "ImportCandidateType" AS ENUM ('PRODUCT_FAMILY', 'PRODUCT_MODEL', 'PRODUCT_VARIANT', 'TRADE_ITEM');

-- CreateEnum
CREATE TYPE "ImportCandidateStatus" AS ENUM ('READY', 'PROMOTED');

-- CreateEnum
CREATE TYPE "ImportIssueSeverity" AS ENUM ('ERROR', 'WARNING');

-- CreateTable
CREATE TABLE "asset_storage_object" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "bucket" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "version_id" TEXT,
    "expected_sha256" TEXT NOT NULL,
    "actual_sha256" TEXT,
    "expected_size" BIGINT NOT NULL,
    "actual_size" BIGINT,
    "expected_mime" TEXT NOT NULL,
    "actual_mime" TEXT,
    "state" "StorageObjectState" NOT NULL DEFAULT 'PREPARED',
    "upload_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "quarantine_until" TIMESTAMPTZ(6),
    "finalized_at" TIMESTAMPTZ(6),
    "accepted_at" TIMESTAMPTZ(6),
    "rejected_at" TIMESTAMPTZ(6),
    "rejection_code" TEXT,
    "row_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "asset_storage_object_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_digital_asset" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "asset_type" "AssetType" NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'ACTIVE',
    "row_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "asset_digital_asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_asset_version" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "storage_object_id" UUID NOT NULL,
    "content_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_asset_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_asset_subject_link" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "asset_version_id" UUID NOT NULL,
    "subject_type" "AssetSubjectType" NOT NULL,
    "subject_id" UUID NOT NULL,
    "role" "AssetLinkRole" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_asset_subject_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_document" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "document_type" "DocumentType" NOT NULL,
    "status" "DocumentStatus" NOT NULL DEFAULT 'ACTIVE',
    "row_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "asset_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_document_version" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "content_hash" TEXT NOT NULL,
    "title" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_document_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_document_representation" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "document_version_id" UUID NOT NULL,
    "storage_object_id" UUID NOT NULL,
    "representation_type" "DocumentRepresentationType" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_document_representation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_source_anchor" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "document_version_id" UUID NOT NULL,
    "anchor_type" "SourceAnchorType" NOT NULL,
    "sheet_name" TEXT,
    "row_number" INTEGER,
    "column_name" TEXT,
    "page_number" INTEGER,
    "anchor_signature" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_source_anchor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingestion_import_batch" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "asset_version_id" UUID NOT NULL,
    "document_version_id" UUID NOT NULL,
    "status" "ImportBatchStatus" NOT NULL DEFAULT 'PENDING',
    "row_version" INTEGER NOT NULL DEFAULT 1,
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ingestion_import_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingestion_import_row" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "sheet_name" TEXT NOT NULL,
    "row_number" INTEGER NOT NULL,
    "source_hash" TEXT NOT NULL,
    "status" "ImportRowStatus" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ingestion_import_row_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingestion_import_candidate" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "row_id" UUID NOT NULL,
    "candidate_type" "ImportCandidateType" NOT NULL,
    "candidate_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "status" "ImportCandidateStatus" NOT NULL DEFAULT 'READY',
    "promoted_at" TIMESTAMPTZ(6),
    "promoted_by" UUID,
    "row_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ingestion_import_candidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingestion_import_issue" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "row_id" UUID,
    "candidate_id" UUID,
    "anchor_id" UUID,
    "severity" "ImportIssueSeverity" NOT NULL,
    "code" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "issue_signature" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ingestion_import_issue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "asset_storage_object_organization_id_expected_sha256_expect_idx" ON "asset_storage_object"("organization_id", "expected_sha256", "expected_size");

-- CreateIndex
CREATE INDEX "asset_storage_object_organization_id_state_created_at_idx" ON "asset_storage_object"("organization_id", "state", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "asset_storage_object_organization_id_id_key" ON "asset_storage_object"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_storage_object_organization_id_bucket_object_key_key" ON "asset_storage_object"("organization_id", "bucket", "object_key");

-- CreateIndex
CREATE INDEX "asset_digital_asset_organization_id_status_idx" ON "asset_digital_asset"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "asset_digital_asset_organization_id_id_key" ON "asset_digital_asset"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_digital_asset_organization_id_code_key" ON "asset_digital_asset"("organization_id", "code");

-- CreateIndex
CREATE INDEX "asset_asset_version_organization_id_storage_object_id_idx" ON "asset_asset_version"("organization_id", "storage_object_id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_asset_version_organization_id_id_key" ON "asset_asset_version"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_asset_version_organization_id_asset_id_version_no_key" ON "asset_asset_version"("organization_id", "asset_id", "version_no");

-- CreateIndex
CREATE INDEX "asset_asset_subject_link_organization_id_subject_type_subje_idx" ON "asset_asset_subject_link"("organization_id", "subject_type", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_asset_subject_link_organization_id_id_key" ON "asset_asset_subject_link"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_asset_subject_link_organization_id_asset_version_id_s_key" ON "asset_asset_subject_link"("organization_id", "asset_version_id", "subject_type", "subject_id", "role");

-- CreateIndex
CREATE INDEX "asset_document_organization_id_status_idx" ON "asset_document"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "asset_document_organization_id_id_key" ON "asset_document"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_document_organization_id_code_key" ON "asset_document"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "asset_document_version_organization_id_id_key" ON "asset_document_version"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_document_version_organization_id_document_id_version__key" ON "asset_document_version"("organization_id", "document_id", "version_no");

-- CreateIndex
CREATE INDEX "asset_document_representation_organization_id_storage_objec_idx" ON "asset_document_representation"("organization_id", "storage_object_id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_document_representation_organization_id_id_key" ON "asset_document_representation"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_document_representation_organization_id_document_vers_key" ON "asset_document_representation"("organization_id", "document_version_id", "representation_type");

-- CreateIndex
CREATE UNIQUE INDEX "asset_source_anchor_organization_id_id_key" ON "asset_source_anchor"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_source_anchor_organization_id_document_version_id_anc_key" ON "asset_source_anchor"("organization_id", "document_version_id", "anchor_signature");

-- CreateIndex
CREATE INDEX "ingestion_import_batch_organization_id_status_created_at_idx" ON "ingestion_import_batch"("organization_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ingestion_import_batch_organization_id_id_key" ON "ingestion_import_batch"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ingestion_import_batch_organization_id_asset_version_id_doc_key" ON "ingestion_import_batch"("organization_id", "asset_version_id", "document_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "ingestion_import_row_organization_id_id_key" ON "ingestion_import_row"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ingestion_import_row_organization_id_batch_id_sheet_name_ro_key" ON "ingestion_import_row"("organization_id", "batch_id", "sheet_name", "row_number");

-- CreateIndex
CREATE INDEX "ingestion_import_candidate_organization_id_status_created_a_idx" ON "ingestion_import_candidate"("organization_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ingestion_import_candidate_organization_id_id_key" ON "ingestion_import_candidate"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ingestion_import_candidate_organization_id_batch_id_row_id__key" ON "ingestion_import_candidate"("organization_id", "batch_id", "row_id", "candidate_type", "payload_hash");

-- CreateIndex
CREATE INDEX "ingestion_import_issue_organization_id_batch_id_severity_idx" ON "ingestion_import_issue"("organization_id", "batch_id", "severity");

-- CreateIndex
CREATE UNIQUE INDEX "ingestion_import_issue_organization_id_id_key" ON "ingestion_import_issue"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ingestion_import_issue_organization_id_batch_id_issue_signa_key" ON "ingestion_import_issue"("organization_id", "batch_id", "issue_signature");

-- AddForeignKey
ALTER TABLE "asset_storage_object" ADD CONSTRAINT "asset_storage_object_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_digital_asset" ADD CONSTRAINT "asset_digital_asset_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_asset_version" ADD CONSTRAINT "asset_asset_version_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_asset_version" ADD CONSTRAINT "asset_asset_version_organization_id_asset_id_fkey" FOREIGN KEY ("organization_id", "asset_id") REFERENCES "asset_digital_asset"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_asset_version" ADD CONSTRAINT "asset_asset_version_organization_id_storage_object_id_fkey" FOREIGN KEY ("organization_id", "storage_object_id") REFERENCES "asset_storage_object"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_asset_subject_link" ADD CONSTRAINT "asset_asset_subject_link_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_asset_subject_link" ADD CONSTRAINT "asset_asset_subject_link_organization_id_asset_version_id_fkey" FOREIGN KEY ("organization_id", "asset_version_id") REFERENCES "asset_asset_version"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_document" ADD CONSTRAINT "asset_document_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_document_version" ADD CONSTRAINT "asset_document_version_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_document_version" ADD CONSTRAINT "asset_document_version_organization_id_document_id_fkey" FOREIGN KEY ("organization_id", "document_id") REFERENCES "asset_document"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_document_representation" ADD CONSTRAINT "asset_document_representation_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_document_representation" ADD CONSTRAINT "asset_document_representation_organization_id_document_ver_fkey" FOREIGN KEY ("organization_id", "document_version_id") REFERENCES "asset_document_version"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_document_representation" ADD CONSTRAINT "asset_document_representation_organization_id_storage_obje_fkey" FOREIGN KEY ("organization_id", "storage_object_id") REFERENCES "asset_storage_object"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_source_anchor" ADD CONSTRAINT "asset_source_anchor_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_source_anchor" ADD CONSTRAINT "asset_source_anchor_organization_id_document_version_id_fkey" FOREIGN KEY ("organization_id", "document_version_id") REFERENCES "asset_document_version"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_batch" ADD CONSTRAINT "ingestion_import_batch_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_batch" ADD CONSTRAINT "ingestion_import_batch_organization_id_asset_version_id_fkey" FOREIGN KEY ("organization_id", "asset_version_id") REFERENCES "asset_asset_version"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_batch" ADD CONSTRAINT "ingestion_import_batch_organization_id_document_version_id_fkey" FOREIGN KEY ("organization_id", "document_version_id") REFERENCES "asset_document_version"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_row" ADD CONSTRAINT "ingestion_import_row_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_row" ADD CONSTRAINT "ingestion_import_row_organization_id_batch_id_fkey" FOREIGN KEY ("organization_id", "batch_id") REFERENCES "ingestion_import_batch"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_candidate" ADD CONSTRAINT "ingestion_import_candidate_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_candidate" ADD CONSTRAINT "ingestion_import_candidate_organization_id_batch_id_fkey" FOREIGN KEY ("organization_id", "batch_id") REFERENCES "ingestion_import_batch"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_candidate" ADD CONSTRAINT "ingestion_import_candidate_organization_id_row_id_fkey" FOREIGN KEY ("organization_id", "row_id") REFERENCES "ingestion_import_row"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_issue" ADD CONSTRAINT "ingestion_import_issue_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_issue" ADD CONSTRAINT "ingestion_import_issue_organization_id_batch_id_fkey" FOREIGN KEY ("organization_id", "batch_id") REFERENCES "ingestion_import_batch"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_issue" ADD CONSTRAINT "ingestion_import_issue_organization_id_row_id_fkey" FOREIGN KEY ("organization_id", "row_id") REFERENCES "ingestion_import_row"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_issue" ADD CONSTRAINT "ingestion_import_issue_organization_id_candidate_id_fkey" FOREIGN KEY ("organization_id", "candidate_id") REFERENCES "ingestion_import_candidate"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_import_issue" ADD CONSTRAINT "ingestion_import_issue_organization_id_anchor_id_fkey" FOREIGN KEY ("organization_id", "anchor_id") REFERENCES "asset_source_anchor"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CW-004C permissions are stable resource:action keys. The migration grants no
-- role automatically.
INSERT INTO "permission" ("key", "description", "created_at")
VALUES
  ('asset:view', 'View tenant asset metadata', CURRENT_TIMESTAMP),
  ('asset:edit', 'Prepare and version tenant assets', CURRENT_TIMESTAMP),
  ('asset:download', 'Create short-lived asset download URLs', CURRENT_TIMESTAMP),
  ('document:view', 'View tenant documents and source anchors', CURRENT_TIMESTAMP),
  ('document:edit', 'Create tenant document versions', CURRENT_TIMESTAMP),
  ('import:view', 'View tenant import batches and results', CURRENT_TIMESTAMP),
  ('import:execute', 'Create and execute tenant imports', CURRENT_TIMESTAMP),
  ('import:promote', 'Promote reviewed import candidates', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

-- Physical value and lifecycle constraints not expressible by Prisma.
ALTER TABLE "asset_storage_object"
  ADD CONSTRAINT "asset_storage_object_key_check"
    CHECK (
      "object_key" ~ '^objects/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    ),
  ADD CONSTRAINT "asset_storage_object_hash_check"
    CHECK (
      "expected_sha256" ~ '^[0-9a-f]{64}$'
      AND ("actual_sha256" IS NULL OR "actual_sha256" ~ '^[0-9a-f]{64}$')
    ),
  ADD CONSTRAINT "asset_storage_object_size_check"
    CHECK (
      "expected_size" BETWEEN 1 AND 26214400
      AND ("actual_size" IS NULL OR "actual_size" BETWEEN 1 AND 26214400)
      AND (
        "expected_mime" <> 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        OR "expected_size" <= 5242880
      )
      AND (
        "actual_mime" <> 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        OR "actual_size" <= 5242880
      )
    ),
  ADD CONSTRAINT "asset_storage_object_mime_check"
    CHECK (
      "expected_mime" IN (
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/pdf',
        'image/png',
        'image/jpeg'
      )
      AND (
        "actual_mime" IS NULL
        OR "actual_mime" IN (
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/pdf',
          'image/png',
          'image/jpeg'
        )
      )
    ),
  ADD CONSTRAINT "asset_storage_object_version_binding_check"
    CHECK (
      (
        "state" = 'PREPARED'
        AND "version_id" IS NULL
        AND "actual_sha256" IS NULL
        AND "actual_size" IS NULL
        AND "actual_mime" IS NULL
      )
      OR (
        "state" <> 'PREPARED'
        AND "version_id" IS NOT NULL
        AND "actual_size" IS NOT NULL
      )
      OR (
        "state" = 'MISSING_OBJECT'
        AND "version_id" IS NULL
      )
    ),
  ADD CONSTRAINT "asset_storage_object_row_version_check"
    CHECK ("row_version" > 0);

ALTER TABLE "asset_digital_asset"
  ADD CONSTRAINT "asset_digital_asset_code_check"
    CHECK ("code" ~ '^[A-Z][A-Z0-9._-]{0,63}$'),
  ADD CONSTRAINT "asset_digital_asset_row_version_check"
    CHECK ("row_version" > 0);

ALTER TABLE "asset_asset_version"
  ADD CONSTRAINT "asset_asset_version_number_check"
    CHECK ("version_no" > 0),
  ADD CONSTRAINT "asset_asset_version_hash_check"
    CHECK ("content_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "asset_document"
  ADD CONSTRAINT "asset_document_code_check"
    CHECK ("code" ~ '^[A-Z][A-Z0-9._-]{0,63}$'),
  ADD CONSTRAINT "asset_document_row_version_check"
    CHECK ("row_version" > 0);

ALTER TABLE "asset_document_version"
  ADD CONSTRAINT "asset_document_version_number_check"
    CHECK ("version_no" > 0),
  ADD CONSTRAINT "asset_document_version_hash_check"
    CHECK ("content_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "asset_document_version_title_check"
    CHECK ("title" IS NULL OR length(btrim("title")) BETWEEN 1 AND 200);

ALTER TABLE "asset_source_anchor"
  ADD CONSTRAINT "asset_source_anchor_signature_check"
    CHECK ("anchor_signature" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "asset_source_anchor_position_check"
    CHECK (
      ("anchor_type" = 'SHEET' AND "sheet_name" IS NOT NULL AND "row_number" IS NULL AND "column_name" IS NULL)
      OR ("anchor_type" = 'ROW' AND "sheet_name" IS NOT NULL AND "row_number" > 0 AND "column_name" IS NULL)
      OR ("anchor_type" = 'CELL' AND "sheet_name" IS NOT NULL AND "row_number" > 0 AND "column_name" IS NOT NULL)
      OR ("anchor_type" = 'DOCUMENT_POSITION' AND "page_number" > 0)
    );

ALTER TABLE "ingestion_import_batch"
  ADD CONSTRAINT "ingestion_import_batch_row_version_check"
    CHECK ("row_version" > 0);

ALTER TABLE "ingestion_import_row"
  ADD CONSTRAINT "ingestion_import_row_number_check"
    CHECK ("row_number" > 1),
  ADD CONSTRAINT "ingestion_import_row_hash_check"
    CHECK ("source_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "ingestion_import_candidate"
  ADD CONSTRAINT "ingestion_import_candidate_key_check"
    CHECK (length(btrim("candidate_key")) BETWEEN 1 AND 128),
  ADD CONSTRAINT "ingestion_import_candidate_hash_check"
    CHECK ("payload_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "ingestion_import_candidate_row_version_check"
    CHECK ("row_version" > 0),
  ADD CONSTRAINT "ingestion_import_candidate_promotion_check"
    CHECK (
      ("status" = 'READY' AND "promoted_at" IS NULL AND "promoted_by" IS NULL)
      OR ("status" = 'PROMOTED' AND "promoted_at" IS NOT NULL AND "promoted_by" IS NOT NULL)
    );

ALTER TABLE "ingestion_import_issue"
  ADD CONSTRAINT "ingestion_import_issue_code_check"
    CHECK ("code" ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  ADD CONSTRAINT "ingestion_import_issue_signature_check"
    CHECK ("issue_signature" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "ingestion_import_issue_message_check"
    CHECK (length("message") BETWEEN 1 AND 512);

-- Storage lifecycle transitions and immutable prepare identity.
CREATE FUNCTION cw004c_enforce_storage_state()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    OLD."organization_id",
    OLD."bucket",
    OLD."object_key",
    OLD."expected_sha256",
    OLD."expected_size",
    OLD."expected_mime"
  ) IS DISTINCT FROM (
    NEW."organization_id",
    NEW."bucket",
    NEW."object_key",
    NEW."expected_sha256",
    NEW."expected_size",
    NEW."expected_mime"
  ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_IDENTITY_IMMUTABLE'
      USING ERRCODE = '55000', CONSTRAINT = 'asset_storage_object_identity_immutable';
  END IF;

  IF OLD."state" IS DISTINCT FROM NEW."state" AND NOT (
    (OLD."state" = 'PREPARED' AND NEW."state" IN ('UPLOADED', 'MISSING_OBJECT'))
    OR (OLD."state" = 'UPLOADED' AND NEW."state" IN ('FINALIZED', 'REJECTED', 'MISSING_OBJECT'))
    OR (OLD."state" = 'FINALIZED' AND NEW."state" = 'QUARANTINED')
    OR (OLD."state" = 'QUARANTINED' AND NEW."state" = 'SCAN_PENDING')
    OR (OLD."state" = 'SCAN_PENDING' AND NEW."state" IN ('ACCEPTED', 'REJECTED', 'MISSING_OBJECT'))
  ) THEN
    RAISE EXCEPTION 'CW004C_STORAGE_STATE_CONFLICT'
      USING ERRCODE = '55000', CONSTRAINT = 'asset_storage_object_state_transition';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "asset_storage_object_state_guard"
BEFORE UPDATE ON "asset_storage_object"
FOR EACH ROW EXECUTE FUNCTION cw004c_enforce_storage_state();

CREATE FUNCTION cw004c_enforce_import_state()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."status" IS DISTINCT FROM NEW."status" AND NOT (
    (OLD."status" = 'PENDING' AND NEW."status" IN ('PARSING', 'FAILED'))
    OR (OLD."status" = 'PARSING' AND NEW."status" IN ('COMPLETED', 'COMPLETED_WITH_ISSUES', 'FAILED'))
  ) THEN
    RAISE EXCEPTION 'CW004C_IMPORT_STATE_CONFLICT'
      USING ERRCODE = '55000', CONSTRAINT = 'ingestion_import_batch_state_transition';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "ingestion_import_batch_state_guard"
BEFORE UPDATE ON "ingestion_import_batch"
FOR EACH ROW EXECUTE FUNCTION cw004c_enforce_import_state();

CREATE FUNCTION cw004c_enforce_candidate_promotion()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."status" IS DISTINCT FROM NEW."status" AND NOT (
    OLD."status" = 'READY'
    AND NEW."status" = 'PROMOTED'
    AND NEW."row_version" = OLD."row_version" + 1
  ) THEN
    RAISE EXCEPTION 'CW004C_CANDIDATE_STATE_CONFLICT'
      USING ERRCODE = '55000', CONSTRAINT = 'ingestion_import_candidate_state_transition';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "ingestion_import_candidate_state_guard"
BEFORE UPDATE ON "ingestion_import_candidate"
FOR EACH ROW EXECUTE FUNCTION cw004c_enforce_candidate_promotion();

-- Append-only and immutable records.
CREATE FUNCTION cw004c_reject_immutable_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'CW004C_IMMUTABLE_RECORD'
    USING ERRCODE = '55000', CONSTRAINT = TG_TABLE_NAME || '_immutable';
END
$$;

CREATE TRIGGER "asset_asset_version_immutable"
BEFORE UPDATE OR DELETE ON "asset_asset_version"
FOR EACH ROW EXECUTE FUNCTION cw004c_reject_immutable_change();
CREATE TRIGGER "asset_asset_subject_link_immutable"
BEFORE UPDATE OR DELETE ON "asset_asset_subject_link"
FOR EACH ROW EXECUTE FUNCTION cw004c_reject_immutable_change();
CREATE TRIGGER "asset_document_version_immutable"
BEFORE UPDATE OR DELETE ON "asset_document_version"
FOR EACH ROW EXECUTE FUNCTION cw004c_reject_immutable_change();
CREATE TRIGGER "asset_document_representation_immutable"
BEFORE UPDATE OR DELETE ON "asset_document_representation"
FOR EACH ROW EXECUTE FUNCTION cw004c_reject_immutable_change();
CREATE TRIGGER "asset_source_anchor_immutable"
BEFORE UPDATE OR DELETE ON "asset_source_anchor"
FOR EACH ROW EXECUTE FUNCTION cw004c_reject_immutable_change();

-- Asset and document versions may bind only an accepted, exact MinIO version.
CREATE FUNCTION cw004c_require_accepted_storage()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  storage_state "StorageObjectState";
  storage_hash TEXT;
  storage_version_id TEXT;
BEGIN
  SELECT "state", "actual_sha256", "version_id"
  INTO storage_state, storage_hash, storage_version_id
  FROM "asset_storage_object"
  WHERE "id" = NEW."storage_object_id"
    AND "organization_id" = NEW."organization_id";

  IF NOT FOUND OR storage_state <> 'ACCEPTED' OR storage_version_id IS NULL THEN
    RAISE EXCEPTION 'CW004C_STORAGE_NOT_ACCEPTED'
      USING ERRCODE = '23514', CONSTRAINT = 'asset_version_storage_accepted';
  END IF;
  IF TG_TABLE_NAME = 'asset_asset_version'
     AND storage_hash IS DISTINCT FROM NEW."content_hash" THEN
    RAISE EXCEPTION 'CW004C_STORAGE_HASH_MISMATCH'
      USING ERRCODE = '23514', CONSTRAINT = 'asset_asset_version_content_hash_matches';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "asset_asset_version_accepted_storage"
BEFORE INSERT ON "asset_asset_version"
FOR EACH ROW EXECUTE FUNCTION cw004c_require_accepted_storage();
CREATE TRIGGER "asset_document_representation_accepted_storage"
BEFORE INSERT ON "asset_document_representation"
FOR EACH ROW EXECUTE FUNCTION cw004c_require_accepted_storage();

-- Every DocumentVersion must commit with an ORIGINAL representation.
CREATE FUNCTION cw004c_require_original_representation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM 1
  FROM "asset_document_representation"
  WHERE "organization_id" = NEW."organization_id"
    AND "document_version_id" = NEW."id"
    AND "representation_type" = 'ORIGINAL';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CW004C_ORIGINAL_REPRESENTATION_REQUIRED'
      USING ERRCODE = '23514', CONSTRAINT = 'asset_document_version_original_required';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER "asset_document_version_original_required"
AFTER INSERT ON "asset_document_version"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cw004c_require_original_representation();

-- The approved polymorphic subject list is closed and tenant checked.
CREATE FUNCTION cw004c_validate_asset_subject()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  subject_exists BOOLEAN;
BEGIN
  CASE NEW."subject_type"
    WHEN 'PARTY' THEN
      SELECT EXISTS(SELECT 1 FROM "party_party" WHERE "organization_id" = NEW."organization_id" AND "id" = NEW."subject_id") INTO subject_exists;
    WHEN 'BRAND' THEN
      SELECT EXISTS(SELECT 1 FROM "party_brand" WHERE "organization_id" = NEW."organization_id" AND "id" = NEW."subject_id") INTO subject_exists;
    WHEN 'PRODUCT_FAMILY' THEN
      SELECT EXISTS(SELECT 1 FROM "catalog_product_family" WHERE "organization_id" = NEW."organization_id" AND "id" = NEW."subject_id") INTO subject_exists;
    WHEN 'PRODUCT_DESIGN' THEN
      SELECT EXISTS(SELECT 1 FROM "catalog_product_design" WHERE "organization_id" = NEW."organization_id" AND "id" = NEW."subject_id") INTO subject_exists;
    WHEN 'PRODUCT_MODEL' THEN
      SELECT EXISTS(SELECT 1 FROM "catalog_product_model" WHERE "organization_id" = NEW."organization_id" AND "id" = NEW."subject_id") INTO subject_exists;
    WHEN 'PRODUCT_VARIANT' THEN
      SELECT EXISTS(SELECT 1 FROM "catalog_product_variant" WHERE "organization_id" = NEW."organization_id" AND "id" = NEW."subject_id") INTO subject_exists;
    WHEN 'TRADE_ITEM' THEN
      SELECT EXISTS(SELECT 1 FROM "catalog_trade_item" WHERE "organization_id" = NEW."organization_id" AND "id" = NEW."subject_id") INTO subject_exists;
    ELSE
      subject_exists := FALSE;
  END CASE;
  IF NOT subject_exists THEN
    RAISE EXCEPTION 'CW004C_INVALID_ASSET_SUBJECT'
      USING ERRCODE = '23503', CONSTRAINT = 'asset_asset_subject_link_subject_fkey';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "asset_asset_subject_link_subject_guard"
BEFORE INSERT ON "asset_asset_subject_link"
FOR EACH ROW EXECUTE FUNCTION cw004c_validate_asset_subject();

-- Import provenance must resolve to one accepted StorageObject.
CREATE FUNCTION cw004c_validate_import_sources()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM 1
  FROM "asset_asset_version" AS av
  JOIN "asset_document_representation" AS dr
    ON dr."organization_id" = av."organization_id"
   AND dr."storage_object_id" = av."storage_object_id"
   AND dr."representation_type" = 'ORIGINAL'
  WHERE av."organization_id" = NEW."organization_id"
    AND av."id" = NEW."asset_version_id"
    AND dr."document_version_id" = NEW."document_version_id";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CW004C_IMPORT_SOURCE_MISMATCH'
      USING ERRCODE = '23503', CONSTRAINT = 'ingestion_import_batch_source_match';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "ingestion_import_batch_source_guard"
BEFORE INSERT ON "ingestion_import_batch"
FOR EACH ROW EXECUTE FUNCTION cw004c_validate_import_sources();

-- Every CW-004C table is tenant-only and forced through the shared policy role.
DO $$
DECLARE
  tenant_table TEXT;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'asset_storage_object',
    'asset_digital_asset',
    'asset_asset_version',
    'asset_asset_subject_link',
    'asset_document',
    'asset_document_version',
    'asset_document_representation',
    'asset_source_anchor',
    'ingestion_import_batch',
    'ingestion_import_row',
    'ingestion_import_candidate',
    'ingestion_import_issue'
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
