# Product Intelligence Model v0.1 文档索引

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 文档目的

本目录是OmniCommerce AI产品智能领域的正式决策源。它把已经锁定的领域语言、
数据边界、安全原则、物理合同和CW-004实施边界固化为可逐工作包执行的合同。
这些文档描述目标合同，不声称对应代码或数据库已经实现。

## 决策标记

| 标记 | 含义 |
|---|---|
| `LOCKED DECISION` | 已接受，实施不得重新讨论或弱化 |
| `CW-004 SCOPE` | 必须在指定CW-004工作包交付 |
| `DEFERRED` | 已定义边界，但不在CW-004完整实现 |
| `PROHIBITED` | 明确禁止 |
| `OPEN IMPLEMENTATION DETAIL` | 不改变架构和不变量的低层实现选择 |

## 规范术语

统一使用`Product Model`、`Product Variant`、`Trade Item`、`Product Fact`、
`Evidence`、`Market Claim`、`Channel Listing`、`Listing Version`和
`AI Output Candidate`。下列等式全部错误：

```text
SKU = Trade Item
Product = Listing
Evidence = File
AI Result = Fact
```

`SKU`仅指企业内部库存编码；文件只是`Document Version`所引用的二进制表现；
`AI Output Candidate`只能进入候选和审核流程。

## 主文档导航

| 编号 | 文档 | 一句话范围 |
|---|---|---|
| 00 | [总纲](00-product-intelligence-overview.md) | 目标、价值链、模块总图和事实来源 |
| 01 | [核心实体模型](01-core-entity-model.md) | 产品身份、变体、贸易单元、Offer与Listing边界 |
| 02 | [事实与证据](02-product-fact-and-evidence.md) | Product Fact、Evidence、Market Claim及Revision治理 |
| 03 | [Schema与要求系统](03-schema-and-requirement-system.md) | Attribute、Schema Pack、条件规则和Readiness |
| 04 | [Party、Brand与制造](04-party-brand-and-manufacturing.md) | 租户、法律主体、设施、品牌和授权边界 |
| 05 | [BOM、质量与追溯](05-bom-quality-and-traceability.md) | 延后模块的完整领域边界与接口 |
| 06 | [市场、Listing与商业](06-market-listing-and-commercial.md) | 市场/渠道、本地化、Offer/Listing和商业快照 |
| 07 | [市场智能与实验](07-market-intelligence-and-experiment.md) | Observation、Inference、Hypothesis和实验学习 |
| 08 | [AI治理](08-ai-governance.md) | 注册任务、Context、Routing、Candidate和安全防御 |
| 09 | [资产、安全与租户](09-assets-security-and-tenancy.md) | Asset/Document版本、MinIO、RLS和数据治理 |
| 10 | [领域事件与一致性](10-domain-events-and-consistency.md) | 模块化单体、Outbox/Inbox、Job和Read Model |
| 11 | [物理数据模型](11-physical-data-model.md) | 表级归属、Tenant、约束、Revision和工作包 |
| 12 | [CW-004总边界](12-cw-004-master-implementation-boundary.md) | A—F顺序、API/事件合同、迁移纪律和延期范围 |

## CW-004工作包合同

工作包必须按A到F顺序实施，每包使用独立分支、Migration、任务文档、
Acceptance和聚焦Commit：

- [CW-004A Kernel与Events](../codex/CW-004A-kernel-events-task.md)
- [CW-004B Party、Catalog与Schema](../codex/CW-004B-party-catalog-schema-task.md)
- [CW-004C Assets与Import](../codex/CW-004C-assets-import-task.md)
- [CW-004D Facts、Evidence与Governance](../codex/CW-004D-facts-evidence-governance-task.md)
- [CW-004E 外围骨架](../codex/CW-004E-peripheral-skeletons-task.md)
- [CW-004F Read Model与端到端验收](../codex/CW-004F-read-model-acceptance-task.md)

总文档验收见
[CW-004 Documentation Acceptance](../acceptance/CW-004-documentation-acceptance.md)。

## 依赖顺序

```text
CW-004A Kernel / Tenant / Events
  → CW-004B Party / Catalog / Schema
  → CW-004C Assets / Import
  → CW-004D Facts / Evidence / Governance
  → CW-004E Peripheral Skeletons
  → CW-004F Read Model / Synthetic Acceptance
```

## 全局禁止

- 不把远期模型描述成CW-004生产完成能力；
- 不修改CW-002/CW-003身份、认证、Token或Cookie协议；
- 不使用真实企业、产品、配方、成本、文件或凭据；
- 不调用真实AI模型或外部平台API；
- 不引入Kafka、微服务拆分、Elasticsearch或通用工作流设计器；
- 不在数据库事务中调用MinIO、AI或外部API。
