-- CW-004E-A.4 security forward-fix: CW-004A default privileges granted
-- write access on subsequently created tables. The Global Model Registry is
-- intentionally read-only to the tenant runtime role.

REVOKE INSERT, UPDATE, DELETE
ON TABLE "ai_model_registry"
FROM omnicommerce_app;
