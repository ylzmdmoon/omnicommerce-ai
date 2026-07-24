# CW-004A Kernel、RLS 与事件基础任务合同

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004A

## 1. 任务目的

建立后续产品智能模块共用的事务、租户数据库边界、幂等事件和后台任务基础，不修改 CW-003 认证协议。

## 2. 前置条件

- CW-002 与 CW-003 已验收，现有 Migration 不得修改。
- 认证后的 Application Tenant Context 是租户上下文唯一客户端入口。
- PostgreSQL 是权威来源，Redis 只可加速可重建投递。

## 3. 实施范围

### CW-004 SCOPE

- Aggregate Version
- Entity Revision
- Idempotency Record
- Outbox Event
- Inbox Message
- Background Job
- Job Attempt
- Transaction Tenant Context
- RLS Manifest
- Worker 基础

主要物理表为 `platform_entity_revision`、`platform_idempotency_record`、`platform_outbox_event`、`platform_inbox_message`、`platform_background_job` 和 `platform_job_attempt`。现有 Outbox 表的演进必须通过新的 Migration 完成。

## 4. 实施合同

- Command、AuditEvent、Entity Revision 与 Outbox 在同一 PostgreSQL 事务中提交。
- Tenant Context 在事务开始后设置，缺失或不匹配时默认拒绝。
- 所有租户表启用并强制 RLS，同时提供 `USING` 与 `WITH CHECK`。
- 应用账号不得是 Owner、Superuser 或具有 `BYPASSRLS`。
- Idempotency Key 与请求 Payload 摘要绑定。
- Outbox 按至少一次语义投递；Inbox 与业务幂等键共同防止重复副作用。
- Background Job 的 Lease、重试、Dead Letter 与 Attempt 记录以 PostgreSQL 为准。
- 事件使用[统一 CloudEvents 合同](../product-intelligence/10-domain-events-and-consistency.md)。

## 5. API 与错误合同

- 基础路径为 `/api/v1`。
- 幂等写使用 `Idempotency-Key`；同 Key 不同 Payload 返回 `409` 和稳定代码。
- 并发冲突使用 `409 CONCURRENCY_CONFLICT`。
- 校验失败使用 `422 VALIDATION_FAILED`。
- 错误响应为 `application/problem+json`。

## 6. 明确延后与禁止

### DEFERRED

具体业务聚合、文件上传、事实审批、市场骨架和 Read Model 分别由 CW-004B 至 CW-004F 实现。

### PROHIBITED

- 不修改 CW-001、CW-002、CW-003 Migration。
- 不修改 CW-003 登录、Token、Cookie、Guard 或当前组织协议。
- 不引入 Kafka、微服务或跨资源两阶段提交。
- 不在数据库事务中调用 MinIO、AI 或外部 API。

## 7. 验收合同

1. Command、Audit、Entity Revision 和 Outbox 同事务。
2. 事务失败时上述写入全部回滚。
3. 重复 Idempotency Key 不重复执行。
4. 同 Key 不同 Payload 返回 `409`。
5. 重复事件不重复产生副作用。
6. Worker 崩溃后 Lease 到期可重领。
7. 超过重试次数进入 Dead Letter。
8. 无 Tenant Context 默认拒绝。
9. Tenant A 无法访问 Tenant B。
10. CI 自动检测所有租户表的 RLS 覆盖。
11. 应用角色不得拥有 `BYPASSRLS`。
12. 不修改 CW-003 认证协议。

## 8. 必需验证

- Migration SQL 人工检查 RLS、Check Constraint、Partial Index 与角色约束。
- Prisma validate、Migration 状态、单元测试、集成测试、租户隔离测试和 Worker 故障恢复测试全部通过。
- 生成独立 Acceptance 与测试报告，Secret Scan 通过。

## 9. 交付纪律

- 分支：`codex/cw-004a-kernel-events`
- 独立 Migration、聚焦 Commit，不使用 `prisma db push`。
- 不合并 `main`，未经批准不 Push 或创建 PR。

## 10. 相关文档

- [CW-004 总实施边界](../product-intelligence/12-cw-004-master-implementation-boundary.md)
- [事件与一致性](../product-intelligence/10-domain-events-and-consistency.md)
- [资产、安全与租户](../product-intelligence/09-assets-security-and-tenancy.md)
- [物理数据模型](../product-intelligence/11-physical-data-model.md)

### LOCKED IMPLEMENTATION DETAIL

CW-004A低层参数已由
[ADR-015](../adr/ADR-015-cw004a-kernel-rls-events.md)固定：

- Tenant GUC：`app.current_organization_id`；
- RLS策略角色：`omnicommerce_app`；
- Job Lease 30秒、Heartbeat 10秒、默认最大5次；
- 指数退避5秒起、上限300秒；
- Job批量10、Outbox批量50、轮询1秒；
- Idempotency保留24小时；
- 强ETag格式`"vN"`；
- Operation查询路径`GET /api/v1/operations/{operationId}`。
