# CW-004E Market Intelligence & AI Governance Foundation 总实施合同

Status: LOCKED — A/B/C/D ACCEPTED; E IMPLEMENTED, AWAITING HUMAN REVIEW
Base Commit: `cc6427fc53fb569e75b483f94a10be1c533c4103`  
Base Status: CW-004D ACCEPTED  
Decision Date: 2026-07-31

## 1. 任务目的

将CW-004E定义为五个可独立实现和验收的工作包，建立Market Intelligence、
Opportunity、Experiment、AI Governance与Commerce Adapter的正式合同。本文件只
固化未来实现边界，不声称任何模型、表、API或Worker已经完成。

## 2. 权威范围与优先级

本合同和[ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)是CW-004E
实施的权威边界。当前实施状态不改变本合同的锁定依赖和范围。旧
`CW-004E-peripheral-skeletons-task.md`保留为PI-DOC历史基线；
其中Offer、Listing和Commercial对象不再属于CW-004E，统一由CW-004F承接。

以下是实施依赖顺序，不是业务领域流程：

```text
CW-004E-A AI Governance
        ↓
CW-004E-B Market Foundation
        ↓
CW-004E-C Opportunity
        ↓
CW-004E-D Experiment
        ↓
CW-004E-E Commerce Adapter Boundary
        ↓
CW-004F Commerce Execution / Readiness
```

## 3. Implementation Ordering vs Domain Ordering

业务领域流程固定为：

```text
Market
  ↓
Observation
  ↓
Opportunity
  ↓
Experiment
  ↓
Learning
```

实施顺序可以与领域顺序不同。AI Governance是Market分析、Opportunity生成、
Experiment设计和Commerce建议共同依赖的横向能力，因此可以优先实施；它不是上述
业务流程中的一个阶段，也不改变领域对象之间的业务顺序。

## 4. CW-004E范围

### AI Governance

`AITaskDefinition`、`AIPromptVersion`、`AIModelRegistry`、`AIRun`、
`AIContextSnapshot`、`AIOutputCandidate`、`AIUsageRecord`。

### Market

`Country`、`Market`、`MarketSegment`、`Channel`、`MarketObservation`。

### Opportunity

`OpportunityHypothesis`、`OpportunitySupportLink`、`OpportunityAssessment`、
`OpportunityCandidate`。

### Experiment

`Experiment`、`ExperimentVariable`、`ExperimentArm`、`ExperimentMetric`、
`ExperimentResult`、`LearningRecord`。

### Commerce Boundary

`CommerceIntent`、`CommerceAdapterRequest`。Provider Registry、Channel Account与真实
Adapter注册延期到独立后续合同。

每个对象只有一个主要工作包。其他包只能通过明确ID、版本与只读查询引用，不能
复制写模型责任。

## 5. 跨包不变量

1. `Fact ≠ Observation ≠ Learning`，三者之间无自动转换。
2. Opportunity是可证伪商业假设，不是Fact或Verified Knowledge。
3. AI Output Candidate与Accepted Object分离，接受必须由人工Command完成。
4. Observation、Learning、Opportunity和AI Candidate不能修改CW-004D Fact。
5. Market与Country分离；Channel与Marketplace Provider分离。
6. Experiment必须引用Opportunity；失败或无结论实验仍保留Result与Learning历史。
7. Commerce Adapter只声明能力和连接边界，不执行任何外部平台操作。
8. Tenant来自认证Organization Context，不接受客户端传入或覆盖。
9. Tenant对象要求非空Organization ID、ENABLE/FORCE RLS、Tenant复合约束和跨租户
   引用拒绝；GLOBAL对象对普通Tenant只读。
10. Command、Audit、Entity Revision和Outbox同事务；异步工作使用持久化Job与
    Idempotency，不在事务内调用外部资源。

## 6. API、错误与事件合同

- API基础路径：`/api/v1`。
- 创建和Command使用`Idempotency-Key`；并发敏感写使用强`If-Match`。
- 状态改变使用专用Command，不允许普通PATCH直接设置`APPROVED`、`ACCEPTED`或
  最终状态。
- 并发冲突：`409 CONCURRENCY_CONFLICT`；幂等Key复用：
  `409 IDEMPOTENCY_KEY_REUSED`；校验失败：`422 VALIDATION_FAILED`。
- 错误响应使用`application/problem+json`及稳定内部`code`。
- 异步操作仅在确有后台工作时返回`202`、`operationId`与
  `consistency = EVENTUAL`。
- Integration Event使用既有CloudEvents兼容信封、至少一次交付与Inbox去重，不传
  Prompt、Context、Observation、实验结果、Secret或外部响应正文。

## 7. 分包合同

| 分包 | 合同 | 未来验收焦点 |
|---|---|---|
| A | [AI Governance](CW-004E-A-ai-governance-task.md) | Traceability、Candidate隔离、无真实模型 |
| B | [Market Foundation](CW-004E-B-market-foundation-task.md) | Market/Country、Channel/Provider分离、Observation不可变 |
| C | [Opportunity](CW-004E-C-opportunity-task.md) | 支持来源、证伪条件、AI候选人工批准 |
| D | [Experiment](CW-004E-D-experiment-task.md) | Opportunity关联、结果历史、Learning边界 |
| E | [Commerce Boundary](CW-004E-E-commerce-boundary-task.md) | Intent与Adapter Request执行前治理、零外部调用 |

每个未来实施分包必须使用独立分支、独立Migration、独立Acceptance、聚焦Commit和
测试报告。不得将A—E一次性实现为超大Migration或Commit。

## 8. 明确排除

### PROHIBITED IN CW-004E

- Listing、Offer、Order、Inventory、Pricing、Payment、Advertisement；
- Amazon、Ozon、Shopify或其他外部平台API；
- 真实AI模型、Provider SDK、RAG或工具网络调用；
- Autonomous AI Agent、自动发布和自动销售执行；
- 自动机会评分、自动实验决策、自动Fact晋升；
- 真实企业、市场、Prompt、凭据或平台数据；
- Kafka、微服务拆分、Kubernetes或新的外部基础设施。

## 9. 文档阶段验收

- ADR-019、Master、A—E合同和三份领域模型文档齐全且互相链接；
- 所有对象归属唯一，Fact/Observation/Learning和Adapter/Execution边界一致；
- README、CHANGELOG、文档索引和ADR索引同步；
- 只发生文档变更；没有Schema、Migration、代码、测试或配置变更；
- `git diff --check`通过。

## 10. 实施前开放细节

### OPEN IMPLEMENTATION DETAIL

物理表名、最小枚举、字段长度、索引名称、分页上限、精确Permission Key、每个分包
Migration时间戳和Synthetic Fixture格式，在对应分包实施前锁定。这些细节不得改变
本合同的领域边界和禁止项。

## 11. 相关文档

- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [Market Intelligence Model](../product-intelligence/13-market-intelligence-model.md)
- [AI Governance Model](../product-intelligence/14-ai-governance-model.md)
- [Commerce Adapter Boundary](../product-intelligence/15-commerce-adapter-boundary.md)
