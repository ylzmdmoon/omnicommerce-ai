-- CW-004B: tenant-scoped Party, Catalog, and Schema Registry foundations.
-- CW-001 through CW-004A migrations remain immutable.

CREATE TYPE "PartyType" AS ENUM (
  'LEGAL_ENTITY', 'DEPARTMENT', 'SOLE_PROPRIETOR', 'EXTERNAL_ORGANIZATION'
);
CREATE TYPE "PartyStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'INACTIVE');
CREATE TYPE "FacilityType" AS ENUM (
  'FACTORY', 'WAREHOUSE', 'LABORATORY', 'OFFICE'
);
CREATE TYPE "FacilityStatus" AS ENUM (
  'PLANNED', 'ACTIVE', 'SUSPENDED', 'CLOSED'
);
CREATE TYPE "BrandStatus" AS ENUM ('DRAFT', 'ACTIVE', 'RETIRED');
CREATE TYPE "CatalogStatus" AS ENUM (
  'DRAFT', 'ACTIVE', 'SUSPENDED', 'RETIRED'
);
CREATE TYPE "RevisionStatus" AS ENUM ('DRAFT', 'RELEASED', 'SUPERSEDED');
CREATE TYPE "TradeItemStatus" AS ENUM ('DRAFT', 'ACTIVE', 'DISCONTINUED');
CREATE TYPE "AttributeScope" AS ENUM ('GLOBAL', 'TENANT');
CREATE TYPE "AttributeValueType" AS ENUM (
  'TEXT', 'INTEGER', 'DECIMAL', 'BOOLEAN', 'DATE', 'DURATION', 'ENUM',
  'MEASUREMENT', 'RANGE', 'LIST', 'STRUCTURED_JSON', 'REFERENCE'
);
CREATE TYPE "SchemaPackStatus" AS ENUM ('DRAFT', 'ACTIVE', 'RETIRED');
CREATE TYPE "RequirementLevel" AS ENUM (
  'REQUIRED', 'CONDITIONAL_REQUIRED', 'RECOMMENDED', 'OPTIONAL',
  'PROHIBITED', 'NOT_APPLICABLE'
);

INSERT INTO "permission" ("key", "description", "created_at")
VALUES
  ('party:view', 'View tenant Party, Facility, and Brand records', CURRENT_TIMESTAMP),
  ('party:edit', 'Create and change tenant Party, Facility, and Brand records', CURRENT_TIMESTAMP),
  ('product:edit', 'Create and change tenant product identity records', CURRENT_TIMESTAMP),
  ('schema:view', 'View tenant and shared Schema Registry records', CURRENT_TIMESTAMP),
  ('schema:edit', 'Create and change tenant Schema Registry records', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

CREATE TABLE "party_party" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "type" "PartyType" NOT NULL,
  "name" TEXT NOT NULL,
  "status" "PartyStatus" NOT NULL DEFAULT 'ACTIVE',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "party_party_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "party_party_code_check"
    CHECK ("code" ~ '^[A-Z][A-Z0-9._-]{0,63}$'),
  CONSTRAINT "party_party_name_check"
    CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "party_party_row_version_check" CHECK ("row_version" > 0)
);

CREATE TABLE "party_facility" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "party_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "type" "FacilityType" NOT NULL,
  "name" TEXT NOT NULL,
  "status" "FacilityStatus" NOT NULL DEFAULT 'PLANNED',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "party_facility_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "party_facility_code_check"
    CHECK ("code" ~ '^[A-Z][A-Z0-9._-]{0,63}$'),
  CONSTRAINT "party_facility_name_check"
    CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "party_facility_row_version_check" CHECK ("row_version" > 0)
);

CREATE TABLE "party_brand" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "owner_party_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "status" "BrandStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "party_brand_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "party_brand_code_check"
    CHECK ("code" ~ '^[A-Z][A-Z0-9._-]{0,63}$'),
  CONSTRAINT "party_brand_name_check"
    CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "party_brand_row_version_check" CHECK ("row_version" > 0)
);

CREATE TABLE "catalog_product_family" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "status" "CatalogStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "catalog_product_family_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_product_family_code_check"
    CHECK ("code" ~ '^[A-Z][A-Z0-9._-]{0,63}$'),
  CONSTRAINT "catalog_product_family_name_check"
    CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "catalog_product_family_row_version_check"
    CHECK ("row_version" > 0)
);

CREATE TABLE "catalog_product_design" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "family_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "status" "CatalogStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "catalog_product_design_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_product_design_code_check"
    CHECK ("code" ~ '^[A-Z][A-Z0-9._-]{0,63}$'),
  CONSTRAINT "catalog_product_design_row_version_check"
    CHECK ("row_version" > 0)
);

CREATE TABLE "catalog_product_design_revision" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "design_id" UUID NOT NULL,
  "revision_no" INTEGER NOT NULL,
  "status" "RevisionStatus" NOT NULL DEFAULT 'DRAFT',
  "content" JSONB NOT NULL,
  "content_hash" TEXT NOT NULL,
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "released_at" TIMESTAMPTZ(6),
  CONSTRAINT "catalog_product_design_revision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_product_design_revision_number_check"
    CHECK ("revision_no" > 0),
  CONSTRAINT "catalog_product_design_revision_hash_check"
    CHECK ("content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "catalog_product_design_revision_row_version_check"
    CHECK ("row_version" > 0),
  CONSTRAINT "catalog_product_design_revision_release_check"
    CHECK (
      ("status" = 'DRAFT' AND "released_at" IS NULL)
      OR ("status" IN ('RELEASED', 'SUPERSEDED') AND "released_at" IS NOT NULL)
    )
);

CREATE TABLE "catalog_product_model" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "family_id" UUID NOT NULL,
  "brand_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "status" "CatalogStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "catalog_product_model_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_product_model_code_check"
    CHECK ("code" ~ '^[A-Z][A-Z0-9._-]{0,63}$'),
  CONSTRAINT "catalog_product_model_name_check"
    CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "catalog_product_model_row_version_check"
    CHECK ("row_version" > 0)
);

CREATE TABLE "catalog_product_variant" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "model_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "variant_signature" TEXT NOT NULL,
  "status" "CatalogStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "catalog_product_variant_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_product_variant_code_check"
    CHECK ("code" ~ '^[A-Z][A-Z0-9._-]{0,63}$'),
  CONSTRAINT "catalog_product_variant_name_check"
    CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "catalog_product_variant_signature_check"
    CHECK ("variant_signature" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "catalog_product_variant_row_version_check"
    CHECK ("row_version" > 0)
);

CREATE TABLE "schema_attribute_definition" (
  "id" UUID NOT NULL,
  "scope" "AttributeScope" NOT NULL,
  "organization_id" UUID,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "value_type" "AttributeValueType" NOT NULL,
  "json_schema" JSONB NOT NULL,
  "data_class" TEXT NOT NULL DEFAULT 'INTERNAL',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "schema_attribute_definition_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "schema_attribute_definition_scope_check"
    CHECK (
      ("scope" = 'GLOBAL' AND "organization_id" IS NULL)
      OR ("scope" = 'TENANT' AND "organization_id" IS NOT NULL)
    ),
  CONSTRAINT "schema_attribute_definition_key_check"
    CHECK ("key" ~ '^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$'),
  CONSTRAINT "schema_attribute_definition_name_check"
    CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "schema_attribute_definition_row_version_check"
    CHECK ("row_version" > 0)
);

CREATE TABLE "catalog_variant_axis_value" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "variant_id" UUID NOT NULL,
  "attribute_definition_id" UUID NOT NULL,
  "attribute_scope" "AttributeScope" NOT NULL,
  "attribute_organization_id" UUID,
  "value" JSONB NOT NULL,
  "value_signature" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_variant_axis_value_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_variant_axis_value_scope_check"
    CHECK (
      ("attribute_scope" = 'GLOBAL' AND "attribute_organization_id" IS NULL)
      OR (
        "attribute_scope" = 'TENANT'
        AND "attribute_organization_id" = "organization_id"
      )
    ),
  CONSTRAINT "catalog_variant_axis_value_signature_check"
    CHECK ("value_signature" ~ '^[0-9a-f]{64}$')
);

CREATE TABLE "catalog_trade_item" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "variant_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "trade_level" TEXT NOT NULL,
  "status" "TradeItemStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "catalog_trade_item_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_trade_item_code_check"
    CHECK ("code" ~ '^[A-Z][A-Z0-9._-]{0,63}$'),
  CONSTRAINT "catalog_trade_item_trade_level_check"
    CHECK ("trade_level" IN ('EACH', 'INNER_PACK', 'CASE', 'PALLET')),
  CONSTRAINT "catalog_trade_item_row_version_check"
    CHECK ("row_version" > 0)
);

CREATE TABLE "platform_external_identifier" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "namespace" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "subject_type" TEXT NOT NULL,
  "subject_id" UUID NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "platform_external_identifier_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_external_identifier_namespace_check"
    CHECK ("namespace" ~ '^[a-z][a-z0-9._-]{1,63}$'),
  CONSTRAINT "platform_external_identifier_value_check"
    CHECK (length(btrim("value")) BETWEEN 1 AND 128),
  CONSTRAINT "platform_external_identifier_subject_check"
    CHECK ("subject_type" = 'TRADE_ITEM'),
  CONSTRAINT "platform_external_identifier_status_check"
    CHECK ("status" IN ('ACTIVE', 'RETIRED')),
  CONSTRAINT "platform_external_identifier_row_version_check"
    CHECK ("row_version" > 0)
);

CREATE TABLE "schema_schema_pack" (
  "id" UUID NOT NULL,
  "scope" "AttributeScope" NOT NULL,
  "organization_id" UUID,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "status" "SchemaPackStatus" NOT NULL DEFAULT 'DRAFT',
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "schema_schema_pack_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "schema_schema_pack_scope_check"
    CHECK (
      ("scope" = 'GLOBAL' AND "organization_id" IS NULL)
      OR ("scope" = 'TENANT' AND "organization_id" IS NOT NULL)
    ),
  CONSTRAINT "schema_schema_pack_key_check"
    CHECK ("key" ~ '^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$'),
  CONSTRAINT "schema_schema_pack_name_check"
    CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "schema_schema_pack_row_version_check"
    CHECK ("row_version" > 0)
);

CREATE TABLE "schema_schema_pack_version" (
  "id" UUID NOT NULL,
  "scope" "AttributeScope" NOT NULL,
  "organization_id" UUID,
  "schema_pack_id" UUID NOT NULL,
  "version_no" INTEGER NOT NULL,
  "status" "RevisionStatus" NOT NULL DEFAULT 'DRAFT',
  "schema_document" JSONB NOT NULL,
  "content_hash" TEXT NOT NULL,
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "released_at" TIMESTAMPTZ(6),
  CONSTRAINT "schema_schema_pack_version_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "schema_schema_pack_version_scope_check"
    CHECK (
      ("scope" = 'GLOBAL' AND "organization_id" IS NULL)
      OR ("scope" = 'TENANT' AND "organization_id" IS NOT NULL)
    ),
  CONSTRAINT "schema_schema_pack_version_number_check"
    CHECK ("version_no" > 0),
  CONSTRAINT "schema_schema_pack_version_hash_check"
    CHECK ("content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "schema_schema_pack_version_row_version_check"
    CHECK ("row_version" > 0),
  CONSTRAINT "schema_schema_pack_version_release_check"
    CHECK (
      ("status" = 'DRAFT' AND "released_at" IS NULL)
      OR ("status" IN ('RELEASED', 'SUPERSEDED') AND "released_at" IS NOT NULL)
    )
);

CREATE TABLE "schema_attribute_requirement" (
  "id" UUID NOT NULL,
  "scope" "AttributeScope" NOT NULL,
  "organization_id" UUID,
  "schema_pack_version_id" UUID NOT NULL,
  "attribute_definition_id" UUID NOT NULL,
  "attribute_scope" "AttributeScope" NOT NULL,
  "attribute_organization_id" UUID,
  "level" "RequirementLevel" NOT NULL,
  "condition_ast" JSONB,
  "context_signature" TEXT NOT NULL DEFAULT 'default',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "schema_attribute_requirement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "schema_attribute_requirement_scope_check"
    CHECK (
      ("scope" = 'GLOBAL' AND "organization_id" IS NULL)
      OR ("scope" = 'TENANT' AND "organization_id" IS NOT NULL)
    ),
  CONSTRAINT "schema_attribute_requirement_attribute_scope_check"
    CHECK (
      ("attribute_scope" = 'GLOBAL' AND "attribute_organization_id" IS NULL)
      OR (
        "attribute_scope" = 'TENANT'
        AND "attribute_organization_id" = "organization_id"
      )
    ),
  CONSTRAINT "schema_attribute_requirement_condition_check"
    CHECK (
      ("level" = 'CONDITIONAL_REQUIRED' AND "condition_ast" IS NOT NULL)
      OR ("level" <> 'CONDITIONAL_REQUIRED')
    ),
  CONSTRAINT "schema_attribute_requirement_context_check"
    CHECK (length("context_signature") BETWEEN 1 AND 128)
);

CREATE UNIQUE INDEX "party_party_organization_id_code_key"
ON "party_party"("organization_id", "code");
CREATE UNIQUE INDEX "party_party_organization_id_id_key"
ON "party_party"("organization_id", "id");
CREATE INDEX "party_party_organization_id_status_idx"
ON "party_party"("organization_id", "status");

CREATE UNIQUE INDEX "party_facility_organization_id_code_key"
ON "party_facility"("organization_id", "code");
CREATE UNIQUE INDEX "party_facility_organization_id_id_key"
ON "party_facility"("organization_id", "id");
CREATE INDEX "party_facility_organization_id_party_id_idx"
ON "party_facility"("organization_id", "party_id");

CREATE UNIQUE INDEX "party_brand_organization_id_code_key"
ON "party_brand"("organization_id", "code");
CREATE UNIQUE INDEX "party_brand_organization_id_id_key"
ON "party_brand"("organization_id", "id");
CREATE INDEX "party_brand_organization_id_owner_party_id_idx"
ON "party_brand"("organization_id", "owner_party_id");

CREATE UNIQUE INDEX "catalog_product_family_organization_id_code_key"
ON "catalog_product_family"("organization_id", "code");
CREATE UNIQUE INDEX "catalog_product_family_organization_id_id_key"
ON "catalog_product_family"("organization_id", "id");
CREATE INDEX "catalog_product_family_organization_id_status_idx"
ON "catalog_product_family"("organization_id", "status");

CREATE UNIQUE INDEX "catalog_product_design_organization_id_code_key"
ON "catalog_product_design"("organization_id", "code");
CREATE UNIQUE INDEX "catalog_product_design_organization_id_id_key"
ON "catalog_product_design"("organization_id", "id");
CREATE INDEX "catalog_product_design_organization_id_family_id_idx"
ON "catalog_product_design"("organization_id", "family_id");

CREATE UNIQUE INDEX "catalog_product_design_revision_org_design_revision_key"
ON "catalog_product_design_revision"(
  "organization_id", "design_id", "revision_no"
);
CREATE UNIQUE INDEX "catalog_product_design_revision_organization_id_id_key"
ON "catalog_product_design_revision"("organization_id", "id");
CREATE INDEX "catalog_product_design_revision_organization_id_status_idx"
ON "catalog_product_design_revision"("organization_id", "status");

CREATE UNIQUE INDEX "catalog_product_model_organization_id_code_key"
ON "catalog_product_model"("organization_id", "code");
CREATE UNIQUE INDEX "catalog_product_model_organization_id_id_key"
ON "catalog_product_model"("organization_id", "id");
CREATE INDEX "catalog_product_model_organization_id_family_id_idx"
ON "catalog_product_model"("organization_id", "family_id");
CREATE INDEX "catalog_product_model_organization_id_brand_id_idx"
ON "catalog_product_model"("organization_id", "brand_id");

CREATE UNIQUE INDEX "catalog_product_variant_organization_id_code_key"
ON "catalog_product_variant"("organization_id", "code");
CREATE UNIQUE INDEX "catalog_product_variant_org_model_signature_key"
ON "catalog_product_variant"(
  "organization_id", "model_id", "variant_signature"
);
CREATE UNIQUE INDEX "catalog_product_variant_organization_id_id_key"
ON "catalog_product_variant"("organization_id", "id");
CREATE INDEX "catalog_product_variant_organization_id_model_id_idx"
ON "catalog_product_variant"("organization_id", "model_id");

CREATE UNIQUE INDEX "schema_attribute_definition_scope_org_key_key"
ON "schema_attribute_definition"("scope", "organization_id", "key");
CREATE UNIQUE INDEX "schema_attribute_definition_scope_org_id_key"
ON "schema_attribute_definition"("scope", "organization_id", "id");
CREATE UNIQUE INDEX "schema_attribute_definition_global_key_key"
ON "schema_attribute_definition"("key") WHERE "organization_id" IS NULL;
CREATE INDEX "schema_attribute_definition_organization_id_key_idx"
ON "schema_attribute_definition"("organization_id", "key");

CREATE UNIQUE INDEX "catalog_variant_axis_value_org_variant_attribute_key"
ON "catalog_variant_axis_value"(
  "organization_id", "variant_id", "attribute_definition_id"
);
CREATE UNIQUE INDEX "catalog_variant_axis_value_organization_id_id_key"
ON "catalog_variant_axis_value"("organization_id", "id");
CREATE INDEX "catalog_variant_axis_value_attribute_reference_idx"
ON "catalog_variant_axis_value"(
  "attribute_scope", "attribute_organization_id", "attribute_definition_id"
);

CREATE UNIQUE INDEX "catalog_trade_item_organization_id_code_key"
ON "catalog_trade_item"("organization_id", "code");
CREATE UNIQUE INDEX "catalog_trade_item_organization_id_id_key"
ON "catalog_trade_item"("organization_id", "id");
CREATE INDEX "catalog_trade_item_organization_id_variant_id_idx"
ON "catalog_trade_item"("organization_id", "variant_id");

CREATE UNIQUE INDEX "platform_external_identifier_org_namespace_value_key"
ON "platform_external_identifier"(
  "organization_id", "namespace", "value"
);
CREATE UNIQUE INDEX "platform_external_identifier_organization_id_id_key"
ON "platform_external_identifier"("organization_id", "id");
CREATE INDEX "platform_external_identifier_org_subject_idx"
ON "platform_external_identifier"(
  "organization_id", "subject_type", "subject_id"
);

CREATE UNIQUE INDEX "schema_schema_pack_scope_org_key_key"
ON "schema_schema_pack"("scope", "organization_id", "key");
CREATE UNIQUE INDEX "schema_schema_pack_scope_org_id_key"
ON "schema_schema_pack"("scope", "organization_id", "id");
CREATE UNIQUE INDEX "schema_schema_pack_global_key_key"
ON "schema_schema_pack"("key") WHERE "organization_id" IS NULL;
CREATE INDEX "schema_schema_pack_organization_id_key_idx"
ON "schema_schema_pack"("organization_id", "key");

CREATE UNIQUE INDEX "schema_schema_pack_version_scope_org_pack_version_key"
ON "schema_schema_pack_version"(
  "scope", "organization_id", "schema_pack_id", "version_no"
);
CREATE UNIQUE INDEX "schema_schema_pack_version_scope_org_id_key"
ON "schema_schema_pack_version"("scope", "organization_id", "id");
CREATE UNIQUE INDEX "schema_schema_pack_version_global_pack_version_key"
ON "schema_schema_pack_version"("schema_pack_id", "version_no")
WHERE "organization_id" IS NULL;
CREATE INDEX "schema_schema_pack_version_organization_id_status_idx"
ON "schema_schema_pack_version"("organization_id", "status");

CREATE UNIQUE INDEX "schema_attribute_requirement_scope_org_pack_attr_context_key"
ON "schema_attribute_requirement"(
  "scope", "organization_id", "schema_pack_version_id",
  "attribute_definition_id", "context_signature"
);
CREATE UNIQUE INDEX "schema_attribute_requirement_scope_org_id_key"
ON "schema_attribute_requirement"("scope", "organization_id", "id");
CREATE UNIQUE INDEX "schema_attribute_requirement_global_pack_attr_context_key"
ON "schema_attribute_requirement"(
  "schema_pack_version_id", "attribute_definition_id", "context_signature"
) WHERE "organization_id" IS NULL;
CREATE INDEX "schema_attribute_requirement_attribute_reference_idx"
ON "schema_attribute_requirement"(
  "attribute_scope", "attribute_organization_id", "attribute_definition_id"
);

ALTER TABLE "party_party"
ADD CONSTRAINT "party_party_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "party_facility"
ADD CONSTRAINT "party_facility_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "party_facility_organization_id_party_id_fkey"
FOREIGN KEY ("organization_id", "party_id")
REFERENCES "party_party"("organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "party_brand"
ADD CONSTRAINT "party_brand_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "party_brand_organization_id_owner_party_id_fkey"
FOREIGN KEY ("organization_id", "owner_party_id")
REFERENCES "party_party"("organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "catalog_product_family"
ADD CONSTRAINT "catalog_product_family_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "catalog_product_design"
ADD CONSTRAINT "catalog_product_design_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "catalog_product_design_organization_id_family_id_fkey"
FOREIGN KEY ("organization_id", "family_id")
REFERENCES "catalog_product_family"("organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "catalog_product_design_revision"
ADD CONSTRAINT "catalog_product_design_revision_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "catalog_product_design_revision_org_design_id_fkey"
FOREIGN KEY ("organization_id", "design_id")
REFERENCES "catalog_product_design"("organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "catalog_product_model"
ADD CONSTRAINT "catalog_product_model_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "catalog_product_model_org_family_id_fkey"
FOREIGN KEY ("organization_id", "family_id")
REFERENCES "catalog_product_family"("organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "catalog_product_model_org_brand_id_fkey"
FOREIGN KEY ("organization_id", "brand_id")
REFERENCES "party_brand"("organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "catalog_product_variant"
ADD CONSTRAINT "catalog_product_variant_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "catalog_product_variant_org_model_id_fkey"
FOREIGN KEY ("organization_id", "model_id")
REFERENCES "catalog_product_model"("organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "schema_attribute_definition"
ADD CONSTRAINT "schema_attribute_definition_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "catalog_variant_axis_value"
ADD CONSTRAINT "catalog_variant_axis_value_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "catalog_variant_axis_value_org_variant_id_fkey"
FOREIGN KEY ("organization_id", "variant_id")
REFERENCES "catalog_product_variant"("organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "catalog_variant_axis_value_attribute_id_fkey"
FOREIGN KEY ("attribute_definition_id")
REFERENCES "schema_attribute_definition"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "catalog_variant_axis_value_attribute_scope_org_id_fkey"
FOREIGN KEY (
  "attribute_scope", "attribute_organization_id", "attribute_definition_id"
) REFERENCES "schema_attribute_definition"(
  "scope", "organization_id", "id"
) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "catalog_trade_item"
ADD CONSTRAINT "catalog_trade_item_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "catalog_trade_item_org_variant_id_fkey"
FOREIGN KEY ("organization_id", "variant_id")
REFERENCES "catalog_product_variant"("organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "platform_external_identifier"
ADD CONSTRAINT "platform_external_identifier_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "platform_external_identifier_org_subject_trade_item_fkey"
FOREIGN KEY ("organization_id", "subject_id")
REFERENCES "catalog_trade_item"("organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "schema_schema_pack"
ADD CONSTRAINT "schema_schema_pack_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "schema_schema_pack_version"
ADD CONSTRAINT "schema_schema_pack_version_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "schema_schema_pack_version_schema_pack_id_fkey"
FOREIGN KEY ("schema_pack_id") REFERENCES "schema_schema_pack"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "schema_schema_pack_version_scope_org_pack_id_fkey"
FOREIGN KEY ("scope", "organization_id", "schema_pack_id")
REFERENCES "schema_schema_pack"("scope", "organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "schema_attribute_requirement"
ADD CONSTRAINT "schema_attribute_requirement_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "schema_attribute_requirement_pack_version_id_fkey"
FOREIGN KEY ("schema_pack_version_id")
REFERENCES "schema_schema_pack_version"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "schema_attribute_requirement_scope_org_pack_version_id_fkey"
FOREIGN KEY ("scope", "organization_id", "schema_pack_version_id")
REFERENCES "schema_schema_pack_version"("scope", "organization_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "schema_attribute_requirement_attribute_id_fkey"
FOREIGN KEY ("attribute_definition_id")
REFERENCES "schema_attribute_definition"("id")
ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "schema_attribute_requirement_attribute_scope_org_id_fkey"
FOREIGN KEY (
  "attribute_scope", "attribute_organization_id", "attribute_definition_id"
) REFERENCES "schema_attribute_definition"(
  "scope", "organization_id", "id"
) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION cw004b_assert_scoped_reference()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  referenced_scope "AttributeScope";
  referenced_organization_id UUID;
BEGIN
  IF TG_TABLE_NAME = 'schema_schema_pack_version' THEN
    SELECT p.scope, p.organization_id
    INTO referenced_scope, referenced_organization_id
    FROM schema_schema_pack AS p
    WHERE p.id = NEW.schema_pack_id;

    IF referenced_scope IS DISTINCT FROM NEW.scope
       OR referenced_organization_id IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'schema pack scope or tenant mismatch'
        USING ERRCODE = '23503';
    END IF;
  ELSIF TG_TABLE_NAME = 'schema_attribute_requirement' THEN
    PERFORM 1
    FROM schema_schema_pack_version AS v
    WHERE v.id = NEW.schema_pack_version_id
      AND v.scope = NEW.scope
      AND v.organization_id IS NOT DISTINCT FROM NEW.organization_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'schema pack version scope or tenant mismatch'
        USING ERRCODE = '23503';
    END IF;

    PERFORM 1
    FROM schema_attribute_definition AS a
    WHERE a.id = NEW.attribute_definition_id
      AND a.scope = NEW.attribute_scope
      AND a.organization_id
        IS NOT DISTINCT FROM NEW.attribute_organization_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'attribute definition scope or tenant mismatch'
        USING ERRCODE = '23503';
    END IF;
  ELSE
    PERFORM 1
    FROM schema_attribute_definition AS a
    WHERE a.id = NEW.attribute_definition_id
      AND a.scope = NEW.attribute_scope
      AND a.organization_id
        IS NOT DISTINCT FROM NEW.attribute_organization_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'variant attribute scope or tenant mismatch'
        USING ERRCODE = '23503';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "schema_schema_pack_version_scoped_reference"
BEFORE INSERT OR UPDATE ON "schema_schema_pack_version"
FOR EACH ROW EXECUTE FUNCTION cw004b_assert_scoped_reference();
CREATE TRIGGER "schema_attribute_requirement_scoped_reference"
BEFORE INSERT OR UPDATE ON "schema_attribute_requirement"
FOR EACH ROW EXECUTE FUNCTION cw004b_assert_scoped_reference();
CREATE TRIGGER "catalog_variant_axis_value_scoped_reference"
BEFORE INSERT OR UPDATE ON "catalog_variant_axis_value"
FOR EACH ROW EXECUTE FUNCTION cw004b_assert_scoped_reference();

CREATE FUNCTION cw004b_protect_released_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'RELEASED' THEN
    RAISE EXCEPTION 'released revisions are immutable'
      USING ERRCODE = '55000';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;

CREATE TRIGGER "catalog_product_design_revision_immutable"
BEFORE UPDATE OR DELETE ON "catalog_product_design_revision"
FOR EACH ROW EXECUTE FUNCTION cw004b_protect_released_revision();
CREATE TRIGGER "schema_schema_pack_version_immutable"
BEFORE UPDATE OR DELETE ON "schema_schema_pack_version"
FOR EACH ROW EXECUTE FUNCTION cw004b_protect_released_revision();

GRANT SELECT, INSERT, UPDATE, DELETE ON
  "party_party",
  "party_facility",
  "party_brand",
  "catalog_product_family",
  "catalog_product_design",
  "catalog_product_design_revision",
  "catalog_product_model",
  "catalog_product_variant",
  "catalog_variant_axis_value",
  "catalog_trade_item",
  "platform_external_identifier",
  "schema_attribute_definition",
  "schema_schema_pack",
  "schema_schema_pack_version",
  "schema_attribute_requirement"
TO omnicommerce_app;

ALTER TABLE "party_party" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "party_party" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_party_party" ON "party_party"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "party_facility" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "party_facility" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_party_facility" ON "party_facility"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "party_brand" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "party_brand" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_party_brand" ON "party_brand"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "catalog_product_family" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "catalog_product_family" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_catalog_product_family"
ON "catalog_product_family"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "catalog_product_design" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "catalog_product_design" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_catalog_product_design"
ON "catalog_product_design"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "catalog_product_design_revision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "catalog_product_design_revision" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_catalog_product_design_revision"
ON "catalog_product_design_revision"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "catalog_product_model" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "catalog_product_model" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_catalog_product_model"
ON "catalog_product_model"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "catalog_product_variant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "catalog_product_variant" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_catalog_product_variant"
ON "catalog_product_variant"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "catalog_variant_axis_value" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "catalog_variant_axis_value" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_catalog_variant_axis_value"
ON "catalog_variant_axis_value"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "catalog_trade_item" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "catalog_trade_item" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_catalog_trade_item"
ON "catalog_trade_item"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

ALTER TABLE "platform_external_identifier" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_external_identifier" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_platform_external_identifier"
ON "platform_external_identifier"
USING ("organization_id" = platform_current_tenant_id())
WITH CHECK ("organization_id" = platform_current_tenant_id());

-- Schema Registry GLOBAL rows are a locked exception to the non-null tenant
-- rule. Application tenants can read GLOBAL rows but can only write rows whose
-- organization_id equals the transaction tenant. GLOBAL publication remains an
-- owner-controlled operational action outside the tenant API.
ALTER TABLE "schema_attribute_definition" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "schema_attribute_definition" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_or_global_schema_attribute_definition"
ON "schema_attribute_definition"
USING (
  "organization_id" IS NULL
  OR "organization_id" = platform_current_tenant_id()
)
WITH CHECK (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);

ALTER TABLE "schema_schema_pack" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "schema_schema_pack" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_or_global_schema_schema_pack"
ON "schema_schema_pack"
USING (
  "organization_id" IS NULL
  OR "organization_id" = platform_current_tenant_id()
)
WITH CHECK (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);

ALTER TABLE "schema_schema_pack_version" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "schema_schema_pack_version" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_or_global_schema_schema_pack_version"
ON "schema_schema_pack_version"
USING (
  "organization_id" IS NULL
  OR "organization_id" = platform_current_tenant_id()
)
WITH CHECK (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);

ALTER TABLE "schema_attribute_requirement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "schema_attribute_requirement" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_or_global_schema_attribute_requirement"
ON "schema_attribute_requirement"
USING (
  "organization_id" IS NULL
  OR "organization_id" = platform_current_tenant_id()
)
WITH CHECK (
  "scope" = 'TENANT'
  AND "organization_id" = platform_current_tenant_id()
);
