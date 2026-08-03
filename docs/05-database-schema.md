# 05 — 数据库Schema设计

**版本：** v0.2.0  
**数据库：** PostgreSQL  
**ORM基线：** Prisma；必要约束和RLS使用SQL迁移  
**原则：** 关系约束优先、历史不可覆盖、租户隔离、可审计

## 1. 通用字段

绝大多数业务表包含：

```text
id UUID primary key
organization_id UUID not null
created_at timestamptz not null
created_by UUID null
updated_at timestamptz not null
updated_by UUID null
row_version integer not null default 1
```

软删除仅用于可恢复的管理对象；证据、审批、审计、发布和财务快照不得物理覆盖历史。

## 2. 关键枚举

```text
ProjectStatus = PREPARING | DATA_COLLECTION | COMPLIANCE_REVIEW |
                CANDIDATE_SELECTION | CONTENT_PRODUCTION | TESTING |
                REVIEWING | CLOSED | SUSPENDED

RegulatoryPath = F1 | F2 | F3 | F4 | F5 | F6
ComplianceDecision = PASS | PASS_WITH_CONDITIONS | HOLD | BLOCK
ClaimRisk = GREEN | AMBER | RED
ApprovalDecision = APPROVE | REJECT | RETURN
ListingStatus = DRAFT | GENERATED | READY_FOR_REVIEW | APPROVED |
                EXPORTED | PUBLISHED | SUPERSEDED | WITHDRAWN
JobStatus = QUEUED | RUNNING | SUCCEEDED | FAILED | DEAD_LETTER | CANCELLED
BackgroundJobStatus = PENDING | LEASED | RUNNING | RETRY_WAIT |
                      SUCCEEDED | DEAD_LETTER | CANCELLED
PlatformEventStatus = PENDING | LEASED | RETRY_WAIT | PUBLISHED | DEAD_LETTER
EvidenceLevel = E0 | E1 | E2 | E3 | E4 | E5
Confidentiality = PUBLIC | INTERNAL | CONFIDENTIAL | RESTRICTED
```

## 3. 身份与组织

### 3.1 `user_account`

- `email_normalized`唯一；
- `display_name`；
- `password_hash`或外部身份ID；
- `status`；
- `last_login_at`；
- MFA状态；
- 乐观锁`row_version`。

外部身份保存在`external_identity`，同一Provider的Subject全局唯一。
Refresh Token会话保存在`auth_session`，仅保存Token Hash、Family、过期、撤销、
最近使用时间和轮换后继关系，不保存原始Token。每个会话绑定
`organization_id + membership_id + user_id`，数据库复合外键确保会话选择的
Organization、Membership和User一致；`replaced_by_session_id`记录Refresh轮换链。

### 3.2 `organization`

- 法定/显示名称；
- 默认货币、时区、语言；
- 状态；
- 数据保留策略。

### 3.3 `organization_member`

复合唯一：`organization_id + user_id`。成员包含邀请、有效、暂停状态和
`row_version`。同一User允许加入多个Organization。

### 3.4 `role`, `permission`, `role_permission`, `member_role`

权限使用稳定`resource:action`字符串，不以UI名称作为代码判断依据。Role属于
Organization；`member_role`同时携带`organization_id`，并通过到Member和Role
的复合外键阻止跨组织绑定。CW-003预置`product:view`、`organization:view`和
`audit:view`三个基础Permission Key；预置Permission不等于自动向成员授权。

`role_permission`显式携带`organization_id`，并使用到`role`的Tenant复合外键；
该字段同时用于RLS，不能从客户端指定其他Organization。

### 3.5 Platform Kernel

CW-004A新增并通过`@@map`映射以下物理表：

| Prisma Model | 物理表 | 关键不变量 |
|---|---|---|
| `EntityRevision` | `platform_entity_revision` | 同Tenant、实体和版本唯一；只追加 |
| `IdempotencyRecord` | `platform_idempotency_record` | `organization_id + scope + key`唯一；请求SHA-256绑定 |
| `OutboxEvent` | `platform_outbox_event` | CloudEvents元数据、Aggregate Version、Lease和至少一次投递 |
| `InboxMessage` | `platform_inbox_message` | `organization_id + consumer_name + event_id`唯一 |
| `BackgroundJob` | `platform_background_job` | PostgreSQL权威状态、Lease、Heartbeat、Retry和Dead Letter |
| `JobAttempt` | `platform_job_attempt` | 每次领取形成不可混淆的Attempt序号 |

领域状态、`AuditEvent`、`EntityRevision`、`OutboxEvent`和已完成的
`IdempotencyRecord`必须在同一事务提交。金额、文件、Prompt或其他敏感正文不得
进入Integration Event。

### 3.6 RLS与数据库角色

租户事务执行：

```sql
SET LOCAL ROLE omnicommerce_app;
SELECT set_config('app.current_organization_id', :organization_id, true);
```

`omnicommerce_app`是NOLOGIN策略角色。部署使用独立
`omnicommerce_runtime`登录角色，它不是表Owner、Superuser，也没有
`BYPASSRLS`。所有包含`organization_id`的租户表及`organization`本身均启用并
强制RLS，策略同时配置`USING`和`WITH CHECK`。RLS Manifest测试把数据库中的
Tenant表集合与代码清单作精确比较，遗漏会使CI失败。

## 4. 项目与企业

### 4.1 `factory`

- `legal_name`；
- 统一社会信用代码密文和脱敏显示；
- 品牌；
- 生产地址；
- 出口/结算主体；
- 企业认证概览。

### 4.2 `market_entry_project`

- `factory_id`；
- `name`；
- `target_country`；
- `target_platform`；
- `market_adapter_version_id`；
- 基础货币；
- 预算；
- 状态和阶段日期。

## 5. 商品主数据

### 5.1 `product`

用于产品族/系列，多个SKU共享品牌和高层定位。

### 5.2 `sku`

关键约束：

- 复合唯一`organization_id + factory_id + internal_sku`；
- 净含量数值必须大于0；
- 状态与监管路径分离；
- 不直接存储“当前批准商品包”之外的派生文本。

### 5.3 `formula_version`

- `sku_id`；
- 单调版本号；
- 生效日期；
- 来源文件；
- 批准人；
- `content_hash`；
- 已被发布引用后不可修改。

### 5.4 `ingredient`

- 标准中文/英文/俄语名；
- CAS/INS/E编号等可选标识；
- 成分类型；
- 过敏原和活性成分标记。

### 5.5 `formula_ingredient`

- 顺序；
- 含量和单位（允许因商业保密为空，但必须说明原因）；
- 是否在标签中显示；
- 来源和确认状态。

### 5.6 `nutrition_profile`与`nutrition_item`

- 每100g/100ml/每份基准；
- 数值、单位、检测依据；
- 可用于声明标记。

### 5.7 `packaging_version`

消费者包装和运输箱规格、材料、温区、标签语言、箱规、图片引用。

### 5.8 `shelf_life_profile`

- 总保质期；
- 企业出库最低剩余期；
- 平台入仓最低剩余期；
- 到客最低剩余期；
- 温度区间；
- 开封规则；
- 规则和证据引用。

## 6. 事实、声明和证据

### 6.1 `evidence_document`

- 对象存储Key；
- 文件哈希、MIME、大小；
- 类型、编号、机构、有效期；
- 覆盖SKU/配方/批次；
- 验证状态；
- 机密级别。

### 6.2 `product_fact`

- 标准事实；
- 值和单位；
- 条件；
- 允许市场和渠道；
- 风险等级；
- 审批状态。

### 6.3 `fact_evidence_link`

多对多关系，并保存证据覆盖范围和人工说明。

### 6.4 `marketing_claim`

将对外宣传声明作为独立对象：

- 原文和语言；
- Claim类型；
- GREEN/AMBER/RED；
- 适用SKU；
- `source_fact_ids`；
- `source_evidence_ids`；
- 审批状态；
- 允许市场/渠道/有效期。

## 7. 规则与合规

### 7.1 `market_adapter`

例如`OZON_RU`，代表逻辑适配器。

### 7.2 `market_adapter_version`

- 语义版本；
- 生效时间；
- 来源清单；
- 状态：DRAFT/APPROVED/RETIRED；
- 发布后不可修改。

### 7.3 `compliance_rule`

- 规则代码；
- 适配包版本；
- 适用监管路径、类目和履约模式；
- 规则表达式；
- 结果PASS/HOLD/BLOCK；
- 缺失字段/文件；
- 来源、人工复核等级。

规则表达式建议存为受限JSON DSL，不允许执行任意脚本。

### 7.4 `compliance_assessment`

- 输入快照；
- AI分类建议；
- 命中规则；
- 最终决定；
- 条件和缺失项；
- 人工审核人；
- 复审日期。

### 7.5 `reassessment_trigger`

记录配方变更、证书过期、规则更新、平台异常等触发原因。

## 8. 市场、评分和经济模型

### 8.1 `market_snapshot`

数据来源、采集时间、真实性类型（官方/卖家真实/第三方估算/人工）、置信度和原始快照。

### 8.2 `competitor_listing`

- 平台商品ID和URL；
- 价格、评分、评论数；
- 规格、卖点、差评主题；
- 每次采集写新快照。

### 8.3 `scorecard_definition`

- 版本；
- 维度、权重、标准化方法、缺失数据处理；
- 阈值和等级。

### 8.4 `scorecard_result`

- 输入快照哈希；
- 各维度原始值、标准分和解释；
- 总分、置信度、风险标签；
- 定义版本。

### 8.5 `rate_card_version`

平台费率、物流、仓储、退货和其他成本参数的版本化集合。

### 8.6 `cost_scenario`

- CONSERVATIVE/BASE/OPTIMISTIC；
- 汇率和缓冲；
- 售价；
- 各成本项；
- 贡献利润、毛利率、盈亏平衡销量；
- 费率版本和输入快照。

金额使用`numeric(18,6)`，同时保存币种；禁止使用浮点类型计算财务结果。

## 9. 内容、Prompt和模型

### 9.1 `prompt_definition`

稳定Prompt Key，例如`ozon_listing_title_ru`。

### 9.2 `prompt_version`

- 版本；
- system/user模板；
- 输入/输出Schema；
- 允许任务风险级别；
- 测试集结果；
- 状态。

### 9.3 `model_configuration`

供应商、模型标识、端点、参数、数据策略、成本和启用状态。密钥不存此表，只存Secret引用。

### 9.4 `ai_run`

- 任务类型；
- Prompt和模型版本；
- 输入快照哈希；
- 输出；
- Token/费用/延迟；
- Schema验证和风险检测结果；
- 错误信息；
- 不保存不必要的敏感原始上下文。

### 9.5 `listing_package`和`listing_variant`

商品包引用SKU、配方、包装、事实、证据、适配包和Prompt的确切版本。

## 10. 审核与发布

### 10.1 `review_task`

- Review类型；
- 分配人；
- 截止时间；
- 状态；
- 对象版本。

### 10.2 `approval_record`

- 决策；
- 理由；
- 审核角色和用户；
- 对象版本；
- 电子签名元数据；
- 不可修改。

### 10.3 `publish_request`

- 目标连接器；
- 请求对象版本；
- 人工批准记录；
- 幂等键；
- 状态和回滚策略。

### 10.4 `external_listing`

保存Ozon商品ID、SKU、URL、首次/最近同步时间、状态和映射版本。

### 10.5 `external_operation_log`

脱敏后的请求摘要、响应、HTTP状态、错误分类、重试和关联ID。

## 11. 实验与分析

### 11.1 `experiment`

假设、SKU、商品包、价格、预算、库存、指标、停止条件和时间窗。

### 11.2 `metric_observation`

唯一约束建议：

```text
organization_id + experiment_id + metric_date + source + metric_name + dimension_hash
```

支持曝光、点击、加购、订单、广告、签收、退货、退款、报损和贡献利润。

### 11.3 `decision_report`

引用完整输入快照和结论：扩大、继续、调整、补证、暂停或退出。

## 12. 平台基础表

- `import_batch`, `import_row_error`；
- `job_record`, `dead_letter_job`；
- `outbox_event`；
- `audit_event`；
- `secret_reference`；
- `file_scan_result`；
- `notification`。

## 13. 关键约束

1. 发布记录必须引用已批准的商品包版本；
2. 商品包引用的配方和证据版本不可删除；
3. `BLOCK/HOLD`的最新合规评估禁止创建可执行发布请求；
4. RED声明禁止进入批准状态；
5. 证书过期触发相关SKU复审；
6. 跨组织外键必须由复合约束阻止；
7. 外部平台ID在同一连接器账户内唯一；
8. 金额和单位必须显式；
9. 所有AI输出先保存为草稿，不直接覆盖人工批准数据。

## 14. 索引建议

- 所有表`organization_id`首列索引；
- `sku(organization_id, internal_sku)`唯一；
- `evidence_document(expires_at, verification_status)`；
- `compliance_assessment(sku_id, created_at desc)`；
- `review_task(assignee_id, status, due_at)`；
- `job_record(status, queue_name, available_at)`；
- `metric_observation(experiment_id, metric_date)`；
- `audit_event(organization_id, occurred_at desc)`；
- 向量索引仅在真实数据量和查询模式确认后创建。

## 15. 数据迁移规则

- 迁移文件提交到Git；
- 禁止在正式库手工改表；
- 破坏性变更采用expand/migrate/contract；
- 迁移必须有回滚或前滚修复说明；
- Seed只创建测试/基础配置，不包含真实企业数据和密钥。

## 16. CW-004B已实施物理基线

CW-004B以Migration `20260729000100_cw004b_party_catalog_schema`新增：

```text
platform_external_identifier
party_party
party_facility
party_brand
catalog_product_family
catalog_product_design
catalog_product_design_revision
catalog_product_model
catalog_product_variant
catalog_variant_axis_value
catalog_trade_item
schema_attribute_definition
schema_schema_pack
schema_schema_pack_version
schema_attribute_requirement
```

所有Tenant对象使用`organization_id + id/code/reference`复合唯一约束和复合外键，
核心引用默认`ON DELETE RESTRICT`。所有Aggregate Root具有正整数
`row_version`。Product Design Revision和Schema Pack Version为不可变Revision；
数据库Trigger阻止已`RELEASED`行的更新和删除。CW-004B实际状态命令只实现
`DRAFT -> RELEASED`；`SUPERSEDED`仅为保留枚举。

四张`schema_`表支持锁定的GLOBAL共享引用特例：GLOBAL行的`organization_id`
为空，普通Tenant可读GLOBAL与本Tenant行，只能写本Tenant行。前向Migration
`20260729000200_cw004b_global_rls_policy_fix`为每张共享表分别定义绑定
`omnicommerce_app`的`SELECT`、`INSERT`、`UPDATE`和`DELETE` Policy；禁止使用
`FOR ALL`表达GLOBAL只读。`SELECT`允许GLOBAL和当前Tenant，写Policy的
`USING`/`WITH CHECK`只允许当前Tenant的`TENANT`行。Partial Unique Index保证
GLOBAL Key和Version唯一；直接FK、Scope Trigger与Tenant复合FK共同阻止错误
作用域和跨Tenant引用。其余业务表Tenant ID均非空。

前向Migration `20260729000300_cw004b_requirement_immutability`使
Attribute Requirement集合随Schema Pack Version冻结。Requirement INSERT要求
目标版本为`DRAFT`；UPDATE要求OLD和NEW版本均为`DRAFT`；DELETE要求OLD版本为
`DRAFT`。`RELEASED`或`SUPERSEDED`版本下的Requirement对Owner和应用角色均不可
增删改，领域命令的状态预检不能替代该数据库防线。前向Migration
`20260729000400_cw004b_requirement_release_serialization`进一步按UUID确定性
顺序对相关父版本取得`FOR SHARE`锁，再重新验证状态。Requirement写事务由此与
Schema Pack Version的`DRAFT -> RELEASED`更新串行化，既阻止顺序绕过，也关闭
未提交发布与并发写入之间的窗口。

Variant Signature以排序后的Attribute Definition ID与Canonical Axis Value Hash
计算SHA-256。External Identifier在CW-004B只绑定Trade Item；完整Namespace
Registry和校验位解析延期。BOM、配方、批次、质量、Fact、Evidence、Listing、
商业、实验和AI表均未在本工作包创建。

## 17. CW-004C已实施物理基线

Migration `20260729000500_cw004c_assets_import_foundation`新增
`asset_storage_object`、`asset_digital_asset`、`asset_asset_version`、
`asset_asset_subject_link`、`asset_document`、`asset_document_version`、
`asset_document_representation`、`asset_source_anchor`及四张
`ingestion_import_*`表。全部12表Tenant非空、使用复合外键并强制RLS。

Storage状态、Import状态和Candidate Promotion由数据库Trigger限制前向迁移；
AssetVersion、AssetSubjectLink、DocumentVersion、DocumentRepresentation和
SourceAnchor禁止UPDATE与DELETE。DocumentVersion提交时必须存在ORIGINAL
Representation，且所有版本引用ACCEPTED、绑定具体MinIO versionId的
StorageObject。JSONB只保存受控Candidate Payload，不是正式Product Fact。
多表accepted-storage Trigger的字段解析以
`20260729000600_cw004c_accepted_storage_trigger_fix`前向修复；首个已应用
CW-004C Migration保持不变。

第一轮审查通过三个继续前向的Migration固化：StorageObject身份、精确versionId、
实际Hash/MIME/大小和生命周期时间戳不可篡改；ACCEPTED对象插入版本时锁行验证；
七类Asset Subject禁止被物理删除；ImportBatch FAILED保存稳定`failure_code`和
最多512字符的脱敏`failure_summary`。Reconcile允许已绑定对象从相关状态进入
`MISSING_OBJECT`，但不修改AssetVersion、DocumentVersion或Representation历史。

第二轮审查由前向Migration
`20260729001000_cw004c_second_review_hardening`增加StorageObject的`etag`与
`uploaded_at`。`version_id/etag/uploaded_at/actual_*`只能在
`PREPARED → UPLOADED`一次性绑定；Tenant、Bucket、Object Key、声明证据、
`upload_expires_at`与`created_at`永久冻结。所有Storage UPDATE必须改变状态、
精确递增`row_version`并同步`updated_at`。Import Batch只能
`PENDING → PARSING → terminal`，其中独立PARSING Command为v2、完成或失败为
v3；Row和Issue禁止UPDATE/DELETE，Candidate只允许在身份/Payload/Hash不变时
执行`READY → PROMOTED`。

最终验收以前向Migration
`20260730001100_cw004c_final_acceptance_hardening`增加三个无条件
`BEFORE DELETE` Trigger：`asset_storage_object`、
`ingestion_import_batch`和`ingestion_import_candidate`分别抛出稳定
`CW004C_*_DELETE_FORBIDDEN`错误。Owner和Runtime Role均不能物理删除这些
权威记录；归档、过期与未来审计化Retention Cleanup不能通过直接DELETE绕过。

## 18. CW-004D已实施物理基线

前向Migration `20260730001200_cw004d_facts_evidence_governance`新增：

```text
knowledge_fact_record
knowledge_fact_revision
knowledge_evidence
knowledge_evidence_revision
knowledge_fact_evidence_link
knowledge_evidence_document_link
governance_stewardship_assignment
governance_review_task
governance_review_decision
governance_data_quality_issue
```

十表Tenant ID非空，全部`ENABLE/FORCE RLS`并绑定`omnicommerce_app`。
Fact、Evidence、DocumentVersion、SourceAnchor和Member引用使用Tenant复合约束；
多态Subject由数据库Trigger验证。Fact自然唯一为
`organization_id + subject_type + subject_id + attribute_definition_id`；同一
Revision只允许一个Active ReviewTask，活跃DataQualityIssue按
Tenant、Subject和稳定Code去重。

FactRevision把12种Typed Value映射为互斥物理列：一般数值、Measurement和Range
使用`NUMERIC(24,8)`，Integer/Duration使用`BIGINT`，Date使用`DATE`，List和
Structured JSON仅在对应类型使用`JSONB`。Check Constraint保证唯一表示、非负
Duration、`range_min <= range_max`、单位存在和SHA-256值Hash；Trigger再核对
AttributeDefinition类型及Enum集合。

Verified Fact/Evidence内容、来源、有效期与Hash冻结；Revision、两类Link、
ReviewDecision和DataQualityIssue禁止物理删除。前向Migration
`20260730001300_cw004d_reference_and_history_hardening`继续增加Governance多态
引用检查、Stewardship/ReviewTask历史删除保护，以及被Fact或Evidence引用的
Product Family、Product Model、Product Variant、Trade Item和Facility删除保护。
这些Trigger对Owner和Runtime Role均有效。前向Migration
`20260730001400_cw004d_rls_policy_alignment`将十表RLS谓词统一为CW-004A接受的
`platform_current_tenant_id()`，并继续明确绑定`omnicommerce_app`。

Fact冲突不覆盖当前Verified Revision。候选进入`CONFLICTED`并创建Active Issue；
显式解决命令在一个Tenant事务中更新Revision、Root指针、ReviewTask、Issue及
Kernel记录。Evidence过期Job只将Evidence Revision转为`EXPIRED`，并创建或复用
重评Issue与Task；不修改Fact值。

Evidence Expiry先读取Idempotency Replay；`EXPIRED`、`SUPERSEDED`和`REJECTED`
终态对新Key只保存无副作用结果，`DRAFT`与`PENDING_REVIEW`拒绝。Evidence Verify
先锁定Evidence Root并重读current Revision及审核状态；同一Root并发Verify只有
一个成功。Evidence状态传播在处理每个受影响Fact前锁定Fact Root，在锁内复用
Active Issue/ReviewTask并生成连续Aggregate Version，避免并发唯一索引异常。

第一轮审查的前向Migration
`20260730001500_cw004d_first_review_hardening`进一步保证：

- Fact/Evidence Root的current Revision必须同Tenant且归属该Root；
- Root、Revision与治理身份冻结，Revision只允许合同状态矩阵并精确递增
  `rowVersion`；
- Evidence Document Link只在Evidence `DRAFT`创建，Fact Evidence Link只在Fact
  `DRAFT`或`CANDIDATE`创建；
- 两个Partial Unique Index分别保证每个Fact/Evidence Root最多一个
  `VERIFIED` Revision；
- `valueCanonical`与物理Typed Value由数据库重算比对，并以`pgcrypto`校验
  `valueHash`；
- REFERENCE只允许PARTY、FACILITY、BRAND、PRODUCT_FAMILY、PRODUCT_DESIGN、
  PRODUCT_MODEL、PRODUCT_VARIANT、TRADE_ITEM、DIGITAL_ASSET和DOCUMENT，且目标
  必须属于当前Tenant；
- Stewardship有效区间由Exclusion Constraint并发安全地禁止重叠；
- DataQualityIssue保存acknowledged/resolved Member与resolution reason。

当前正式Migration总数为21；既有17个CW-001至CW-004C Migration以及CW-004D
01200、01300、01400均未修改。

2026-07-31长期开发库在仓库外保留custom-format备份及结构快照后，已删除并仅用
21个正式Migration重建。重建后`JobAttemptOutcome`不存在`LEASE_EXPIRED`，
`cw004d_reference_exists`参数与正式01500一致，01500文件/数据库Checksum匹配，
且长期库与独立Fresh 21/21数据库均为`No difference detected.`。

## 19. CW-004E-B Market Foundation物理基线

前向Migration `20260801000400_cw004e_market_foundation`新增：

```text
market_country
market_market
market_segment
market_channel
market_observation
```

Country为Global参考表，alpha2、alpha3和numericCode分别唯一；应用Policy Role只拥有
SELECT，并显式撤销DML、TRUNCATE、REFERENCES和TRIGGER。其余四表Tenant ID非空，
全部`ENABLE/FORCE RLS`且Policy绑定`omnicommerce_app`。Segment、Channel和
Observation通过含Tenant与Market的复合外键阻断跨租户或跨Market引用。

Market状态由数据库保护`DRAFT → ACTIVE → RETIRED`，CW-004E-B仅开放Activate。
MarketObservation每行表示一个Revision，使用`NUMERIC(24,8)`保存Metric Value；
Source、Hash、Metric、Unit、Geography、Method、License、Allowed Usage及两个时间均受
Check约束。`market_observation_revision_insert_guard`验证连续前驱；
`market_observation_history_guard`禁止正文修改和物理删除，只允许受控Publish与
Supersede状态变化。正式Migration总数为26；CW-004E-B已于2026-08-02完成人工验收。

## 20. CW-004E-D Experiment and Learning物理基线

基于已接受的CW-004E-C Opportunity基线，唯一前向Migration
`20260802000200_cw004e_experiment_learning_foundation`新增：

```text
experiment_experiment
experiment_run
experiment_measurement
experiment_learning
```

四表Tenant ID非空，全部`ENABLE/FORCE RLS`并绑定`omnicommerce_app`。Experiment到
OpportunityHypothesis、Run到Experiment、Measurement到Experiment/Run、Learning到
Experiment/Hypothesis，以及全部Member引用均使用Tenant复合外键。

Experiment只允许`DRAFT → READY → ACTIVE → COMPLETED`及非终态取消；DRAFT内容可由
乐观并发、幂等Command更新，离开DRAFT后冻结。Ready冻结规范Hypothesis与SUPPORTS
快照。Run只允许PLANNED、RUNNING和三个终态的锁定转换。Measurement是append-only；
Learning只从COMPLETED Experiment产生并使用独立人工审核状态机。四类历史均禁止物理
删除，生命周期时间、Reason和`rowVersion + 1`由Check与Trigger保护。

`experiment_experiment_cross_table_guard`、`experiment_run_parent_guard`、
`experiment_measurement_parent_guard`和`experiment_learning_parent_guard`在数据库层
验证Ready/Complete条件、父状态、Tenant与父对象关系。Ready与Support追加均先锁定
Hypothesis；所有Experiment状态转换与Create Run先以相同顺序锁定Experiment，Complete
还要求不存在非终态Run。Run、Measurement和Learning分别以父Experiment或Run行
`FOR UPDATE`锁分配严格递增编号。Measurement Payload、Hypothesis Snapshot和
Experiment Snapshot使用规范JSON及SHA-256。CW-004E-D已经人工接受。

## 21. CW-004E-E Commerce Adapter Boundary物理基线

Migration `20260802000300_cw004e_commerce_adapter_boundary`新增：

| Prisma Model | 物理表 | 核心边界 |
|---|---|---|
| `CommerceIntent` | `commerce_intent` | 仅从ACCEPTED Learning创建并冻结来源Snapshot Hash |
| `CommerceAdapterRequest` | `commerce_adapter_request` | 只表达未来Adapter许可，不表达执行 |

两表Tenant ID非空，使用到Organization、Member、Learning、Experiment或Intent的复合
Tenant外键，全部`ENABLE/FORCE RLS`并绑定`omnicommerce_app`。数据库Trigger直接保护
父对象状态、生命周期、row version、Reason/Snapshot/Request Schema不可篡改及禁止
物理删除；Initial INSERT还强制Intent=`PROPOSED/v1`、Adapter Request=`DRAFT/v1`且
审核字段为空。Migration同时注册六个专用权限和一次性旧权限Role映射，不建立持续同步。

Intent Snapshot Hash由Learning Revision Hash、Learning/Experiment版本和Experiment
Snapshot Hash规范组合后以SHA-256生成；不复制Learning正文。正式Migration总数为29；
CW-004E-E已于2026-08-03完成人工验收。

## 22. CW-004F-A Commercial Catalog与Offer物理基线

唯一前向Migration `20260803000100_cw004f_catalog_offer_foundation`新增：

| Prisma Model | 物理表 | 核心边界 |
|---|---|---|
| `CommerceCatalogItem` | `commerce_catalog_item` | 仅从APPROVED Intent创建并冻结来源快照 |
| `CommerceOffer` | `commerce_offer` | 仅从ACTIVE Catalog创建并冻结父版本与Hash |

两表Tenant ID非空，使用到Organization、Member、Intent、Adapter或Catalog的复合Tenant
外键，全部`ENABLE/FORCE RLS`并只绑定`omnicommerce_app`。Initial INSERT Trigger强制
`DRAFT/v1`和空审核/生命周期字段；History Trigger保护状态机、连续row version、来源、
Snapshot、审核、生命周期、离开DRAFT后的正文和禁止删除。Offer父对象Trigger在INSERT、
READY及审核路径验证Catalog仍ACTIVE且冻结版本/Hash未过期。Catalog下架Trigger拒绝
任何`DRAFT/READY/PENDING_REVIEW/APPROVED`子Offer，仅允许无Offer或全部子Offer为
`REJECTED/ARCHIVED`。

Catalog创建使用`Intent → optional Adapter`锁顺序；Catalog状态转换锁Catalog；Offer命令
统一按`Catalog → Offer`锁定；Retire、Create及READY共享Catalog父行锁。数据库与
TypeScript使用相同递归规范JSON规则重算Catalog来源快照、Offer Catalog快照和Offer
Content Hash；延迟约束Trigger要求治理写入存在同版本且Payload Hash一致的Entity
Revision，阻断直接正文和Hash篡改。Migration注册六个专用权限并执行一次性旧权限Role
映射。正式Migration总数为30；CW-004F-A已于2026-08-03完成人工验收。

## 23. CW-004F-B Pricing and Capacity物理基线

唯一前向Migration `20260803000200_cw004f_pricing_capacity_foundation`新增：

| Prisma Model | 物理表 | 核心边界 |
|---|---|---|
| `CommercePriceDefinition` | `commerce_price_definition` | APPROVED Offer下的内部价格定义，BIGINT最小币种单位 |
| `CommerceCapacityPlan` | `commerce_capacity_plan` | APPROVED Offer下的内部产能计划，NUMERIC(30,6)上限 |

两表Tenant ID非空，Offer和Member使用Tenant复合外键，全部`ENABLE/FORCE RLS`并只绑定
`omnicommerce_app`。Initial INSERT、History、精确Hash、Deferred Entity Revision和
Delete Trigger保护初始状态、状态机、连续版本、正文、冻结Offer Snapshot、人工审核和
禁止物理删除。Offer Archive Guard拒绝存在开放Price或Capacity的父Offer。

Command按`Offer → Price/Capacity`锁序执行；Offer归档同样先锁Offer，因此归档与创建或
转换不会产生已归档父对象下的开放子对象。同一Offer内非终态业务Key由部分唯一索引并发
保护。Migration注册六个专用权限并按既有Offer/治理权限执行一次性Role快照。正式
Migration总数为31；CW-004F-B已于2026-08-03完成人工验收。

## 24. CW-004F-C Order Commitment物理基线

唯一前向Migration `20260803000300_cw004f_order_commitment_foundation`新增：

| Prisma Model | 物理表 | 核心边界 |
|---|---|---|
| `CommerceOrder` | `commerce_order` | 内部治理Order聚合，精确总金额与人工承诺状态机 |
| `CommerceOrderLine` | `commerce_order_line` | 冻结Offer、Price、Capacity来源的不可删除订单行 |
| `CommerceCapacityReservation` | `commerce_capacity_reservation` | Commit创建、Cancel释放的内部容量预留 |

三表Tenant ID非空，Party、Member、Offer、Price、Capacity及父子关系使用Tenant复合外键，
全部`ENABLE/FORCE RLS`并只绑定`omnicommerce_app`。Initial INSERT、History、Source、
规范Hash、Deferred Entity Revision和Delete Trigger保护初态、连续版本、状态机、正文、
父子Revision及禁止物理删除；COMMITTED与CANCELLED状态在提交点核对Reservation集合。

金额与单位数量使用`BIGINT`，Capacity数量使用`NUMERIC(30,6)`；数据库重算Line来源、
Line内容、Order聚合及Reservation Hash。Order Line集合函数使用无歧义的目标Tenant/Order
参数并只按`lineNo`聚合活动Line。Commit按Order、Price、Capacity及Line的确定性锁序创建
Reservation，FINITE父Capacity锁和总量检查防止超售；Price Archive和Capacity Retire
Trigger阻断开放Order或活动Reservation。Migration注册四个专用权限并执行一次性Role
快照。正式Migration总数为32；CW-004F-C等待人工审查，CW-004F-D尚未开始。
