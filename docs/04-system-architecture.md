# 04 — 系统架构设计

**版本：** v0.2.0  
**状态：** Codex Work 开发基线  
**适用阶段：** Ozon食品行业试点P0-P3  
**架构原则：** 模块化单体优先、异步任务解耦、市场适配层隔离、AI不作最终合规决定

## 1. 架构目标

系统必须支持以下业务闭环：

```text
企业与项目
→ SKU/配方/标签/证据导入
→ 监管路径与合规闸门
→ 市场评分和单品经济模型
→ AI生成结构化销售资产
→ 多角色审核批准
→ Ozon导出/只读同步/受控写入
→ 实验数据回收
→ 决策报告
```

首个版本重点保证：可追溯、可审计、可人工控制、可替换模型、可扩展市场，而不是追求微服务数量或大规模并发。

## 2. 总体架构

```text
Browser
  │ HTTPS
  ▼
Reverse Proxy / TLS
  ├── Web App: Next.js
  └── API: NestJS
         │
         ├── PostgreSQL + pgvector
         ├── Redis / BullMQ
         ├── MinIO / S3
         ├── Node Worker
         ├── Python AI Worker
         ├── Model Gateway
         │     ├── Local OpenAI-compatible endpoint
         │     └── Cloud model providers
         └── Market Adapters
               └── Ozon Adapter

Observability: OpenTelemetry → logs/metrics/traces
```

## 3. 部署单元

### 3.1 `web`

- Next.js + TypeScript；
- 负责管理后台、表单、导入向导、审核工作台和实验看板；
- 不直接访问数据库、Ozon或模型；
- 所有业务操作通过`api`；
- 使用服务端会话或HttpOnly Cookie，不在浏览器持久保存外部平台密钥。

### 3.2 `api`

NestJS模块化单体，是业务规则唯一权威执行层。

建议模块：

```text
AuthModule
OrganizationModule
ProjectModule
CatalogModule
FormulaModule
EvidenceModule
ComplianceModule
MarketAdapterModule
ScoringModule
EconomicsModule
ContentModule
ReviewModule
PublishingModule
ExperimentModule
ReportingModule
AuditModule
JobModule
```

模块之间通过公开Application Service调用，不直接跨模块修改数据库表。

### 3.3 `worker-node`

- PostgreSQL权威Background Job与Transactional Outbox消费者；
- Redis仅可承担可丢失、可重建的唤醒和投递加速，不保存任务权威状态；
- 执行后续工作包注册的导入校验、文档处理编排、评分重算、导出包、同步任务和报告生成；
- 与API共用NestJS领域模块或共享包；
- 所有任务必须幂等，使用原子领取、Lease、Heartbeat和Attempt记录；
- 临时错误指数退避，永久错误或超过重试次数进入Dead Letter。

### 3.4 `worker-ai`

- Python 3服务，建议FastAPI用于健康检查和管理接口，队列消费者用于任务处理；
- 负责结构化提取、语言生成、事实核对、俄语质量评估和Embedding；
- 不直接作`PASS/BLOCK`最终决定；
- 输出必须通过JSON Schema校验；
- 只接收任务所需的最小上下文。

### 3.5 `model-gateway`

统一模型适配器，不在业务代码中散落供应商SDK。

职责：

- OpenAI兼容接口封装；
- 本地/云端模型路由；
- 超时、重试、熔断、降级；
- Token和费用记录；
- 结构化输出校验；
- Prompt/模型/参数版本记录；
- 数据敏感级别与供应商策略匹配。

### 3.6 `postgres`

- 业务主数据库；
- JSONB保存低频扩展数据，但核心可查询字段必须正规化；
- pgvector用于事实、商品和内容相似度，不用于代替关系约束；
- 全部业务写入使用数据库事务；
- 数据库迁移是唯一结构变更方式。

### 3.7 `redis`

- 短期缓存；
- 可重建的Worker投递加速；
- Ozon和模型调用限流状态；
- 不保存幂等结果、Background Job或其他唯一业务事实。

### 3.8 `minio`

保存：

- 原始导入文件；
- 证书、检测报告、标签、图片；
- 生成的导出包和决策报告；
- 文件哈希和元数据保存在PostgreSQL；
- 浏览器通过短期预签名URL访问。

## 4. 架构风格决策

### 4.1 采用模块化单体

理由：

- 首个试点业务规则仍在快速调整；
- 跨模块事务较多；
- 小团队和Codex协作更容易保持一致；
- 可通过队列隔离耗时任务；
- 后续仅在明确性能或团队边界出现后拆服务。

### 4.2 API与Worker共享领域规则

合规、评分、成本等规则不得在API和Worker各写一套。建议Monorepo共享：

```text
packages/domain
packages/contracts
packages/config
packages/observability
packages/test-fixtures
```

### 4.3 外部系统使用Anti-Corruption Layer

Ozon字段、状态和错误不得直接渗入核心领域对象。连接器完成：

```text
Core ListingPackage
↔ Ozon Mapping DTO
↔ Ozon API/Export
```

## 5. 建议Monorepo结构

```text
/
├── apps/
│   ├── web/
│   ├── api/
│   ├── worker-node/
│   └── worker-ai/
├── packages/
│   ├── domain/
│   ├── contracts/
│   ├── database/
│   ├── config/
│   ├── observability/
│   ├── ui/
│   └── test-fixtures/
├── prompts/
├── adapters/
│   └── ozon/
├── docs/
├── specs/
├── infra/
│   ├── compose/
│   └── scripts/
├── prisma/
└── .github/workflows/
```

Node包管理器建议使用`pnpm` workspace；Python使用独立`pyproject.toml`和锁文件。

## 6. 请求与任务流程

### 6.1 同步请求

同步接口仅完成短事务：

- 创建和修改业务对象；
- 查询；
- 审批；
- 触发任务；
- 返回任务ID。

超过约3秒的工作原则上进入队列。

### 6.2 异步任务

后续工作包可注册的任务类型示例：

```text
import.validate
import.apply
file.inspect
compliance.evaluate
score.calculate
cost.calculate
content.generate
content.verify
translation.review
export.build
ozon.sync.read
озon.publish.write
report.generate
reassessment.schedule
```

每个任务至少包含：

- `job_id`；
- `organization_id`；
- `project_id`；
- `actor_id`；
- `correlation_id`；
- `idempotency_key`；
- `input_snapshot_id`；
- `rule/prompt/model version`；
- 最大重试和超时。

任务状态、Lease、Heartbeat、重试、Dead Letter和Job Attempt存储在
PostgreSQL。Worker使用`FOR UPDATE SKIP LOCKED`的受限数据库函数原子领取；
Redis不可决定任务是否存在或是否完成。

## 7. 多租户与授权

### 7.1 租户边界

- 每个业务实体必须带`organization_id`；
- 项目、SKU和附件不得跨组织引用；
- 唯一索引应包含`organization_id`；
- 所有Repository方法必须显式接收TenantContext；
- 集成测试必须包含跨租户越权用例。

### 7.2 数据库防御

CW-004A已经建立：

- 应用层`TenantContext`与复合外键/约束；
- 事务内`SET LOCAL ROLE omnicommerce_app`；
- `app.current_organization_id`事务级GUC；
- 所有租户表`ENABLE`和`FORCE ROW LEVEL SECURITY`；
- 同时包含`USING`与`WITH CHECK`的租户策略；
- 非Owner、非Superuser、非`BYPASSRLS`的运行时登录角色；
- RLS Manifest与CI数据库覆盖检查。

未设置Tenant GUC时，租户表默认拒绝读写；客户端不能通过请求参数自由覆盖Tenant。

### 7.3 RBAC

权限使用`resource:action`：

```text
sku:read
sku:write
compliance:review
claim:approve
cost:read_sensitive
listing:publish
credential:manage
report:export
```

角色只是权限集合，不能把权限判断硬编码为角色名称。

## 8. 一致性与版本化

以下对象必须不可变版本化：

- 配方；
- 包装与标签；
- 证据内容及哈希；
- 市场适配包；
- 合规规则；
- 费率；
- Prompt；
- 模型参数；
- 商品包；
- 评分输入快照。

发布记录必须引用具体版本，不能只引用“当前SKU”。

## 9. 状态机

关键状态变化必须通过领域服务，禁止前端任意写字符串。

### 9.1 SKU合规状态

```text
DRAFT
→ DATA_INCOMPLETE
→ UNDER_CLASSIFICATION
→ HOLD_FOR_DOCUMENTS
→ UNDER_REVIEW
→ PASS / PASS_WITH_CONDITIONS
→ APPROVED_FOR_CONTENT
→ APPROVED_FOR_PUBLISH
→ ACTIVE
→ REASSESSMENT_REQUIRED
→ SUSPENDED / BLOCKED / RETIRED
```

### 9.2 商品包状态

```text
DRAFT
→ GENERATED
→ FACT_CHECK_FAILED / READY_FOR_REVIEW
→ COMPLIANCE_REVIEW
→ LANGUAGE_REVIEW
→ FINANCE_REVIEW
→ APPROVED
→ EXPORTED / PUBLISHED
→ SUPERSEDED / WITHDRAWN
```

## 10. 可观测性

每次请求和任务生成`correlation_id`，贯穿API、队列、模型和Ozon连接器。

必须采集：

- HTTP延迟和错误率；
- 队列等待、执行、重试和死信；
- 模型成功率、JSON校验失败率、费用；
- Ozon调用状态、429、重试和同步延迟；
- 合规BLOCK/HOLD原因分布；
- 导入错误分布；
- 审批周期。

日志为结构化JSON，禁止写入密钥、完整证件号码、配方附件全文和未脱敏成本明细。

## 11. 故障与恢复

- 外部模型不可用：任务保留并可切换模型，不绕过审查；
- Ozon不可用：写入任务暂停，不重复创建商品；
- Redis短时故障：业务事实不丢失，任务可从数据库Outbox重建；
- MinIO不可用：禁止完成证据上传审批；
- 规则更新失败：继续使用最近已批准版本并告警；
- 数据库恢复：每日备份并定期验证恢复流程。

建议使用Transactional Outbox保存需投递事件，避免数据库提交成功但队列消息丢失。

## 12. 扩展边界

未来可拆出的服务候选：

- Document Processing；
- Model Gateway；
- Market Data Ingestion；
- Publishing Connectors；
- Analytics Warehouse。

拆分条件必须由实际负载、独立发布需求或团队边界触发，不因“微服务更先进”而拆分。

## 13. 明确禁止

- 浏览器直连数据库、模型或Ozon；
- 自动化登录/模拟点击Ozon后台；
- 非官方网页批量爬取作为核心依赖；
- LLM直接写最终合规状态；
- 未审批内容自动发布；
- 将外部API响应直接作为核心领域模型；
- 在代码中永久硬编码平台费率、类目属性、温区和保质期门槛。

## 14. CW-004B模块落位

CW-004B仍运行在同一个NestJS API、PostgreSQL主库和Node Worker边界内，不拆分
微服务。新增Product Core应用模块承载Party、Catalog和Schema Registry命令；
所有写入复用CW-004A Tenant Transaction与Kernel：

```text
Authenticated Tenant Context
→ Product Core Command
→ Tenant-scoped PostgreSQL Transaction
→ Domain State + Audit + Entity Revision + Outbox + Idempotency
```

Product Core不在事务内调用MinIO、Redis、AI或外部平台。GLOBAL Schema Registry
行只通过受控Owner运维流程发布，普通Tenant API只创建TENANT行。CW-004B事件继续
由既有Outbox/Worker投递，不新增Kafka、消息网关或业务Worker Handler。

## 15. CW-004C资产、文档与导入落位

CW-004C保持模块化单体：NestJS API签发单对象短时URL并提交Kernel Command；
Node Worker处理Synthetic Scan、对象对账和XLSX解析；PostgreSQL保存权威状态、
Audit、Revision、Outbox和Background Job；MinIO仅保存Private、Versioned
二进制。API与Worker使用非Root最小权限账号，所有MinIO读取均在数据库事务外。
Finalize先在PostgreSQL重放幂等结果，再访问MinIO；具体
`object_key + version_id + etag + uploaded_at`绑定一旦写入永久冻结。签名PUT锁定
由不可变Tenant行拥有的精确Object Key，因此未Finalize与重复PUT版本在上传时即
归属同一Tenant。Reconcile只枚举当前Tenant登记Key的版本，并以复合身份和24小时
宽限识别孤儿；不扫描或输出其他Tenant Key。Worker在外部读取/解析前独立提交
ImportBatch PARSING v2，完成或失败提交v3。
本阶段不增加微服务、Kafka、OCR、真实杀毒、Evidence或正式产品晋升。

## 16. CW-004D Fact、Evidence与治理落位

CW-004D继续使用同一NestJS API、PostgreSQL主库和Node Worker。API中的
Knowledge模块只编排严格DTO、权限与Problem Details；全部跨表写入进入现有
Tenant事务Kernel，使领域写、Audit、EntityRevision、Outbox和Idempotency结果
原子提交。

Fact与Evidence采用稳定Root和不可变Revision。DocumentVersion及SourceAnchor只作
明确证据引用，二进制仍由MinIO保存；数据库事务中不访问MinIO。Evidence验证时
按`validUntil`创建PostgreSQL权威`knowledge.evidence.expire` Job，Node Worker
幂等地执行失效、数据质量Issue、ReviewTask和Fact重评事件。Redis不保存任何事实、
审核或Job权威状态。

十张新增Tenant表均纳入RLS Manifest并`ENABLE/FORCE RLS`。Typed Value、
Verified冻结、append-only历史、多态引用和父Subject删除保护由SQL Check及Trigger
纵深保证。第一轮审查进一步由前向Migration增加Root/current归属、严格Revision
状态机、Link创建窗口、每Root单一Verified、数据库canonical Hash、REFERENCE
目标验证与Stewardship排他区间。Verify、最终Review Decision、Conflict Resolution
和Data Quality处理均在锁定Tenant事务中保存Actor/Reason及Kernel附属记录；
Evidence反证、取代与过期只触发治理重评，不覆盖Fact值。当前未增加Market、
Offer、Listing、Readiness、AI、OCR或外部平台模块。
