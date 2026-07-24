# CW-004F Product Intelligence Read Model 与合成验收任务合同

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004F

## 1. 任务目的

建立 Product Intelligence View 与 Readiness Projection，并用端到端纯合成场景验证 CW-004A 至 CW-004E 的集成边界和可重建性。

## 2. 前置条件

- CW-004A 至 CW-004E 均已独立验收。
- 权威写模型、事件、Background Job 与 Projection Checkpoint 可用。
- 测试数据必须由仓库夹具生成，不包含真实企业数据。

## 3. 实施范围

### CW-004 SCOPE

- Product Intelligence View
- Readiness Projection
- Projection Checkpoint
- 投影重建命令与状态
- 端到端合成验收夹具和测试报告

端到端场景固定为：

```text
上传合成 Excel
→ 生成 Product 和 Trade Item 候选
→ 人工晋升产品
→ 上传合成检测报告
→ 创建 Document 与 Evidence
→ 提议并验证 Product Fact
→ 创建 Market、Offer 和 Listing Draft
→ 查询 Product Intelligence View
```

## 4. 查询合同

最终查询必须显示：

- Product Model
- Product Variant
- Trade Item
- Verified Facts
- Evidence
- Document Version
- Source Anchor
- Pending Reviews
- Data Quality Issues
- Market
- Offer
- Listing Draft
- Readiness
- Projection 生成时间
- Source Versions
- Pending Jobs

Readiness 是多维投影，硬阻断优先于分数。查询必须暴露生成时间、来源版本与待处理任务，不能伪装为强一致实时值。

## 5. 一致性与重建合同

- PostgreSQL 写模型和事件是权威来源。
- Read Model 与 Search 类投影可删除并重建。
- 删除 Readiness Projection 后，必须能从主数据和事件重新构建相同语义结果。
- Projection 消费事件至少一次，使用 Inbox、业务幂等键和 Aggregate Version 去重与排序。
- 重建不调用 MinIO、AI 或外部平台；只引用已持久化的元数据和权威记录。

## 6. API 与错误合同

- 查询路径位于 `/api/v1`，Tenant 由服务器上下文注入。
- 重建命令使用 `Idempotency-Key`，返回 `202 ACCEPTED`、`operationId` 和 `consistency = EVENTUAL`。
- 并发冲突返回 `409 CONCURRENCY_CONFLICT`；校验失败返回 `422 VALIDATION_FAILED`。
- 错误响应为 `application/problem+json` 并含稳定 `code`。

## 7. 明确延后与禁止

### DEFERRED

Elasticsearch、跨区域分析仓库、生产级 BI、实时流处理、自动发布、真实 AI、真实平台和真实企业数据。

### PROHIBITED

- 不让投影成为正式事实来源。
- 不在投影中保存事件合同禁止的敏感正文。
- 不用手工补丁代替重建。
- 不因投影延迟绕过验证、审批或发布 Preflight。
- 不把合成验收表述为生产数据验证。

## 8. 验收合同

1. 完整合成场景可重复执行。
2. 所有 Candidate 晋升与审核均由显式人工测试动作触发。
3. Product Intelligence View 返回第 4 节全部字段。
4. Tenant A 无法读取 Tenant B 的 View 或 Projection。
5. Pending Reviews、Data Quality Issues 与 Pending Jobs 准确反映权威状态。
6. Source Versions 和 Projection 生成时间可追溯。
7. 重复事件不产生重复投影记录。
8. 删除 Readiness Projection 后可从主数据和事件重建。
9. 重建前后语义结果一致。
10. 测试不调用真实 AI、平台 API 或外部网络。

## 9. 必需验证

- 运行全量 CI、Prisma validate、Migration status、RLS Manifest、Secret Scan 和完整测试。
- 保存独立 Acceptance、测试报告、重建前后对比和合成夹具说明。
- 对所有异步步骤验证 operationId、最终状态、失败重试和幂等。

## 10. 交付纪律

- 分支：`codex/cw-004f-read-model-acceptance`
- 独立 Migration、任务文档、Acceptance、测试报告和聚焦 Commit。
- 不合并 `main`，不创建正式 PR，未经审核不 Push。

## 11. 相关文档

- [CW-004 总实施边界](../product-intelligence/12-cw-004-master-implementation-boundary.md)
- [物理数据模型](../product-intelligence/11-physical-data-model.md)
- [事件与一致性](../product-intelligence/10-domain-events-and-consistency.md)
- [CW-004E 合同](CW-004E-peripheral-skeletons-task.md)

### OPEN IMPLEMENTATION DETAIL

View 的具体路径和分页、投影延迟目标、Checkpoint 粒度、重建批大小及语义对比规范在实施前固定。
