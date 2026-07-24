# CW-004A Kernel、RLS与可靠事件基础验收记录

**任务：** CW-004A Kernel、RLS、Outbox、Inbox、Idempotency与Background Job

**日期：** 2026-07-24

**分支：** `codex/cw-004a-kernel-events`

**文档基线：** `8c917260476bda3cd702a3ffa3d0e5330415f192`

**结果：** PASS

## 1. 范围

本次验收覆盖Aggregate Version基础、Entity Revision、事务幂等、
CloudEvents兼容Transactional Outbox、Inbox去重、PostgreSQL权威Background
Job、Job Attempt、Lease、Heartbeat、Retry、Dead Letter、事务级Tenant Context、
RLS、运行时数据库角色、最小Operation状态查询、RFC 9457错误、OpenAPI、CI和
文档。

以下能力明确不在范围：CW-004B至CW-004F的Party、Catalog、Schema、Asset、
Import、Product Fact、Evidence、Market、Offer、Listing、Commercial、
Opportunity、Experiment、AI和Readiness对象；真实AI、Ozon/Amazon API和真实
企业数据。

## 2. 固定实施参数

| 决策 | 固定值 |
|---|---|
| Tenant GUC | `app.current_organization_id` |
| RLS策略角色 | `omnicommerce_app`，NOLOGIN |
| 默认运行时登录角色 | `omnicommerce_runtime` |
| Aggregate ETag | 强验证器`"vN"` |
| Idempotency保留期 | 24小时 |
| Job Lease | 30秒 |
| Heartbeat | 10秒 |
| 默认最大尝试 | 5次 |
| 退避 | 5秒指数翻倍，上限300秒 |
| Job领取批量 | 10 |
| Outbox领取批量 | 50 |
| Worker轮询 | 1秒 |
| Operation查询 | `GET /api/v1/operations/{operationId}` |

## 3. 数据库与Migration

新增正式Migration：

```text
20260724000100_cw004a_kernel_rls
20260724000200_cw004a_schema_alignment
```

新增或演进的Prisma Model：

```text
EntityRevision
IdempotencyRecord
OutboxEvent
InboxMessage
BackgroundJob
JobAttempt
```

`role_permission`增加非空`organization_id`并改用Tenant复合外键。CW-001至
CW-003既有Migration未修改；CW-001的`outbox_event`通过新Migration保留数据并
演进为`platform_outbox_event`。第二个CW-004A Migration只以前滚方式统一Prisma
生成的索引名称并删除已被新领取索引替代的CW-001 Outbox轮询索引。

手写SQL包括：

- `omnicommerce_app`策略角色与显式最小表权限；
- `platform_current_tenant_id()`；
- 只返回Organization ID的`platform_resolve_auth_session_tenant(uuid)`；
- `platform_claim_background_jobs(...)`和
  `platform_claim_outbox_events(...)`原子领取函数；
- 13张Tenant表的ENABLE/FORCE RLS与`USING`/`WITH CHECK`策略；
- Tenant复合外键和唯一约束；
- 状态、版本、Hash、Lease、完成时间和尝试次数Check Constraint；
- Job/Outbox领取Partial Index及查询索引。

## 4. 事务与事件不变量

`executeIdempotentKernelCommand`在单一Tenant事务中提交：

```text
领域状态
AuditEvent
EntityRevision
OutboxEvent
Idempotency结果
```

合成故障在领域写之后抛出时，上述五类写入全部回滚。同一Tenant与Command Scope
内，相同Key和相同Payload直接重放已保存结果，不再次执行；相同Key和不同Payload
产生`IDEMPOTENCY_KEY_REUSED`冲突。

Outbox在事务外发布，使用CloudEvents 1.0兼容信封：

```text
specversion, id, source, type, subject, time, tenantid,
eventversion, aggregateversion, correlationid, causationid,
classification, data
```

交付语义为AT_LEAST_ONCE。Inbox以
`organization_id + consumer_name + event_id`去重；相同事件不同Payload拒绝，
重复事件不会重复执行Handler副作用。

## 5. Background Job

PostgreSQL保存Job和每次Attempt的权威状态。受限安全定义函数使用
`FOR UPDATE SKIP LOCKED`原子领取并创建Attempt。Worker在数据库事务外执行
Handler，定期延长Lease；完成后提交`SUCCEEDED`。

- 临时错误：未达上限时进入`RETRY_WAIT`并指数退避；
- 永久错误：直接进入`DEAD_LETTER`；
- 达到最大尝试：进入`DEAD_LETTER`；
- Worker崩溃：Lease到期后其他Worker可重新领取并产生新Attempt；
- Redis：仅保留健康检查及未来可重建加速位置，不决定Job状态。

CW-004A只包含`platform.synthetic.noop`合成Handler，不包含业务Handler。

## 6. RLS验收矩阵

| 场景 | 预期 | 结果 |
|---|---|---|
| Tenant A读取Tenant B | 返回不可见 | PASS |
| Tenant A更新Tenant B | 更新0行 | PASS |
| Tenant A删除Tenant B | 删除0行 | PASS |
| Tenant A引用Tenant B Role | RLS/复合FK拒绝 | PASS |
| 无Tenant Context读取 | 返回0行 | PASS |
| 无Tenant Context写入 | RLS拒绝 | PASS |
| 事务后连接复用 | GUC为空，不泄漏Tenant A | PASS |
| Tenant表ENABLE RLS | 13/13 | PASS |
| Tenant表FORCE RLS | 13/13 | PASS |
| Policy含USING/WITH CHECK | 13/13 | PASS |
| Manifest与数据库Tenant表精确一致 | 13/13 | PASS |
| 策略角色是表Owner | 否 | PASS |
| 策略/运行时角色是Superuser | 否 | PASS |
| 策略/运行时角色有BYPASSRLS | 否 | PASS |

## 7. 故障与幂等验收矩阵

| 场景 | 结果 |
|---|---|
| Command中途失败，五类事务写全部回滚 | PASS |
| 相同Idempotency Key与相同Payload | PASS，仅执行一次 |
| 相同Idempotency Key与不同Payload | PASS，冲突 |
| Inbox重复事件 | PASS，仅一次副作用 |
| 相同事件ID不同Payload | PASS，拒绝 |
| 两个Worker并发领取同一Job | PASS，仅一个成功 |
| Worker领取后崩溃 | PASS |
| Lease到期后重新领取 | PASS，Attempt递增 |
| 临时错误 | PASS，进入`RETRY_WAIT` |
| 永久错误 | PASS，进入`DEAD_LETTER` |
| 达最大尝试 | PASS，进入`DEAD_LETTER` |
| 乐观并发版本冲突 | PASS |

## 8. API与错误合同

新增：

```text
GET /api/v1/operations/{operationId}
```

查询只返回当前Tenant的Operation，响应包含`consistency = EVENTUAL`、
`Cache-Control: no-store`和强ETag。OpenAPI增加可复用
`Idempotency-Key`与`If-Match`Header定义。

平台基础稳定错误码：

```text
409 CONCURRENCY_CONFLICT
409 IDEMPOTENCY_KEY_REUSED
404 OPERATION_NOT_FOUND
422 VALIDATION_FAILED
```

错误体使用`application/problem+json`和Correlation ID。CW-003认证端点、
JWT Claims、Refresh轮换/重用检测和Cookie策略未改变。

## 9. 质量门禁

| 验证 | 结果 |
|---|---|
| `pnpm ci:check`单一包装命令 | ENV BLOCKED，客户端提权用量限制；下列等价子门禁逐项PASS |
| Prisma format / validate / generate | PASS |
| Prisma migrate deploy / status | PASS，6个Migration，数据库最新 |
| Database、Kernel与RLS集成测试 | PASS，18个 |
| CW-003认证、Operation与系统回归 | PASS，10个 |
| Platform Kernel/API单元测试 | PASS |
| TypeScript严格Typecheck | PASS |
| ESLint | PASS |
| OpenAPI YAML解析 | PASS |
| Fresh Database Migration | PASS |
| Prisma Schema Drift | PASS |
| Secret Scan | PASS |
| Node全工作区测试与Build | PASS |
| Python Ruff、Mypy与Pytest | PASS |

全部Fixture使用随机UUID、`.invalid`身份或明确的Synthetic数据，并在测试后清理。

## 10. CI与运行时

CI在Migration前创建非Owner Runtime角色，分别注入`MIGRATION_DATABASE_URL`和
`DATABASE_URL`，Migration后执行RLS Manifest数据库检查。Compose采用同样顺序：
PostgreSQL健康、Runtime角色初始化、Migration、API和Worker启动。

API/Worker容器不会收到Migration Owner URL。Worker健康检查继续报告Database、
Redis和Queue；其中Queue表示PostgreSQL耐久轮询循环就绪。

## 11. 合同逐条结论

| CW-004A合同 | 结果 |
|---|---|
| Command、Audit、Revision、Outbox、Idempotency同事务 | PASS |
| 事务失败全部回滚 | PASS |
| 重复Key不重复执行 | PASS |
| 同Key不同Payload冲突 | PASS |
| 重复事件无重复副作用 | PASS |
| Worker崩溃后可重领 | PASS |
| 超重试进入Dead Letter | PASS |
| 无Tenant Context默认拒绝 | PASS |
| Tenant A不能访问Tenant B | PASS |
| CI检测RLS覆盖 | PASS |
| 应用角色无BYPASSRLS | PASS |
| CW-003认证协议不变 | PASS |

## 12. 未完成与延后

- GitHub Actions尚未在远端执行；本记录来自本地等价门禁和Fresh Database测试。
- 客户端提权用量限制在最终阶段阻止再次执行单一`pnpm ci:check`包装命令及Compose
  镜像重建；该命令包含的lint、typecheck、unit、integration、RLS、build和secret
  scan已分别执行并通过，`docker compose config --quiet`也已通过。
- Outbox当前Dispatcher发布到内部合成Stub，不连接Kafka、外部平台或网络。
- 业务聚合、业务Command和业务Worker Handler由CW-004B至CW-004F分别实现。
- Dead Letter运维保留/人工重放策略将在出现首个业务Job前另行固化；这不改变
  当前状态机和数据库权威性。

## 13. 结论

CW-004A合同已满足，可以进入主窗口审核。CW-004整体尚未完成；下一阶段建议仅在
审核通过后，从正式CW-004A提交创建独立`codex/cw-004b-catalog-schema`分支并执行
CW-004B。
