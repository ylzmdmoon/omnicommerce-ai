# Changelog

## Unreleased

### Added

- CW-004B tenant-scoped Party, Facility, Brand, product identity, Trade Item,
  External Identifier, Attribute Definition, Schema Pack, Version, and
  Requirement foundations.
- Product Core idempotent commands and APIs, canonical Variant Signatures,
  immutable released revisions, GLOBAL/TENANT Schema Registry visibility,
  ADR-016, and CW-004B database/RLS acceptance coverage.
- CW-004A transactional kernel with Entity Revision, request idempotency,
  CloudEvents-compatible Outbox, idempotent Inbox, and strong aggregate ETags.
- PostgreSQL-authoritative Background Jobs with atomic claims, Lease,
  Heartbeat, exponential retry, Job Attempts, crash recovery, and Dead Letter.
- Transaction-local Tenant GUC, non-owner runtime database role, forced RLS on
  every tenant table, RLS Manifest CI enforcement, ADR-015, and CW-004A
  acceptance coverage.

### Fixed

- Freeze Attribute Requirement collections with their Schema Pack Version via
  a forward database trigger, and return stable invalid-reference or
  resource-state Problem Details without leaving kernel side effects.
- Serialize Requirement writes with Schema Pack Version publication by locking
  parent versions `FOR SHARE` in deterministic order, closing the concurrent
  DRAFT-to-RELEASED window with database-level enforcement.
- Enforce the recursive Requirement Condition AST consistently in Zod,
  contracts, OpenAPI, and domain validation; normalize and validate External
  Identifier namespaces and values before database access.
- Remove HTTP-created GLOBAL Attribute Definition fixtures after tests while
  retaining immutable Synthetic Tenant release history.
- Replace four GLOBAL/TENANT Schema Registry `FOR ALL` RLS policies with 16
  role-bound command-specific policies so tenants can read GLOBAL rows but
  cannot update, delete, or re-scope them; extend the RLS Manifest and real
  PostgreSQL coverage accordingly.
- Align Product Core create and release ETags with strict endpoint-specific
  OpenAPI request schemas, and add real Nest HTTP and Schema Pack Version
  release integration coverage.
- Preserve domain unique-constraint errors instead of misclassifying every
  Prisma `P2002` as an idempotency race; CW-004A concurrent replay semantics
  remain unchanged.
- Tenant-scoped operation status endpoint and RFC 9457-compatible platform
  errors for validation, concurrency, idempotency, and missing operations.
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
