-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('INVITED', 'ACTIVE', 'SUSPENDED');

-- Extend identity foundation
ALTER TABLE "user_account"
ADD COLUMN "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "last_login_at" TIMESTAMPTZ(6),
ADD COLUMN "row_version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "user_account"
ADD CONSTRAINT "user_account_row_version_check" CHECK ("row_version" > 0);

CREATE TABLE "external_identity" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "external_identity_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "external_identity_provider_check" CHECK (length(trim("provider")) > 0),
    CONSTRAINT "external_identity_subject_check" CHECK (length(trim("subject")) > 0)
);

CREATE TABLE "auth_session" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "refresh_token_hash" TEXT NOT NULL,
    "family_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "last_used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "auth_session_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "auth_session_refresh_token_hash_check"
      CHECK (length("refresh_token_hash") >= 32)
);

CREATE UNIQUE INDEX "external_identity_provider_subject_key"
ON "external_identity"("provider", "subject");

CREATE UNIQUE INDEX "external_identity_user_id_provider_key"
ON "external_identity"("user_id", "provider");

CREATE INDEX "external_identity_user_id_idx"
ON "external_identity"("user_id");

CREATE UNIQUE INDEX "auth_session_refresh_token_hash_key"
ON "auth_session"("refresh_token_hash");

CREATE INDEX "auth_session_user_id_revoked_at_expires_at_idx"
ON "auth_session"("user_id", "revoked_at", "expires_at");

CREATE INDEX "auth_session_family_id_idx"
ON "auth_session"("family_id");

ALTER TABLE "external_identity"
ADD CONSTRAINT "external_identity_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "user_account"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "auth_session"
ADD CONSTRAINT "auth_session_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "user_account"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

-- Extend organization and membership foundation
ALTER TABLE "organization"
ADD COLUMN "legal_name" TEXT,
ADD COLUMN "default_locale" TEXT NOT NULL DEFAULT 'zh-CN',
ADD COLUMN "data_retention_days" INTEGER;

ALTER TABLE "organization"
ADD CONSTRAINT "organization_row_version_check" CHECK ("row_version" > 0),
ADD CONSTRAINT "organization_data_retention_days_check"
  CHECK ("data_retention_days" IS NULL OR "data_retention_days" > 0);

ALTER TABLE "organization_member"
ADD COLUMN "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "row_version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "organization_member"
ALTER COLUMN "updated_at" DROP DEFAULT;

ALTER TABLE "organization_member"
ADD CONSTRAINT "organization_member_row_version_check" CHECK ("row_version" > 0);

CREATE UNIQUE INDEX "organization_member_organization_id_id_key"
ON "organization_member"("organization_id", "id");

CREATE INDEX "organization_member_organization_id_status_idx"
ON "organization_member"("organization_id", "status");

-- Create organization-scoped RBAC
CREATE TABLE "role" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "is_system_managed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "row_version" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "role_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "role_key_check"
      CHECK ("key" ~ '^[a-z][a-z0-9._-]*$'),
    CONSTRAINT "role_row_version_check" CHECK ("row_version" > 0)
);

CREATE TABLE "permission" (
    "key" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "permission_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "permission_key_check"
      CHECK ("key" ~ '^[a-z][a-z0-9._-]*:[a-z][a-z0-9._-]*$')
);

CREATE TABLE "role_permission" (
    "role_id" UUID NOT NULL,
    "permission_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "role_permission_pkey" PRIMARY KEY ("role_id", "permission_key")
);

CREATE TABLE "member_role" (
    "organization_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "member_role_pkey"
      PRIMARY KEY ("organization_id", "member_id", "role_id")
);

CREATE UNIQUE INDEX "role_organization_id_key_key"
ON "role"("organization_id", "key");

CREATE UNIQUE INDEX "role_organization_id_id_key"
ON "role"("organization_id", "id");

CREATE INDEX "role_organization_id_idx"
ON "role"("organization_id");

CREATE INDEX "role_permission_permission_key_idx"
ON "role_permission"("permission_key");

CREATE INDEX "member_role_organization_id_role_id_idx"
ON "member_role"("organization_id", "role_id");

ALTER TABLE "role"
ADD CONSTRAINT "role_organization_id_fkey"
FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "role_permission"
ADD CONSTRAINT "role_permission_role_id_fkey"
FOREIGN KEY ("role_id") REFERENCES "role"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "role_permission"
ADD CONSTRAINT "role_permission_permission_key_fkey"
FOREIGN KEY ("permission_key") REFERENCES "permission"("key")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "member_role"
ADD CONSTRAINT "member_role_organization_id_member_id_fkey"
FOREIGN KEY ("organization_id", "member_id")
REFERENCES "organization_member"("organization_id", "id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "member_role"
ADD CONSTRAINT "member_role_organization_id_role_id_fkey"
FOREIGN KEY ("organization_id", "role_id")
REFERENCES "role"("organization_id", "id")
ON DELETE CASCADE ON UPDATE CASCADE;
