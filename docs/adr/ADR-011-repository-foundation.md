# ADR-011 — Repository Foundation

**Status:** Accepted

**Date:** 2026-07-23

**Scope:** CW-001

## Context

ADR-001 through ADR-010 define a pnpm monorepo, NestJS modular monolith,
asynchronous workers, PostgreSQL as the business source of truth, and a Python
AI worker. CW-001 needs a reproducible local and CI foundation without adding
business behavior.

## Decision

- Pin Node.js 22.23.1 and pnpm 10.13.1 for the Node workspace.
- Use Next.js for `apps/web`, NestJS for `apps/api` and `apps/worker-node`, and
  FastAPI with uv for `apps/worker-ai`.
- Keep reusable configuration, contracts, Prisma access, observability, and test
  fixtures in workspace packages.
- Use PostgreSQL 16, Redis 7, and MinIO in Docker Compose. PostgreSQL remains the
  sole business fact store.
- Use host networking only for image build steps on the target Ubuntu host,
  whose default container DNS cannot resolve package registries. Runtime
  services remain on the isolated Compose network.
- Expose process-only liveness and dependency-aware readiness endpoints.
- Carry a UUID correlation ID through HTTP and BullMQ jobs. Emit JSON logs with
  explicit secret redaction.
- Keep the Ozon adapter and prompt directories as empty architectural
  boundaries; CW-001 does not implement either capability.

## Consequences

- Local startup uses the same container topology and migrations as CI.
- Compose image builds currently assume a Linux Docker host; remove the build
  network override when the target environment provides working container DNS.
- Node and Python retain separate lock files and quality toolchains.
- Services fail startup on invalid required configuration.
- Later tasks may add domain packages or telemetry exporters without changing
  the foundation boundary.

## Forward fix / rollback

This bootstrap has no production data. Before shared environments exist, a
forward fix may replace pinned runtime or image versions. Database changes must
continue through new Prisma migrations; the initial migration must not be
rewritten after adoption.
