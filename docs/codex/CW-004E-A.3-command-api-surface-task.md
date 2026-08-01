# CW-004E-A.3 AI Governance Command API Surface

Status: ACCEPTED
Base: CW-004E-A.2 ACCEPTED (`f5aaeb148a7f32265297e290eccf0c0d9ecf1bf2`)
Implementation Milestone: CW-004E-A.3
Decision Date: 2026-08-01

## 1. 目的

将CW-004E-A.2已接受的三个数据库Command暴露为受认证、Permission、Tenant、幂等和
乐观并发保护的HTTP Command API。本阶段只增加API适配层，不复制Kernel事务、Audit、
EntityRevision、Outbox或Idempotency实现。

## 2. 已授权范围

本阶段只暴露：

1. `createAITaskDefinition`；
2. `createAIPromptVersion`；
3. `transitionAIOutputCandidate`的四个专用状态动作。

允许修改Contracts、Nest API模块、OpenAPI和相关测试。经人工批准，本阶段还包含唯一
前向Migration `20260801000100_cw004e_ai_governance_permissions`。该Migration只注册
Permission数据并按既有RolePermission进行初始继承，不改变Prisma Schema、表、字段、
枚举、索引、Trigger或RLS。

## 3. 明确排除

- 不创建或执行`AIRun`；
- 不创建`AIContextSnapshot`、`AIOutputCandidate`或`AIUsageRecord`；
- 不提供Task、Prompt、Run或Candidate查询API；
- 不实现Candidate内容管理、Review UI或Accepted Business Object；
- 不实现Synthetic Stub、Worker、Provider SDK、真实模型、RAG、Agent或网络调用；
- 不实现Opportunity、Market、Experiment、Commerce、CW-004E-A.4或CW-004F。

物理Candidate状态只使用A.2已接受的`GENERATED`、`REVIEW_REQUIRED`、`ACCEPTED`、
`REJECTED`和`ARCHIVED`，不得恢复`PROPOSED`或`PENDING_REVIEW`。

## 4. API边界

基础路径固定为`/api/v1`：

| 方法与路径 | Permission | 结果 |
|---|---|---|
| `POST /ai/task-definitions` | `ai-governance:manage` | `201`、`ETag: "v1"` |
| `POST /ai/task-definitions/{id}/prompt-versions` | `ai-governance:manage` | `201`、`ETag: "vN"` |
| `POST /ai/output-candidates/{id}/submit` | `ai-governance:manage` | `200`、`REVIEW_REQUIRED` |
| `POST /ai/output-candidates/{id}/accept` | `ai-governance:review` | `200`、`ACCEPTED` |
| `POST /ai/output-candidates/{id}/reject` | `ai-governance:review` | `200`、`REJECTED` |
| `POST /ai/output-candidates/{id}/archive` | `ai-governance:review` | `200`、`ARCHIVED` |

所有响应使用`data`/`meta`Envelope、强ETag和`Cache-Control: no-store`。API不得接受
`organizationId`、`tenantId`或`actorId`，Tenant和Actor只来自认证上下文。

### 4.1 Task Definition

请求只含`key`、`name`、`inputSchema`、`outputSchema`、`riskLevel`和
`allowedPurposes`。禁止`description`、`taskType`、`status`、`rowVersion`和系统时间。
响应只返回ID、Resource Type、规范化Key、Version和Status，不返回Schema或允许用途正文。

### 4.2 Prompt Version

Task ID只来自Path。Body只含`templateContent`与`variableSchema`，不得接受
`taskDefinitionId`、`version`、`templateHash`或状态。响应不得返回Prompt、Hash或变量
Schema正文。

### 4.3 Candidate Command

四个端点的Body均为严格空对象，目标状态由服务端路径固定。客户端不得传入`status`或
`expectedVersion`。成功响应只含Candidate ID、前后状态和HTTP字段名`version`，不得返回
Candidate、Payload Hash、Run、Prompt或Context正文。

## 5. Header与幂等合同

六个POST均要求`Idempotency-Key`。Candidate Command还必须使用强`If-Match: "vN"`，
缺失、弱值、无引号、`v0`、负数、小数、多个ETag、星号或任意非法字符串必须在调用
数据库Command前返回`422 VALIDATION_FAILED`。

A.2 Command Request Hash必须覆盖Path ID、固定动作状态、Body和解析后的If-Match版本。
同Key同Payload重放首次响应并保持ETag；同Key不同Payload或不同专用动作返回
`409 IDEMPOTENCY_KEY_REUSED`。API层不得创建第二套幂等机制。

## 6. Permission裁决与Migration

运行时Guard只使用：

- `ai-governance:manage`；
- `ai-governance:review`。

`governance:manage`与`review:decide`只作为一次性Migration初始继承来源，绝不作为AI
API运行时Guard。Migration使用`ON CONFLICT DO NOTHING`注册全局Permission，因此不会
覆盖已经存在且描述不同的记录；Role映射按`organization_id`和`role_id`继承，不按Role
名称猜测、不删除旧权限、不向无来源权限的Role授权。

Legacy permission inheritance is a one-time migration snapshot, not an ongoing
synchronization rule.

## 7. 错误合同

错误使用`application/problem+json`与稳定Code：

- `AIGovernanceValidationError` → `422 VALIDATION_FAILED`；
- `AIGovernanceInvalidReferenceError` → `422 INVALID_REFERENCE`；
- `AITaskDefinitionKeyConflictError` → `409 AI_TASK_KEY_CONFLICT`；
- `OptimisticConcurrencyError` → `409 CONCURRENCY_CONFLICT`；
- `IdempotencyConflictError` → `409 IDEMPOTENCY_KEY_REUSED`；
- `IdempotencyInProgressError` → `409 IDEMPOTENCY_IN_PROGRESS`；
- 未认证 → `401`；缺少专用Permission → `403`。

Prisma Code、SQLSTATE、约束名、Stack Trace、SQL和敏感正文不得进入响应。

## 8. Controller职责

Controller只负责HTTP解析、认证/Tenant Context、Permission、Header与Zod Schema、调用
A.2 Command和响应映射。Controller不得直接写Prisma、Audit、Revision、Outbox、
Idempotency或Candidate状态，也不得拼接Prompt或执行AI。

## 9. 验收合同

验收必须覆盖认证、专用Permission、Tenant覆盖拒绝、严格Body、Task/Prompt创建与重放、
Task Key冲突、跨Tenant引用、四个Candidate动作、强If-Match、过期版本、Reviewer身份、
不同动作幂等冲突、Kernel附属记录不重复和敏感响应脱敏。

还必须验证：

- 两个Permission及其描述来自正式Migration；
- 旧Permission Role获得相应新Permission，对照Role不获得；
- 22→23升级及23个Migration全新重放成功；
- OpenAPI六个operationId唯一、请求Schema严格；
- 不创建Run、Context、Candidate、Usage、Fact、Evidence、Opportunity或Learning；
- 全测试阻断真实网络与模型调用。

## 10. 完成边界

完成状态为`IMPLEMENTED — AWAITING HUMAN ACCEPTANCE`，不得提前写ACCEPTED。不得Commit、
Push、创建PR或Tag。

## 11. 相关文档

- [CW-004E-A.2 Kernel Integration](CW-004E-A.2-kernel-integration-task.md)
- [CW-004E-A.2.1 Command Foundation](CW-004E-A.2.1-command-foundation-task.md)
- [CW-004E-A AI Governance](CW-004E-A-ai-governance-task.md)
- [AI Governance Model](../product-intelligence/14-ai-governance-model.md)
- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [OpenAPI v1](../specs/openapi-v1.yaml)

## Acceptance

- Status: ACCEPTED
- Accepted date: 2026-08-01
- Accepted implementation commit: `7472220acf5cc6e87f0e4af61f8cd9c9f9b29b25`
- Dedicated permissions:
  - `ai-governance:manage`
  - `ai-governance:review`
- AI HTTP integration tests: 12/12
- AI OpenAPI contract tests: 4/4
- Permission Migration tests: 2/2
- Full unit tests: 100/100
- Full integration tests: 162/162
- RLS checks: 8/8
- `pnpm ci:check`: exit code 0
- Prisma migrations: 23
- Fresh database migration replay: 23/23
- Prisma drift: No difference detected
- Prisma Schema unchanged
- No real AI Provider, SDK, Worker or external-network execution was added
