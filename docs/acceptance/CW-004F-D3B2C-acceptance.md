# CW-004F-D3B2C Strict Successor Retry Execution & End-to-End Recovery

Status: **CW-004F-D3B2C ACCEPTED — INDEPENDENT HUMAN REVIEW COMPLETE**

Date: 2026-08-11

Branch: `codex/cw-004f-d3b2c-successor-retry-execution`

Required HEAD: `8934aa73ff2768448cde5233689f56e6e18f8734`

Base tag: `cw-004f-d3b2b-human-reviewed-accepted-20260810`

## 1. Delivered boundary

D3B2B Release remains the technical arming boundary: it changes a governed Successor Lineage to `SUCCESSOR + RELEASED + v2` while leaving the Ticket `QUEUED` and Attempt count `0`.

D3B2C permits that released Successor to enter the existing D2B `POST /api/v1/commerce-execution-tickets/{ticketId}/execute-once` path only after strict source, Profile and request-equivalence checks. There is no parallel retry-execution API. Release permission remains separate from `commerce-execution-runtime:execute`.

The execution path continues to use the permanent one-Attempt-per-Ticket model and the accepted sequence:

`CLAIMED -> request/DNS/credential preflight -> IN_FLIGHT database commit -> HTTPS Transport -> SUCCEEDED | FAILED | UNKNOWN`

No automatic Retry, Worker, Scheduler, Poller, Backoff, remote status query or generation-2 execution was added.

## 2. Migration and database gate

Exactly one Migration is added:

`20260811000100_cw004fd3b2c_strict_successor_retry_execution`

Migration count changes from `39 -> 40`; changes to the first 39 historical Migrations are `0`. Prisma schema shape is unchanged.

Migration40 replaces only `cw004fd2b_attempt_insert_guard()`. The PRIMARY branch retains the existing D2B source/Profile checks. The SUCCESSOR branch additionally requires, before Attempt insertion:

- `QUEUED` Successor Ticket with `SUCCESSOR + RELEASED + v2` Lineage and complete release metadata;
- `CONSUMED` Retry Authorization bound to that Successor and `PARTNER_CONFIRMED_NOT_APPLIED` safety basis;
- `RECONCILED_FAILED` predecessor Ticket, its permanent `UNKNOWN` Attempt and its `RESOLVED_FAILED` D3A Case;
- exact tenant, predecessor, root/generation and Dispatch bindings;
- Successor, predecessor and current frozen Dispatch version/content/manifest equality;
- predecessor `networkStartedAt`, `requestBodyHash` and `requestBytes` all present;
- exactly one current ACTIVE Profile for the Dispatch target/operation;
- new Attempt Profile id/version/contentHash/requestBuilderKey/responseParserKey exactly equal to both the predecessor Attempt and current ACTIVE Profile.

Direct database tests reject Profile id/version/contentHash/builder/parser mismatch, non-current Profile identity, invalid Authorization/source bindings or state, predecessor/Attempt/Case state drift, wrong predecessor, Dispatch drift, incomplete predecessor execution metadata, HELD Successor and cross-tenant source. Per-Ticket Attempt uniqueness remains permanent; per-Dispatch execution history can contain one Attempt for each generation Ticket.

## 3. Strict Profile equivalence and replay separation

For a first Successor Attempt, the service and Claim transaction independently compare the predecessor frozen Profile tuple:

`executionProfileId + executionProfileVersion + executionProfileContentHash + requestBuilderKey + responseParserKey`

against the sole current ACTIVE Profile. A new ACTIVE Profile with identical outward configuration but a different id fails with `RETRY_EXECUTION_PROFILE_CHANGED`; Attempt delta and Transport delta are both `0`.

The first-Attempt preclaim gate is skipped when a permanent Attempt already exists. Consequently, Profile changes after a successful execution do not invalidate fixed-key cached command replay, terminal different-key replay, `CLAIMED` lease recovery or accepted `IN_FLIGHT -> UNKNOWN` recovery.

## 4. Request baseline and semantic equivalence

The accepted `commerce.dispatch.manifest.v1` request builder is reused unchanged. Before Claim, D3B2C reconstructs a predecessor shadow request from the predecessor Ticket, the same frozen Dispatch and stable ACTIVE lines using the predecessor Attempt's `requestBuilderKey`.

The shadow request must satisfy:

- `shadow.bodyHash == predecessorAttempt.requestBodyHash`;
- `shadow.bytes == predecessorAttempt.requestBytes`.

A mismatch returns `409 RETRY_REQUEST_BASELINE_MISMATCH` before Attempt creation or Transport.

The Successor request is built from the same inputs except the Successor Ticket. Both canonical JSON bodies must carry their own Ticket id in `executionKey`. After replacing only `executionKey` with `<EXECUTION_KEY>`, their canonical strings and normalized semantic SHA-256 must be identical. Any other difference returns `RETRY_REQUEST_SEMANTIC_MISMATCH` before Attempt or Transport.

Predecessor and Successor request body hashes are intentionally different because their `executionKey` values differ. The post-Claim gate reconstructs both requests again, rechecks the predecessor stored hash/bytes baseline and verifies that the Successor hash/bytes match the preclaim result before DNS resolution.

The actual Transport request uses both `ticketId = Successor Ticket.id` as the remote `Idempotency-Key` and `body.executionKey = Successor Ticket.id`; it never reuses the predecessor Ticket id.

## 5. Generation-1 success and replay

The end-to-end success test creates a real governed chain:

`Primary UNKNOWN -> D3A RESOLVED_FAILED -> D3B1 APPROVED -> D3B2A CONSUMED -> generation-1 HELD -> D3B2B RELEASED -> D2B execute-once`

The injected Transport is called exactly once and returns deterministic success. Final state is:

- Primary Ticket remains `RECONCILED_FAILED`;
- Primary Attempt remains `UNKNOWN`;
- original D3A Case remains `RESOLVED_FAILED`;
- original D3B1 Authorization remains `CONSUMED`;
- generation-1 Successor Ticket is `SUCCEEDED`;
- generation-1 Attempt is `SUCCEEDED / REMOTE_SUCCESS` with the parsed external reference;
- Primary Attempt count is `1`, Successor Attempt count is `1`, and same-Dispatch Attempt count is `2`.

Fixed-key replay with the original `If-Match: "v1"` returns the cached terminal result. A different-key terminal call also returns the permanent Attempt. Both keep Transport count at `1` and do not add a second Attempt, EntityRevision, Audit event, Outbox event or business transition.

## 6. Ambiguity and recursive generation-2 recovery

An injected post-`IN_FLIGHT` transport ambiguity produces exactly one generation-1 send and leaves the generation-1 Ticket and Attempt `UNKNOWN`, with non-null `networkStartedAt` and `requestBodyHash`. It is never automatically retried.

The test then invokes the real governed layers: D3A opens a Case, records FAILED Evidence and resolves FAILED; D3B1 records authoritative Partner `REMOTE_CONFIRMED_NOT_APPLIED` Evidence, submits and approves; D3B2A consumes the Authorization; D3B2B releases the resulting Successor.

The generation-2 result is `QUEUED + SUCCESSOR + RELEASED v2`, generation `2`, rooted at the original Primary Ticket and with the generation-1 Ticket as predecessor. Its Authorization is bound to generation 1 and is `CONSUMED`; its Attempt count remains `0`. This proves recursive recovery lineage without automatically executing generation 2.

## 7. Concurrency, recovery and protected boundaries

Same-key and different-key concurrent `execute-once` calls produce one permanent Successor Attempt and at most one Transport send. Database concurrency tests independently preserve the unique Attempt invariant.

Successor `CLAIMED` lease expiry reclaims the same Attempt. Expired `IN_FLIGHT` becomes `UNKNOWN / IN_FLIGHT_LEASE_EXPIRED` without resend. No terminal Attempt is made sendable again.

Static gates prove zero diff for:

- `request-builder.ts`;
- `https-transport.ts`;
- `dns-policy.ts`;
- `credential-resolver.ts`;
- `response-parser.ts`.

The new retry-equivalence production module contains no network primitive. D2B HTTPS/TLS, DNS pinning, credential resolution, secureConnect address verification, no-redirect behavior, response parsing and post-commit Transport boundary remain unchanged. Tests used only injected fakes and local PostgreSQL; no Partner API or public Internet was accessed.

## 8. Populated Migration 39 -> 40 proof

The test `upgrades a populated Migration 39 RELEASED Successor graph without changing any business row or Revision` deploys exactly Migrations `1..39` to an independent temporary PostgreSQL database, then creates:

- one Primary Ticket and one `UNKNOWN` Primary Attempt;
- one `RESOLVED_FAILED` D3A Case;
- one `CONSUMED` D3B1 Authorization;
- one generation-1 `QUEUED` Successor with `SUCCESSOR + RELEASED + v2` Lineage and Attempt count `0`.

It snapshots all organization Tickets, Attempts, Cases, Authorizations, Lineages and EntityRevisions, disconnects, applies Migration40 through the normal Prisma migration runner, reconnects and compares the complete ordered snapshots. Before and after counts are respectively Tickets `2`, Attempts `1`, Cases `1`, Authorizations `1`, Lineages `2`, with the full Revision collection exactly equal. Every status, version, hash, identity and timestamp remains unchanged; the released Successor still has Attempt count `0`. Only the database guard function changes.

## 9. Verification evidence

Every Vitest command used `--no-file-parallelism --maxWorkers=1`.

- D3B2C Database, including populated `39 -> 40`: `7/7` passed;
- D3B2C HTTP: `6/6` passed;
- D3B2C request-equivalence unit: `3/3` passed;
- D3B2C protected-component static gate: `1/1` passed;
- D3B2A Database regression: `12/12` passed;
- D3B2A Permission regression: `2/2` passed;
- D3B2B Database regression: `8/8` passed;
- D3B2B Permission regression: `2/2` passed;
- D3A Database regression: `15/15` passed;
- D3B1 Database regression: `14/14` passed;
- D3B1 Permission regression: `2/2` passed;
- D2B Database regression: `8/8` passed;
- D2B Permission regression: `2/2` passed;
- D2B HTTP regression: `10/10` passed;
- D2B Runtime/Static regression: `45/45` passed;
- D1 key Database regression: `21/21` passed;
- RLS Manifest regression: `14/14` passed;
- contracts, database and API lint/typecheck: passed;
- `prisma validate`: passed;
- Fresh Replay: `40/40` passed;
- Fresh Drift: `No difference detected.`;
- Long Drift: `No difference detected.`;
- `git diff --check`: passed.

Full repository CI was not run because the repository-wide orchestration does not provide a task-level guarantee that every worker is bounded. CI scripts were not changed. All required targeted tests and regressions ran with one Vitest worker.

## 10. Git discipline and review authority

- Branch remains `codex/cw-004f-d3b2c-successor-retry-execution`;
- HEAD remains `8934aa73ff2768448cde5233689f56e6e18f8734`;
- staging remains empty;
- no Commit, Push, PR or Tag was created;
- no automatic Retry, Worker, Scheduler or Poller was added;
- D3B2C does not access a real Partner API or public Internet.

Human review authority remains external to this implementation session.

## Independent Human Review Final Acceptance

Date: 2026-08-11

CW-004F-D3B2C通过独立Human Review。

Human Review确认Strict Successor Retry在首次Attempt创建前完成
governed source、frozen Profile与request baseline检查；Claim后再次
完成request semantic equivalence验证，随后才进入DNS、Credential、
IN_FLIGHT DB commit与HTTPS Transport。

Accepted执行顺序为：

preclaim equivalence
-> claim
-> postclaim equivalence
-> DNS
-> credential
-> IN_FLIGHT DB commit
-> HTTPS send

Successor Retry保持原D2B永久Attempt、one-Ticket-one-Attempt、
IN_FLIGHT-before-send和UNKNOWN conservative semantics。

Request equivalence确认：
Predecessor stored request hash/bytes可以由当前Accepted Builder基于
Frozen Dispatch重新构造；Successor与Predecessor仅允许executionKey
不同，Remote Idempotency-Key与executionKey均使用Successor Ticket id。

Migration40只扩展D2B Attempt insert guard。PRIMARY保持Accepted D2B
语义；SUCCESSOR额外要求RELEASED v2 Lineage、CONSUMED Authorization、
PARTNER_CONFIRMED_NOT_APPLIED、RECONCILED_FAILED predecessor、
UNKNOWN predecessor Attempt、RESOLVED_FAILED Case、Frozen Dispatch及
exact Profile tuple。

Human Review进一步证明generation-1可以真实经过Fake/Injected
Transport exactly once并进入SUCCEEDED或UNKNOWN；UNKNOWN generation-1
可以重新经过D3A、D3B1、D3B2A和D3B2B形成RELEASED generation-2，
且generation-2 Attempt count仍为0，不会自动执行。

第一次Human Review最终Gate中的若干FAIL为review-harness false
negative：函数名大小写匹配错误、Static测试文件实际为3/3而非1/1、
D2B HTTP筛选实际为16/16（Legacy D2B 10 + D3B2C 6），以及Migration
39筛选匹配了多个测试。Correction Review使用精确名称和精确Migration
测试重新确认：

D3B2C_EXECUTION_ORDER=PASS
PERMANENT_ATTEMPT_REPLAY_SEPARATION=PASS
Populated Migration39->40 exact test=1/1 PASS
Git invariants unchanged

最终Correction：
CW004FD3B2C_HUMAN_REVIEW_CORRECTION=PASS。

未访问真实Partner或Public Internet；
所有Successor网络执行验收使用Fake/Injected Transport。
