# CW-004 总实施边界

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文将 CW-004 固化为 **Product Intelligence Foundation Milestone（产品智能基础里程碑）**，定义六个可独立实施、迁移、验收和审查的工作包，而不是一个巨型开发任务。

## 2. 适用范围

本文约束 CW-004A 至 CW-004F 的依赖顺序、主要对象归属、API 与事件合同、迁移纪律、共同延期项和禁止事项。具体实现必须同时遵循相应工作包合同。

## 3. 已锁定决策

### LOCKED DECISION：工作包顺序

```text
CW-004A
  ↓
CW-004B
  ↓
CW-004C
  ↓
CW-004D
  ↓
CW-004E
  ↓
CW-004F
```

| 工作包 | 唯一主要责任 | 建议分支 |
| --- | --- | --- |
| CW-004A | Kernel、RLS、Outbox、Inbox、Idempotency、Background Job | `codex/cw-004a-kernel-events` |
| CW-004B | Party、Facility、Brand、Product、Variant、Trade Item、Attribute Definition、Schema Pack | `codex/cw-004b-catalog-schema` |
| CW-004C | Storage Object、Digital Asset、Document、Source Anchor、Import Batch、Candidate | `codex/cw-004c-assets-import` |
| CW-004D | Fact Record、Fact Revision、Evidence、Review Task、Data Quality Issue | `codex/cw-004d-facts-evidence` |
| CW-004E | Market、Offer、Listing、Commercial、Opportunity、Experiment、AI 治理骨架 | `codex/cw-004e-peripheral-skeletons` |
| CW-004F | Product Intelligence View、Readiness Projection、端到端合成验收 | `codex/cw-004f-read-model-acceptance` |

### LOCKED DECISION：API 合同

- 基础路径统一为 `/api/v1`。
- 写操作按合同使用 `Idempotency-Key`；对已有聚合进行并发敏感写入时同时使用 `If-Match`。
- Tenant 由认证后的组织上下文注入，不接受客户端自由传入或覆盖。
- 状态变化使用专用 Command，例如：

```text
POST /facts/{id}/verify
POST /evidence-revisions/{id}/verify
POST /product-design-revisions/{id}/release
```

- 普通 `PATCH` 不得直接写入 `status = VERIFIED`、`status = RELEASED` 或 `status = APPROVED`。
- 异步操作返回 `202 ACCEPTED`，响应包含 `operationId` 和 `consistency = EVENTUAL`。
- 并发冲突返回 `409 CONCURRENCY_CONFLICT`。
- 校验失败返回 `422 VALIDATION_FAILED`。
- 错误响应使用 `application/problem+json`，并包含稳定的内部 `code`。

### LOCKED DECISION：Integration Event 合同

Integration Event 使用 CloudEvents 兼容信封：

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

事件 `data` 只传对象 ID、Revision ID、Aggregate Version、状态变化摘要和影响域；不得传完整 Product Fact 值、文件正文、配方、成本、Secret、完整 Prompt 或其他敏感业务内容。交付语义为 `AT_LEAST_ONCE`，消费者必须通过 Inbox 与业务幂等键去重。

### LOCKED DECISION：迁移纪律

每个工作包必须拥有独立分支、独立 Migration、独立任务文档、独立 Acceptance、独立测试报告和聚焦 Commit。不得：

- 使用 `prisma db push` 替代正式 Migration；
- 自动合并 `main`；
- 将 CW-004A 至 CW-004F 一次性实现；
- 创建超大单 Commit；
- 接受未经人工审查的迁移 SQL；
- 仅在应用代码中实现 RLS；
- 使用数据库 Owner、Superuser 或 `BYPASSRLS` 账号运行应用；
- 在数据库事务中调用 MinIO、AI 或外部 API。

## 4. 核心对象及边界

每个对象仅有一个主要归属工作包。后续工作包可以引用前序对象，但不得复制其写模型责任：

- CW-004A 提供跨领域基础设施与租户数据库强制边界。
- CW-004B 提供主体、品牌、产品身份和 Schema Registry。
- CW-004C 提供资产、文档与导入候选层。
- CW-004D 提供事实、证据与治理审批层。
- CW-004E 只提供外围领域最小骨架。
- CW-004F 只提供投影、查询与合成端到端验收。

## 5. 关键状态和不变量

- 前序工作包验收通过后，后序工作包才能开始。
- 每个写模型必须明确 Tenant、RLS、复合约束、Revision、删除和事件策略。
- Candidate、正式主数据和 Read Model 是不同层；Candidate 不得绕过审批直接晋升。
- PostgreSQL 是正式状态与 Background Job 的权威来源；Read Model 可重建。
- Audit、Entity Revision 和 Outbox 必须与领域 Command 同事务。
- 任何异步成功响应都不得暗示最终一致的派生结果已经完成。

## 6. 与其他模块的依赖关系

- 依赖 CW-003 的 Authentication Guard、Organization Context、Permission Guard 基础和 AuditEvent，不修改其协议。
- 依赖 PostgreSQL、Prisma、MinIO、Redis 和现有模块化单体进程边界。
- CW-004A 为全部后续租户业务表提供 RLS 与事务基础。
- CW-004F 只从 CW-004B 至 CW-004E 的权威数据和事件构建投影。

## 7. CW-004 实现范围

### CW-004 SCOPE

CW-004 的完成意味着产品智能基础的数据合同、治理入口、外围骨架和可重建查询路径经过合成数据验收；不表示任何远期领域已经达到生产完备状态。实施以六份合同为准：

- [CW-004A Kernel 与事件合同](../codex/CW-004A-kernel-events-task.md)
- [CW-004B Party、Catalog 与 Schema 合同](../codex/CW-004B-party-catalog-schema-task.md)
- [CW-004C 资产与导入合同](../codex/CW-004C-assets-import-task.md)
- [CW-004D 事实、证据与治理合同](../codex/CW-004D-facts-evidence-governance-task.md)
- [CW-004E 外围骨架合同](../codex/CW-004E-peripheral-skeletons-task.md)
- [CW-004F Read Model 与合成验收合同](../codex/CW-004F-read-model-acceptance-task.md)

## 8. 明确延后范围

### DEFERRED

CW-004 不实现：

- 真实 AI 调用；
- Ozon、Amazon 或其他外部平台 API；
- 自动平台发布；
- 完整 BOM 和配方引擎；
- 生产批次、质量放行和召回；
- 完整税费和利润引擎；
- 自动机会评分；
- 统计实验分析；
- OCR 服务；
- 视频处理；
- Elasticsearch；
- Kafka；
- 微服务拆分；
- 通用工作流设计器；
- 真实企业数据导入。

## 9. 禁止事项

### PROHIBITED

- 不得削弱 CW-002 多租户约束或修改 CW-003 认证协议。
- 不得让客户端指定 Tenant、绕过 RLS 或形成跨租户引用。
- 不得让 AI Output Candidate、导入 Candidate 或平台回写直接覆盖正式事实。
- 不得在骨架工作包内实现被延期的业务引擎。
- 不得提交真实文件、凭据、配方、成本或企业数据。

## 10. 验收或验证要点

- 六个工作包依赖单向且主要责任无重复。
- 每个对象在[物理数据模型](11-physical-data-model.md)中具有唯一工作包归属。
- API、错误码、事件信封和迁移纪律在所有合同中保持一致。
- 所有租户业务对象都要求 Tenant ID、RLS、复合约束和跨租户拒绝。
- CW-004F 的投影可在删除后从权威数据和事件重新构建。
- 总体验收定义见 [CW-004 文档验收](../acceptance/CW-004-documentation-acceptance.md)。

## 11. 相关文档链接

- [文档集索引](README.md)
- [领域总览](00-product-intelligence-overview.md)
- [物理数据模型](11-physical-data-model.md)
- [事件与一致性](10-domain-events-and-consistency.md)
- [资产、安全与租户](09-assets-security-and-tenancy.md)
- [CW-004 文档验收](../acceptance/CW-004-documentation-acceptance.md)

### OPEN IMPLEMENTATION DETAIL

- 每个工作包的精确 Migration 文件名和部署窗口。
- `If-Match` 的具体 ETag 编码格式。
- Operation 查询端点的分页与保留期限。
- Outbox、Inbox 和 Background Job 的批大小、Lease 时长与退避参数。
