# CW-004F-D3B1 Governed Retry Eligibility & Authorization Foundation

Status: **CW-004F-D3B1 ACCEPTED — INDEPENDENT HUMAN REVIEW COMPLETE**

Date: 2026-08-10

Branch: `codex/cw-004f-d3b1-retry-authorization`

Required HEAD: `13d0affb17b404a51275d9225218722ac279fb40`

Accepted base tag: `cw-004f-d3a-human-reviewed-accepted-20260810`

## 1. Delivered boundary

D3B1 adds only governed Retry eligibility evidence and human Retry authorization. It does not send HTTP, query DNS, resolve credentials, call the D2B Transport, create an Execution Ticket or Attempt, consume an approval, or implement a successor execution.

The accepted source history remains immutable throughout the D3B1 lifecycle:

- original `CommerceExecutionTicket.status = RECONCILED_FAILED`;
- original `CommerceExecutionAttempt.status = UNKNOWN`;
- D3A `CommerceExecutionReconciliationCase.status = RESOLVED_FAILED`;
- D3A Evidence remains unchanged and append-only.

## 2. Migration and models

Exactly one Migration was added:

`20260810000100_cw004fd3b1_retry_authorization_foundation`

Migration count is `36 -> 37`; historical Migration changes are `0`.

New models:

- `CommerceExecutionRetryAuthorization` / `commerce_execution_retry_authorization`;
- `CommerceExecutionRetryEvidence` / `commerce_execution_retry_evidence`.

Authorization uniqueness is permanent for each tenant-scoped Ticket, Attempt, and D3A Reconciliation Case. Rejected and revoked histories cannot be replaced.

Authorization states are exactly:

`OPEN -> PENDING_REVIEW -> APPROVED | REJECTED`

and:

`APPROVED -> REVOKED`

`REJECTED` and `REVOKED` are permanent terminal states. There is no D3B1 `CONSUMED` state.

Retry Evidence is immutable version `1`, append-only, and uses only:

- source types: `PARTNER_PORTAL`, `PARTNER_SUPPORT`, `INTERNAL_SYSTEM`, `OPERATOR_OBSERVATION`;
- safety claims: `REMOTE_CONFIRMED_NOT_APPLIED`, `REMOTE_CONFIRMED_APPLIED`, `REMOTE_STATE_UNKNOWN`.

`observedAt` must be at or after the D3A Case `resolvedAt`. Strings are bounded, NFKC-normalized and control-character-safe; `sourceReference` is a restricted opaque ASCII reference.

## 3. Eligibility and conflict invariants

Approval requires all of the following under row locks and a repeated source-history check:

- Authorization is `PENDING_REVIEW`;
- at least one `PARTNER_PORTAL` or `PARTNER_SUPPORT` Evidence has `REMOTE_CONFIRMED_NOT_APPLIED`;
- no Evidence has `REMOTE_CONFIRMED_APPLIED`;
- source Ticket is still `RECONCILED_FAILED`;
- source Attempt is still `UNKNOWN`;
- source D3A Case is still `RESOLVED_FAILED`;
- Ticket/Attempt/Case tenant and identity bindings still match.

The server alone sets `safetyBasis = PARTNER_CONFIRMED_NOT_APPLIED`. An applied/not-applied conflict fails closed with `RETRY_SAFETY_EVIDENCE_CONFLICT`. Internal-only, operator-only, and unknown Evidence are insufficient for approval.

## 4. Database enforcement

The Migration provides database-level composite tenant FKs, permanent unique indexes, lifecycle and normalized-string `CHECK` constraints, initial/history guards, immutable Evidence guards, canonical Evidence Set consistency, source-history consistency, and deferred EntityRevision guards.

Canonical Evidence Set hashing uses Evidence UUID native ordering in PostgreSQL (`ORDER BY evidence."id"`) and a locale-independent UUID comparator in Node. The hash input is the canonical ordered set of Evidence `id` plus `contentHash`.

Every Authorization business version has `COMMERCE_EXECUTION_RETRY_AUTHORIZATION` EntityRevision evidence. Every Evidence create has version `1` `COMMERCE_EXECUTION_RETRY_EVIDENCE` EntityRevision evidence. Direct state jumps, fake safety basis, missing Revision, tenant/source mismatch, Evidence mutation/deletion, and count/hash mismatch are rejected.

## 5. Audit, Outbox, RLS and permissions

Events implemented:

- `commerce.execution.retry-authorization.opened.v1`;
- `commerce.execution.retry-authorization.evidence-recorded.v1`;
- `commerce.execution.retry-authorization.submitted.v1`;
- `commerce.execution.retry-authorization.reviewed.v1`;
- `commerce.execution.retry-authorization.revoked.v1`.

Audit/Outbox payloads are restricted to safe identifiers, states, safety facts, aggregate version and content hash. Evidence `summary`, all governance reasons, `sourceReference`, `externalReference`, D3A sensitive fields, endpoint/transport data, credentials, headers, bodies, leases and secrets are excluded.

Both new tables have `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, tenant policies using `platform_current_tenant_id()`, runtime grants, and RLS Manifest entries.

Dedicated permissions are:

- `commerce-execution-retry:view`;
- `commerce-execution-retry:record`;
- `commerce-execution-retry:review`.

Permission snapshot/inheritance is exclusively from `governance:manage`; commerce order, dispatch, runtime, execution config and reconciliation permissions do not inherit D3B1 permissions.

## 6. HTTP API

Implemented all eight operations across the six required paths:

- Ticket-scoped Open and GET;
- Authorization GET;
- Evidence POST and GET;
- Submit POST;
- Review POST;
- Revoke POST.

All commands use `executeIdempotentKernelCommand`, require `Idempotency-Key` and strong `If-Match`, and use strict request schemas. All GET and command resources return strong ETags and `Cache-Control: no-store`.

Open, Evidence, Submit, Review and Revoke replay tests reuse the original stale `If-Match`, identical request body and identical `Idempotency-Key`; each returns the original cached successful business result without another transition.

## 7. No-Network and No-Retry evidence

The D3B1 static gate passed and rejects network primitives, D2B Transport/DNS/Credential Resolver references, D2B execution command calls, and direct Execution Ticket/Attempt inserts in D3B1 production files.

HTTP tests override Transport, DNS and Credential Resolver with fail-fast fakes. Final Transport call count is `0`.

For the complete Open/Evidence/Submit/Approve/Revoke lifecycle:

- Execution Ticket count delta: `0`;
- Execution Attempt count delta: `0`;
- original Ticket: `RECONCILED_FAILED`, version `4`;
- original Attempt: `UNKNOWN`, version `3`;
- D3A Case: `RESOLVED_FAILED`, version `3`;
- permanent Attempt count for the original Ticket: `1`.

No Partner API or public Internet was accessed, and no successor Ticket was created.

## 8. Verification evidence

All Vitest commands used `--no-file-parallelism --maxWorkers=1`.

- D3B1 Database: `14/14` passed;
- D3B1 Permission snapshot: `2/2` passed;
- D3B1 HTTP: `7/7` passed;
- D3B1 API schemas/OpenAPI/No-Network-No-Retry: `8/8` passed;
- RLS Manifest: `14/14` passed;
- D3A Database regression: `15/15` passed;
- D3A HTTP regression: `9/9` passed;
- D3A No-Network/OpenAPI regression: `5/5` passed;
- D2B lightweight Static/Schema regression: `3/3` passed because no D2B production file was modified;
- database lint/typecheck: passed;
- API lint/typecheck: passed;
- `prisma validate`: passed;
- Fresh Replay: `37/37` passed;
- Fresh Drift: `No difference detected.`;
- Long Drift: `No difference detected.`.

Concurrency coverage includes permanent Authorization create, Evidence append, Evidence append versus Submit, concurrent Review, and Approve versus Reject. DB bypass coverage includes initial/source/state/history/uniqueness, append-only Evidence, canonical set mismatch, tenant composite FK behavior and missing Revision rollback.

Full repository CI was not run. The root `ci:check` delegates to repository-wide package test scripts whose Vitest worker count is not globally capped by the D3B1 contract; the task did not modify CI scripts merely to run this goal. All required targeted checks and regressions above used one worker.

## 9. Git discipline

- no Commit;
- no Push;
- no PR;
- no Tag;
- no D3B2 implementation;
- staging remains empty;
- HEAD remains the required accepted base commit.

Human review authority remains external to this implementation session. This document intentionally does not mark D3B1 `ACCEPTED`.

## Independent Human Review Final Acceptance

Date: 2026-08-10

D3B1通过独立Human Review。First Human Review中唯一Gate失败项为
Permission测试runner使用了错误文件名，属于review harness false negative，
不是production或test failure。随后在不修改任何代码、HEAD、staging或scope的情况下，
使用实际文件
`commerce-execution-retry-permissions.integration.test.ts`
独立重跑并通过2/2。

最终接受证据包括：D3B1 Database 14/14、API 8/8、HTTP 7/7、
Permission 2/2、D3A关键回归、RLS、D2B Static/Schema、Prisma状态；
No-Network和No-Execution Gate通过；Original Ticket、Attempt和D3A Case
历史状态保持不变，D3B1未创建Successor Ticket或第二个Attempt。
