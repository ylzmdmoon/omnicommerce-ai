# CW-004E-B Market Foundation 实施合同

Status: LOCKED — DOCUMENTATION PHASE  
Parent: [CW-004E Master](CW-004E-master-implementation-boundary.md)  
Decision Date: 2026-07-31

## 1. 目的

建立国家参考、企业市场划分、细分市场、渠道和外部市场观察的最小权威边界，不实现
数据采集、Marketplace执行或机会评分。

## 2. 模型归属

- `Country`：ISO国家/地区参考，不代表企业实际经营市场。
- `Market`：Tenant定义的目标经营市场，可引用Country但具有独立身份与生命周期。
- `MarketSegment`：Market内可验证的客户、用途或价格带细分。
- `Channel`：企业触达或销售渠道类型，不等于具体Marketplace Provider。
- `MarketObservation`：带来源、口径、采集时间和许可信息的外部信号快照。

## 3. 锁定不变量

```text
Market ≠ Country
Channel ≠ Marketplace；本合同以MarketplaceProvider表达具体平台身份
MarketObservation ≠ Product Fact
```

- Country若作为GLOBAL参考数据，普通Tenant只读。
- Market、Segment、Channel和Observation属于当前Tenant，跨租户引用拒绝。
- Observation必须记录Source Reference、Collected At、Observed At、Metric/Unit、
  Geography、Method、License/Usage和Source Snapshot Hash。
- Observation只陈述观察到的信号，不包含系统自动推断的Fact或Opportunity结论。
- 已发布Observation不可原地覆盖；修正以新Revision或Superseding Observation表达。
- Observation不能触发Product Fact更新，也不能把外部竞品写入企业Catalog。
- 宏观贸易量、搜索兴趣和平台排名不能直接证明SKU购买需求。

## 4. 依赖与事件

- 依赖CW-004A Tenant/RLS/Outbox和CW-004D Fact/Evidence只读引用能力。
- OpportunitySupportLink可以引用Observation的明确版本。
- 事件只传Observation ID、版本、来源分类、时间范围和影响域，不传原始数据集正文。
- 外部采集位于后续Adapter/Job，不能在数据库事务内执行。

## 5. 未来验收合同

1. Country与Market具有不同ID和约束；同一Country允许多个Tenant Market。
2. Channel不保存Marketplace凭据或执行状态。
3. Observation缺少Source、时间、口径或许可时返回422。
4. Tenant隔离、RLS、复合外键和无Tenant默认拒绝测试通过。
5. Observation Revision/取代历史不可篡改。
6. Observation写入与Audit、Entity Revision、Outbox原子。
7. 不存在Observation-to-Fact自动写路径。
8. 所有测试只使用Synthetic来源和数据。

## 6. 明确排除

真实爬取、第三方数据源、搜索/竞品采集、Marketplace Provider、Listing、Order、
Inventory、Pricing、自动推断和自动机会评分不在本包。

## 7. 相关文档

- [Market Intelligence Model](../product-intelligence/13-market-intelligence-model.md)
- [Commerce Adapter Boundary](../product-intelligence/15-commerce-adapter-boundary.md)
- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
