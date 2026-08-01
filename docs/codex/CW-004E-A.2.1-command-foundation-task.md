# CW-004E-A.2.1 AI Governance Command Foundation

Status: ACCEPTED
Base: CW-004E-A.1 Database Foundation
Parent: [CW-004E-A.2 Kernel Integration](CW-004E-A.2-kernel-integration-task.md)
Implementation Milestone: CW-004E-A.2.1

## 1. 目标

将AI Governance的直接持久化操作转换为受OmniCommerce Platform Kernel治理的领域
Command，使每次写入都具备Tenant边界、幂等、审计、实体版本和事务Outbox保证。

本任务只建立Command Foundation，不实现API、Worker、AI调用或Review API。本文是
CW-004E-A.2总合同对三个Command的精化合同；若总合同的Prompt Revision或Candidate
Action/Event名称与本文不同，以本文锁定的A.2.1边界为准。

## 2. 实施范围

### ALLOWED

后续代码实施只允许修改：

- `packages/database/src/`；
- `packages/database/test/`；
- `packages/database/src/platform-command.ts`，且仅限三个Command确实需要的公共
  Kernel能力。

公共Kernel变更必须保持领域无关并通过既有回归测试，不得为AI对象复制一套事务、
幂等、Audit、Revision或Outbox实现。

### FORBIDDEN

- `apps/api`、`apps/worker-node`、OpenAPI和HTTP Controller；
- AI SDK以及OpenAI、Gemini、Claude调用；
- Agent、Tool调用、Prompt执行或AI工作流引擎；
- Opportunity、Experiment、Commerce及CW-004F模型；
- CW-004E-B、CW-004E-C、CW-004E-D或CW-004E-E实现。

## 3. 统一执行链

三个Command必须遵循同一Kernel执行链：

```text
Command
  → Tenant Context
  → Idempotency Check
  → Database Transaction
  → Domain Mutation
  → AuditEvent
  → EntityRevision
  → OutboxEvent
  → Idempotency Result
  → Commit
```

Tenant只能来自服务端Context，Command Payload不得接受或覆盖`organization_id`。
Idempotency检查与结果持久化必须使用现有Kernel语义；所有领域与Kernel写入在同一
PostgreSQL事务内完成。对于明确不创建EntityRevision的Prompt Command，执行链中的
Revision步骤为“不适用”，不得创建替代记录。

## 4. Command清单

A.2.1只设计和约束：

1. `CreateAITaskDefinitionCommand`；
2. `CreateAIPromptVersionCommand`；
3. `TransitionAIOutputCandidateCommand`。

不得以辅助方法、Repository或“内部Command”为名增加第四个领域写入口。

## 5. CreateAITaskDefinitionCommand

### 5.1 输入裁决

Command业务输入严格映射已验收的CW-004E-A.1 Schema：

```text
key
name
inputSchema
outputSchema
riskLevel
allowedPurposes
```

不增加或接受`task_type`、`type`、`description`或`organizationId`。`key`是稳定且机器
可识别的任务类型标识，`name`是人类可读名称；任务行为和治理边界由输入/输出Schema、
风险等级和允许用途共同定义。`organizationId`只取自Tenant Context，初始`status`和
`rowVersion`分别为`DRAFT`和1。创建者追踪由同事务`AuditEvent.actorId`承载，不为
`AITaskDefinition`增加Schema中不存在的`createdBy`列。

### 5.2 事务合同

一次成功Command在同一事务创建：

- `AITaskDefinition`；
- `AuditEvent`，`action = AI_TASK_CREATED`；
- `EntityRevision`，`entityType = AI_TASK_DEFINITION`、
  `entityVersion = 1`；
- `OutboxEvent`，`eventType = ai.task.created.v1`；
- 完成状态的`IdempotencyRecord`及首次响应结果。

Task初始`rowVersion`与Entity Revision、Outbox的`aggregateVersion`必须一致为1。
同Tenant稳定Task Key的唯一性错误必须映射为稳定领域错误，不得向调用方暴露Prisma
或数据库约束细节。初始Entity Revision的`payloadHash`绑定规范化后的完整Command
Request：`key`、`name`、`inputSchema`、`outputSchema`、`riskLevel`和
`allowedPurposes`。

### 5.3 事件与审计

Audit、Revision Change Summary和Outbox只记录Task ID、版本、初始状态、操作、领域和
Correlation信息，不得复制Task Key、输入/输出Schema、允许用途正文或其他可能包含
企业内容的字段。

## 6. CreateAIPromptVersionCommand

### 6.1 不可变版本合同

- 不允许修改任何已有Prompt Version；
- 每次修正创建新的不可变`AIPromptVersion`行；
- `version`必须在同一Tenant、同一Task内原子递增；
- 并发创建不得产生重复Version，也不得把数据库唯一约束错误直接暴露给调用方；
- Task必须属于当前Tenant，跨Tenant或不存在引用按稳定引用错误处理。

后续实现应在事务内锁定同一Task或使用等价的可证明串行化机制，读取当前最大Version
并创建`max + 1`。失败重试必须仍受同一Idempotency Key约束。

### 6.2 事务合同

一次成功Command在同一事务创建：

- `AIPromptVersion`；
- `AuditEvent`，`action = AI_PROMPT_VERSION_CREATED`；
- `OutboxEvent`，`eventType = ai.prompt.version.created.v1`；
- 完成状态的`IdempotencyRecord`及首次响应结果。

Prompt Version使用自身`version`作为不可变版本号，不额外创建`EntityRevision`。
Audit、Outbox和Idempotency响应不得保存Prompt正文。

## 7. TransitionAIOutputCandidateCommand

### 7.1 允许转换

A.2.1只允许CW-004E-A.1数据库状态机已经锁定的转换：

```text
GENERATED → REVIEW_REQUIRED
REVIEW_REQUIRED → ACCEPTED
REVIEW_REQUIRED → REJECTED
ACCEPTED → ARCHIVED
```

Command必须要求`expectedVersion`，并以强乐观并发控制同时匹配Candidate ID、当前
Tenant和`rowVersion`。状态转换成功时`rowVersion`只递增1。

`REVIEW_REQUIRED → ACCEPTED/REJECTED`还必须在同一Kernel事务确认`actorId`非空，且
该User在当前Organization下具有`ACTIVE OrganizationMember`；验证后把`actorId`写入
`reviewedBy`。失败不得改变Candidate或留下任何Kernel附属记录。

### 7.2 事务合同

一次成功Command在同一事务执行：

- 更新`AIOutputCandidate.status`和`rowVersion`；
- `AuditEvent`，`action = AI_CANDIDATE_STATUS_CHANGED`；
- Candidate的下一条`EntityRevision`；
- `OutboxEvent`，`eventType = ai.candidate.status.changed.v1`；
- 完成状态的`IdempotencyRecord`及首次响应结果。

Entity Revision和Outbox的Aggregate Version必须等于更新后的Candidate
`rowVersion`。Entity Revision的`payloadHash`绑定Candidate ID、数据库中实际的
Candidate Payload Hash、前后状态和Aggregate Version；实际Payload Hash仅作为事务内
Revision计算上下文，不进入Command/Idempotency响应、Audit、Change Summary或Outbox。
Audit与事件只保存状态变化摘要，不保存Candidate Payload。

CW-004E-A.1未锁定Candidate内容字段的数据库级不可变Trigger；这项能力不在A.2.1
Command Foundation范围内，不得借本任务新增Migration。

### 7.3 ACCEPTED边界

`ACCEPTED`只表示AI候选完成治理审批，不等于：

- Product Fact；
- Evidence；
- Verified Knowledge；
- Opportunity；
- 自动商业决定。

A.2.1不得创建、修改或晋升任何Accepted Business Object，也不得通过Candidate
状态变化写入CW-004D或后续领域对象。

## 8. Idempotency合同

- 所有写Command必须接受非空`Idempotency-Key`；
- Key按当前Tenant和稳定Command Scope隔离，并绑定Canonical Payload Hash；
- 同Key、同Payload返回首次保存的完整结果；
- 同Key、不同Payload返回`409 IDEMPOTENCY_KEY_REUSED`；
- 并发同Key只能有一次领域执行，其他请求等待或重放已保存结果；
- Replay不得重复创建AuditEvent、EntityRevision或OutboxEvent；
- 失败事务不得留下完成记录、半完成记录或阻断后续安全重试的孤立状态。

`409`是Kernel稳定错误语义，供未来Adapter映射；本任务不实现HTTP响应。

## 9. 并发合同

两个请求使用不同Idempotency Key、相同`expectedVersion`并发转换同一Candidate时：

- 恰好一个成功；
- 另一个返回`409 CONCURRENCY_CONFLICT`；
- 失败方不得创建Audit、EntityRevision、Outbox或完成的Idempotency结果；
- 不得暴露`P2002`、`P2025`、SQLSTATE、约束名或Prisma错误正文。

Prompt Version并发创建必须产生连续且不重复的版本。每个成功版本各有一组Audit、
Outbox和Idempotency结果；失败或重放不得消耗版本号或产生附属记录。

## 10. Audit脱敏合同

Audit不得包含：

- Prompt正文；
- Context正文；
- Candidate正文；
- 完整AI输出；
- Secret。

只允许保存：

- `entityType`；
- `entityId`；
- `action`；
- 有界状态变化摘要；
- `correlationId`。

Metadata必须采用白名单构造，禁止把Command Payload整体写入Audit。

## 11. Outbox脱敏合同

领域事件Payload只允许：

```text
id
aggregateVersion
previousStatus
status
domain
```

不适用的字段应省略或使用明确的非敏感值。Payload不得包含Prompt、Context、
Candidate内容、完整AI输出、Schema正文或Secret。CloudEvents信封继续复用既有Tenant、
Correlation、Causation和Classification合同。

## 12. 事务回滚合同

测试必须能够在Audit、EntityRevision、Outbox或Idempotency任一环节强制失败，并
证明整个事务回滚：

- Domain对象无部分创建或状态更新；
- AuditEvent无残留；
- EntityRevision无残留；
- OutboxEvent无残留；
- IdempotencyRecord无残留或半完成记录。

不得只断言Command抛错；必须比较失败前后的领域对象及Kernel附属记录数量和内容。

## 13. Migration纪律

默认不新增Migration。当前CW-004E-A.1 Schema应能表达本合同。

严禁修改：

- `20260731000100_cw004e_ai_governance_foundation`；
- 任何CW-004A至CW-004D Migration。

只有证明当前Schema无法表达锁定合同、记录具体缺口并获得人工批准后，才能新增独立
前向Migration；不得使用手工数据库补丁或`prisma db push`。

## 14. 后续实施测试合同

数据库集成测试至少覆盖：

1. Create AI Task原子性；
2. Create Prompt Version原子性；
3. Prompt并发版本递增；
4. Candidate Transition原子性；
5. 相同Key、相同Payload Replay；
6. 相同Key、不同Payload冲突；
7. 强制Outbox失败时全事务回滚；
8. Candidate并发转换只有一个成功；
9. Replay不重复Kernel附属记录；
10. Tenant A不能操作Tenant B对象；
11. Audit和Outbox不包含Prompt或Candidate正文。

测试不得调用API应用、Worker、网络、AI模型或外部平台。

## 15. 完成边界

A.2.1只建立Command Foundation。以下能力尚未开始：

- API与HTTP Controller；
- Worker和后台AI执行；
- AI Provider或SDK调用；
- Candidate Review API；
- Accepted Business Object创建或晋升；
- CW-004E-B、CW-004E-C、CW-004E-D、CW-004E-E；
- CW-004F。

## 16. 验收要点

- 三个Command均复用现有Platform Kernel和Tenant事务；
- Task、Prompt和Candidate的领域/Kernel写入满足各自原子合同；
- Prompt不创建EntityRevision且并发Version不重复；
- Candidate必须使用`expectedVersion`且并发只有一个成功；
- Idempotency Replay和冲突语义稳定；
- 强制失败无领域或Kernel残留；
- Audit、Outbox严格脱敏；
- Tenant隔离和既有Kernel/RLS回归测试通过；
- 无Schema或Migration变化，除非另获人工批准。

## 17. 相关文档

- [CW-004E-A.2 Kernel Integration](CW-004E-A.2-kernel-integration-task.md)
- [CW-004E-A AI Governance合同](CW-004E-A-ai-governance-task.md)
- [CW-004A Kernel合同](CW-004A-kernel-events-task.md)
- [AI Governance Model](../product-intelligence/14-ai-governance-model.md)
- [Domain Events and Consistency](../product-intelligence/10-domain-events-and-consistency.md)

## Acceptance

- Status: ACCEPTED
- Accepted date: 2026-08-01
- Accepted implementation commit: `bcc5ad38fd6c9d19572e970d5499a3579c9559cb`
- AI Command unit tests: 6/6
- AI Command database integration tests: 20/20
- Database integration tests: 75/75
- Full unit tests: 96/96
- Full integration tests: 144/144
- RLS checks: 8/8
- `pnpm ci:check`: exit code 0
- Prisma migrations: 22, database schema up to date
