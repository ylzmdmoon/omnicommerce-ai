-- CW-004E-A.4: seed the only permitted deterministic synthetic executor and
-- its dedicated execution permission. This migration changes data only.

INSERT INTO "ai_model_registry" (
  "id",
  "provider_key",
  "model_key",
  "model_version",
  "display_name",
  "capabilities",
  "status",
  "updated_at"
) VALUES (
  '00000000-0000-4000-8000-0000000000a4',
  'synthetic',
  'deterministic-json',
  '1',
  'Deterministic Synthetic JSON Executor',
  '{"executorType":"SYNTHETIC_STUB","deterministic":true,"networkAccess":false,"providerSdk":false,"externalTools":false,"costMode":"ZERO"}'::jsonb,
  'ACTIVE',
  CURRENT_TIMESTAMP
)
ON CONFLICT DO NOTHING;

INSERT INTO "permission" ("key", "description") VALUES (
  'ai-governance:execute',
  'Execute deterministic synthetic AI governance runs without external model or network access.'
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
  'ai-governance:execute'
FROM "role_permission"
WHERE "permission_key" = 'ai-governance:manage'
ON CONFLICT ("organization_id", "role_id", "permission_key") DO NOTHING;
