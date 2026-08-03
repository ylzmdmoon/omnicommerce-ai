# Changelog

## Unreleased

### Accepted

- CW-004C Assets, Documents, and Import Foundation was human validated and
  accepted on 2026-07-30. CW-004D Facts, Evidence, and Governance Foundation
  was human validated and accepted on 2026-07-31. CW-004E-A is accepted;
  CW-004E-B through CW-004E-E and CW-004F-A/B are accepted. CW-004F-C is
  implemented and awaiting human review; CW-004F-D has not started.

### Documentation

- Add ADR-019 and the CW-004E Master implementation boundary, splitting Market
  Intelligence and AI Governance into five independently implementable
  contracts without creating implementation code.
- Add Market Intelligence, AI Governance, and Commerce Adapter domain models;
  lock `Fact != Observation != Learning`, human-reviewed AI Candidates, and the
  separation of Commerce Adapter registration from CW-004F execution.
- Assign Listing, Offer, Order, Inventory, Pricing, Payment, Advertisement and
  Marketplace execution to CW-004F; real AI and platform APIs remain prohibited.

### Added

- CW-004F-C governed internal Order, Order Line and Capacity Reservation
  foundations with one forward Migration, exact BIGINT/NUMERIC string
  contracts, forced Tenant RLS, database initial/history/hash/revision/parent
  guards, finite-capacity anti-oversell locking, four dedicated permissions,
  Kernel Commands, eight redacted event types and 14 strict HTTP operations.
  Payment, inventory, fulfillment and external dispatch remain excluded.

- CW-004F-B governed Price Definition and Capacity Plan foundations with one
  forward Migration, exact BIGINT/NUMERIC string contracts, forced Tenant RLS,
  database initial/history/hash/revision/parent guards, six dedicated
  permissions, Kernel Commands, six redacted event types and 17 strict HTTP
  operations. Orders, reservations, inventory, payments and external execution
  remain excluded.

- CW-004F-A governed Commercial Catalog Item and Offer definitions with one
  forward Migration, forced Tenant RLS, database initial/history/parent guards,
  six dedicated permissions, canonical source and parent snapshots, Kernel
  Commands, six redacted event types and 17 strict HTTP operations. Pricing,
  inventory, orders, external listings and adapter dispatch remain excluded.
  First-review hardening blocks retirement with open Offers, serializes
  Retire/Create/READY, verifies governance hashes in PostgreSQL and rejects
  content changes without a matching Entity Revision.

- CW-004E-E Commerce Intent and Adapter Request execution-boundary governance
  with one forward Migration, forced Tenant RLS, database history/state guards,
  six dedicated permissions, Kernel Commands, four redacted event types and 15
  strict HTTP operations. No provider, connector or commerce execution is
  implemented.

- CW-004E-D governed Experiment, Run, immutable Measurement and independently
  reviewed Learning foundation with deterministic Hypothesis/Experiment
  snapshots, one forward Migration, forced tenant RLS, four permissions, eight
  event allowlists, Kernel Commands and 23 strict HTTP operations. First-review
  hardening adds database cross-table guards, serialized Ready/Support and
  Complete/Create Run locks, and an idempotent DRAFT Experiment update API.

- CW-004E-B Country, Market, Segment, Channel and immutable row-per-revision
  Market Observation foundation with one forward Migration, forced tenant RLS,
  Country runtime read-only privileges, dedicated permissions, Kernel Commands,
  strict cursor-paginated APIs, OpenAPI and synthetic acceptance coverage.

- CW-004D Fact Record/Revision, Evidence/Revision, exact Evidence links,
  Stewardship, Review, and Data Quality foundations with 12 database-enforced
  typed values and strict tenant-scoped APIs.
- Idempotent Fact conflict resolution, partial-review history, Evidence expiry
  durable Worker handling, reevaluation events, ADR-018, and CW-004D automated
  acceptance coverage.
- CW-004D first-review hardening for Root/current ownership, strict immutable
  Revision state machines, final Review commands, canonical database hashes,
  REFERENCE targets, Evidence propagation, governance atomicity, Stewardship
  overlap and Data Quality actors/reasons. CW-004D is human-accepted;
  CW-004E/F were excluded from that work package.
- CW-004C private/versioned Storage Object, immutable Digital Asset and Document
  versions, closed same-tenant Asset Subject Links, Source Anchors, and
  synthetic XLSX Import Row/Candidate/Issue foundations.
- Strict 14-endpoint Assets/Import API, MinIO least-privilege application
  identity, three durable Worker handlers, ADR-017, and CW-004C automated
  acceptance coverage.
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

- Scope legacy F-B and E-E no-external-execution regression assertions to the
  still-forbidden external Order, Payment, Invoice, Shipment, Inventory and
  Dispatch objects now that governed internal Orders are implemented. Disambiguate
  the PostgreSQL Order-line aggregation function parameters so each Order hash
  includes only its own active Lines.

- Close the CW-004E-E direct-INSERT state-machine gap: database guards now
  require Commerce Intent `PROPOSED/v1` and Adapter Request `DRAFT/v1` initial
  states, with direct Runtime bypass coverage and stable domain error mapping.

- Harden CW-004E-B review findings with isolated full-migration test databases,
  deterministic representation ETags, exact Market event payload allowlists,
  and offline HTTP/Command IANA time-zone validation.
- Close CW-004D Evidence expiry replay and terminal-state gaps, serialize
  competing Evidence verification at the Root, and serialize Fact
  reevaluation governance records with continuous aggregate versions.
- Rebuild the synthetic long-term development database from the 21 formal
  migrations after an external custom-format backup; remove the stale
  `LEASE_EXPIRED` enum value and confirm the formal 01500 checksum and
  Fresh/long-term schema equivalence.
- Protect verified knowledge and append-only governance history at the database
  layer; validate polymorphic subjects and block deletion of referenced
  Product/Facility subjects for Owner and Runtime roles.
- Preserve the current verified Fact during value conflicts, return replayable
  `409 FACT_CONFLICT`, and require an explicit atomic resolution instead of
  last-write-wins replacement.
- Preserve Finalize idempotency HTTP semantics: successful replays remain 202,
  while hash, MIME, and missing-object failures replay their original stable
  422 without MinIO access or duplicate Kernel side effects.
- Add forward-only database DELETE guards for Storage Object, Import Batch, and
  Import Candidate histories; audited retention cleanup remains deferred.
- Add a durable, idempotent Import Batch PARSING v2 command before MinIO/XLSX
  work; freeze Import Row/Issue and Candidate source payloads; complete or fail
  parsing only from PARSING at v3.
- Capture immutable Storage Object ETag/upload time, prohibit same-state or
  non-sequential updates, cap replayed PUT URLs at the 15-minute session, and
  derive upload-time Tenant ownership from the signed exact Object Key plus its
  immutable Tenant database mapping.
- Compare orphan versions by `objectKey + versionId` while exposing only
  irreversible identifiers; harden every OOXML relationship, duplicate ZIP
  names, every worksheet's column limit, and fail-closed MinIO initialization.
- Freeze CW-004C exact Storage Object bindings and lifecycle evidence, replace
  bucket-key reconciliation with tenant-owned exact-version checks, and protect
  all approved polymorphic Asset Subjects from physical deletion.
- Persist idempotent Import Batch failures for permanent and exhausted-retry
  jobs; harden OOXML validation against ordinary ZIPs, unsafe paths, macros,
  external links, encryption, formulas, decompression limits, and zip bombs.
- Check Finalize idempotency before MinIO access, record every storage-state
  Revision/Event version continuously, and make MinIO initialization repeatable.
- Fix accepted-storage Trigger field resolution for Document Representation
  through a forward-only CW-004C migration.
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
