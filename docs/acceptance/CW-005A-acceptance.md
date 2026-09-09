# CW-005A Acceptance Record

Status: **CW-005A IMPLEMENTED — AWAITING HUMAN RE-REVIEW — PUBLIC HTTPS STAGING VALIDATION IN PROGRESS**

Stage: Staging End-to-End Foundation & Deterministic HTTPS Partner Harness

Accepted base: `cw-004f-final-human-reviewed-accepted-20260812`

Required immutable HEAD: `c817c6438b58e1dc636023842b25728acadfda72`

## Scope delivered

- staging-only deterministic Partner Mock with `/v1/execute`, authenticated control endpoints, health/readiness, and safe receipts
- exact, fail-closed, idempotent Identity/RBAC bootstrap
- accepted-command prerequisite seed for `ExperimentLearning=ACCEPTED`
- API client enforcing Idempotency-Key, `If-None-Match`, strong `If-Match`, ETag, `no-store`, and structured problems
- five API-first scenarios, including explicit human gates and recursive Generation 2 without execution
- independent read-only DB assertions for Attempt cardinality, Revision, Audit, and Outbox evidence
- public TLS deployment/env contract using Caddy and the existing credential alias resolver
- protected accepted-file static gate
- runbook and scenario evidence contract

## Frozen boundaries

- Existing Production business files changed: `0`
- Existing accepted Runtime source files changed: `1` (the exact P6 `https-transport.ts` Node 22 compatibility exception)
- Unapproved accepted Runtime source files changed: `0`
- `prisma/schema.prisma` changed: `NO`
- Historical Migration changed: `NO`
- Migration directories / `migration.sql`: `40 / 40`
- Migration 41: `0`
- Injected Transport used for Staging acceptance: `NO`
- Product automatic retry/worker/scheduler/poller added: `NO`

## Local evidence

All Vitest evidence below used `--no-file-parallelism --maxWorkers=1`:

- Partner Mock: `8/8` tests, `2/2` files
- staging toolkit API client/runner/human-gate/static suite: `20/20` tests, `8/8` files
- Identity/bootstrap/accepted-learning temporary PostgreSQL integration: `3/3` tests
- D2B database targeted regression: `8/8`
- D2B HTTP command regression: `16/16` under its filtered command (including its nested D3B2C coverage)
- independent D3B2C database filter: `7` passed, `20` skipped by stage filter
- independent D3B2C HTTP filter: `6` passed, `10` skipped by stage filter
- D2B runtime/static and D3B2C retry-equivalence regression: `49/49`, `9/9` files
- RLS Manifest: `14/14`

Additional gates:

- Partner Mock and staging toolkit lint/typecheck: `PASS`
- Partner Mock build: `PASS`
- contracts/database/API typecheck: `PASS`
- Prisma validate: `PASS`
- staging Compose config validation: `PASS`
- protected accepted-file gate: `PASS` (`0` protected/production/schema/migration changes)
- repository secret scan: `PASS`
- `git diff --check`: `PASS`
- external-mode-unset runner: `PASS`, returned `NOT_RUN_CONFIG_REQUIRED` before any network call

Fresh Replay/Drift are intentionally not rerun because Schema and Migration 1..40 are immutable in this stage.

## External evidence

`EXTERNAL_PUBLIC_HTTPS_E2E=NOT_RUN_CONFIG_REQUIRED`

No external Staging endpoint or secret was configured in the repository environment. This record does not claim public HTTPS validation. Human Review may authorize an explicit external run using only the configured Staging API and public Staging Partner Mock.

This document does not mark CW-005A `ACCEPTED`; only independent Human Review may do that.

## CW-005A-P1 — API Runtime Workspace Packaging Hotfix

EV1 built `omnicommerce-cw005a-api:ev1-fefd52c84958` successfully but native startup failed with `ERR_MODULE_NOT_FOUND` because the final image had source-based workspace exports without their compiled `dist` artifacts. P1 changes packaging only:

- `apps/api/Dockerfile` builds `@omnicommerce/contracts`, `@omnicommerce/config`, `@omnicommerce/observability`, `@omnicommerce/assets`, `@omnicommerce/database`, then `@omnicommerce/api`, with Prisma generation before database/API compilation.
- a deterministic hard-coded build helper validates all approved manifests and `dist/index.js` targets before rewriting only the image copies of each root export to `./dist/index.js`.
- repository workspace manifests retain their accepted source exports; database test-support exports are not redirected.
- Production packaging exception files: `1` (`apps/api/Dockerfile`).
- Existing Production business source changes: `0`.
- Accepted Runtime source changes: `0`.
- Prisma Schema / Migration changes: `0 / 0`; Migration count remains `40`.

P1 validation evidence is recorded in the Human Re-Review completion report. Public HTTPS scenario validation remains pending and is not claimed here.

P1 local evidence:

- packaging/protected-gate focused suite: `8/8` tests
- complete staging toolkit unit/static suite: `27/27` tests, `9/9` files, single worker
- staging toolkit lint/typecheck: `PASS`
- API, contracts, database typecheck: `PASS`
- API Docker image build: `PASS` (`omnicommerce-cw005a-api:p1-c817c643`)
- required workspace `dist/index.js` artifacts: `5/5`; database index direct runtime JS dependencies: `26/26`
- runtime root exports to `./dist/index.js`: `5/5`
- native Node ESM package imports: `5/5`
- native API startup crossed module resolution and stopped only at intentionally absent external environment configuration; no `ERR_MODULE_NOT_FOUND`, `ERR_UNKNOWN_FILE_EXTENSION`, or TypeScript runtime resolution error
- protected gate, Prisma validate, secret scan, helper syntax check, and `git diff --check`: `PASS`
- external public HTTPS scenarios: `NOT RUN`

## Preserved process nonconformance

The initial CW-005A implementation used `675,718` tokens, exceeding its `450k` implementation ceiling. P1 does not erase or reinterpret that earlier process nonconformance.

## CW-005A-P2 — Remote Bootstrap Transaction Hardening

EV1 public infrastructure validation passed for Partner public HTTPS, API public HTTPS, API TLS certificate verification, API health, and the PostgreSQL SSH tunnel. The first real remote Identity/RBAC bootstrap then failed at Prisma's default 5-second interactive transaction timeout: observed elapsed time was `5307 ms`, at `tx.memberRole.upsert()`, while simple SQL round-trip time through the approved Tailscale/SSH tunnel was approximately `229-232 ms`.

P2 changes only the bounded staging bootstrap transaction budget:

- `maxWait: 5_000 ms`
- `timeout: 20_000 ms`
- both values are explicit constants and are not environment-configurable
- the entire existing Organization/User/OrganizationMember/Role/exact-42-Permission/MemberRole write set remains in one atomic interactive transaction
- password verification/hash remains inside that transaction
- database identity guards, business semantics, bootstrap result schema, seed behavior, P1 packaging, Production source, Prisma Schema, and Migration 1..40 remain unchanged

The real remote EV1 bootstrap is reserved for independent Human validation after code review; this record does not claim that rerun.

P2 local evidence, with all Vitest commands bounded by `--no-file-parallelism --maxWorkers=1`:

- transaction budget unit proof: `1/1`
- temporary PostgreSQL bootstrap/identity/seed integration: `3/3`
- complete staging toolkit unit/static suite: `28/28`, `10/10` files
- staging toolkit lint/typecheck: `PASS`
- protected accepted-file gate, Prisma validate, secret scan, and `git diff --check`: `PASS`
- real EV1 bootstrap rerun: `NOT RUN — RESERVED FOR INDEPENDENT HUMAN VALIDATION`

## CW-005A-P3 — Staging Reference Data Bootstrap

After P2 Human Review, real remote validation passed the original-timeout transaction rollback proof, Bootstrap FIRST, Bootstrap REPLAY, and exact `permissionCount=42`. API and Partner public HTTPS, API TLS certificate verification, API health, and the Infrastructure Gate were also confirmed. The next real Seed FIRST stopped before any governed business write because the configured `CN` Country reference row was absent; the read-only database proof was `countryCount=0`. Seed REPLAY, Login, and Scenario 1 were not started.

P3 makes that prerequisite explicit and reproducible:

```text
Identity Bootstrap
  -> Reference Data Bootstrap
  -> Accepted Learning Seed
  -> Login / Identity Gate
  -> EV1 Scenarios
```

- the reference bootstrap reuses the exact staging URL/name/environment/organization guard and verifies connected `current_database()`
- the complete configured row is `alpha2=CN`, `alpha3=CHN`, `numericCode=156`, `name=China`, `status=ACTIVE`
- no matching natural key creates one row; exact replay performs no write and reports `EXISTING_EXACT`
- any owned-field mismatch, cross-row natural-key conflict, or INACTIVE row fails closed without update, delete, repair, activation, merge, or automatic retry
- optional Country metadata is neither populated nor overwritten
- `seed-commerce-source.ts` remains unchanged and continues to fail closed when Country is missing
- Production source, P1/P2 source, Prisma Schema, and Migration 1..40 remain unchanged

Real Reference Bootstrap, Seed, Login, and Scenario 1 remain reserved for independent Human validation after P3 review.

P3 local evidence, with all Vitest commands bounded by `--no-file-parallelism --maxWorkers=1`:

- reference bootstrap unit proof: `15/15` conflict/create/replay/config/concurrency tests
- temporary PostgreSQL Identity/Reference/Seed integration: `3/3`
- complete staging toolkit unit/static suite: `43/43`, `11/11` files
- staging toolkit lint/typecheck: `PASS`
- protected accepted-file gate, Prisma validate, secret scan, and `git diff --check`: `PASS`

## CW-005A-P4 — Remote Seed Transaction Hardening

Candidate v4 freeze passed with manifest SHA-256 `139162b27d0f55676b89e15093766c5d0ca2b0f65561e63136d893f8e3d9e5b0` and all `50/50` candidate paths verified before P4 changes.

Real Reference validation passed:

- FIRST: `CREATED`
- REPLAY: `EXISTING_EXACT`
- Country identity remained stable
- Country count: `1`
- exact row: `CN` / `CHN` / `156` / `China` / `ACTIVE`
- optional Country metadata remained `NULL`

The first real Seed attempt failed during its first governed `createMarket()` command because the remote interactive transaction had already expired. Independent read-only rollback proof was exact:

- Market: `0`
- Idempotency Record: `0`
- Audit: `0`
- Revision: `0`
- Outbox: `0`

P4 changes only the staging Seed CLI-owned PrismaClient defaults to fixed bounded `maxWait=5_000` and `timeout=20_000`. It adds no global isolation level, environment timeout override, retry, loop, or automatic replay. `seedCommercePrerequisite()` and accepted Production command/kernel transaction code remain unchanged. Real Seed retry remains reserved for independent Human validation after P4 review; Login and Scenario 1 remain unstarted.

P4 local evidence, with all Vitest commands bounded by `--no-file-parallelism --maxWorkers=1`:

- pure Seed PrismaClient options contract: `3/3`
- temporary PostgreSQL Identity/Reference/Seed regression: `3/3`
- complete staging toolkit unit/static suite: `46/46`, `12/12` files
- Candidate-v4 scope comparison: `47` unchanged paths, exactly `3` approved modified paths, and exactly `1` approved new path
- `seedCommercePrerequisite()` Candidate-v4 body comparison: byte-identical
- staging toolkit lint/typecheck, protected gate, Prisma validate, secret scan, and `git diff --check`: `PASS`

## CW-005A-P5 — Staging Auth ETag Compatibility

Candidate v5 was frozen before the first real Scenario 1 invocation, with manifest SHA-256 `8f99a4f327a08837580c6f3ce96a06ce0c8c46e45c45760cba20a97a6b8575c9` and all `51/51` candidate paths verified. The Public Identity Gate had passed with the exact `42/42` permissions.

Scenario 1 then stopped during staging login-response parsing because `POST /api/v1/auth/login` carried a framework-generated weak ETag. Independent read-only blast-radius proof showed:

- Commerce tables checked: `19`
- nonzero Commerce tables: `0`
- Partner receipts: `0`
- Commerce writes: `0`
- Partner sends: `0`

No Commerce Scenario 1 execution occurred. P5 changes only staging API-client login ETag handling: login continues to require HTTP 200, structured JSON with an access token, `Cache-Control: no-store`, and the existing safe problem/correlation diagnostics, but does not interpret a weak or absent login ETag as an aggregate version. Commerce `get()` and `command()` remain on the strong-versioned path; weak, invalid, or missing aggregate ETags and weak `If-Match` remain fail-closed.

Real Scenario 1 remains blocked pending P5 Independent Human Review and Candidate v6 freeze. This record does not mark Scenario 1 or CW-005A accepted.

P5 local evidence, with all Vitest commands bounded by `--no-file-parallelism --maxWorkers=1`:

- targeted staging API-client compatibility/strong-concurrency suite: `7/7`
- complete staging toolkit unit/static suite: `50/50`, `12/12` files
- Candidate-v5 scope comparison: `48` unchanged paths and exactly `3` approved modified paths
- staging toolkit lint/typecheck, protected gate, Prisma validate, secret scan, and `git diff --check`: `PASS`

## CW-005A-P6 — Node 22 Pinned HTTPS Transport Compatibility

Candidate v6 remains immutable with manifest SHA-256 `330675b17eb0bb0e899e251ef73bd9bc85e480f9c32b3c24d471fe30d736888a`. It was frozen before P6 and is not overwritten by this patch.

### P6 changed-entry count correction

An independent read-only baseline audit corrected the original P6 implementation-contract arithmetic without changing the P6 implementation or scope:

- Candidate v6 changed-entry count: `51`;
- Candidate-v6 paths remaining byte-identical: `47`;
- existing Candidate-v6 paths modified by P6: `4`;
- new changed entries introduced by P6: `3`;
- exact P6 delta: `7` paths;
- final changed-entry count: `54`.

The earlier expected value `53` was an implementation-contract counting error: `network-static-gate.test.ts` was incorrectly treated as an existing Candidate-v6 path, although Candidate v6 instead contained the distinct staging file `orchestration-static-gate.test.ts`. No eighth P6 path exists, and no repository drift, rollback, or additional Production source change was found.

`CORRECT_CHANGED_ENTRY_FORMULA=51+3=54`

`CW005A_P6_COUNT_EXPECTATION_53=CORRECTED_TO_54`

`CW005A_P6_COUNT_CORRECTION_AUDIT=PASS`


Both real E1 executions ended conservatively as `UNKNOWN / TRANSPORT_ERROR`. The generation-1 Successor `execute-once` call count was exactly `1`, its replay count was `0`, and Partner receipt count was `0`. The original and Successor `UNKNOWN` Attempts remain permanent; P6 does not rewrite or directly rerun either history.

The Node `22.23.1` root-cause probe established `DEFAULT_AUTO_SELECT_FAMILY=true` and showed that Node invoked the pinned lookup with `{"hints":32,"all":true}`. The previous scalar-only callback produced the exact native failure `ERR_INVALID_IP_ADDRESS` / `Invalid IP address: undefined`, which Production normalized to `TRANSPORT_ERROR`. A harmless fixed probe using `autoSelectFamily=false` and `family=4` completed with `HTTP 404` and `complete=true`. Formal root cause: `PINNED_LOOKUP_ALL_CALLBACK_INCOMPATIBILITY`.

P6 is a narrowly reviewed Production Transport compatibility exception:

- every request uses `agent:false`, so the exactly-once send owns a fresh TLS connection
- request-local `autoSelectFamily:false` and `family=pinnedAddressFamily` disable Happy Eyeballs without changing process-wide defaults
- the custom lookup returns exactly one pinned `{ address, family }` entry when `options.all === true`, and the pinned scalar address/family otherwise
- body transmission remains after `secureConnect` plus exact pinned `remoteAddress` verification and is guarded against a second send
- HTTPS/443/POST, TLS 1.2 minimum, certificate verification, original hostname/SNI, bounded timeout/response, no redirect/retry/proxy/HTTP fallback, unchanged safe error codes, and secret redaction remain intact
- request builder, DNS policy, credential resolver, response parser, Runtime orchestration, Prisma Schema, and Migration 1..40 remain unchanged

P6 is not deployed. No existing `UNKNOWN` Ticket was rerun, no generation-2 recovery was created, and no public API, Partner endpoint, or Staging database was accessed during implementation. A Candidate v7 may be frozen only after P6 Independent Human Review.

P6 local evidence, with all Vitest commands bounded by `--no-file-parallelism --maxWorkers=1`:

- HTTPS transport plus network static gate: `6/6`, `2/2` files
- protected-file gate: `5/5`
- API and staging toolkit typecheck: `PASS`
- targeted API and staging toolkit lint: `PASS`
- protected gate: `PASS` (`1` exact Transport source exception, `2` exact compatibility tests, `0` unapproved Runtime sources, `0` Production business sources)
- Prisma validate, secret scan, and `git diff --check`: `PASS`

### P6 Independent Human Review final acceptance

Independent Human Review completed on `2026-08-22` and reviewed both the accepted-base Production Transport diff and the exact Candidate-v6-relative delta.

The review confirmed:

- corrected candidate arithmetic `51 + 3 = 54`;
- exact P6 delta of `7` paths: `4` existing Candidate-v6 paths plus `3` new changed entries;
- exactly one Production Runtime source exception: `https-transport.ts`;
- `agent:false`, request-local `autoSelectFamily:false`, pinned `family`, and Node 22 `all=true` lookup-array compatibility;
- body transmission remains after verified `secureConnect` plus pinned `remoteAddress`, with a duplicate-send guard;
- exact protected-file allowlists fail closed for any second Runtime source, extra compatibility test, other Production source, Prisma Schema, or Migration;
- targeted Transport/static tests `6/6`, protected-gate tests `5/5`, API/staging typecheck, targeted lint, protected gate, Prisma validate, secret scan, and `git diff --check` all passed;
- no Public API, Partner, Staging database, Docker build, deployment, generation-2 recovery, commit, push, PR, or tag occurred during review.

This is substage acceptance for P6 only. It does not mark CW-005A final accepted. P6 remains undeployed, the original and generation-1 `UNKNOWN` Attempts remain permanent, and subsequent recovery must use a governed generation-2 Successor after Candidate-v7 deployment validation.

`CW005A_P6_INDEPENDENT_HUMAN_REVIEW=PASS`

`CW005A_P6_NODE22_TRANSPORT_HUMAN_REVIEW_ACCEPTED=PASS`

`CW005A_P6_READY_FOR_CANDIDATE_V7_FREEZE=PASS`

## Inherited CI baseline test assertion correction

GitHub CI #38 exposed an inherited database integration test assertion that fixed the repository-wide Migration count at `35`. The correction removes only that stale total-count assertion and retains the exact-once assertion for `20260808000100_cw004fd2a_execution_profile_foundation` together with all permission, FORCE-RLS, and schema-forbidden-model assertions.

- Production business source delta: unchanged
- P6 HTTPS Transport production delta: unchanged
- Prisma Schema changes: `0`
- Migration changes: `0`
- Migration directories / `migration.sql`: `40 / 40`
- database behavior changed: `NO`
- migrations added, removed, or edited: `NONE`

This inherited CI baseline test assertion correction does not constitute CW-005A final acceptance.

## CW-005A GHCR Test Release Infrastructure

This release-only infrastructure is bounded to the fully green GitHub CI #39 source baseline `74e138812d95139c0690a20f37e2edd4c6931472` and the `linux/amd64` platform. It prepares two test-release images:

- `ghcr.io/ylzmdmoon/omnicommerce-api`
- `ghcr.io/ylzmdmoon/omnicommerce-staging-partner-mock`

The registry digest is the authoritative image identity. Each release identity combines the exact Git commit SHA with its registry digest. GitHub provenance attestation remains enabled, and OCI registry attestation push remains enabled for each image. Artifact Metadata Storage Record creation is explicitly disabled with `create-storage-record: false`, and the workflow grants no `artifact-metadata` permission. Run-unique tags contain the Git SHA, workflow run ID, and run attempt; no `latest` tag is created.

- database migration executed by the release workflow: `NO`
- staging deployment executed by the release workflow: `NO`
- Production source changes: `0`
- Dockerfile changes: `0`
- Prisma Schema / Migration changes: `0 / 0`
- package visibility changed by this workflow: `NO`

GHCR publication is not yet claimed. This release-infrastructure definition does not claim CW-005A final acceptance.
