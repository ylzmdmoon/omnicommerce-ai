# Changelog

## Unreleased

### Added

- Product Intelligence Model v0.1 locked decision set, physical data contract,
  ADR-014, and cross-referenced documentation index.
- CW-004 Product Intelligence Foundation Milestone boundary plus independent
  CW-004A through CW-004F implementation and acceptance contracts.
- CW-003 Argon2id password service, short-lived JWT access tokens, rotating and
  revocable hashed refresh sessions, protected cookies, and login throttling.
- Default-protected NestJS authentication and permission guards, current user
  and organization context endpoints, authentication audit events, and ADR-013.
- Organization-bound auth-session migration and baseline `product:view`,
  `organization:view`, and `audit:view` permission keys.
- CW-002 identity, organization, organization-scoped RBAC, auth-session, and
  tenant-boundary database foundation.
- Composite tenant foreign keys, database integration tests, and ADR-012.
- CW-001 pnpm monorepo foundation.
- Next.js web, NestJS API, NestJS/BullMQ Node worker, and FastAPI AI worker.
- PostgreSQL, Redis, and MinIO Docker Compose topology with health checks.
- Initial Prisma schema and migration for organization, user, audit, and outbox
  foundation tables.
- Environment validation, structured redacted logs, correlation IDs, tests, and
  CI quality gates.
