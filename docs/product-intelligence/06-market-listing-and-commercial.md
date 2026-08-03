# 06 — Market, Listing and Commercial

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文件分离监管区域、国家、企业市场、渠道、商业Offer、平台Listing、本地化内容
和商业快照，确保平台表现不会覆盖Product Fact，商业判断可复算且敏感数据受控。

## 2. 适用范围

适用于Market/Channel/Listing、本地化以及Cost、Scenario、Rate、Logistics、Fee、
Tax、Price、Economics和Working Capital对象。

## 3. 已锁定决策

### LOCKED DECISION

- 国家、监管区域、企业市场和平台必须分离。
- Offer与Channel Listing分离，Offer与实时库存分离。
- Listing内容通过不可变`ListingVersion`管理。
- Readiness、Publication Status和Synchronization Status分离。
- 平台回写不能自动覆盖Product Fact。
- 内容采用Global、Market、Channel三级派生。
- 法定市场内容禁止回退至其他国家版本。

## 4. 核心对象及边界

### 市场与渠道

```text
RegulatoryRegion
Country
Market
MarketSegment
LocaleContext
Channel
ChannelMarketplace
ChannelAccount
Offer
ChannelListing
ListingVersion
```

### 本地化类型

```text
TRANSLATION
LOCALIZATION
TRANSCREATION
REGULATORY_ADAPTATION
PLATFORM_FORMATTING
```

每个派生内容必须引用源版本、Locale Context、变换类型、Reviewer和有效范围。

### 商业模型

```text
CostComponentDefinition
CostRecord
CommercialScenario
CurrencyRateSnapshot
LogisticsRoute
LogisticsQuote
PlatformFeeSnapshot
TaxDutyAssessment
LandedCostSnapshot
OfferPriceVersion
UnitEconomicsSnapshot
WorkingCapitalScenario
```

假设、报价、合同和实际成本必须用`basis_type`区分；快照引用输入版本。

## 5. 关键状态和不变量

- Listing Version：`DRAFT → READY_FOR_REVIEW → APPROVED → SUPERSEDED /
  WITHDRAWN`，批准版本不可修改。
- Publication：`NOT_PUBLISHED / QUEUED / PUBLISHED / FAILED / WITHDRAWN`。
- Synchronization：`NOT_SYNCED / IN_SYNC / OUT_OF_SYNC / ERROR`。
- Readiness是独立投影，不通过Publication状态反推。
- 金额使用Decimal；交易、结算和报表币种分离。
- 汇率必须引用`CurrencyRateSnapshot`。
- 平台费用估算与实际结算分离；税费默认是估算，不是法律结论。
- Gross Margin、Contribution Margin和Operating Margin分别输出。
- 利润、现金占用和敏感性同时判断。
- 成本和利润默认属于敏感商业数据。

## 6. 与其他模块的依赖关系

- Listing Version只使用Approved Market Claim和Verified Product Fact。
- Offer引用Trade Item、Seller Party、Market和Channel Account。
- Requirement Resolution提供Listing Readiness硬阻断。
- Opportunity和Experiment消费Listing/Offer表现，但Learning不回写Fact。
- 外部平台集成通过Adapter，CW-004只使用Synthetic Stub。

## 7. CW-004实现范围

### CW-004 SCOPE

当前实施链中，CW-004E建立Market Intelligence与Commerce Intent/Adapter Request执行前
治理边界。CW-004F-A实现内部`CommerceCatalogItem`与`CommerceOffer`定义；CW-004F-B
实现Offer下独立的`CommercePriceDefinition`与`CommerceCapacityPlan`治理对象。CW-004F-C
实现内部`CommerceOrder`、冻结商业来源的`CommerceOrderLine`以及由Commit/Cancel系统管理的
`CommerceCapacityReservation`。Price
使用BIGINT最小币种单位，Capacity使用NUMERIC(30,6)，两者均冻结APPROVED Offer版本和
Hash，通过独立人工审核状态机、强制RLS、数据库Hash/Revision Trigger及父行锁保护。
Approved Price不是客户报价或支付请求，Active Capacity不是库存或履约承诺；Order
`COMMITTED`只表示内部人工承诺，Capacity Reservation不是库存扣减。CW-004F-D及后续
里程碑继续承接外部执行；当前不实现支付、库存、发票、履约、真实发布、同步、税费或利润计算。

## 8. 明确延后范围

### DEFERRED

完整本地化流水线、Market Claim法规判断、实时库存、汇率采集、物流报价、平台费
同步、税费法律结论、Unit Economics和Working Capital计算、真实平台发布与回写。

## 9. 禁止事项

### PROHIBITED

- 把Offer、Listing、Product Model或Trade Item视为同一对象；
- 用实时库存字段定义Offer身份；
- 原地覆盖Approved Listing Version；
- 平台字段直接覆盖Product Fact；
- 法定市场内容跨国家回退；
- 使用浮点数保存金额；
- 把Tax Duty Assessment表示为法律意见。

## 10. 验收或验证要点

- Offer与Listing具有独立ID、状态和Revision策略；
- Listing Version批准后不可修改；
- Cost Record使用`NUMERIC(20,6)`及明确币种/basis；
- 敏感成本权限与普通产品读取分离；
- Synthetic AI Candidate不能自动批准Listing；
- 所有租户对象启用并强制RLS，跨租户复合引用被拒绝。

### OPEN IMPLEMENTATION DETAIL

Locale fallback矩阵、Price Version生效区间冲突策略、商业敏感字段的细粒度
Permission Key以及未来汇率Provider在后续包确定。

## 11. 相关文档链接

- [文档集索引](README.md)
- [核心实体模型](01-core-entity-model.md)
- [市场智能与实验](07-market-intelligence-and-experiment.md)
- [AI治理](08-ai-governance.md)
- [CW-004E合同](../codex/CW-004E-peripheral-skeletons-task.md)
