-- CW-004E-A.3: register dedicated AI Governance permissions and inherit
-- initial grants from the accepted governance/review permission boundary.

INSERT INTO "permission" ("key", "description") VALUES
  (
    'ai-governance:manage',
    'Manage AI Task Definitions, Prompt Versions and submission of AI Output Candidates for review.'
  ),
  (
    'ai-governance:review',
    'Accept, reject and archive AI Output Candidates.'
  )
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" (
  "organization_id",
  "role_id",
  "permission_key"
)
SELECT
  "organization_id",
  "role_id",
  'ai-governance:manage'
FROM "role_permission"
WHERE "permission_key" = 'governance:manage'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;

INSERT INTO "role_permission" (
  "organization_id",
  "role_id",
  "permission_key"
)
SELECT
  "organization_id",
  "role_id",
  'ai-governance:review'
FROM "role_permission"
WHERE "permission_key" = 'review:decide'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;
