# ADR-015 — CW-004A Kernel、RLS与可靠事件基础

**Status:** Accepted

**Date:** 2026-07-24

**Scope:** CW-004A

## Context

CW-002/CW-003已建立Organization、Membership、RBAC和认证会话，但数据库仍由
应用层Tenant过滤承担主要隔离，原始Outbox也没有领取、重试和投递状态。后续
Product Intelligence聚合需要统一的事务不变量、乐观并发、幂等、可靠事件和
可恢复后台任务，且不能把Redis变为事实来源。

## Decision

- Tenant GUC固定为`app.current_organization_id`。所有租户业务操作在事务内先
  `SET LOCAL ROLE omnicommerce_app`，再以事务级`set_config(..., true)`注入
  Organization ID；事务结束后上下文自动清除。
- `omnicommerce_app`是NOLOGIN、NOSUPERUSER、NOBYPASSRLS策略角色。默认运行时
  登录角色为`omnicommerce_runtime`，由部署脚本创建并授予策略角色成员资格；
  Migration继续由独立Owner连接执行。
- 所有现有和CW-004A新增租户表执行`ENABLE ROW LEVEL SECURITY`和
  `FORCE ROW LEVEL SECURITY`，策略同时包含`USING`和`WITH CHECK`。没有Tenant
  Context时默认拒绝。
- Refresh/Logout在验证Opaque Session ID后尚不知道Tenant，因此只通过
  `platform_resolve_auth_session_tenant(uuid)`安全定义函数读取对应
  Organization ID；函数不返回Token Hash、User或其他会话内容。
- 领域写、AuditEvent、EntityRevision、OutboxEvent和Idempotency结果在一个
  PostgreSQL事务提交。Idempotency记录按Tenant和Command Scope隔离，以规范化
  JSON的SHA-256绑定请求，默认保留24小时。
- Aggregate强ETag格式固定为`"vN"`。不匹配的`If-Match`返回
  `409 CONCURRENCY_CONFLICT`；同Idempotency Key不同Payload返回
  `409 IDEMPOTENCY_KEY_REUSED`。
- Integration Event采用CloudEvents 1.0兼容信封、至少一次交付；业务消费者通过
  Inbox的`tenant + consumer + event_id`唯一键和业务幂等键去重。
- Background Job权威状态保存在PostgreSQL。Job和Outbox均通过
  `FOR UPDATE SKIP LOCKED`的安全定义函数原子领取。
- Job Lease为30秒、Heartbeat为10秒、默认最大5次；指数退避从5秒开始翻倍，
  上限300秒；Job批量10、Outbox批量50、轮询间隔1秒。
- 永久错误直接进入`DEAD_LETTER`，临时错误在未达到上限时进入`RETRY_WAIT`。
  Worker崩溃后，过期Lease可由其他Worker再次领取。
- 最小异步查询路径为`GET /api/v1/operations/{operationId}`，结果标记
  `consistency = EVENTUAL`并返回当前Row Version ETag。

## Consequences

- 应用与Worker不能使用Migration Owner连接；运行时即使遗漏应用层Tenant条件，
  PostgreSQL策略仍阻止跨租户读写。
- Transaction Pooling必须保证`SET LOCAL`和业务语句位于同一事务；不得使用
  Session级GUC。
- Outbox发布成功但确认前崩溃会产生重复投递，这是至少一次语义的预期结果，
  Consumer必须使用Inbox保持副作用幂等。
- Redis故障不会丢失Job或改变权威状态，但可能影响登录限流或未来可选唤醒加速。
- CW-004A只注册合成No-op Worker Handler；任何真实业务Handler由后续独立工作包
  实现和批准。

## Security and operations

- Runtime角色的密码只通过环境注入；Git只保存占位示例。
- RLS Manifest把数据库Tenant表与代码清单精确比较，并检查FORCE RLS、策略、
  Owner和角色属性。
- Integration Event不得携带完整Fact值、文件正文、配方、成本、Secret或完整
  Prompt。
- 数据库事务内不得调用MinIO、AI或外部平台；Dispatcher在事务外执行副作用。

## Forward fix / rollback

已应用Migration保持追加式。角色、策略、函数或约束缺陷必须由新Migration前滚
修正。Outbox、Read Model和Redis投递提示均可从PostgreSQL权威记录重新处理；
不得通过`prisma db push`修复共享环境。

## Related documents

- [CW-004A任务合同](../codex/CW-004A-kernel-events-task.md)
- [事件与一致性](../product-intelligence/10-domain-events-and-consistency.md)
- [资产、安全与租户](../product-intelligence/09-assets-security-and-tenancy.md)
- [CW-004A验收记录](../acceptance/CW-004A-acceptance.md)
