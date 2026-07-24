# ADR-014 Product Intelligence Model v0.1

**Status:** Accepted / LOCKED
**Decision Date:** 2026-07-24
**Implementation Milestone:** CW-004

## Context

CW-001 至 CW-003 已建立仓库、租户数据库和认证基础。原路线图把后续产品与导入能力压缩为单一“Project and SKU Import Skeleton”，不足以表达产品身份、事实与证据、资产、市场、商业、AI 治理、事件一致性和租户数据库强制边界，也容易把 Trade Item、SKU、Offer 与 Channel Listing 混为同一对象。

## Decision

采用 [Product Intelligence Model v0.1](../product-intelligence/README.md) 作为后续产品智能基础的锁定领域合同：

- Product Model、Product Variant、Trade Item、Product Fact、Evidence、Market Claim、Offer、Channel Listing 和 AI Output Candidate 各自具有独立语义。
- PostgreSQL 是系统事实来源，MinIO 保存二进制，Redis 只承担可重建临时能力。
- 继续采用模块化单体、一个 PostgreSQL 主库、独立 Worker，不引入 Kafka 或微服务拆分。
- 租户业务数据使用 Application Tenant Context、PostgreSQL RLS 和 Tenant 复合约束三层保护。
- 领域写入采用 Aggregate Version、Entity Revision、Audit、Outbox、Inbox、Idempotency 和 Background Job 合同。
- AI 输出、导入结果和平台回写先进入 Candidate 或 Observation 层，不得直接覆盖正式 Product Fact、Market Claim 或 Listing。
- CW-004 定义为 Product Intelligence Foundation Milestone，按 CW-004A 至 CW-004F 顺序实施和独立验收。

物理表、API、事件、迁移与工作包边界以[总实施边界](../product-intelligence/12-cw-004-master-implementation-boundary.md)和[物理数据模型](../product-intelligence/11-physical-data-model.md)为准。

## Consequences

- CW-004 不再作为单一巨型任务开发；每个工作包使用独立分支、Migration、Acceptance、测试报告和聚焦 Commit。
- CW-004A 必须先建立 RLS 与事件基础，再允许新增产品智能租户表。
- CW-004B 至 CW-004D 提供核心写模型；CW-004E 仅提供外围骨架；CW-004F 提供可重建 Read Model 和纯合成端到端验收。
- 真实 AI、Ozon/Amazon API、自动发布、完整 BOM/质量/追溯/商业计算、OCR、Kafka、Elasticsearch、微服务和真实企业数据均明确延期。
- ADR-012 的共享 Schema 与租户复合约束保持有效；CW-004A 是其“第二家真实企业前启用 RLS”要求的计划实现，不改变 CW-003 认证协议。

## Alternatives Rejected

- 将 Product、SKU、Trade Item、Offer 与 Listing 合并为单表。
- 在 Product Fact 中混入 AI 推断、市场观察或实验学习。
- 将文件本身等同于 Evidence。
- 一次性实现 CW-004A 至 CW-004F。
- 以应用层 Tenant 过滤替代 PostgreSQL RLS。
- 提前拆分微服务或引入 Kafka。

## Implementation Notes

本 ADR 只固化架构和实施合同，不声称 CW-004 已实现。低层参数仅能作为 `OPEN IMPLEMENTATION DETAIL` 在对应工作包中决策，不能改变这里的领域边界、安全不变量或延期范围。

## References

- [Product Intelligence 文档索引](../product-intelligence/README.md)
- [领域总览](../product-intelligence/00-product-intelligence-overview.md)
- [CW-004 总实施边界](../product-intelligence/12-cw-004-master-implementation-boundary.md)
- [PI-DOC-001 文档验收](../acceptance/CW-004-documentation-acceptance.md)
