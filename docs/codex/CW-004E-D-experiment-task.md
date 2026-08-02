# CW-004E-D Experiment and Learning Foundation 实施合同

Status: IMPLEMENTED — AWAITING HUMAN RE-REVIEW
Base: `cw-004e-c-accepted-20260802` (`a90dbe5faa612d65d9a11b7518d05ac87daeb11c`)
Implementation Milestone: CW-004E-D
Date: 2026-08-02

## 1. 目的与边界

本包把ACTIVE `OpportunityHypothesis`连接到可审计实验、人工/外部执行记录、不可变
测量及人工审核Learning。所有写Command复用Tenant Transaction、AuditEvent、
EntityRevision、OutboxEvent和IdempotencyRecord。

本包不实现流量分配、统计显著性、自动Winner、外部广告/渠道执行、真实AI、Commerce、
CW-004E-E或CW-004F。Experiment、Measurement与Learning均不得自动修改Hypothesis、
Candidate、Fact、Evidence、Observation、Product或Commerce对象。

## 2. 唯一Migration与模型

唯一前向Migration：

```text
20260802000200_cw004e_experiment_learning_foundation
```

正式Migration从27增加至28。只实现四个Tenant模型：

- `Experiment`：计划、Hypothesis快照、生命周期与取消原因；
- `ExperimentRun`：一次执行、严格递增`runNo`与执行生命周期；
- `ExperimentMeasurement`：严格递增`measurementNo`的不可变测量；
- `ExperimentLearning`：实验快照、严格递增`learningNo`与独立人工审核。

`Experiment`额外持久化`hypothesisSnapshot`；`ExperimentLearning`额外持久化
`experimentSnapshot`。两个字段是满足历史可复现性所需的服务器生成快照，不是客户端
可写扩展。

## 3. 状态与数据库不变量

```text
Experiment: DRAFT → READY → ACTIVE → COMPLETED
            DRAFT / READY / ACTIVE → CANCELLED

ExperimentRun: PLANNED → RUNNING → SUCCEEDED / FAILED / CANCELLED
               PLANNED → CANCELLED

ExperimentLearning: PROPOSED → PENDING_REVIEW → ACCEPTED / REJECTED
```

- Experiment核心内容仅在DRAFT允许通过强`If-Match`、幂等Command修改；离开DRAFT后
  冻结，所有状态禁止物理删除；
- Ready要求ACTIVE Hypothesis及至少一个当前有效SUPPORTS Link，并冻结Hypothesis版本、
  支持集合、规范快照及SHA-256；
- Complete要求至少一个终态Run、一条Measurement且不存在非终态Run；
- Run内容不可变，时间和Reason只能由合法状态转换首次写入，禁止删除；
- Measurement只可追加到RUNNING或SUCCEEDED Run，禁止UPDATE和DELETE；
- Learning只可从COMPLETED Experiment提出，正文和实验快照创建后冻结，禁止删除；
- Review Reason、取消和失败Reason均NFKC、trim、1–2000字符并不可改写；
- PostgreSQL Check与Trigger对Runtime及表Owner共同形成历史保护；跨表Trigger在绕过
  Command时仍阻断无有效Support的Ready、无完整结果的Complete、非法Run/Measurement/
  Learning创建及父子Tenant或父对象错配。

## 4. 快照、哈希与并发

规范JSON递归排序对象Key、拒绝`undefined`、时间使用ISO-8601，哈希使用小写64位
SHA-256。Hypothesis Snapshot绑定Hypothesis正文、Market/Segment/Owner、版本和规范
SUPPORTS集合；Experiment Snapshot绑定Experiment/Hypothesis版本、所有终态Run及规范
Measurement标识和Payload Hash。

Ready在冻结前以`FOR UPDATE`锁定Hypothesis，锁后重读Hypothesis和当前有效SUPPORTS；
CW-004E-C追加Support遵循同一父行锁顺序，因此版本、Support集合与Hash来自同一原子
状态。Experiment的Ready、Start、Complete和Cancel统一先锁Experiment父行；Run创建
使用相同锁对象和顺序，Complete在检查结果前排除非终态Run。

Run、Measurement和Learning编号在父行`FOR UPDATE`锁下分配，从1严格递增。状态写使用
`expectedVersion`和条件更新；并发转换只允许一个成功，失败方得到稳定
`CONCURRENCY_CONFLICT`。

## 5. Kernel与事件

每个写Command在同一Tenant事务中完成Domain写入、Audit、Entity Revision、Outbox及
Idempotency Result。相同Key及规范化Payload重放首次结果；同Key不同Payload返回
`IDEMPOTENCY_KEY_REUSED`；事务失败不留任何Kernel附属记录。

事件白名单：

```text
experiment.created.v1
experiment.updated.v1
experiment.status.changed.v1
experiment.run.created.v1
experiment.run.status.changed.v1
experiment.measurement.recorded.v1
experiment.learning.proposed.v1
experiment.learning.status.changed.v1
```

Payload仅包含ID、状态、版本、编号和Hash。Reason、Objective、Method、Criteria、Plan、
Execution Context、Measurement Value、Learning正文和客户数据不得进入Audit Summary、
Revision Change Summary或Outbox Payload；发生后的完整治理状态只绑定Revision Hash。

## 6. 权限与RLS

专用权限为`experiment:view`、`experiment:manage`、`experiment:operate`和
`experiment:review`。旧权限只在Migration执行时用于一次性RolePermission快照，不
持续同步，也不充当HTTP Guard。

四表全部`ENABLE/FORCE ROW LEVEL SECURITY`，Policy仅绑定`omnicommerce_app`，并使用
`organization_id = platform_current_tenant_id()`。Tenant复合外键阻断跨租户引用；无
Tenant Context默认拒绝。

## 7. HTTP合同

实现23个`/api/v1`操作：8个Experiment（含`PATCH /experiments/{id}`）、7个Run、
2个Measurement和6个Learning操作。所有POST/PATCH写操作要求`Idempotency-Key`及强
`If-Match`；创建Experiment的
`If-Match`绑定Hypothesis版本，创建子对象绑定父Aggregate版本。所有响应使用强ETag和
`Cache-Control: no-store`。

列表响应不返回Objective、Method、Criteria、JSONB快照/计划/Context、Learning正文或
Reason；详情响应返回当前权限下的完整治理记录。客户端不得传`organizationId`、状态、
版本、编号、Hash或生命周期时间。

## 8. 验收状态

自动实现与定向测试已经完成，最终数量及Fresh/CI证据记录于
[CW-004E-D Acceptance](../acceptance/CW-004E-D-acceptance.md)。当前状态只表示等待人工
复审，不得解释为`ACCEPTED`。

## 9. 相关文档

- [CW-004E Master](CW-004E-master-implementation-boundary.md)
- [Opportunity Contract](CW-004E-C-opportunity-task.md)
- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [Market Intelligence与Experiment](../product-intelligence/07-market-intelligence-and-experiment.md)
- [数据库Schema](../05-database-schema.md)
