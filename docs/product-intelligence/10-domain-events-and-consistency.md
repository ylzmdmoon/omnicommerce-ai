# 10 — Domain Events and Consistency

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文件固定模块化单体、事务边界、Domain/Integration Event、Outbox/Inbox、
Background Job、Process Manager和可重建Read Model的一致性合同。

## 2. 适用范围

适用于API、Node Worker、PostgreSQL、Redis、MinIO以及所有CW-004模块间协作。

## 3. 已锁定决策

### LOCKED DECISION

- 一个API应用、一个PostgreSQL主库、一个MinIO对象存储、Redis辅助、独立Worker。
- 不拆微服务，不引入Kafka，不使用跨资源两阶段提交。
- 事件至少一次交付，消费者必须幂等。
- 同一Aggregate通过Aggregate Version判断顺序。
- Integration Event不传敏感正文。
- PostgreSQL是Background Job权威来源；Redis只加速投递。
- 正式发布前执行同步Preflight。
- Search和Read Model可重建。

## 4. 核心对象及边界

模块：

```text
Platform Kernel
Party & Brand
Catalog
Schema Registry
Product Knowledge
Asset & Document
Ingestion
Governance
Quality & Traceability
Market & Listing
Commercial
Market Intelligence & Experiment
AI Orchestration
Integration Adapters
```

术语：

- `Aggregate Root`：事务不变量的唯一写入入口。
- `Command`：带Actor、Tenant、Correlation、Idempotency和Expected Version的意图。
- `Domain Event`：同一模块事务内的事实。
- `Integration Event`：Outbox发布的跨模块稳定合同。
- `Outbox`：与权威写入同事务记录的待发布消息。
- `Inbox`：消费者去重和处理结果。
- `Background Job`：PostgreSQL中的权威异步工作项。
- `Process Manager`：跨事务推进状态，不持有外部调用事务。
- `Read Model`：可删除和重建的查询投影。

## 5. 关键状态和不变量

强一致范围：

```text
编码唯一性
当前Fact Revision
审批决定和状态
Candidate晋升
Listing Version批准
Audit + Entity Revision + Outbox同事务
```

最终一致范围：

```text
MinIO上传流程
Readiness
AI
OCR
搜索索引
平台同步
通知
报表
```

Background Job：`PENDING → LEASED → RUNNING → SUCCEEDED / RETRY_WAIT /
DEAD_LETTER / CANCELLED`。Lease到期允许重领；Job Attempt append-only。

## 6. 与其他模块的依赖关系

- API执行短事务与Command；Worker处理Job并复用相同领域规则。
- CW-004D Evidence Expiry先读取持久化Idempotency结果；已`EXPIRED`、已
  `SUPERSEDED`或已`REJECTED`的旧Job无副作用完成。Evidence Verify锁定Evidence
  Root，Evidence传播锁定受影响Fact Root，使审核、Active治理记录和Aggregate
  Version在并发下保持一致。
- MinIO Prepare/Upload发生在数据库事务外，Finalize通过Command确认。
- AI与平台调用只能由Job驱动，结果通过新Command写回。
- Projection消费Integration Event，并通过Checkpoint/InBox去重。
- AuditEvent保持CW-003结构；CW-004A扩展Entity Revision和Outbox合同，不改认证。

## 7. CW-004实现范围

### CW-004 SCOPE

CW-004A实现Aggregate Version、Entity Revision、Idempotency、Outbox、Inbox、
Background Job、Job Attempt、事务Tenant Context和Worker Lease基础。CW-004F实现
Readiness Projection、Checkpoint和重建验收。

CW-004D复用该Kernel发布`knowledge.fact.*`、`knowledge.evidence.*`、
`governance.review.*`和`governance.data_quality.*`事件。Fact与Evidence事件只含
对象ID、Revision ID、Aggregate Version、状态和影响域。Evidence失效同一Tenant
事务写失效事件、唯一Active Issue、ReviewTask及Fact重评事件。第一轮审查将
同一原子治理边界扩展到迟到`CONTRADICTS` Evidence与Evidence Revision取代：
新建Issue/Task时同时写Audit、EntityRevision和Outbox，复用Active记录时不重复
附属记录；受影响Fact的Aggregate Version递增。完整Fact值、Document/Anchor内容
和Reviewer Reason均不进入Outbox。

## 8. 明确延后范围

### DEFERRED

Kafka、分布式Saga平台、通用工作流设计器、Elasticsearch、跨服务事务、全局事件
Schema Registry产品和高吞吐流处理。

## 9. 禁止事项

### PROHIBITED

- 在数据库事务中调用MinIO、AI或外部API；
- 依靠Redis队列保存唯一Job事实；
- Integration Event传完整Fact值、文件正文、配方、成本、Secret或完整Prompt；
- 假设Exactly Once交付；
- 无Inbox或业务幂等键的消费者；
- Read Model反向成为权威写入源；
- A—F一次性实现为超大Commit。

## 10. 验收或验证要点

Integration Event采用CloudEvents兼容信封：

```text
specversion
id
source
type
subject
time
tenantid
aggregateversion
correlationid
causationid
classification
data
```

`data`只允许对象ID、Revision ID、Aggregate Version、状态变化摘要和影响域。
交付语义为`AT_LEAST_ONCE`；Inbox以Event ID和业务幂等键去重。

验证：

- Command、Audit、Entity Revision和Outbox同事务，失败全部回滚；
- 同Idempotency Key+同Payload返回原结果，不同Payload返回409；
- 重复事件无重复副作用；
- Lease过期可重领，超过重试进入Dead Letter；
- Aggregate Version乱序事件不覆盖新投影；
- 删除Projection后可从主数据/事件重建。

### OPEN IMPLEMENTATION DETAIL

Lease时长、Backoff公式、Dead Letter保留期、Outbox批量大小、Event type命名和
Checkpoint分片策略由CW-004A/F确定。

## 11. 相关文档链接

- [文档集索引](README.md)
- [资产与安全](09-assets-security-and-tenancy.md)
- [物理数据模型](11-physical-data-model.md)
- [CW-004总边界](12-cw-004-master-implementation-boundary.md)
- [CW-004A合同](../codex/CW-004A-kernel-events-task.md)
- [CW-004F合同](../codex/CW-004F-read-model-acceptance-task.md)
