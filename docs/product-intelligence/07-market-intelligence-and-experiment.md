# 07 — Market Intelligence and Experiment

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文件把外部观察、分析推断、机会假设和受控实验分层，防止弱信号被误写为产品
事实或市场确定性，并确保实验结果可以解释、证伪和审计。

## 2. 适用范围

适用于External Data、Observation、Inference、Opportunity以及Experiment、
Assignment、Exposure、Metric、Integrity、Result、Decision和Learning。

## 3. 已锁定决策

### LOCKED DECISION

```text
Observation ≠ Inference ≠ OpportunityHypothesis
```

- 外部数据记录授权、许可、采集时间和允许用途。
- 相对指标、估算指标和实际交易数据分离。
- 宏观贸易数据不能直接证明SKU需求。
- 搜索兴趣不等于购买需求。
- 外部竞品不能进入本企业产品主数据。
- 机会潜力、证据置信度和执行风险分别输出。
- 合规与商业硬门槛优先于机会评分。
- Opportunity Hypothesis必须包含证伪条件。

## 4. 核心对象及边界

### 市场智能

```text
ExternalDataSource
DatasetSnapshot
MetricDefinition
MarketObservation
SearchConcept
CustomerNeed
DemandSignal
UnmetNeedSignal
ExternalProductReference
ComparableSet
CompetitionSignal
OpportunityHypothesis
OpportunityAssessment
InformationGap
```

### 实验

```text
Experiment
ExperimentVariant
ExperimentAssignment
ExperimentExposure
MetricDefinition
IntegrityAssessment
ResultSnapshot
ExperimentDecision
LearningRecord
ModelCalibrationRecord
```

实验证据等级：

```text
RANDOMIZED_CONTROLLED
QUASI_EXPERIMENTAL
PRE_POST_ANALYSIS
OBSERVATIONAL
```

## 5. 关键状态和不变量

- Hypothesis：`DRAFT → READY_FOR_ASSESSMENT → ACTIVE → SUPPORTED /
  NOT_SUPPORTED / INCONCLUSIVE / RETIRED`。
- CW-004E-D治理状态：`DRAFT → READY → ACTIVE → COMPLETED`，非终态可进入
  `CANCELLED`。远期统计Experiment Revision、STOPPED、ANALYZED和DECIDED状态继续
  延后，不属于当前物理模型。
- 实验开始前冻结Hypothesis、一个Primary Metric、Guardrail和停止规则。
- Assignment与Exposure分离。
- 样本不足只能为`INCONCLUSIVE`，不能宣布胜者。
- 点击率不能长期作为最终商业指标。
- Primary Metric改善但Critical Guardrail失败时不得上线。
- Learning Record不得进入Product Fact。
- 评分模型不得根据少量实验自动在线改权重。

## 6. 与其他模块的依赖关系

- Dataset Snapshot通过Asset与External Source授权记录追踪。
- Opportunity引用Market、Product Identity和Commercial Scenario，但不修改它们。
- Experiment引用Offer/Listing Version的明确版本。
- AI可以提出Hypothesis Candidate，但必须人工审核。
- Model Calibration只形成离线候选，不能在线自更新。

## 7. CW-004实现范围

### CW-004 SCOPE

CW-004E-D已创建`Experiment`、`ExperimentRun`、不可变`ExperimentMeasurement`和
`ExperimentLearning`治理基础，冻结Hypothesis/Support与Experiment结果快照，并验证
来源、时间、状态、编号和关联不变量。DRAFT Experiment可在强并发与幂等约束下更新；
数据库跨表Trigger和统一父行锁序保护Ready、Complete及子对象创建。CW-004不实现采集、
自动评分、分流或统计分析。

## 8. 明确延后范围

### DEFERRED

真实数据源授权接入、搜索/竞品采集、机会评分、Experiment Assignment服务、
Exposure埋点、统计显著性、Guardrail计算、自动Decision和模型权重更新。

## 9. 禁止事项

### PROHIBITED

- 把搜索量、宏观进口额或竞品Listing当作SKU需求事实；
- 把外部竞品写入Catalog Product Model；
- 无证伪条件的Opportunity Hypothesis；
- 样本不足宣布胜者；
- Critical Guardrail失败仍自动上线；
- Learning Record写入Product Fact；
- 少量实验触发在线模型权重自动变更。

## 10. 验收或验证要点

- Observation保存Source、License、Collected At、Metric Definition和Snapshot；
- Hypothesis包含依据、证伪条件、潜力、置信度和执行风险分量；
- Experiment与Learning已通过规范Snapshot及SHA-256引用冻结版本；
- Schema允许记录证据等级和Integrity Assessment，但不声称统计引擎已实现；
- 全部网络调用由Stub替代；
- 所有对象受Tenant RLS和复合约束保护。

### OPEN IMPLEMENTATION DETAIL

统计库、最小样本规则、Assignment随机化算法、指标窗口和Exposure去重Key在未来
Experiment里程碑决定。

## 11. 相关文档链接

- [文档集索引](README.md)
- [市场与商业](06-market-listing-and-commercial.md)
- [AI治理](08-ai-governance.md)
- [事件与一致性](10-domain-events-and-consistency.md)
- [CW-004E合同](../codex/CW-004E-peripheral-skeletons-task.md)
