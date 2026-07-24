# 00 — Product Intelligence总纲

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文件定义Product Intelligence领域的目标、价值链、系统事实来源和模块边界，
作为其余决策文档与CW-004A—F实施合同的总纲。

产品目标锁定为：

> 把中国工厂产品数字化，并利用AI寻找可验证、可合规、可盈利的全球市场机会。

## 2. 适用范围

适用于OmniCommerce AI模块化单体中的Party、Catalog、Product Knowledge、
Asset、Ingestion、Governance、Market、Commercial、Experiment、AI Governance
和Projection。它与既有Organization、Authentication、RBAC和Audit基础衔接，
但不改变CW-002/CW-003协议。

## 3. 已锁定决策

### LOCKED DECISION

1. `Product Fact`（模型标识：`ProductFact`）是客观、原子、类型化且可版本追踪的事实。
2. `Evidence`是事实依据及其语义，不等于文件。
3. `Market Claim`是在特定国家、渠道、语言和用途下允许使用的表达。
4. `AI Output Candidate`（候选基类标识：`AICandidate`）永远先进入候选层。
5. 只有经过验证和批准的数据才能进入正式内容。
6. AI输出、市场推断和实验学习不得混入`Product Fact`。
7. PostgreSQL是系统事实来源。
8. MinIO保存不可变二进制对象；PostgreSQL保存其身份、版本、Hash和关系。
9. Redis仅承担可重建缓存、限流和投递加速。
10. 当前采用模块化单体，不拆微服务。

## 4. 核心对象及边界

完整价值链：

```text
Party / Facility / Brand
        ↓
Product / Variant / Trade Item
        ↓
Product Fact / Evidence
        ↓
Market Claim
        ↓
Localized Content
        ↓
Offer / Listing
        ↓
Commercial Scenario
        ↓
Market Opportunity
        ↓
Experiment
        ↓
Learning
```

模块总图：

```text
Platform Kernel ─────────────── Tenant、Audit、Revision、Event、Job
Party & Brand ─┐
Catalog ───────┼────────────── Product Identity
Schema Registry┘
Asset & Document ─ Ingestion ─ Product Knowledge ─ Governance
                                      │
Market & Listing ─ Commercial ─ Market Intelligence & Experiment
                                      │
AI Orchestration ───────── Candidate / Validation / Human Review
                                      │
Projection Read Model ← 可重建事件与主数据
```

## 5. 关键状态和不变量

- Candidate、Draft、Verified、Approved和Published必须是不同状态层。
- 状态变化由专用Command完成，禁止普通PATCH越级写状态。
- 正式Revision不可原地修改；更正创建新Revision或补偿事件。
- 每个租户业务对象必须具有非空Tenant ID、RLS和租户复合约束。
- Audit、Entity Revision和Outbox必须与权威写入同事务。
- 外部数据、平台回写、AI候选和实验学习只能通过显式晋升进入权威层。

## 6. 与其他模块的依赖关系

- 身份和Tenant Context依赖[ADR-012](../adr/ADR-012-identity-tenancy-database-foundation.md)
  与[ADR-013](../adr/ADR-013-authentication-and-session-security.md)。
- 食品和健康结论继续服从[食品合规闸门](../02-food-health-compliance-gate.md)。
- 事件、一致性和Job依赖[领域事件合同](10-domain-events-and-consistency.md)。
- 表级实现依赖[物理数据模型](11-physical-data-model.md)。

## 7. CW-004实现范围

### CW-004 SCOPE

CW-004是`Product Intelligence Foundation Milestone`，通过A—F六包交付Kernel、
核心Party/Catalog/Schema、Asset/Import、Fact/Evidence/Governance、外围骨架和
可重建Read Model。全部数据和端到端场景使用Synthetic Fixture。

## 8. 明确延后范围

### DEFERRED

完整BOM/配方、生产批次、质量放行、召回、税费利润引擎、机会自动评分、统计实验
分析、OCR、视频处理、真实AI和平台连接器均延后。文档只固定接口和边界。

## 9. 禁止事项

### PROHIBITED

- 直接把AI、市场推断或实验结果写成Product Fact；
- 把文件记录本身当成Evidence结论；
- 把SKU、Trade Item、Offer和Channel Listing混为一体；
- 从客户端请求体接受自由Tenant ID；
- 使用最后写入覆盖冲突或已验证Revision；
- 在CW-004接入真实企业、AI或平台网络。

## 10. 验收或验证要点

- 所有文档使用本文件的规范术语和价值链；
- A—F每个对象有唯一主要归属；
- 所有租户对象明确Tenant、RLS和复合约束；
- 所有延期能力不出现在CW-004完整功能验收；
- Read Model删除后可从权威主数据和事件重建。

### OPEN IMPLEMENTATION DETAIL

模块在NestJS中的具体目录名、内部Package导出路径和Read Model查询DTO拆分由所属
工作包决定；不得改变本总纲的价值链、事实来源或候选晋升边界。

## 11. 相关文档链接

- [文档索引](README.md)
- [核心实体模型](01-core-entity-model.md)
- [事实与证据](02-product-fact-and-evidence.md)
- [资产、安全与租户](09-assets-security-and-tenancy.md)
- [CW-004总边界](12-cw-004-master-implementation-boundary.md)
