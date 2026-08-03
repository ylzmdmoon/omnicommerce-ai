# ADR-019：Market Intelligence 与 AI Governance 边界

Status: LOCKED — CW-004E-A/B/C/D ACCEPTED; CW-004E-E IMPLEMENTED, AWAITING HUMAN RE-REVIEW
Date: 2026-07-31  
Implementation Milestone: CW-004E

## Context

CW-004D已经建立Product Fact、Evidence和人工治理边界。下一阶段需要表达外部市场
信号、商业机会、实验学习和AI候选，但这些信息的可信度、来源和生命周期与企业
产品事实不同。若把Observation、Learning、Opportunity或AI输出混入Product
Knowledge，会破坏事实审计、证据链和人工批准语义。

旧PI-DOC-001外围骨架曾把Offer、Listing和Commercial对象列入CW-004E。本ADR根据
2026-07-31锁定的实施边界收窄CW-004E：本阶段只建立Market Intelligence、
Opportunity、Experiment、AI Governance和Commerce Adapter注册边界；Commerce
执行写模型由CW-004F负责。

## Decision

### 1. Market Intelligence独立于Product Knowledge

Market Intelligence Layer与Product Knowledge Layer是模块化单体内的独立领域
模块。两者可以通过明确ID和Revision建立支持关系，但不得共享状态枚举、写模型或
隐式更新路径。

```text
Product Knowledge                 Market Intelligence
Fact + Evidence                   Observation + Opportunity
        \                               /
         \-- explicit support links --/
```

### 2. Fact、Observation与Learning严格分离

- **Fact（事实）**：经过CW-004D Evidence治理的企业产品真相。
- **Observation（观察）**：带来源、采集时间和口径的外部市场信号。
- **Learning（学习）**：由Experiment结果和人工决定形成的组织知识。

三者之间不存在自动转换。Observation和Learning不能直接创建、验证、更新或取代
Fact；若未来要提出Fact，只能进入独立Candidate与CW-004D人工治理流程。

### 3. Opportunity是可证伪的商业假设

Opportunity不是Fact，也不是Verified Knowledge。`OpportunityHypothesis`必须保存
目标市场、假设、证伪条件和支持来源。潜力、证据置信度和执行风险由
`OpportunityAssessment`分别表达，不能合并为不透明单一真值。

### 4. AI输出始终位于候选层

```text
AI Run
  ↓
AI Output Candidate
  ↓
Human Review
  ↓
Accepted Object
```

AI Output不是Enterprise Knowledge。`AIRun`必须关联注册任务、不可变Prompt版本、
模型注册版本和Context Snapshot；`AIOutputCandidate`只能被显式人工Command接受或
拒绝。AI不能直接修改Fact、Evidence、Learning、Opportunity Hypothesis或任何
Commerce执行对象。

### 5. Commerce Adapter与Commerce Execution分离

CW-004E只定义`CommerceIntent`和`CommerceAdapterRequest`的执行前治理边界。Provider
Registry、Channel Account、Secret引用和真实Adapter注册继续延期；本阶段不调用外部
平台，也不表达平台执行状态。

CW-004F拥有Listing、Offer、Order、Inventory、Pricing、Payment、Advertisement和
Marketplace Execution，包括其版本、同步、发布和回写语义。

### 6. 数据、租户与事件边界

- PostgreSQL仍是权威状态源；Redis只承担可重建临时能力。
- Tenant业务对象由服务端Organization Context注入，并要求RLS和Tenant复合约束。
- 平台级Country、Marketplace Provider或Model Registry定义若采用GLOBAL Scope，
  普通Tenant只能读取，不能修改或重新归属。
- Command、Audit、Entity Revision与Outbox必须同事务；消费者按至少一次交付幂等。
- Integration Event只携带ID、版本、状态摘要和影响域，不携带完整Prompt、Context、
  Observation正文、实验结果正文、Secret或平台凭据。

### Decision 007: AI Governance is a Cross-Cutting Capability

AI Governance是横向平台能力。它被优先实施，是因为Market Intelligence各模块都要
依赖统一的Task注册、Prompt与Model版本、Context Snapshot、Run追踪、Candidate隔离
和人工审核边界；这一实施依赖不代表AI Governance是业务工作流中的第一阶段。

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

AI Governance横向支持Market analysis、Opportunity generation、Experiment design和
Commerce recommendations，但不属于上述业务流程中的独立阶段，也不能替代任何
领域对象、人工决定或领域Command。

### Decision 008: Market Foundation Uses Immutable Observation Rows

CW-004E-B以`Country`全局只读参考和Tenant拥有的`Market`、`MarketSegment`、
`Channel`、`MarketObservation`实现最小市场闭环。每个MarketObservation物理行就是
一个不可变Revision；新Revision创建为DRAFT，发布新Revision时才在同一事务中将
前一PUBLISHED行标记为SUPERSEDED。数据库Trigger保护正文、Revision链和状态机，
Kernel事务同时写Audit、Entity Revision、Outbox与Idempotency结果。

该实现没有引入Opportunity、Experiment、Learning、Marketplace Provider或任何真实
外部采集。Observation仍是外部信号而非Fact、Evidence或Verified Knowledge。

### Decision 009: Experiment Results and Learning Are Governed Separately

CW-004E-D使用`Experiment`、`ExperimentRun`、`ExperimentMeasurement`和
`ExperimentLearning`形成最小治理闭环。Experiment在READY时冻结当前ACTIVE
Opportunity Hypothesis及有效SUPPORTS快照；Run表达一次执行；Measurement是不可变
追加记录；Learning只可从COMPLETED Experiment提出并接受独立人工审核。

Experiment与Learning快照使用规范JSON和SHA-256。Ready与Support追加先以相同顺序
锁定Hypothesis，所有Experiment状态转换与Run创建先锁定Experiment，避免快照撕裂及
Complete/Create Run竞态。Run、Measurement和Learning编号以父行锁串行分配；数据库
跨表Trigger保护Ready、Complete、Run、Measurement、Learning的父状态和父子Tenant/
对象关系，历史Trigger继续保护生命周期时间、正文冻结和禁止删除。Learning
被接受只表示组织学习完成治理确认，不自动改变Hypothesis、Fact、Evidence、Observation
或Commerce对象。本阶段不实现统计分析、流量分配、自动Winner或外部执行。

### Decision 010: Commerce Intent与Adapter Request是执行前治理边界

CW-004E-E以`CommerceIntent`表达从已接受Learning衍生、但仍独立于Learning的商业
意图；以`CommerceAdapterRequest`表达未来接入某类Adapter与Operation的审批请求。
Intent冻结Learning Revision Hash与Experiment Snapshot身份，不复制Learning正文；
Adapter Request只可从已批准Intent创建。两个对象均使用数据库状态/历史Trigger、
Tenant RLS、Kernel原子事务及事件白名单。
Initial INSERT Trigger额外强制Intent从`PROPOSED/v1`、Adapter Request从`DRAFT/v1`
开始，防止Runtime直接INSERT伪造已审核或已完成对象。

`CommerceAdapterRequest.ACCEPTED`和`COMPLETED`都不代表Adapter已经执行。Provider
SDK、CRM/ERP/MES/电商调用、Listing、Offer、Pricing、Inventory、Order和Payment仍由
CW-004F或更晚工作包负责。

## Work-package ownership

| 工作包 | 唯一主要责任 |
|---|---|
| CW-004E-A | AI任务、Prompt/Model注册、Run、Context、Candidate和Usage治理 |
| CW-004E-B | Country、Market、Segment、Channel和Market Observation |
| CW-004E-C | Opportunity Hypothesis、支持关系、Assessment和Candidate |
| CW-004E-D | Experiment结构、Result和Learning Record |
| CW-004E-E | Commerce Intent与Commerce Adapter Request执行前治理边界 |
| CW-004F | Commerce执行写模型、Readiness和后续端到端执行验收 |

本ADR与[CW-004E Master Contract](../codex/CW-004E-master-implementation-boundary.md)
对CW-004E执行范围具有优先权；旧
`CW-004E-peripheral-skeletons-task.md`中Offer、Listing和Commercial归属不再作为
CW-004E实施授权。

## Consequences

- 市场信号和实验结论可以被审计、质疑和证伪，而不会污染产品事实。
- AI运行可追踪但其输出不会因模型置信度而获得企业知识地位。
- Commerce Adapter可以提前定义能力边界，同时避免在CW-004E连接真实平台。
- CW-004F必须显式承接Commerce执行对象，不能把Adapter注册误作发布能力。
- 后续实现需要独立Migration、RLS、OpenAPI、测试和Acceptance；本文档阶段不创建
  Schema、API或Worker。

## Explicit exclusions

CW-004E不实现Listing、Offer、Order、Inventory、Pricing、Payment、Advertisement、
Amazon/Ozon/Shopify API、自动发布、自动销售执行、Autonomous AI Agent或真实模型
调用。

## Related

- [CW-004E Master Contract](../codex/CW-004E-master-implementation-boundary.md)
- [Market Intelligence Model](../product-intelligence/13-market-intelligence-model.md)
- [AI Governance Model](../product-intelligence/14-ai-governance-model.md)
- [Commerce Adapter Boundary](../product-intelligence/15-commerce-adapter-boundary.md)
- [Product Fact与Evidence](../product-intelligence/02-product-fact-and-evidence.md)
