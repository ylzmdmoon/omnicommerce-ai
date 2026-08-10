# CW-004F-D3B2A Successor Ticket Lineage & Authorization Consumption Foundation

Status: **CW-004F-D3B2A ACCEPTED — INDEPENDENT HUMAN REVIEW COMPLETE**

Date: 2026-08-10

Branch: `codex/cw-004f-d3b2a-successor-lineage`

Required HEAD: `3e91b2f972283f31cfb144edf432b35d92110736`

Base tag: `cw-004f-d3b1-human-reviewed-accepted-20260810`

## 1. Delivered boundary

D3B2A adds immutable Execution Ticket Lineage, consumes one governed `APPROVED` Retry Authorization, and creates exactly one new `QUEUED` but `HELD` Successor Ticket. It does not release that Successor, create its Attempt, send HTTP, query DNS, resolve credentials, call the D2B Transport, or implement a Worker, Scheduler, Poller, Retry, or D3B2B behavior.

The accepted source history remains unchanged after consumption:

- predecessor Ticket remains `RECONCILED_FAILED`, rowVersion `4`;
- predecessor Attempt remains `UNKNOWN`, rowVersion `3`;
- D3A Case remains `RESOLVED_FAILED`, rowVersion `3`.

## 2. Migration, uniqueness and model

Exactly one Migration was added:

`20260810000200_cw004fd3b2a_successor_ticket_lineage_foundation`

Migration count is `37 -> 38`; changes to the first 37 historical Migrations are `0`.

Ticket and Attempt single-column and tenant-composite per-Dispatch unique indexes are removed and replaced by ordinary `(organization_id, dispatch_id, created_at, id)` indexes. `CommerceExecutionAttempt.ticketId` and `(organizationId, ticketId)` remain unique, so one Ticket permanently has at most one Attempt.

The new `CommerceExecutionTicketLineage` model records:

- immutable tenant, Ticket and Dispatch identity;
- `kind = PRIMARY | SUCCESSOR`;
- `rootTicketId`, `predecessorTicketId`, and `retryAuthorizationId`;
- zero-based `generation`;
- `releaseState = RELEASED | HELD`;
- canonical `contentHash` and immutable creation time.

Database uniqueness enforces exactly one Lineage per Ticket, at most one Primary per Dispatch, at most one Successor per Authorization and predecessor, and at most one Ticket for each root/generation pair.

## 3. Primary, Successor and generation invariants

A Primary Lineage is exactly `PRIMARY + RELEASED`, generation `0`, with `rootTicketId = ticketId`, and null predecessor/Authorization. D1 Queue now creates the Primary Ticket, Primary Lineage, Ticket revision and Lineage revision in the same idempotent Kernel transaction.

A Successor Lineage is exactly `SUCCESSOR + HELD`, generation at least `1`, with non-null predecessor and Retry Authorization. Ticket, predecessor, root and Dispatch must share the same tenant and Dispatch; its frozen Dispatch version/content/manifest hashes must equal both predecessor and current queued Dispatch values. The Authorization must bind the predecessor and retain `PARTNER_CONFIRMED_NOT_APPLIED`.

Generation is derived as `predecessorLineage.generation + 1`, while root is inherited from `predecessorLineage.rootTicketId`. This preserves a linear future multi-generation shape without implementing generation-2 execution in D3B2A.

All pre-D3B2A Tickets are backfilled as deterministic `PRIMARY + RELEASED` Lineages without changing any Ticket state, rowVersion, ticketHash, or historical Ticket revision. Each backfilled Lineage receives a deterministic version-1 `COMMERCE_EXECUTION_TICKET_LINEAGE` revision derived from its corresponding Ticket version-1 revision metadata. The Migration fails closed if that source revision is missing.

## 4. Authorization consumption

`CommerceExecutionRetryAuthorizationStatus` adds terminal `CONSUMED`, with the only new transition `APPROVED -> CONSUMED`. `consumedAt`, normalized `consumptionReason`, and `successorTicketId` are all required only in `CONSUMED`.

`consumeCommerceExecutionRetryAuthorization` uses `executeIdempotentKernelCommand` and locks, in order: Authorization, predecessor Ticket, predecessor Attempt, D3A Case, predecessor Lineage, and Dispatch. It rechecks the exact source binding, terminal source states, governed safety basis, and frozen Dispatch snapshot before creating anything.

One transaction creates one version-1 `QUEUED` Successor Ticket with key `retry-{authorizationId}`, one version-1 `SUCCESSOR + HELD` Lineage, and Authorization version `5` in `CONSUMED`. It writes exactly three EntityRevisions, three Audit events and three Outbox events. The fixed-key replay with the original stale `If-Match` returns the first result and produces no second transition or record.

Concurrent Consume has one winner and exactly one Successor. Consume versus Revoke locks the same Authorization and has exactly one legal winner: either `CONSUMED + one Successor` or `REVOKED + zero Successor`.

## 5. Execution and compatibility gates

D2B Claim now requires the Ticket's matching Lineage to be `RELEASED`. A missing Lineage or `SUCCESSOR + HELD` fails closed as `EXECUTION_TICKET_NOT_RELEASED` before Attempt creation. The database Attempt insert guard independently enforces the same release condition.

Concurrent Claim calls against a Held Successor all fail, the Successor Attempt count remains `0`, and HTTP test Transport call count remains `0`. D2B Transport, DNS, Credential Resolver, request builder, response parser, lease, IN_FLIGHT ordering and UNKNOWN behavior were not modified.

D1 external compatibility remains intact: Dispatch reads and cancellation explicitly select the `PRIMARY` Lineage Ticket, and the existing external `executionTicket` field never selects a Successor arbitrarily. Queue replay creates no duplicate Primary Lineage.

## 6. Database enforcement and governance

The Migration adds composite tenant foreign keys, checks, partial/permanent unique indexes, immutable Lineage UPDATE/DELETE guards, insert/source guards, exact-one deferred Ticket/Lineage consistency, deferred consumption synchronization, and deferred EntityRevision verification.

Direct database bypass tests reject:

- a second Primary and a second Ticket without Lineage;
- forged Successor `RELEASED`, root, generation, predecessor, Dispatch, Authorization, or tenant bindings;
- a second Successor for the same Authorization/predecessor;
- missing Lineage EntityRevision;
- a Successor while Authorization remains non-`CONSUMED`;
- `CONSUMED` Authorization without its matching Successor;
- direct Held Successor Attempt insertion;
- every Lineage UPDATE and DELETE.

Audit/Outbox payloads use only the approved identifier/state/version/hash/safety allowlist. `consumptionReason`, all D3B1 Evidence and governance text, D3A text, endpoint/IP, credentials, bodies, headers, lease values and secrets are excluded.

The Lineage table has `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, a tenant policy using `platform_current_tenant_id()`, runtime grants, and an RLS Manifest entry. `commerce-execution-retry:consume` is snapshotted only from `governance:manage`; Retry record/review, runtime, Dispatch and order permissions do not inherit it.

## 7. HTTP API and static safety

Implemented:

- `POST /api/v1/commerce-execution-retry-authorizations/{authorizationId}/consume` with authentication, `commerce-execution-retry:consume`, `Idempotency-Key`, strong `If-Match`, strict `consumptionReason`, strong ETag and `Cache-Control: no-store`;
- `GET /api/v1/commerce-execution-tickets/{ticketId}/lineage` with `commerce-execution-retry:view`, strong immutable v1 ETag, `Cache-Control: no-store`, tenant isolation and safe fields only.

The D3B2A static gate rejects network primitives, D2B Transport/DNS/Credential Resolver calls, execution command calls, direct Successor Attempt creation and release mutations in D3B2A production files. HTTP tests use fail-fast fakes and observed zero Transport calls. No Partner API or public Internet was accessed.

## 8. Independent Human Review Fix 1 — Populated Migration Backfill Product Bug

The first independent Human Review identified a real populated-upgrade defect: the Primary Lineage Revision backfill inserted into `platform_entity_revision` without supplying its required `id`, causing PostgreSQL `23502` through Prisma `P3018`. Migration 38 now explicitly generates that Revision identifier with the already-supported `gen_random_uuid()` function. No table default, extension, Lineage identity, or other frozen backfill behavior changed.

The test `upgrades a populated Migration 37 database and backfills one immutable Primary Lineage with its exact Revision` now performs a real populated upgrade:

- it deploys exactly Migrations `1..37` to an independent temporary PostgreSQL database;
- it creates one real historical `QUEUED` Execution Ticket with one valid version-1 `COMMERCE_EXECUTION_TICKET` EntityRevision;
- it disconnects the client and applies Migration 38 through the normal `prisma migrate deploy` path;
- Migration 38 succeeds and the applied Migration count becomes `38`;
- exactly one `PRIMARY + RELEASED`, generation-0, root-self Lineage is backfilled with `lineage.id = ticket.id`;
- exactly one version-1 `COMMERCE_EXECUTION_TICKET_LINEAGE` EntityRevision is created with a non-null UUID `id`;
- the Lineage Revision `payloadHash` equals both `cw004fd3b2a_lineage_payload_hash(lineage)` and the Node canonical payload hash;
- the complete Ticket row and its original EntityRevision array compare exactly equal before and after the upgrade, proving unchanged status, rowVersion, Ticket/Dispatch hashes, timestamps, version and payload hash;
- Ticket, Attempt, D3A Case and Retry Authorization count deltas are all `0`; Lineage and Lineage Revision deltas are both `1`, equal to the pre-existing Ticket count.

The recommended missing-Ticket-Revision negative upgrade test was not added. Producing a committed Migration 37 Ticket without its required version-1 Revision would require deliberately bypassing the accepted deferred revision guard, which is outside this narrowly scoped product bug fix. The Migration's existing fail-closed check remains unchanged.

After the Migration SQL fix, Fresh Replay passed `38/38`, Fresh Drift returned `No difference detected.`, and Long Drift returned `No difference detected.`.

## 9. Verification evidence

All Vitest commands used `--no-file-parallelism --maxWorkers=1`.

- D3B2A Database: `12/12` passed, including the real populated Migration `37 -> 38` upgrade;
- D3B2A Permission snapshot: `2/2` passed;
- D3B2A/D3B1 HTTP: `8/8` passed, including Consume validation, replay, Held Claim and redaction;
- D3B2A schemas/OpenAPI/No-Network-No-Attempt: `5/5` passed;
- D1 Database regression: `21/21` passed;
- D2B Database/Permission regression: `10/10` passed;
- D2B HTTP regression: `10/10` passed;
- D2B Runtime/Static regression: `45/45` passed;
- D3A Database regression: `15/15` passed;
- D3A HTTP regression: `9/9` passed;
- D3A schemas/OpenAPI/No-Network regression: `7/7` passed;
- D3B1 Database/Permission regression: `16/16` passed;
- D3B1 schemas/OpenAPI/No-Network-No-Retry regression: `8/8` passed;
- RLS Manifest: `14/14` passed;
- Contracts, database and API lint/typecheck: passed;
- `prisma validate`: passed;
- Fresh Replay: `38/38` passed;
- Fresh Drift: `No difference detected.`;
- Long Drift: `No difference detected.`.

The full repository CI was not run. Its recursive workspace scripts do not provide a task-level guarantee that every Vitest invocation is capped at one worker, so this goal did not modify CI merely to run it. All required targeted tests and regressions used one worker.

## 10. Git discipline and review authority

- Branch remains `codex/cw-004f-d3b2a-successor-lineage`;
- HEAD remains `3e91b2f972283f31cfb144edf432b35d92110736`;
- staging remains empty;
- no Commit, Push, PR or Tag was created;
- no Successor Attempt or Successor release was created;
- D3B2B was not started.

Human review authority remains external to this implementation session.

## Independent Human Review Final Acceptance

Date: 2026-08-10

CW-004F-D3B2A通过独立Human Review。

First Human Review确认主体架构、D1 Primary兼容、D2B RELEASED gate、
Consume/CONSUMED治理、No-Network、No-Successor-Attempt、并发与数据库
完整性均成立，但发现Historical Primary Lineage backfill缺少真实
Migration 37 populated-upgrade证明。

Human Review Fix 1随后建立真实Migration 37历史Ticket场景，并因此发现
Migration 38 Primary Lineage Revision backfill漏写
platform_entity_revision.id，真实产生PostgreSQL 23502。

当前尚未Accepted的Migration 38已窄修复为显式使用gen_random_uuid()
生成Revision id。修复后真实populated Migration 37 -> 38升级通过：
原Ticket及原Ticket EntityRevision完全不变，仅新增一个
PRIMARY + RELEASED generation-0 Lineage及其version-1 EntityRevision，
DB与Node payload hash一致。

修复后的Fresh Replay为38/38；Fresh Drift和Long Drift均为
No difference detected。最终独立Human Re-Review再次通过真实
populated 37 -> 38升级、D3B2A Database 12/12、database typecheck、
Prisma validate及Git安全审计。

D3B2A仍未Release Successor、未创建Successor Attempt、未产生Retry网络
副作用，D3B2B未启动。
