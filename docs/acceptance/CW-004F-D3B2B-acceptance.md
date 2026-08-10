# CW-004F-D3B2B Governed Successor Release Foundation

Status: **CW-004F-D3B2B ACCEPTED — INDEPENDENT HUMAN REVIEW COMPLETE**

Date: 2026-08-10

Branch: `codex/cw-004f-d3b2b-successor-release`

Required HEAD: `eece08fdb9d923b64f03c03d5d22874fd5d3274c`

Accepted base tag: `cw-004f-d3b2a-human-reviewed-accepted-20260810`

## 1. Delivered boundary

D3B2B implements only the governed release of one already-existing `QUEUED` Successor Ticket Lineage:

`SUCCESSOR + HELD + v1 -> SUCCESSOR + RELEASED + v2`

The Successor Ticket remains `QUEUED`; its Attempt count remains `0`. The predecessor Ticket remains `RECONCILED_FAILED`, its sole Attempt remains `UNKNOWN`, the D3A Case remains `RESOLVED_FAILED`, and the D3B1 Retry Authorization remains `CONSUMED` with `PARTNER_CONFIRMED_NOT_APPLIED`.

No Release production path calls `execute-once`, claims or creates an Attempt, resolves DNS or credentials, invokes Transport, sends HTTP, queries a Partner, or adds a Worker, Scheduler, Poller, Backoff or automatic Retry.

## 2. Migration and Lineage lifecycle

Exactly one Migration is added:

`20260810000300_cw004fd3b2b_governed_successor_release`

Migration count changes from `38 -> 39`; changes to the first 38 historical Migrations are `0`.

`CommerceExecutionTicketLineage` adds:

- `rowVersion`, defaulting to business version `1`;
- nullable `releasedAt`;
- nullable normalized `releaseReason`;
- nullable tenant-composite `releasedByMemberId` pointing to `OrganizationMember`.

The database shape permits exactly:

- `PRIMARY + RELEASED + v1` with null release metadata;
- `SUCCESSOR + HELD + v1` with null release metadata;
- `SUCCESSOR + RELEASED + v2` with all release metadata present.

The history guard permits only the single Successor transition above. PRIMARY updates, HELD-to-HELD mutations, malformed release writes, RELEASED-to-HELD, second release, identity mutation and every DELETE remain forbidden.

## 3. Canonical compatibility and EntityRevision

The canonical Lineage representation is status-aware. Every v1 Lineage retains the exact accepted D3B2A content object, `contentHash`, aggregate version `1` payload hash and existing EntityRevision. Only v2 adds `releasedAt`, normalized `releaseReason` and `releasedByMemberId` to canonical business content.

A successful Release increments only Lineage `rowVersion` from `1` to `2`, recalculates its content hash and writes exactly one `COMMERCE_EXECUTION_TICKET_LINEAGE` EntityRevision version `2`. The deferred revision guard rejects a release lacking that exact Revision or payload hash.

## 4. Governed Release command

`releaseCommerceExecutionSuccessorTicket` uses `executeIdempotentKernelCommand`, a strong expected Lineage version and normalized `releaseReason`. It resolves `releasedByMemberId` exclusively from the current tenant actor and requires that actor to be an `ACTIVE` organization member.

The command locks and revalidates, in deterministic order:

1. Successor Ticket;
2. Successor Lineage;
3. Retry Authorization;
4. predecessor Ticket;
5. predecessor Attempt;
6. D3A Reconciliation Case;
7. frozen Dispatch.

It requires the exact `QUEUED` Successor, `HELD` Lineage, `CONSUMED` Authorization and successor binding, `PARTNER_CONFIRMED_NOT_APPLIED` safety basis, `RECONCILED_FAILED` predecessor, `UNKNOWN` predecessor Attempt, `RESOLVED_FAILED` Case and matching tenant/Dispatch graph. Successor, predecessor and current Dispatch version/content/manifest snapshots must remain identical.

Fixed-key replay with the original stale `If-Match: "v1"` returns the first `200 / "v2"` result without a v3 Lineage, second Revision, Audit, Outbox, Ticket change or Attempt.

## 5. Database enforcement and concurrency

Migration39 supplies lifecycle CHECKs, tenant-composite member FK, the sole-transition history guard, source revalidation, immutable identity enforcement, deferred Lineage/Authorization synchronization and exact EntityRevision validation.

Database tests reject wrong rowVersion; missing `releasedAt`, `releaseReason` or `releasedByMemberId`; unsafe reason; cross-tenant actor; invalid Authorization state/binding; invalid predecessor status; non-UNKNOWN Attempt; non-RESOLVED_FAILED Case; frozen Dispatch drift; missing v2 Revision; PRIMARY/history mutation; and terminal reversal or second release.

Concurrent Release has exactly one business winner. The final Lineage is `RELEASED v2`, has exactly v1 and v2 Revisions, one release Audit and one release Outbox event, and zero Successor Attempts.

HELD Claim remains fail-closed. After Release, the database eligibility condition is proven without invoking production Claim, so D3B2B leaves no permanent Successor Attempt; actual post-release claiming remains outside this phase.

## 6. Permission, API, RLS and safe events

The new permission `commerce-execution-retry:release` is registered and snapshotted only from `governance:manage`. Retry view/record/review/consume, Runtime execute and Dispatch permissions do not inherit it. HTTP tests prove Runtime execute without Retry release cannot Release, while Retry release without Runtime execute cannot call `execute-once`.

Implemented:

- `POST /api/v1/commerce-execution-tickets/{ticketId}/release` with authentication, `commerce-execution-retry:release`, `Idempotency-Key`, strong `If-Match`, strict `{ releaseReason }`, strong v2 ETag and `Cache-Control: no-store`;
- extended `GET /api/v1/commerce-execution-tickets/{ticketId}/lineage` with version, release timestamp, releasing member and view-protected release reason, plus strong version ETag and `no-store`.

The Release command response omits `releaseReason` and `releasedByMemberId`. It also exposes no lease, credential, endpoint, address, request/response body, header, D3A/D3B1 internal detail or secret.

Audit action `COMMERCE_EXECUTION_SUCCESSOR_RELEASED` and Outbox event `commerce.execution.ticket-lineage.released.v1` contain only identifiers, Lineage shape/state, generation, aggregate version and content hash. They do not contain release reason or any D3A/D3B1/Execution sensitive content.

The existing Lineage table remains `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, tenant-policy protected and present in the RLS Manifest. No new table is introduced.

## 7. Populated Migration 38 -> 39 proof

The test `upgrades populated Migration 38 PRIMARY RELEASED v1 and SUCCESSOR HELD v1 without hash, Revision or Ticket drift` deploys exactly Migrations `1..38` to an independent temporary PostgreSQL database, creates a real governed graph containing:

- one `PRIMARY + RELEASED + v1` Lineage;
- one predecessor `RECONCILED_FAILED` Ticket and `UNKNOWN` Attempt;
- one `RESOLVED_FAILED` D3A Case;
- one `CONSUMED` D3B1 Authorization;
- one `QUEUED` Successor with `SUCCESSOR + HELD + v1` Lineage and zero Successor Attempts.

It then disconnects, applies Migration39 through the normal Prisma migration runner and reconnects. Both Lineages receive only the schema defaults `rowVersion=1` and null release metadata. Their ids, identity fields, release state, `contentHash`, creation time and exact v1 EntityRevisions remain unchanged. Both Tickets and the predecessor Attempt, Case and Authorization remain byte-for-object equal. Ticket, Attempt, Case, Authorization, Lineage and Lineage Revision count deltas are all `0`.

## 8. Verification evidence

All Vitest commands used `--no-file-parallelism --maxWorkers=1`.

- D3B2B Database, including populated `38 -> 39`: `8/8` passed;
- D3B2B Permission snapshot: `2/2` passed;
- Retry/Lineage HTTP including D3B2B Release: `9/9` passed;
- Lineage schemas/OpenAPI/No-Network-No-Attempt: `7/7` passed;
- D3B2A Database regression: `12/12` passed;
- D3B2A Permission regression: `2/2` passed;
- D2B Database/Permission regression: `10/10` passed;
- D2B HTTP regression: `10/10` passed;
- D2B Runtime/Static regression: `45/45` passed;
- D1 key Database regression: `21/21` passed;
- RLS Manifest regression: `14/14` passed;
- contracts/database/API lint and typecheck: passed;
- `prisma validate`: passed;
- Fresh Replay: `39/39` passed;
- Fresh Drift: `No difference detected.`;
- Long Drift: `No difference detected.`;
- `git diff --check`: passed.

Full repository CI was not run because the repository-wide orchestration does not establish a task-level guarantee that every worker is bounded. This goal did not modify CI to accommodate the task. All required targeted suites and regressions used one worker.

## 9. Git and review authority

- Branch remains `codex/cw-004f-d3b2b-successor-release`;
- HEAD remains `eece08fdb9d923b64f03c03d5d22874fd5d3274c`;
- staging remains empty;
- no Commit, Push, PR or Tag was created;
- no Successor Attempt was created by D3B2B tests or production Release;
- no Partner API or public Internet was accessed;
- D3B2C was not started.

Acceptance authority remains external to this implementation session.

## Independent Human Review Final Acceptance

Date: 2026-08-10

CW-004F-D3B2B通过独立Human Review。

Human Review确认：
- Migration 38 -> 39 populated upgrade保持PRIMARY RELEASED v1和SUCCESSOR HELD v1的历史contentHash、EntityRevision与Ticket状态不漂移；
- SUCCESSOR HELD v1 -> RELEASED v2是唯一合法Lineage业务Transition；
- Release重新验证CONSUMED Authorization、PARTNER_CONFIRMED_NOT_APPLIED safety basis、RECONCILED_FAILED predecessor、UNKNOWN Attempt、RESOLVED_FAILED D3A Case及Frozen Dispatch；
- Release与runtime execute权限相互独立；
- Release idempotency、concurrency、DB bypass、v2 Revision、Audit/Outbox与RLS全部通过；
- Release本身不创建Execution Attempt，不发送网络请求。

第一次Human Review脚本最终Gate显示FAIL，仅因为D3B2A regression和D3B2B tests现在位于同一个20-test文件中：
实际Vitest结果为20/20 PASS，其中12个D3B2A tests和8个D3B2B tests全部通过；
review harness仍寻找字面量“Tests 12 passed”，因此COUNT_FOUND=1。
该项属于review-harness false negative，不是产品或测试失败。

Architecture clarification:

D3B2B Release is the technical execution-eligibility / arming boundary.
Release itself does not create an Attempt or send network traffic.
Once a Successor is RELEASED, the existing D2B execute-once path may
execute it when the caller is separately authorized with
commerce-execution-runtime:execute.

Therefore D3B2C is Successor Retry Execution & End-to-End Acceptance,
not another execution-eligibility gate.
