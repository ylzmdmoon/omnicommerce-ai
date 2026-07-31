# CW-004E-C Opportunity 实施合同

Status: LOCKED — DOCUMENTATION PHASE  
Parent: [CW-004E Master](CW-004E-master-implementation-boundary.md)  
Decision Date: 2026-07-31

## 1. 目的

建立可证伪、来源明确并需人工批准的商业机会假设。Opportunity用于组织决策，不是
Product Fact或Verified Enterprise Knowledge。

## 2. 模型归属

- `OpportunityHypothesis`：目标Market/Segment、假设、证伪条件、Owner和状态。
- `OpportunitySupportLink`：指向明确支持或反驳来源版本的关系。
- `OpportunityAssessment`：潜力、证据置信度、执行风险及评估输入快照。
- `OpportunityCandidate`：人工或AI提出、尚未晋升为Hypothesis的候选。

## 3. 支持来源合同

OpportunitySupportLink只允许引用：

```text
FactRevision
EvidenceRevision
MarketObservation
```

Link保存来源类型、来源ID、来源版本、关系`SUPPORTS / CONTRADICTS /
CONTEXT_ONLY`及创建者。删除或取代来源不会静默删除Link，而是触发重新评估。

## 4. AI与人工批准

- AI生成Opportunity必须先创建`OpportunityCandidate`，来源标记
  `AI_GENERATED`并引用`AIOutputCandidate`。
- 人工创建使用`HUMAN_PROPOSED`，也不能绕过审核直接成为ACTIVE Hypothesis。
- Candidate晋升需要Reviewer、Reason、Expected Version和专用Command。
- 晋升事务创建Hypothesis、Support Links、Audit、Entity Revision和Outbox；失败
  全部回滚。
- AI置信度只能作为Assessment输入，不能替代Evidence Confidence或人工决定。

## 5. 状态与不变量

```text
OpportunityCandidate: PROPOSED → PENDING_REVIEW → ACCEPTED / REJECTED / EXPIRED
OpportunityHypothesis: DRAFT → READY_FOR_ASSESSMENT → ACTIVE
                       → SUPPORTED / NOT_SUPPORTED / INCONCLUSIVE / RETIRED
```

- Hypothesis必须含可操作的证伪条件。
- Potential、Evidence Confidence和Execution Risk分别保存与展示。
- 合规硬阻断和商业门槛优先于任何Opportunity评分。
- 普通PATCH不得设置ACCEPTED、ACTIVE或最终结论状态。
- Opportunity不能修改其支持的Fact、Evidence或Observation。

## 6. 未来验收合同

1. 缺少支持来源或证伪条件的Candidate不能晋升。
2. Fact/Evidence引用必须为明确Revision且属于同Tenant。
3. AI_GENERATED Candidate不能自动晋升。
4. 相同Idempotency Key重放无重复Hypothesis；不同Payload返回409。
5. 并发审核只有一个成功，失败方不产生Kernel附属记录。
6. Assessment保存输入版本，历史结果不可覆盖。
7. Tenant A不能引用Tenant B的Fact、Evidence、Observation或Candidate。
8. 事件不传Fact值、Observation正文或Assessment敏感正文。

## 7. 明确排除

自动机会评分、市场规模推算引擎、AI自动决策、Market Claim、Pricing、Listing、
Order和真实外部数据接入不在本包。

## 8. 相关文档

- [Market Intelligence Model](../product-intelligence/13-market-intelligence-model.md)
- [AI Governance Contract](CW-004E-A-ai-governance-task.md)
- [Experiment Contract](CW-004E-D-experiment-task.md)
