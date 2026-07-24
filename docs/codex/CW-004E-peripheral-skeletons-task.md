# CW-004E 外围领域治理骨架任务合同

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004E

## 1. 任务目的

为市场、Listing、商业、市场智能、实验与 AI 治理建立可关联、受租户保护的最小骨架，不实现远期计算或外部集成。

## 2. 前置条件

- CW-004A 至 CW-004D 已验收。
- Product Model、Product Variant、Trade Item、Product Fact、Evidence 和文档链路可引用。

## 3. 实施范围

### CW-004 SCOPE

- Market
- Channel
- ChannelMarketplace
- ChannelAccount
- Offer
- ChannelListing
- ListingVersion
- CostRecord
- CommercialScenario
- MarketObservation
- OpportunityHypothesis
- Experiment
- LearningRecord
- AITaskDefinition
- AIContextProfile
- ModelDeployment
- AIInputSnapshot
- AIRun
- AIOutputCandidate

这些对象仅提供最小持久化、状态、租户、关联、Revision 和事件骨架。

## 4. 数据与状态合同

- Offer 与 Channel Listing 分离；Offer 不承载实时库存。
- ListingVersion 不可原地覆盖，批准状态使用专用 Command。
- CostRecord 使用 `NUMERIC(20,6)` Decimal 和明确币种、来源与时间。
- MarketObservation 保存数据源、许可、采集时间、用途和观测口径。
- OpportunityHypothesis 保存证伪条件，潜力、置信度和执行风险分离。
- Experiment 与 LearningRecord 可关联；Learning 不进入 Product Fact。
- AIRun 只通过注册任务和 Synthetic Stub 运行；AIOutputCandidate 不自动晋升。

## 5. API、AI 与事件合同

- API 基础路径为 `/api/v1`，Tenant 由认证上下文注入。
- 写操作使用 `Idempotency-Key`，并发敏感写使用 `If-Match`。
- 异步 Stub 返回 `202 ACCEPTED`、`operationId` 和 `consistency = EVENTUAL`。
- AIRun 记录任务、模型部署、Prompt 版本引用、上下文摘要、参数与输入版本，但日志和事件不含完整 Prompt 或敏感正文。
- 所有 Integration Event 遵循 CloudEvents 兼容信封。

## 6. 明确延后与禁止

### DEFERRED

真实 AI、Ozon/Amazon API、自动发布、实时库存、完整税费与利润引擎、自动机会评分、统计实验分析和在线模型调权。

### PROHIBITED

- 不允许任何真实网络调用。
- 不使用真实企业、市场、成本、Prompt 或平台数据。
- 不允许 AI Candidate 自动写 Product Fact、Market Claim 或 Listing。
- 不把平台回写自动覆盖 Product Fact。
- 不将骨架描述为生产完备引擎。

## 7. 验收合同

1. Listing Version 不可原地覆盖。
2. Offer 与 Listing 分离。
3. Cost 使用 Decimal。
4. Observation 保存来源和时间。
5. Hypothesis 具有证伪条件。
6. Experiment 和 Learning 可关联。
7. AIRun 只使用 Synthetic Stub。
8. 不允许真实网络调用。
9. AI Candidate 不能自动晋升。
10. 全部租户对象受 RLS 保护。

## 8. 必需验证

- 骨架状态、Revision、Decimal 精度、关联、RLS、复合约束和事件脱敏测试通过。
- 网络在测试中默认阻断，并验证 Stub 不读取真实 Secret。
- Prisma、Migration、OpenAPI、Secret Scan 和独立 Acceptance 通过。

## 9. 交付纪律

- 分支：`codex/cw-004e-peripheral-skeletons`
- 独立 Migration、任务文档、Acceptance、测试报告和聚焦 Commit。
- 不合并 `main`，不创建未授权外部连接。

## 10. 相关文档

- [市场、Listing 与商业](../product-intelligence/06-market-listing-and-commercial.md)
- [市场智能与实验](../product-intelligence/07-market-intelligence-and-experiment.md)
- [AI 治理](../product-intelligence/08-ai-governance.md)
- [CW-004 总实施边界](../product-intelligence/12-cw-004-master-implementation-boundary.md)

### OPEN IMPLEMENTATION DETAIL

骨架状态枚举的最小集合、Synthetic Stub 响应夹具、成本来源分类和实验标识规则在实施前固定。
