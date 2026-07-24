-- CW-004A forward alignment: keep database index names identical to the
-- Prisma data model and remove the superseded CW-001 outbox polling index.

ALTER INDEX "platform_background_job_org_idempotency_key"
RENAME TO "platform_background_job_organization_id_idempotency_key_key";

ALTER INDEX "platform_background_job_status_available_priority_idx"
RENAME TO "platform_background_job_status_available_at_priority_idx";

ALTER INDEX "platform_entity_revision_org_occurred_at_idx"
RENAME TO "platform_entity_revision_organization_id_occurred_at_idx";

ALTER INDEX "platform_entity_revision_org_type_entity_version_key"
RENAME TO "platform_entity_revision_organization_id_entity_type_entity_key";

ALTER INDEX "platform_idempotency_record_org_scope_key_key"
RENAME TO "platform_idempotency_record_organization_id_scope_key_key";

ALTER INDEX "platform_inbox_message_org_business_key_idx"
RENAME TO "platform_inbox_message_organization_id_business_key_idx";

ALTER INDEX "platform_inbox_message_org_consumer_event_key"
RENAME TO "platform_inbox_message_organization_id_consumer_name_event__key";

ALTER INDEX "platform_job_attempt_org_job_attempt_key"
RENAME TO "platform_job_attempt_organization_id_job_id_attempt_no_key";

ALTER INDEX "platform_job_attempt_org_started_at_idx"
RENAME TO "platform_job_attempt_organization_id_started_at_idx";

DROP INDEX "platform_outbox_event_legacy_published_at_occurred_at_idx";
