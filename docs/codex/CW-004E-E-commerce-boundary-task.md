# CW-004E-E Commerce Adapter Boundary 实施合同

Status: IMPLEMENTED — AWAITING HUMAN RE-REVIEW
Branch: `codex/cw-004e-commerce-adapter`
Base: `cw-004e-d-accepted-20260802` / `9e04a170aae831e291b023c3d43c0c4b50cff21f`
Date: 2026-08-02

## 1. 目的与边界

本包建立`Experiment Learning → Commerce Intent → Commerce Adapter Request →
Future Commerce Execution`的最后一道治理闸门。它只表达商业意图、未来Adapter接入
请求及其人工审批，不表达也不调用商业执行。

```text
Experiment Learning != Commerce Intent
Commerce Intent != Commerce Execution
Commerce Adapter Request != Adapter Execution
```

## 2. 实施对象

- `CommerceIntent`只能从同Tenant、状态为`ACCEPTED`的`ExperimentLearning`创建；
- `CommerceIntent`冻结Learning Revision Hash、Learning中的Experiment Snapshot Hash及
  关联版本形成的规范复合SHA-256，不复制Learning正文；
- `CommerceAdapterRequest`只能从`APPROVED` Intent创建，仅表示未来集成许可；
- 所有正文、Reason和Request Schema都不进入Audit Summary、Revision Change Summary或
  Outbox Payload。

Intent状态机：

```text
PROPOSED → PENDING_REVIEW → APPROVED → ARCHIVED
                          ↘ REJECTED
```

Adapter Request状态机：

```text
DRAFT → READY → SUBMITTED → ACCEPTED → COMPLETED
                         ↘ REJECTED
```

`COMPLETED`只关闭治理请求，不证明Adapter执行成功。

## 3. 数据库与安全合同

- 唯一Migration：`20260802000300_cw004e_commerce_adapter_boundary`；
- 正式Migration总数从28增加为29，CW-004E-E不得增加第二个Migration；
- 两表都使用非空`organization_id`、Tenant复合外键、`ENABLE/FORCE RLS`及只绑定
  `omnicommerce_app`的Tenant Policy；
- 数据库Trigger阻断删除、非法状态转换、版本跳跃、源关系错配及正文/Reason/Schema
  篡改，Owner与Runtime Role都不能绕过；
- `BEFORE INSERT` Trigger要求Intent只能以`PROPOSED/v1`、Adapter Request只能以
  `DRAFT/v1`创建，且初始审核人与Reason必须为空；直接SQL不能伪造终态或跳跃版本；
- 六个专用Permission通过Migration注册；旧权限只作一次性Role Permission快照，
  不存在动态同步、Trigger或后台补权。

## 4. Kernel与API合同

每个写Command都在一个Tenant Transaction中提交Domain、`AuditEvent`、
`EntityRevision`、`OutboxEvent`和`IdempotencyRecord`。同Key、规范化等价Payload返回
原结果；同Key不同Payload返回`IDEMPOTENCY_KEY_REUSED`；状态更新使用强`If-Match`，
并发竞争只有一个成功。

HTTP基础路径为`/api/v1`，实现7个Intent操作和8个Adapter Request操作。所有POST均
要求`Idempotency-Key`、`If-Match`和认证Tenant Context；客户端不能传入Tenant、状态、
版本、Snapshot或审核人字段。

## 5. 事件白名单

- `commerce.intent.created.v1`
- `commerce.intent.status.changed.v1`
- `commerce.adapter.request.created.v1`
- `commerce.adapter.request.status.changed.v1`

事件只包含ID、状态、Aggregate Version、Snapshot Hash（仅Intent）和Domain；禁止
Learning正文、商业描述、客户数据、Request Schema和执行参数。

## 6. 明确排除

未实现Product、SKU、Listing、Offer、Pricing、Inventory、Order、Payment、CRM/ERP/
MES/电商调用、平台API、真实AI、自动销售、Worker或任何CW-004F对象。数据库事务中
不存在外部调用，HTTP验收使用拒绝型`fetch` Mock证明零网络访问。

## 7. 验收

详见[CW-004E-E验收记录](../acceptance/CW-004E-E-acceptance.md)。当前状态仅表示实现和
自动验证及第一轮修复已完成，必须等待人工复审，不得写为`ACCEPTED`。

## 8. 相关文档

- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [Commerce Adapter Boundary](../product-intelligence/15-commerce-adapter-boundary.md)
- [Database Schema](../05-database-schema.md)
- [CW-004E Master](CW-004E-master-implementation-boundary.md)
