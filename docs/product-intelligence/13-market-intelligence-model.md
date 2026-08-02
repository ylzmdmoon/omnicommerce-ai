# 13 — Market Intelligence Model

Status: LOCKED — CW-004E-B IMPLEMENTED, AWAITING HUMAN RE-REVIEW
Version: Product Intelligence Model v0.1  
Decision Date: 2026-07-31  
Implementation Milestone: CW-004E

## 1. 文档目的

定义外部市场观察、机会假设、实验结果和组织学习之间的正式边界，使市场信号可以
被追踪和证伪，而不会被误写为企业产品事实。

## 2. 适用范围

适用于Country、Market、Market Segment、Channel、Market Observation、
Opportunity、Experiment和Learning的逻辑模型及其与CW-004D Fact/Evidence的关系。

## 3. 已锁定决策

### LOCKED DECISION

```text
Fact ≠ Observation ≠ Learning
```

- Fact是经Evidence治理的企业产品真相。
- Observation是带来源和时间的外部市场信号。
- Learning是实验结果经人工复核后形成的组织知识。
- 三者无自动转换；Observation或Learning不能直接创建或修改Fact。
- Opportunity是商业假设，不是Fact或Verified Knowledge。
- 外部信号必须记录授权、许可、采集时间、口径和允许用途。
- 搜索兴趣、宏观贸易量、平台排名和竞品表现不能直接证明SKU需求。

## 4. 核心对象及边界

### Market Foundation

```text
Country
  ↓ reference
Market → MarketSegment
  ↓
Channel

External Source → MarketObservation
```

Country是参考地理身份；Market是Tenant定义的经营语境。Channel是触达/销售渠道，
不是Marketplace Provider或平台账号。

### Opportunity

```text
FactRevision ────────┐
EvidenceRevision ────┼→ OpportunitySupportLink
MarketObservation ───┘             ↓
                         OpportunityCandidate
                                  ↓ Human Review
                         OpportunityHypothesis
                                  ↓
                         OpportunityAssessment
```

Assessment分别保存Potential、Evidence Confidence和Execution Risk。Hypothesis必须
包含证伪条件；AI提出的机会以`AI_GENERATED` Candidate开始。

### Experiment与Learning

```text
OpportunityHypothesis
        ↓
Experiment
  ├→ ExperimentVariable
  ├→ ExperimentArm
  ├→ ExperimentMetric
  └→ ExperimentResult
              ↓ Human Review
        LearningRecord
```

Experiment Result和Learning引用明确Opportunity与Experiment Revision。失败、无
显著结论或Guardrail失败的实验仍保留为可审计历史。

## 5. 关键状态和不变量

- Observation正式记录后不可原地覆盖；修正创建新Revision或取代记录。
- CW-004E-B采用同一`MarketObservation`表的行即Revision模型：Revision 1无前驱，
  Revision N引用同Tenant、同Market、同Key的N-1；数据库Trigger禁止正文UPDATE和
  DELETE。新Revision创建时旧版本仍PUBLISHED，发布新Revision时原子取代旧版本。
- Opportunity Candidate：`PROPOSED → PENDING_REVIEW → ACCEPTED / REJECTED /
  EXPIRED`。
- Opportunity Hypothesis：`DRAFT → READY_FOR_ASSESSMENT → ACTIVE → SUPPORTED /
  NOT_SUPPORTED / INCONCLUSIVE / RETIRED`。
- Experiment：`DRAFT → READY → RUNNING → STOPPED → ANALYZED → DECIDED /
  RETIRED`。
- Learning：`DRAFT → PENDING_REVIEW → ACCEPTED / REJECTED / SUPERSEDED`。
- Experiment开始前冻结Opportunity版本、Primary Metric、Guardrail和停止规则。
- 样本不足或Integrity失败不能宣布Winner。
- Learning不能自动修改Fact、Opportunity结论或AI模型权重。

## 6. 与其他模块的依赖关系

- CW-004D提供只读FactRevision与EvidenceRevision支持来源。
- AI Governance可以创建Opportunity Candidate，但不能批准或晋升。
- Commerce Adapter提供Provider/Account边界，不提供Listing或交易结果。
- CW-004F未来承接Commerce执行和Readiness，不能把执行回写直接变成Fact。
- 所有Tenant对象依赖CW-004A Tenant Transaction、RLS、Revision和Outbox。

## 7. CW-004E范围

### CW-004E SCOPE

- CW-004E-B：Country、Market、MarketSegment、Channel、MarketObservation。
- CW-004E-C：OpportunityHypothesis、OpportunitySupportLink、
  OpportunityAssessment、OpportunityCandidate。
- CW-004E-D：Experiment、ExperimentVariable、ExperimentArm、ExperimentMetric、
  ExperimentResult、LearningRecord。

CW-004E-B已经实现上述五个Market Foundation模型、Kernel Command与HTTP API，状态为
`IMPLEMENTED — AWAITING HUMAN RE-REVIEW`。第一轮审查修复将Database与HTTP测试隔离到
完整Migration初始化的一次性数据库，并锁定确定性表示ETag、事件精确字段白名单及
HTTP/Database双层IANA Timezone验证。
等待人工复审。CW-004E-C/D/E与CW-004F尚未开始。

## 8. 明确延后范围

### DEFERRED

真实市场数据采集、竞品/搜索数据源、自动机会评分、市场规模推算、Assignment、
Exposure、随机化、统计显著性、自动停止、自动Winner和在线模型调权。

## 9. 禁止事项

### PROHIBITED

- Observation或Learning直接写Product Fact；
- 把Opportunity表示成Verified Knowledge；
- AI_GENERATED Opportunity自动晋升；
- 无证伪条件或无支持来源的Opportunity；
- 样本不足、Integrity失败或Critical Guardrail失败时宣布成功；
- 外部竞品进入企业Product Catalog；
- 使用真实企业或未经授权的外部数据。

## 10. 验收或验证要点

- Market与Country分离；Channel不等于Marketplace，本模型以Marketplace Provider表达具体平台身份；
- Observation保存Source、License、Method、时间和Snapshot Hash；
- Opportunity Support只引用明确FactRevision、EvidenceRevision或Observation；
- AI Candidate人工审核边界可验证；
- Experiment与Opportunity、Result与Revision、Learning与Result关系明确；
- Tenant、RLS、复合约束、并发和事件脱敏合同完整；
- 不声称自动采集、评分或统计引擎已实现。

## 11. 相关文档链接

- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [CW-004E Master](../codex/CW-004E-master-implementation-boundary.md)
- [AI Governance Model](14-ai-governance-model.md)
- [Commerce Adapter Boundary](15-commerce-adapter-boundary.md)
- [Fact与Evidence](02-product-fact-and-evidence.md)
