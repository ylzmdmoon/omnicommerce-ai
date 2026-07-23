-- Auth sessions were only a CW-002 foundation and had no production writer.
-- Fail rather than guessing an organization for any unexpected existing row.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "auth_session") THEN
    RAISE EXCEPTION
      'CW-003 requires auth_session to be empty before adding membership scope';
  END IF;
END
$$;

ALTER TABLE "auth_session"
DROP CONSTRAINT "auth_session_user_id_fkey";

ALTER TABLE "auth_session"
ADD COLUMN "organization_id" UUID NOT NULL,
ADD COLUMN "membership_id" UUID NOT NULL,
ADD COLUMN "replaced_by_session_id" UUID;

CREATE UNIQUE INDEX "organization_member_organization_id_id_user_id_key"
ON "organization_member"("organization_id", "id", "user_id");

CREATE UNIQUE INDEX "auth_session_replaced_by_session_id_key"
ON "auth_session"("replaced_by_session_id");

CREATE INDEX "auth_session_organization_id_user_id_revoked_at_expires_at_idx"
ON "auth_session"("organization_id", "user_id", "revoked_at", "expires_at");

ALTER TABLE "auth_session"
ADD CONSTRAINT "auth_session_expiry_check"
CHECK ("expires_at" > "created_at");

ALTER TABLE "auth_session"
ADD CONSTRAINT "auth_session_organization_membership_user_fkey"
FOREIGN KEY ("organization_id", "membership_id", "user_id")
REFERENCES "organization_member"("organization_id", "id", "user_id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "auth_session"
ADD CONSTRAINT "auth_session_replaced_by_session_id_fkey"
FOREIGN KEY ("replaced_by_session_id") REFERENCES "auth_session"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "permission" ("key", "description")
VALUES
  ('product:view', 'View product resources'),
  ('organization:view', 'View the active organization'),
  ('audit:view', 'View organization audit events')
ON CONFLICT ("key") DO NOTHING;
