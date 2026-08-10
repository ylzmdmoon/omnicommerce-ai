# CW-004F-D3A Execution Reconciliation Foundation 验收记录

Status: CW-004F-D3A ACCEPTED — INDEPENDENT HUMAN REVIEW COMPLETE

Branch: `codex/cw-004f-d3a-reconciliation-foundation`

Base: `41afc3eb8b30044000639da8edbb4e6cc8cdd902`

Accepted Base Tag: `cw-004f-d2b-human-reviewed-accepted-20260809`

Date: 2026-08-09

## 1. 实施边界

D3A为D2B产生的UNKNOWN Execution建立人工治理型Reconciliation Foundation。UNKNOWN不等于FAILED，
不允许Retry、第二个Attempt或再次发送HTTP。D3A没有引入自动远端查询、Worker、Scheduler、Backoff、
Polling、Reconciliation Bot或Compensation。

现有D2B Exactly-Once安全边界保持不变：一个Ticket永久最多一个Attempt；Attempt一旦UNKNOWN永久保持
UNKNOWN；Reconciliation只在新的Case和Evidence证明层改变Ticket的治理终态。

## 2. Ticket、Case与Attempt状态

Ticket新增`RECONCILED_SUCCEEDED`和`RECONCILED_FAILED`。唯一新增合法迁移为：

- `UNKNOWN -> RECONCILED_SUCCEEDED`
- `UNKNOWN -> RECONCILED_FAILED`

两个Reconciled状态均为永久Terminal。Case状态机仅为：

- `OPEN -> RESOLVED_SUCCEEDED`
- `OPEN -> RESOLVED_FAILED`

一个Ticket永久最多一个`CommerceExecutionReconciliationCase`，一个Attempt也永久最多一个Case。Case仅能
在绑定Ticket和唯一Attempt均为UNKNOWN时创建，创建Case不改变Ticket状态。

Resolution事务按Case、Ticket、Attempt锁定并重新验证全部绑定关系、UNKNOWN状态和Evidence Set。成功时
Case和Ticket同步进入匹配的Terminal状态；Attempt不被更新，始终保持UNKNOWN。因此只有以下新组合合法：

- Ticket `RECONCILED_SUCCEEDED` + Attempt `UNKNOWN` + Case `RESOLVED_SUCCEEDED`
- Ticket `RECONCILED_FAILED` + Attempt `UNKNOWN` + Case `RESOLVED_FAILED`

其他D2B Ticket/Attempt组合规则没有放宽。

## 3. Evidence与Resolution

`CommerceExecutionReconciliationEvidence`是Append-Only模型，禁止UPDATE和DELETE。固定`sourceType`为
`PARTNER_PORTAL`、`PARTNER_SUPPORT`、`INTERNAL_SYSTEM`或`OPERATOR_OBSERVATION`，固定
`observedOutcome`为`SUCCEEDED`、`FAILED`、`NOT_FOUND`或`INDETERMINATE`。

`sourceReference`限制为1–256字符的安全ASCII引用，拒绝控制字符及`?`、`&`、`=`；
`externalReference`、`summary`和`resolutionReason`执行NFKC、trim和长度约束。Evidence不允许原始HTTP
Body、Response、Header、Cookie、Authorization、Credential、Secret或TLS材料。

每次Append锁定OPEN Case，插入immutable Evidence，并按Evidence ID稳定排序，以Evidence ID与
Content Hash计算Canonical SHA-256 Evidence Set Hash；同时递增`evidenceCount`、`rowVersion`并更新Case
Content Hash。Resolution后禁止继续追加Evidence。

Resolve SUCCEEDED必须存在`observedOutcome = SUCCEEDED`的Evidence；Resolve FAILED必须存在
`observedOutcome = FAILED`的Evidence。`NOT_FOUND`或`INDETERMINATE`单独均不足以Resolution。全部Evidence
的`observedAt`必须不早于Attempt `networkStartedAt`。非空`resolvedExternalReference`必须精确匹配Case中
至少一条Evidence的`externalReference`。服务端固定生成`CONFIRMED_SUCCEEDED`或`CONFIRMED_FAILED`，
客户端不能自定义Resolution Code。

## 4. 数据库完整性、Revision与安全事件

唯一D3A Migration在数据库层加入CHECK、永久UNIQUE、Composite Tenant FK、Initial Guard、History
Guard、Deferred Consistency Trigger与EntityRevision一致性约束，阻止Service绕过。覆盖的直接数据库拒绝
包括非UNKNOWN创建Case、Ticket/Attempt错配、第二个Case、Evidence UPDATE/DELETE、Terminal Case追加
Evidence、伪造Case Terminal字段、无匹配Resolved Case直接修改Ticket、Case/Ticket Outcome不一致、
Attempt UNKNOWN变更、Missing EntityRevision、Tenant错配以及Deferred不一致。

新增EntityRevision类型`COMMERCE_EXECUTION_RECONCILIATION_CASE`和
`COMMERCE_EXECUTION_RECONCILIATION_EVIDENCE`。Case每个Business Version、Evidence创建Version 1以及
Ticket Reconciliation Transition均必须有匹配EntityRevision。

事件为`commerce.execution.reconciliation.opened.v1`、
`commerce.execution.reconciliation.evidence-recorded.v1`和
`commerce.execution.reconciliation.resolved.v1`。Audit/Outbox使用精确安全字段Allowlist，不包含
`summary`、`resolutionReason`、`sourceReference`、`externalReference`、
`resolvedExternalReference`、Credential、Endpoint、IP、Body、Header、Lease或Secret。

## 5. RLS与权限

Case与Evidence表均启用并强制RLS，Tenant Policy绑定`platform_current_tenant_id()`，两个表均已加入RLS
Manifest。

新增专用权限：

- `commerce-execution-reconciliation:view`
- `commerce-execution-reconciliation:record`
- `commerce-execution-reconciliation:resolve`

权限快照只从`governance:manage`继承；`commerce-order:manage`、`commerce-dispatch:queue`、
`commerce-execution-runtime:execute`和`commerce-execution-config:manage`不会自动获得Reconciliation权限。

## 6. HTTP API与No-Network边界

新增正式API：

- `POST /api/v1/commerce-execution-tickets/{ticketId}/reconciliation-case`
- `GET /api/v1/commerce-execution-tickets/{ticketId}/reconciliation-case`
- `GET /api/v1/commerce-execution-reconciliation-cases/{caseId}`
- `POST /api/v1/commerce-execution-reconciliation-cases/{caseId}/evidence`
- `GET /api/v1/commerce-execution-reconciliation-cases/{caseId}/evidence`
- `POST /api/v1/commerce-execution-reconciliation-cases/{caseId}/resolve`

所有Command继续通过`executeIdempotentKernelCommand`，要求Authentication、专用Permission、
`Idempotency-Key`和强`If-Match`；创建Case要求Strict Empty JSON Body。所有GET返回
`Cache-Control: no-store`，Versioned Resource返回强ETag。API不暴露Attempt Resolved Address、Lease、
Credential Reference、Body、Response或Secret。

D3A Production Files通过静态No-Network Gate，不包含`node:https`、`node:http`、`fetch`、`undici`、
`axios`、DNS lookup、`net.connect`或`tls.connect`，也不调用D2B Transport或Credential Resolver。
D2B批准的`https-transport.ts`与`dns-policy.ts`保持不变。

## 7. 专项测试与回归结果

- D3A Database：15/15；Permission：2/2；合计17/17；
- D3A HTTP Integration：9/9；
- D3A Schema、OpenAPI与Static No-Network Gate：7/7；
- Concurrency覆盖Concurrent Case Create、Concurrent Resolve及Evidence Append vs Resolve；
- Direct DB Bypass覆盖第二个Case、Evidence Mutation/Delete、Missing Revision、Tenant Composite FK、
  Attempt Mutation及Deferred Outcome Mismatch；
- RLS Manifest：14/14；
- D1 Database回归：21/21；
- D2B Database与Permission回归：10/10；D2B HTTP：10/10；D2B Runtime/Static Gate：45/45；
- D2A轻量Schema、OpenAPI与No-Network回归：13/13。D2A Production Files没有修改，因此未运行完整D2A专项；
- 全部Vitest使用`--no-file-parallelism --maxWorkers=1`，没有无限并发或`-j$(nproc)`；
- 测试仅使用本地数据库、Fake/Fail Transport及应用内HTTP Harness，未访问公共Internet、真实Partner API
  或真实Credential。

## 8. Migration、Drift、静态检查与CI

唯一D3A Migration为
`20260809000100_cw004fd3a_execution_reconciliation_foundation`，Migration总数35→36，前35个历史
Migration修改数0。长期开发数据库升级成功并显示36个Migration全部应用。

独立Fresh数据库36/36重放成功；Fresh Drift与Long Drift均为`No difference detected.`；Fresh临时数据库
已删除。Prisma Validate与Migrate Status通过。

Contracts、Database和API三个相关Workspace的lint与typecheck均通过。`git diff --check`在最终Git检查中
通过。

全仓`ci:check`运行次数为0：现有脚本包含递归Workspace执行和未限制Worker的默认Unit Vitest，无法确认
满足本任务`maxWorkers <= 2`的CPU预算；未修改CI脚本迎合本任务。专项测试、必要回归、Migration Replay、
Drift、lint与typecheck均已单独完成。

## 9. Git纪律

HEAD保持`41afc3eb8b30044000639da8edbb4e6cc8cdd902`，Branch保持
`codex/cw-004f-d3a-reconciliation-foundation`，暂存区为空。未Commit、Push、创建PR或Tag，未修改Accepted
D2B Tag，未启动CW-004F-D3B。

## 10. Independent Human Review Fix 1

本Fix只处理`Resolve Idempotency Replay Proof`与`Locale-independent Evidence Set Hash Ordering`，没有
修改D2B Transport、DNS、Attempt Exactly-Once边界、Kernel、API Production实现或其他Migration。

### Resolve Idempotency Replay Proof

D3A HTTP Integration新增独立Resolve replay测试。测试创建UNKNOWN Ticket/Attempt、永久Case和匹配的
SUCCEEDED Evidence，使用固定`Idempotency-Key`、相同Body和原始强`If-Match "v2"`连续调用两次
Resolve。第一次与Replay均返回HTTP 200及`ETag "v3"`；Replay返回相同的已缓存业务Resource，不因Case
已经Terminal而返回409。

- Case在第一次Resolve后与Replay后均为`RESOLVED_SUCCEEDED / rowVersion 3`；
- Ticket在第一次Resolve后与Replay后均为`RECONCILED_SUCCEEDED / rowVersion 4`；
- Attempt在Resolve前、第一次Resolve后与Replay后均为`UNKNOWN / rowVersion 3`；
- Case、Evidence和Execution Attempt数量在Replay后分别保持1、1、1；
- 第一次Resolve新增2条EntityRevision、1条Audit Event和1条Outbox Event；Replay新增量均为0；
- Replay没有再次产生Business Transition或Transport调用。

### Locale-independent Evidence Set Hash Ordering

Node侧Canonical comparator固定为code-unit UUID比较：`left.id < right.id ? -1 : left.id > right.id ? 1 : 0`，
不再使用`localeCompare`。DB函数`cw004fd3a_evidence_set_hash()`改为`ORDER BY evidence."id"`，直接使用
PostgreSQL UUID native ordering，不再将UUID转换为Text。

Database专项以三个固定UUID和打乱的输入顺序证明Node Canonical Hash与输入顺序无关，并以实际多条
Evidence证明Node Expected Hash与DB最终`evidenceSetHash`一致。D3A Database最终15/15，D3A HTTP最终
9/9；Database/API lint与typecheck、Prisma Validate及`git diff --check`通过。

本Fix未运行Full CI、Fresh Replay、Fresh Drift、Long Drift、D1/D2B/D2A完整回归。Migration总数仍为
36，前35个历史Migration修改数0；Branch与HEAD保持不变，暂存区为空，未Commit、Push、创建PR或Tag，
未启动CW-004F-D3B。
