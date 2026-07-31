# CW-004E-D Experiment 实施合同

Status: LOCKED — DOCUMENTATION PHASE  
Parent: [CW-004E Master](CW-004E-master-implementation-boundary.md)  
Decision Date: 2026-07-31

## 1. 目的

定义围绕Opportunity的实验结构、结果快照和组织学习历史，不实现流量分配、统计
引擎或Marketplace执行。

## 2. 模型归属

- `Experiment`：目标Opportunity、假设、方法、状态、窗口与停止规则。
- `ExperimentVariable`：受控变量定义及允许值。
- `ExperimentArm`：Control/Treatment组合和分配权重声明。
- `ExperimentMetric`：Primary、Secondary或Guardrail指标定义。
- `ExperimentResult`：不可变输入快照、样本、结果和完整性结论。
- `LearningRecord`：经人工接受的组织学习，可引用正向、失败或无结论结果。

## 3. 锁定不变量

- 每个Experiment必须引用同Tenant的OpportunityHypothesis。
- 开始前冻结Hypothesis、原则上一个Primary Metric、Critical Guardrail、实验窗口和
  停止规则；变更创建新Revision。
- Variable、Arm和Metric属于明确Experiment Revision。
- Result append-only并记录Evidence Level、输入版本、样本与Integrity状态。
- 样本不足或完整性失败只能得到`INCONCLUSIVE`，不能宣布Winner。
- Primary Metric改善但Critical Guardrail失败时不得形成上线决定。
- 失败实验仍是有价值的Learning来源，不得删除或改写。
- Learning是组织知识，不是Product Fact；不能自动修改Fact或Opportunity结论。

## 4. 状态合同

```text
Experiment: DRAFT → READY → RUNNING → STOPPED → ANALYZED → DECIDED / RETIRED
ExperimentResult: RECORDED → REVIEWED → ACCEPTED / REJECTED
LearningRecord: DRAFT → PENDING_REVIEW → ACCEPTED / REJECTED / SUPERSEDED
```

CW-004E只允许Synthetic Result录入和人工治理骨架，不声称完成统计有效性计算。

## 5. 未来验收合同

1. 没有Opportunity或冻结指标/停止规则的Experiment不能进入READY。
2. Arm权重、Variable值与Metric角色通过结构校验。
3. Result引用明确Experiment Revision且不可原地覆盖。
4. 失败与INCONCLUSIVE结果可生成待审核Learning。
5. Learning接受必须人工Command并与Audit/Revision/Outbox原子。
6. Learning不能写Product Fact，AI不能自动接受Learning。
7. 并发状态变化使用If-Match，重放使用Idempotency-Key。
8. Tenant/RLS、跨租户引用和事件脱敏测试通过。

## 6. 明确排除

Assignment、Exposure采集、随机化服务、统计显著性、自动停止、自动Winner、在线模型
调权、广告投放、Listing实验和真实流量均不在本包。

## 7. 相关文档

- [Market Intelligence Model](../product-intelligence/13-market-intelligence-model.md)
- [Opportunity Contract](CW-004E-C-opportunity-task.md)
- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
