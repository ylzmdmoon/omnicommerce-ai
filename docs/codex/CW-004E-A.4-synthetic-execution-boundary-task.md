# CW-004E-A.4 Synthetic Execution Boundary

Status: ACCEPTED
Base: CW-004E-A.3 ACCEPTED (`f667b536fa369ab1d43c88465f3b74a42cede29d`)
Implementation Milestone: CW-004E-A.4
Decision Date: 2026-08-01

## 1. 目的

以完全确定、进程内、无网络的Synthetic Stub验证AI Governance从Task和Prompt治理、
Tenant白名单Context、Run与Candidate持久化，到Audit、EntityRevision、Outbox和
Idempotency的完整边界。本阶段不声称具备真实AI能力。

Synthetic输出只用于验证治理链，不具有Product Fact、Evidence、Verified Knowledge、
Opportunity或自动决策地位。所有风险等级的输出都必须先成为`GENERATED` Candidate；
`HIGH`和`CRITICAL`不得自动接受，`CRITICAL`任务不得由Synthetic执行器作最终决定。

## 2. 实施范围

本阶段只实现：

1. `AITaskDefinition`的`DRAFT → ACTIVE` Command；
2. `AIPromptVersion`的`DRAFT → APPROVED` Command；
3. 固定Global Synthetic Model与`ai-governance:execute`Permission；
4. 六类Product Core来源的服务端白名单Context；
5. 确定性JSON Schema输入和输出校验；
6. 同步Synthetic Run、Context Snapshot、Candidate和Usage持久化；
7. 同事务Audit、Candidate EntityRevision、Outbox与Idempotency；
8. 三个Command API、Contracts、OpenAPI和验收测试。

明确排除真实模型、Provider SDK、网络请求、RAG、Vector Database、Agent、Tool、Worker、
自动Routing或Fallback，以及Fact、Evidence、Opportunity、Learning、Market、Experiment、
Commerce、CW-004E-B/C/D/E和CW-004F实现。

## 3. 前向Migration

初始授权的A.4数据Migration是
`20260801000200_cw004e_ai_synthetic_execution_seed`。它只负责：

- 以固定UUID注册Global、`ACTIVE`的Synthetic Model；
- 注册`ai-governance:execute`Permission；
- 将Migration执行时已拥有`ai-governance:manage`的Role一次性映射到执行Permission。

该继承是一次性快照，不是持续同步规则。Migration不得改变Prisma Schema、表结构、
枚举、索引、Trigger或RLS，也不得覆盖已有但内容冲突的注册记录。

运行时验证发现，CW-004A的Default Privileges已向后续创建的Global Model Registry继承
`INSERT`、`UPDATE`和`DELETE`，A.1中的`GRANT SELECT`不会隐式撤销这些既有权限。该问题
在实施阶段被发现；2026-08-01人工验收追认增加安全前向Migration
`20260801000300_cw004e_ai_model_registry_privilege_fix`，且只执行对
`omnicommerce_app`的三项写权限撤销。不得修改已应用的Seed Migration，也不得借该修复
改变表结构、RLS或其他对象权限。正式Migration总数由23增加到25。

固定Model合同：

```text
id            = 00000000-0000-4000-8000-0000000000a4
providerKey   = synthetic
modelKey      = deterministic-json
modelVersion  = 1
displayName   = Deterministic Synthetic JSON Executor
status        = ACTIVE
```

Capabilities固定声明`executorType=SYNTHETIC_STUB`、`deterministic=true`、
`networkAccess=false`、`providerSdk=false`、`externalTools=false`和`costMode=ZERO`。
Tenant运行时只能读取Global Model Registry，不能写入；客户端不能选择Model ID。

## 4. Task激活Command

`activateAITaskDefinition`只允许`DRAFT → ACTIVE`，要求Tenant Context、
Idempotency Key、Correlation/Causation Context和`expectedVersion`。成功事务必须：

- 将Task状态更新为`ACTIVE`并使`rowVersion`增加1；
- 写入`AI_TASK_STATUS_CHANGED` Audit；
- 写入绑定完整规范化Task定义及新状态的EntityRevision；
- 写入`ai.task.status.changed.v1` Outbox Event；
- 完成Idempotency结果。

`ACTIVE`、`SUSPENDED`或`RETIRED`不得通过该Command重新激活；Suspend与Retire延期。
API为`POST /api/v1/ai/task-definitions/{id}/activate`，使用
`ai-governance:manage`、`Idempotency-Key`和强`If-Match`，成功返回`200`、新ETag与
`Cache-Control: no-store`。

## 5. Prompt批准Command

`approveAIPromptVersion`只允许`DRAFT → APPROVED`。Prompt必须属于Path中的Task和当前
Tenant，Command使用Prompt `rowVersion`执行强乐观并发，不得改变`templateContent`、
`templateHash`、`variableSchema`或`version`。

成功事务写入`AI_PROMPT_STATUS_CHANGED` Audit、
`ai.prompt.status.changed.v1` Outbox和Idempotency结果。Prompt继续使用自身不可变版本，
不创建平台EntityRevision。`APPROVED`、`SUPERSEDED`和`RETIRED`不得重复批准；
Supersede与Retire延期。

API为
`POST /api/v1/ai/task-definitions/{taskId}/prompt-versions/{promptId}/approve`，Body为严格
空对象，使用`ai-governance:manage`、`Idempotency-Key`和强`If-Match`，成功返回`200`、
新ETag和`no-store`。

## 6. Context白名单

A.4只允许显式适配以下当前Tenant的Product Core来源：

- `BRAND`；
- `FACILITY`；
- `PRODUCT_FAMILY`；
- `PRODUCT_MODEL`；
- `PRODUCT_VARIANT`；
- `TRADE_ITEM`。

每个适配器只选择`id`、固定`type`、对象存在时的`code`/`name`、`status`和
`rowVersion`。禁止`SELECT *`、动态表名、动态列名、自由JSON Context、任意SQL、URL，
以及Fact、Evidence、Document或Asset正文。不存在或跨Tenant来源返回
`422 INVALID_REFERENCE`。

Context必须Canonical JSON规范化，并以
`canonicalJsonHash(whitelistedContext)`计算`snapshotHash`。相同Tenant、来源类型、
来源ID和Hash可复用Snapshot；来源内容或`rowVersion`改变必须产生新Hash。
相同Snapshot复合身份的并发创建使用参数化、事务级Advisory Lock串行化，以关闭Prisma
`upsert`的唯一约束竞争窗口；该锁不改变不同Snapshot之间的并发，也不引入新表或服务。

## 7. JSON Schema边界

使用成熟的Draft-07 JSON Schema Validator验证服务端白名单Context和Synthetic输出。
配置必须确定、不得类型强制、填充默认值或删除字段，并拒绝远程或非本地`$ref`。不得
加载网络Schema、执行自定义代码或在错误中泄漏Task Schema、Prompt、Context或Candidate
正文。

稳定错误为：

- `AI_INPUT_SCHEMA_VALIDATION_FAILED`；
- `AI_OUTPUT_SCHEMA_VALIDATION_FAILED`。

编译或验证失败必须回滚整个Command事务。

## 8. 确定性Synthetic Executor

`executeDeterministicSyntheticTask`是纯函数，只接受Task Key、规范化Purpose、Prompt
Template Hash、固定Model标识、白名单Canonical Context和Context Snapshot Hash。
不得接收数据库、HTTP Client、Secret、Provider Credential、Tool、Shell或文件系统写
能力。

Candidate Type固定为`SYNTHETIC_RESULT`，初始状态固定为`GENERATED`。Fingerprint只由
规范化输入计算，禁止时间、随机数、UUID、环境变量、主机或网络信息参与。相同Task、
Prompt、Purpose和Context必须产生相同Candidate Payload Hash；Context或Prompt改变必须
改变Hash。

## 9. Synthetic Run事务

`executeSyntheticAITask`使用独立Scope `ai.synthetic-run.execute`。执行前在同一Tenant
事务确认Task为`ACTIVE`、Prompt属于Task且为`APPROVED`、固定Model为`ACTIVE`、规范化
Purpose在`allowedPurposes`中，并取得当前Tenant白名单Source。

一次成功事务依序完成：

1. 创建或复用`AIContextSnapshot`；
2. 创建`REQUESTED`、`rowVersion=1`的`AIRun`；
3. 更新为`RUNNING`、`rowVersion=2`并记录`startedAt`；
4. 调用纯Synthetic Executor；
5. 校验输出Schema；
6. 创建`GENERATED`、`rowVersion=1`的`AIOutputCandidate`；
7. 创建零成本`AIUsageRecord`；
8. 更新Run为`COMPLETED`、`rowVersion=3`并记录`completedAt`；
9. 写入两个Audit、Candidate EntityRevision和两个Outbox Event；
10. 完成Idempotency结果并Commit。

事务内没有任何外部调用。失败时Context、Run、Candidate、Usage、Audit、Revision、
Outbox和Idempotency必须一起回滚。

## 10. Usage计量

Usage固定为：

```text
executorType  = SYNTHETIC_STUB
estimatedCost = 0.000000
currency      = USD
latencyMs     = 0
```

`inputUnits`和`outputUnits`采用Canonical JSON UTF-8字节长度。Synthetic units are
deterministic byte-based test units, not provider tokens；不得称为OpenAI Token或模型
Token。

## 11. Kernel、Audit、Revision与Outbox

公共`executeIdempotentKernelCommand`可向后兼容地接受零个、单个或多个Audit、Revision
与Outbox，并允许根据领域执行结果构造记录。既有单数调用者无需改写；所有记录仍与领域
Mutation和Idempotency处于同一事务。Replay不得执行记录构造器或增加附属记录。

Synthetic Run至少写入：

- Audit：`AI_RUN_COMPLETED`、`AI_CANDIDATE_CREATED`；
- EntityRevision：`AI_OUTPUT_CANDIDATE`、`entityVersion=1`，Hash绑定实际Candidate
  Payload Hash以及Run、Task、Prompt和Context身份；
- Outbox：`ai.run.completed.v1`、`ai.candidate.created.v1`。

Audit、Revision Summary和Outbox不得包含Prompt、Context、Candidate正文、Candidate
Payload Hash、Task Schema、Source业务正文或Secret。Outbox只允许对象ID、版本、状态与
领域摘要。AIRun、Context Snapshot和Usage不创建EntityRevision。

## 12. Idempotency与并发

Request Hash绑定规范化后的Task ID、Prompt ID、Purpose、Source Type和Source ID，不绑定
服务器生成的Run、Snapshot、Candidate或Usage ID。同Key同Payload返回首次相同ID；同Key
不同Payload返回`409 IDEMPOTENCY_KEY_REUSED`；并发同Key只执行一次。Replay不得重复
任何领域或Kernel记录。

不同Key、相同输入可以创建不同Run和Candidate，但Candidate Payload Hash必须相同。

## 13. API合同

Synthetic API为`POST /api/v1/ai/task-definitions/{id}/synthetic-runs`，使用
`ai-governance:execute`和`Idempotency-Key`。Body只允许`promptVersionId`、`purpose`、
`sourceType`和`sourceId`，并设置`additionalProperties: false`。客户端不能传Tenant、
Actor、Model、Context、Run、Candidate、Payload、状态、并发、执行器或成本字段。

成功返回`201 Created`、`ETag: "v3"`和`Cache-Control: no-store`。响应只返回Run ID与
状态、Context Snapshot ID、Candidate ID/Type/Status/Version、零成本Usage摘要和
Correlation ID，不得返回Context、Prompt、Candidate Payload或Hash、Task Schema或
Model Capabilities。

## 14. 稳定错误

- `AIGovernanceValidationError` → `422 VALIDATION_FAILED`；
- `AIGovernanceInvalidReferenceError` → `422 INVALID_REFERENCE`；
- `OptimisticConcurrencyError` → `409 CONCURRENCY_CONFLICT`；
- `IdempotencyConflictError` → `409 IDEMPOTENCY_KEY_REUSED`；
- `IdempotencyInProgressError` → `409 IDEMPOTENCY_IN_PROGRESS`；
- 非ACTIVE Task → `409 AI_TASK_NOT_ACTIVE`；
- 非APPROVED Prompt → `409 AI_PROMPT_NOT_APPROVED`；
- 非ACTIVE固定Model → `409 AI_MODEL_NOT_ACTIVE`；
- 不允许Purpose → `422 AI_PURPOSE_NOT_ALLOWED`；
- 输入/输出Schema失败 → 对应稳定`422`Code。

API不得暴露Prisma、SQLSTATE、约束名、Stack Trace、SQL或任何敏感正文。

## 15. 验收合同

验收必须覆盖Migration与Permission、Global Model只读、Task激活、Prompt批准、六类Context
适配、输入/输出Schema、Run状态与版本、Candidate初始治理状态、Usage计量、确定性Hash、
幂等Replay与Conflict、并发同Key、事务回滚、Tenant隔离、Kernel多记录原子性、Audit/
Revision/Outbox脱敏、API认证与Permission、强If-Match、严格Body、ETag、no-store和OpenAPI。

还必须证明：

- 23→25长期数据库升级和全新空库25/25重放成功；
- Prisma Drift为`No difference detected`且Prisma Schema未修改；
- 不加载Provider SDK，不发生网络调用；
- 不创建Fact、Evidence、Opportunity、Learning或Commerce对象；
- 完整CI退出码为0。

## 16. 完成边界

完成状态为`IMPLEMENTED — AWAITING HUMAN ACCEPTANCE`，不得提前写ACCEPTED。不得Commit、
Push、创建PR或Tag；不得开始CW-004E-B/C/D/E或CW-004F。

## 17. 相关文档

- [CW-004E-A.3 Command API Surface](CW-004E-A.3-command-api-surface-task.md)
- [CW-004E-A.2 Kernel Integration](CW-004E-A.2-kernel-integration-task.md)
- [CW-004E-A AI Governance](CW-004E-A-ai-governance-task.md)
- [AI Governance Model](../product-intelligence/14-ai-governance-model.md)
- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [OpenAPI v1](../specs/openapi-v1.yaml)

## 18. 范围例外与后续平台硬化

A.4最初只授权一个数据Migration。由于Synthetic Seed Migration已应用到长期开发库后，
才确认CW-004A Default Privileges使Global Model Registry继承了租户运行角色的写权限，
因此不得回改已应用Migration，而以第二个最小前向Migration撤销该表的
`INSERT`、`UPDATE`和`DELETE`权限。

2026-08-01人工验收追认该范围例外，正式Migration总数为25。第二个Migration只修复
`ai_model_registry`当前权限，不修改Schema、RLS、Trigger或其他对象。

CW-004A的Default Privileges仍属于平台级后续硬化事项。未来新增Global或只读表时必须
单独审查运行角色权限；是否调整全局Default Privileges应通过独立平台安全任务完成，
不得在A.4内扩大修改范围。

## Acceptance

- Status: ACCEPTED
- Accepted date: 2026-08-01
- Accepted implementation commit: `ddda892064709d92d52553ef712a4c00d3d43cd1`
- Synthetic focused unit tests: 12/12
- Synthetic database focused tests: 33/33
- Synthetic API and OpenAPI focused tests: 25/25
- Full unit tests: 115/115
- Full integration tests: 195/195
- RLS checks: 8/8
- `pnpm ci:check`: exit code 0
- Prisma migrations: 25
- Fresh database migration replay: 25/25
- Prisma drift: No difference detected
- Prisma Schema unchanged
- `omnicommerce_app` has read-only access to `ai_model_registry`
- The second A.4 security Migration was retrospectively approved during human acceptance
- No real AI Provider, SDK, network, RAG, Agent, Tool or Worker execution was introduced
