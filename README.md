# OmniCommerce AI

CW-001 through CW-004D and CW-004E-A establish the accepted reproducible engineering,
multi-tenant database, authentication, transaction kernel, RLS, reliable event,
durable job, Party, product identity, Schema Registry, private versioned
asset/document, synthetic import-candidate, Product Fact, Evidence and governance
foundations. CW-004B, CW-004C, CW-004D and CW-004E-A are human-accepted.
CW-004E-B through CW-004E-E and CW-004F-A/B are accepted. CW-004F-C Order
Commitment Foundation is implemented and awaiting human review; CW-004F-D has not started.
The repository still intentionally
contains no real market-data collection, Commerce execution, food-compliance
decisions or real platform integration.

CW-004C was human validated on 2026-07-30: exact
object-version bindings are immutable, reconciliation is tenant-owned and
version-specific, upload URLs cannot outlive the immutable prepare session,
PARSING is durably observable before external work, import results are
append-only, permanent failures are durable, and OOXML validation uses fixed
archive safety limits.

CW-004D was human validated on 2026-07-31: ten tenant-scoped Fact, Evidence,
Review, Stewardship, and Data Quality models are accepted with idempotent
Evidence expiry, serialized Evidence verification, deduplicated concurrent Fact
reevaluation, and a verified 21-migration database baseline.

CW-004E documentation foundation locks Market Intelligence, Opportunity,
Experiment, AI Governance and Commerce Adapter boundaries. CW-004E-A is accepted;
CW-004E-D provides governed Experiment, Run, immutable Measurement and
human-reviewed Learning foundations. CW-004E-E adds Commerce Intent and Adapter
Request governance without implementing any provider or connector execution.
CW-004F-A adds internal Catalog Item and Offer definitions. CW-004F-B adds
governed internal Price Definition and Capacity Plan records. CW-004F-C adds
governed internal Orders, Lines and Capacity Reservations without payment,
inventory, fulfillment or external execution:

- [`ADR-019`](docs/adr/ADR-019-market-intelligence-ai-governance.md)
- [`CW-004E Master Contract`](docs/codex/CW-004E-master-implementation-boundary.md)
- [`Market Intelligence Model`](docs/product-intelligence/13-market-intelligence-model.md)
- [`AI Governance Model`](docs/product-intelligence/14-ai-governance-model.md)
- [`Commerce Adapter Boundary`](docs/product-intelligence/15-commerce-adapter-boundary.md)
- [`CW-004E-B Acceptance`](docs/acceptance/CW-004E-B-acceptance.md)
- [`CW-004E-D Acceptance`](docs/acceptance/CW-004E-D-acceptance.md)
- [`CW-004E-E Acceptance`](docs/acceptance/CW-004E-E-acceptance.md)
- [`CW-004F-A Contract`](docs/codex/CW-004F-A-commercial-catalog-offer-task.md)
- [`CW-004F-A Acceptance`](docs/acceptance/CW-004F-A-acceptance.md)
- [`ADR-020`](docs/adr/ADR-020-cw004f-commercial-catalog-offer.md)
- [`CW-004F-B Contract`](docs/codex/CW-004F-B-pricing-capacity-task.md)
- [`CW-004F-B Acceptance`](docs/acceptance/CW-004F-B-acceptance.md)
- [`ADR-021`](docs/adr/ADR-021-cw004f-pricing-capacity.md)
- [`CW-004F-C Contract`](docs/codex/CW-004F-C-order-commitment-task.md)
- [`CW-004F-C Acceptance`](docs/acceptance/CW-004F-C-acceptance.md)
- [`ADR-022`](docs/adr/ADR-022-cw004f-order-commitment.md)

## Prerequisites

- Node.js 22.23.1 (`.nvmrc`)
- Corepack and pnpm 10.13.1
- Python 3.10–3.13 and uv 0.8.x
- Docker Engine with Docker Compose on Linux (the current Ubuntu baseline)
- `rg` (ripgrep) for the local secret scan

No real credential is needed. Values in `.env.example` are local-only
placeholders and must never be reused outside a developer machine.

## First start

From the repository root:

```bash
cp .env.example .env
corepack pnpm install --frozen-lockfile
(cd apps/worker-ai && uv sync --frozen)
pnpm compose:up
```

`compose:up` builds the four applications, starts PostgreSQL, Redis, and MinIO,
provisions a non-owner runtime database role, applies Prisma migrations with the
separate owner connection, creates the local object-storage bucket, and waits
for all long-running services to become healthy.

Object-storage initialization fails closed when any Root/App/Bucket value is
empty, when the App access key equals the Root user, or when the App secret
equals the Root password. The application identity can read/write and list the
private versioned bucket but cannot delete object versions.

Image build steps use the host network because the target Ubuntu machine's
default container DNS cannot resolve package registries. Runtime containers
still use the isolated Compose network.

Endpoints:

- Web: <http://localhost:3000>
- API liveness: <http://localhost:3001/health/live>
- API readiness: <http://localhost:3001/health/ready>
- System info: <http://localhost:3001/api/v1/system/info>
- Auth login: `POST http://localhost:3001/api/v1/auth/login`
- Auth refresh: `POST http://localhost:3001/api/v1/auth/refresh`
- Auth logout: `POST http://localhost:3001/api/v1/auth/logout`
- Current user: `GET http://localhost:3001/api/v1/auth/me`
- Current organization: `GET http://localhost:3001/api/v1/auth/organization`
- Operation status: `GET http://localhost:3001/api/v1/operations/{operationId}`
- Product Core API: tenant-authenticated `/api/v1/parties`,
  `/api/v1/product-*`, `/api/v1/trade-items`, and `/api/v1/schema-*`
- Knowledge API: tenant-authenticated `/api/v1/facts`, `/api/v1/evidence`,
  `/api/v1/review-tasks`, and `/api/v1/data-quality-issues`
- Experiment API: tenant-authenticated `/api/v1/experiments`,
  `/api/v1/experiment-runs`, and `/api/v1/experiment-learnings`
- Commerce governance API: tenant-authenticated `/api/v1/commerce-intents` and
  `/api/v1/commerce-adapter-requests` (approval boundary only; no execution)
- Commercial Catalog API: tenant-authenticated `/api/v1/commerce-catalog-items`
  and `/api/v1/commerce-offers` (internal definitions only; no external execution)
- Pricing and Capacity API: tenant-authenticated `/api/v1/commerce-price-definitions`
  and `/api/v1/commerce-capacity-plans` (governed definitions only)
- Order Commitment API: tenant-authenticated `/api/v1/commerce-orders`,
  `/api/v1/commerce-order-lines` and `/api/v1/commerce-capacity-reservations`
  (internal commitment only; no payment, inventory, fulfillment or external dispatch)
- Node worker readiness: <http://localhost:3002/health/ready>
- AI worker readiness: <http://localhost:8000/health/ready>
- MinIO console: <http://localhost:9001>

If a standard host port is already occupied, set `POSTGRES_PORT`,
`MINIO_API_PORT`, or `MINIO_CONSOLE_PORT` in `.env` and update the host-facing
`DATABASE_URL`/`MINIO_ENDPOINT` to match. Container-to-container addresses are
kept internal and are unaffected.

Stop services without deleting data:

```bash
pnpm compose:down
```

Rebuild from empty infrastructure volumes:

```bash
pnpm compose:reset
pnpm compose:up
```

## Development and acceptance commands

Node:

```bash
corepack pnpm install --frozen-lockfile
pnpm db:generate
pnpm lint
pnpm typecheck
pnpm test
pnpm db:migrate
pnpm db:rls:check
pnpm test:integration
pnpm build
pnpm secrets:scan
pnpm db:migrate:check
```

Python:

```bash
cd apps/worker-ai
uv sync --frozen
uv run ruff check .
uv run mypy .
uv run pytest
```

The combined Node quality gate is `pnpm ci:check`. Database migration commands
load the repository `.env` when present; otherwise they use the process
environment supplied by CI. A reachable PostgreSQL instance is required. CI
executes the same commands from `.github/workflows/ci.yml`. Database integration
tests use synthetic `.invalid` identities and must run only after migrations
have been applied. Disposable fixtures are removed; immutable RELEASED-history
fixtures remain isolated under randomly generated synthetic Tenant IDs.

Recorded evidence:

- [`docs/acceptance/CW-001-acceptance.md`](docs/acceptance/CW-001-acceptance.md)
- [`docs/acceptance/CW-002-acceptance.md`](docs/acceptance/CW-002-acceptance.md)
- [`docs/acceptance/CW-003-acceptance.md`](docs/acceptance/CW-003-acceptance.md)
- [`docs/acceptance/CW-004A-acceptance.md`](docs/acceptance/CW-004A-acceptance.md)
- [`docs/acceptance/CW-004B-acceptance.md`](docs/acceptance/CW-004B-acceptance.md)
- [`docs/acceptance/CW-004C-acceptance.md`](docs/acceptance/CW-004C-acceptance.md)
- [`docs/adr/ADR-017-cw004c-assets-documents-import.md`](docs/adr/ADR-017-cw004c-assets-documents-import.md)
- [`docs/acceptance/CW-004D-acceptance.md`](docs/acceptance/CW-004D-acceptance.md)
- [`docs/adr/ADR-018-cw004d-facts-evidence-governance.md`](docs/adr/ADR-018-cw004d-facts-evidence-governance.md)

## Configuration and security

Node services validate required environment values before listening. The Python
worker validates its settings on import. Every HTTP request receives an
`x-correlation-id`; a valid caller-provided UUID is propagated, otherwise a new
UUID is generated. Queue tasks use the same field.

Logs are JSON and redact common password, token, authorization, API-key, and
secret fields. Do not log attachments, certificate contents, full formulas, or
unmasked sensitive cost information.

Authentication uses Argon2id password hashes, short-lived JWT access tokens,
rotating opaque refresh tokens whose database representation is SHA-256 only,
and organization-scoped permission checks. Refresh tokens are delivered only by
an HttpOnly, path-limited cookie. `AUTH_REFRESH_COOKIE_SECURE` is `false` only
in the local example; production must use HTTPS and leave it enabled.

There is deliberately no public registration or seed user in CW-003. Synthetic
users are provisioned only by integration-test fixtures. A login request must
include the intended `organizationId`; this makes multi-organization tenant
selection explicit.

Application and Worker connections use the non-owner
`omnicommerce_runtime` role. Migrations use `MIGRATION_DATABASE_URL`; runtime
processes receive only `DATABASE_URL`. Every tenant transaction assumes the
NOLOGIN `omnicommerce_app` policy role and sets the transaction-local
`app.current_organization_id` GUC. Missing context denies access by default.
Redis is not the authority for Idempotency, Outbox, Inbox, or Background Jobs.

## Repository layout

```text
apps/              Web, API, Node worker, and Python AI worker
packages/          Contracts, config, database, observability, and test fixtures
adapters/ozon/     Reserved Ozon anti-corruption boundary (no implementation)
prisma/            Schema and append-only migrations
infra/compose/     Local container topology
prompts/           Reserved versioned prompt boundary (no prompts in CW-001)
docs/adr/          Detailed architecture decisions
```

## Migration recovery

Migrations are applied with `prisma migrate deploy`. Once used by a shared
environment they must not be edited. Correct defects with a new forward
migration. On a disposable local environment only, `pnpm compose:reset` removes
the Compose volumes before a clean rebuild.
