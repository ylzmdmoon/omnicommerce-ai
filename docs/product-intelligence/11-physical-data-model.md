# 11 — Physical Data Model

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文件是Product Intelligence Model v0.1的物理合同清单。它为后续Prisma Model、
手写SQL、RLS Manifest、Migration审查和工作包归属提供统一表级基线，不表示这些
表已经存在。

## 2. 适用范围

适用于CW-004A—F计划创建的Platform、Party、Catalog、Schema、Asset、Ingestion、
Knowledge、Governance、Market、Commercial、Intelligence、Experiment、AI和
Projection表。

## 3. 已锁定决策

### LOCKED DECISION

- 使用单PostgreSQL数据库、单业务Schema；物理表以模块前缀隔离。
- Prisma Model通过`@@map`映射物理表名。
- 金额使用`NUMERIC(20,6)`；一般数量使用`NUMERIC(24,8)`。
- 置信度使用0—1 Decimal并有Check。
- 核心对象默认`ON DELETE RESTRICT`。
- JSONB只用于不可变快照、受控AST和明确的扩展点。
- Prisma Migration必须手写RLS、Partial Index和Check Constraint。
- 除明确标记`GLOBAL`的平台参考数据外，租户业务表`organization_id NOT NULL`。

## 4. 核心对象及边界

下表中的`Tenant/RLS=TENANT/FORCE`表示非空`organization_id`、ENABLE+FORCE RLS、
同时具备USING/WITH CHECK，并由复合外键绑定同一Tenant。`GLOBAL+TENANT`只允许
平台管理的GLOBAL行`organization_id IS NULL`；普通租户仅可读GLOBAL并管理本租户行。
每行“关键字段、唯一和复合FK”单元格同时记录唯一与外键策略：未列额外`UQ`表示
除主键外没有独立唯一约束，未列`FK`表示没有出站复合外键；多态Subject则必须由
显式复合FK清单或受控Manifest验证，不能形成跨Tenant引用。

### 4.1 Platform

| 物理表 | 模块 / Root | Tenant/RLS | 关键字段、唯一和复合FK | Revision / 删除 | 工作包 / 延后 |
|---|---|---|---|---|---|
| `platform_entity_revision` | Kernel / 否 | TENANT/FORCE | `entity_type,entity_id,entity_version,payload_hash`; UQ(org,type,id,version) | append-only；RESTRICT | A；完整Diff存档延后 |
| `platform_idempotency_record` | Kernel / 是 | TENANT/FORCE | `scope,key,request_hash,response_ref,status,expires_at`; UQ(org,scope,key) | `row_version`; 到期清理 | A；跨区域复制延后 |
| `platform_outbox_event` | Kernel / 是 | TENANT/FORCE | CloudEvents信封、`aggregate_id/version`; UQ(org,event_id) | append-only；保留期清理 | A；外部Broker延后 |
| `platform_inbox_message` | Kernel / 是 | TENANT/FORCE | `consumer,event_id,business_key,processed_at`; UQ(org,consumer,event_id) | append-only；保留期清理 | A；跨服务Inbox延后 |
| `platform_background_job` | Job / 是 | TENANT/FORCE | `type,status,payload_ref,lease_owner,lease_until,attempts`; UQ(org,idempotency_key) | `row_version`; archive | A；通用Workflow延后 |
| `platform_job_attempt` | Job / 否 | TENANT/FORCE | `job_id,attempt_no,outcome,error_code`; UQ(org,job_id,attempt_no); FK(org,job) | append-only；随保留策略清理 | A；分布式Trace存档延后 |
| `platform_external_identifier` | Kernel / 是 | TENANT/FORCE | `namespace,value,subject_type,subject_id`; UQ(org,namespace,value); subject由应用验证+复合FK清单 | `row_version`; retire | B；外部注册校验延后 |

### 4.2 Party与Catalog

| 物理表 | 模块 / Root | Tenant/RLS | 关键字段、唯一和复合FK | Revision / 删除 | 工作包 / 延后 |
|---|---|---|---|---|---|
| `party_party` | Party / 是 | TENANT/FORCE | `code,party_type,display_name,status`; UQ(org,code) | `row_version`; archive/RESTRICT | B；KYC/MDM延后 |
| `party_facility` | Party / 是 | TENANT/FORCE | `party_id,code,type,status`; UQ(org,code); FK(org,party) | `row_version`; archive/RESTRICT | B；FacilityUnit延后 |
| `party_brand` | Party / 是 | TENANT/FORCE | `code,name,status,owner_party_id`; UQ(org,code); FK(org,party) | `row_version`; retire/RESTRICT | B；Trademark延后 |
| `catalog_product_family` | Catalog / 是 | TENANT/FORCE | `code,name,status`; UQ(org,code) | `row_version`; retire/RESTRICT | B；复杂层级延后 |
| `catalog_product_design` | Catalog / 是 | TENANT/FORCE | `family_id,code,status`; UQ(org,code); FK(org,family) | aggregate version；RESTRICT | B；BOM延后 |
| `catalog_product_design_revision` | Catalog / 是 | TENANT/FORCE | `design_id,revision_no,status,content_hash`; UQ(org,design,revision); FK(org,design) | immutable when RELEASED；RESTRICT | B；完整配方延后 |
| `catalog_product_model` | Catalog / 是 | TENANT/FORCE | `family_id,brand_id,code,status`; UQ(org,code); 两个FK均含org | `row_version`; retire/RESTRICT | B；品牌授权流程延后 |
| `catalog_product_variant` | Catalog / 是 | TENANT/FORCE | `model_id,variant_signature,status`; UQ(org,model,signature); FK(org,model) | aggregate version；retire | B；自动组合延后 |
| `catalog_variant_axis_value` | Catalog / 否 | TENANT/FORCE | `variant_id,attribute_definition_id,value_signature`; UQ(org,variant,attribute); 两个复合FK | 随Variant版本控制；RESTRICT | B；复杂结构值延后 |
| `catalog_trade_item` | Catalog / 是 | TENANT/FORCE | `variant_id,code,trade_level,status`; UQ(org,code); FK(org,variant) | `row_version`; discontinue/RESTRICT | B；SKU/GTIN注册延后 |

### 4.3 Schema

| 物理表 | 模块 / Root | Tenant/RLS | 关键字段、唯一和复合FK | Revision / 删除 | 工作包 / 延后 |
|---|---|---|---|---|---|
| `schema_attribute_definition` | Schema / 是 | GLOBAL+TENANT/FORCE | `scope,organization_id,key,value_type,json_schema,data_class`; UQ(scope,org,key) | `row_version`; retire/RESTRICT | B；完整行业库延后 |
| `schema_schema_pack` | Schema / 是 | GLOBAL+TENANT/FORCE | `scope,organization_id,key,name,status`; UQ(scope,org,key) | aggregate version；retire | B；外部自动同步延后 |
| `schema_schema_pack_version` | Schema / 否 | GLOBAL+TENANT/FORCE | `pack_id,version,status,content_hash`; UQ(scope,org,pack,version); 复合FK | CW-004B为DRAFT→RELEASED；RELEASED不可变；SUPERSEDED保留 | B；Diff UI延后 |
| `schema_attribute_requirement` | Schema / 否 | GLOBAL+TENANT/FORCE | `pack_version_id,attribute_id,level,condition_ast`; UQ(scope,org,packVersion,attribute,context); 复合FK | 仅所属Version为DRAFT时可变；发布后Trigger冻结；RESTRICT | B；通用规则设计器延后 |

### 4.4 Assets与Import

| 物理表 | 模块 / Root | Tenant/RLS | 关键字段、唯一和复合FK | Revision / 删除 | 工作包 / 延后 |
|---|---|---|---|---|---|
| `asset_storage_object` | Asset / 是 | TENANT/FORCE | `bucket,object_key,version_id,etag,uploaded_at,sha256,size,mime,state`; UQ(org,bucket,key), UQ(org,sha256,size)按策略 | command-only state version；精确绑定不可变；DELETE禁止 | C；真实Scan与Retention Cleanup延后 |
| `asset_digital_asset` | Asset / 是 | TENANT/FORCE | `code,asset_type,status`; UQ(org,code) | aggregate version；archive | C；Rights完整流程延后 |
| `asset_asset_version` | Asset / 否 | TENANT/FORCE | `asset_id,version_no,storage_object_id,sha256`; UQ(org,asset,version); 两个复合FK | immutable；RESTRICT | C；媒体处理延后 |
| `asset_asset_subject_link` | Asset / 否 | TENANT/FORCE | `asset_version_id,subject_type,subject_id,role`; UQ(org,assetVersion,subject,role) | append-only/validity；RESTRICT | C；多态FK Manifest |
| `asset_document` | Document / 是 | TENANT/FORCE | `code,document_type,status`; UQ(org,code) | aggregate version；archive | C；文档生命周期延后 |
| `asset_document_version` | Document / 否 | TENANT/FORCE | `document_id,version_no,status,content_hash`; UQ(org,document,version); FK(org,document) | immutable；RESTRICT | C；电子签名延后 |
| `asset_document_representation` | Document / 否 | TENANT/FORCE | `document_version_id,storage_object_id,representation_type`; UQ(org,docVersion,type); 两个复合FK | immutable；RESTRICT | C；OCR表示延后 |
| `asset_source_anchor` | Document / 是 | TENANT/FORCE | `document_version_id,anchor_type,page,sheet,row,column,coordinates`; UQ按anchor signature；FK(org,docVersion) | immutable；RESTRICT | C；复杂PDF坐标延后 |
| `ingestion_import_batch` | Ingestion / 是 | TENANT/FORCE | `asset_version_id,document_version_id,status,row_version`; UQ(org,assetVersion,documentVersion); 双复合FK | PENDING→PARSING→terminal；DELETE禁止 | C；真实模板库与Retention延后 |
| `ingestion_import_row` | Ingestion / 否 | TENANT/FORCE | `batch_id,sheet_name,row_no,source_hash,status`; UQ(org,batch,sheet,row); FK(org,batch) | append-only；UPDATE/DELETE禁止 | C；超大文件分片延后 |
| `ingestion_import_candidate` | Ingestion / 是 | TENANT/FORCE | `batch_id,row_id,candidate_type,status,payload_hash`; UQ(org,batch,row,type,hash) | 身份/Payload冻结；仅READY→PROMOTED；DELETE禁止 | C；AI提取与Retention延后 |
| `ingestion_import_issue` | Ingestion / 否 | TENANT/FORCE | `batch_id,row_id,candidate_id,severity,code,anchor_id`; 复合FK均含org | append-only；随保留策略 | C；自动修复延后 |

### 4.5 Knowledge与Governance

| 物理表 | 模块 / Root | Tenant/RLS | 关键字段、唯一和复合FK | Revision / 删除 | 工作包 / 延后 |
|---|---|---|---|---|---|
| `knowledge_fact_record` | Knowledge / 是 | TENANT/FORCE | `subject_type,subject_id,attribute_id,current_revision_id`; UQ(org,subject,attribute); 复合FK | aggregate version；RESTRICT | D；继承引擎延后 |
| `knowledge_fact_revision` | Knowledge / 否 | TENANT/FORCE | `fact_record_id,revision_no,value_type,typed_value,status`; UQ(org,record,revision); Typed Value Check | immutable after VERIFIED；RESTRICT | D；复杂Measurement延后 |
| `knowledge_evidence` | Knowledge / 是 | TENANT/FORCE | `code,evidence_type,current_revision_id,status`; UQ(org,code) | aggregate version；RESTRICT | D；可信度评分延后 |
| `knowledge_evidence_revision` | Knowledge / 否 | TENANT/FORCE | `evidence_id,revision_no,scope,status,valid_until`; UQ(org,evidence,revision) | immutable after VERIFIED；RESTRICT | D；自动抽取延后 |
| `knowledge_fact_evidence_link` | Knowledge / 否 | TENANT/FORCE | `fact_revision_id,evidence_revision_id,relation`; UQ(org,factRev,evidenceRev,relation); 双复合FK | append-only；RESTRICT | D；权重算法延后 |
| `knowledge_evidence_document_link` | Knowledge / 否 | TENANT/FORCE | `evidence_revision_id,document_version_id,source_anchor_id`; UQ(org,evidenceRev,docVersion,anchor); 复合FK | append-only；RESTRICT | D；OCR自动Anchor延后 |
| `governance_stewardship_assignment` | Governance / 是 | TENANT/FORCE | `subject_type,subject_id,member_id,role,validity`; UQ有效区间策略；FK(org,member) | temporal revision；revoke | D；组织设计器延后 |
| `governance_review_task` | Governance / 是 | TENANT/FORCE | `subject_type,subject_id,status,assignee_id,due_at`; UQ活跃任务Partial Index | aggregate version；archive | D；通用Workflow延后 |
| `governance_review_decision` | Governance / 否 | TENANT/FORCE | `review_task_id,decision,reason,decided_by,expected_version`; UQ(org,task,decision_no); 复合FK | append-only；RESTRICT | D；电子签名延后 |
| `governance_data_quality_issue` | Governance / 是 | TENANT/FORCE | `subject_type,subject_id,code,severity,status`; UQ活跃问题策略 | aggregate version；close/archive | D；自动修复延后 |

### 4.6 外围骨架

| 物理表 | 模块 / Root | Tenant/RLS | 关键字段、唯一和复合FK | Revision / 删除 | 工作包 / 延后 |
|---|---|---|---|---|---|
| `market_country` | Market / 否 | GLOBAL/无RLS | `alpha2,alpha3,numeric_code,name,status`分别校验，三种代码分别唯一 | Global参考；Runtime只读 | E-B；完整ISO数据集延后 |
| `market_market` | Market / 是 | TENANT/FORCE | `key,country_id,currency_code,locale,timezone,status`; UQ(org,key)，Global Country FK | `row_version`；Create/Activate | E-B；Retire延后 |
| `market_segment` | Market / 是 | TENANT/FORCE | `market_id,key,segment_type,definition,criteria`; UQ(org,market,key)，复合Market FK | `row_version`；Create-only | E-B；Activate/Retire延后 |
| `market_channel` | Market / 是 | TENANT/FORCE | `market_id,key,channel_type,status`; UQ(org,market,key)，复合Market FK | `row_version`；Create-only | E-B；Provider/执行延后 |
| `market_observation` | Intelligence / 是 | TENANT/FORCE | `market/segment/channel,observation_key,revision_no,source/hash,metric NUMERIC(24,8),unit,geography,method,license,usage,time`; UQ(org,key,revision)，复合FK | 行即Revision；正文/DELETE Trigger；Publish/Supersede | E-B；真实采集延后 |
| `market_channel_marketplace` | Market / 是 | TENANT/FORCE | `channel_id,market_id,code`; UQ(org,channel,market); 双复合FK | `row_version`; retire | E；平台Schema同步延后 |
| `market_channel_account` | Market / 是 | TENANT/FORCE | `marketplace_id,seller_party_id,credential_ref,status`; UQ(org,marketplace,code); 复合FK | `row_version`; disable | E；真实凭据延后 |
| `market_offer` | Market / 是 | TENANT/FORCE | `trade_item_id,market_id,seller_party_id,status`; UQ业务键含org；复合FK | aggregate version；retire | E；实时库存延后 |
| `market_channel_listing` | Market / 是 | TENANT/FORCE | `offer_id,marketplace_id,status,current_version_id`; UQ(org,marketplace,external_ref)仅非空 | aggregate version；withdraw | E；发布同步延后 |
| `market_listing_version` | Market / 否 | TENANT/FORCE | `listing_id,version_no,status,content_hash`; UQ(org,listing,version) | immutable after APPROVED；RESTRICT | E；真实内容生成延后 |
| `commercial_cost_record` | Commercial / 是 | TENANT/FORCE | `subject_type,subject_id,component,currency,amount,basis,validity`; 索引含org | immutable snapshot；RESTRICT | E；完整成本引擎延后 |
| `commercial_scenario` | Commercial / 是 | TENANT/FORCE | `code,market_id,status,input_hash`; UQ(org,code); FK(org,market) | versioned snapshot；archive | E；利润/税费计算延后 |
| `intelligence_opportunity_hypothesis` | Intelligence / 是 | TENANT/FORCE | `market_id,subject_ref,falsification_condition,status`; UQ(org,code) | aggregate version；retire | E；自动评分延后 |
| `experiment_experiment` | Experiment / 是 | TENANT/FORCE | `hypothesis_id,primary_metric,status,frozen_plan_hash`; UQ(org,code); 复合FK | aggregate version；archive | E；统计执行延后 |
| `experiment_learning_record` | Experiment / 是 | TENANT/FORCE | `experiment_id,evidence_level,conclusion,source_versions`; UQ(org,experiment,version) | immutable；RESTRICT | E；在线校准延后 |
| `ai_task_definition` | AI / 是 | TENANT/FORCE | `key,risk,input_schema,output_schema,status`; UQ(org,key) | immutable approved version；retire | E；真实任务库延后 |
| `ai_context_profile` | AI / 是 | TENANT/FORCE | `key,allowlist,classification_ceiling,status`; UQ(org,key) | versioned；retire | E；RAG执行延后 |
| `ai_model_deployment` | AI / 是 | TENANT/FORCE | `code,provider_ref,residency,classification,status`; UQ(org,code) | `row_version`; disable | E；真实Provider延后 |
| `ai_input_snapshot` | AI / 是 | TENANT/FORCE | `task_id,context_profile_id,input_hash,source_versions,classification`; UQ(org,input_hash,task) | immutable；RESTRICT | E；完整正文外置延后 |
| `ai_run` | AI / 是 | TENANT/FORCE | `task_id,deployment_id,input_snapshot_id,status,parameters_hash`; 复合FK | aggregate version；保留策略 | E；真实推理延后 |
| `ai_output_candidate` | AI / 是 | TENANT/FORCE | `run_id,candidate_type,payload_hash,status`; UQ(org,run,type,hash) | aggregate version；expire | E；自动晋升禁止 |
| `projection_readiness` | Projection / 是 | TENANT/FORCE | `subject_type,subject_id,dimension,hard_block,score,source_versions,generated_at`; UQ(org,subject,dimension) | replaceable projection；可删除 | F；实时推送延后 |
| `projection_checkpoint` | Projection / 是 | TENANT/FORCE | `projection_name,partition,last_event_id,last_version`; UQ(org,projection,partition) | replaceable；可重建 | F；大规模分片延后 |

## 5. 关键状态和不变量

- 所有Aggregate Root有`row_version`或`aggregate_version > 0`。
- Revision表以`(organization_id, root_id, revision_no)`唯一。
- 发布/验证后的Revision通过Trigger或受限Update Policy阻止修改。
- Partial Index用于唯一“当前Revision”、活跃Review、非空External Reference等条件。
- 多态Subject必须由受控Subject Type枚举和Tenant Boundary服务验证；可落地的关系
  优先使用显式复合FK。
- 所有时间使用`timestamptz`和UTC；有效区间Check保证结束不早于开始。
- 删除默认RESTRICT；业务退出使用状态、归档或逻辑删除，物理清理遵循保留策略。

## 6. 与其他模块的依赖关系

Platform Kernel是B—F所有表的Tenant、Revision、Event、Idempotency和Job基础。
Catalog/Schema先于Asset Candidate晋升；Asset/Import先于Fact/Evidence；
外围Skeleton先于最终Projection。具体顺序见
[CW-004总边界](12-cw-004-master-implementation-boundary.md)。

## 7. CW-004实现范围

### CW-004 SCOPE

表格“工作包”列是唯一主要归属。A—F不得重复创建同一表。每包只能在自己的
Migration中创建该包表及为依赖表增加经过审查的前向约束；不得回改历史Migration。
Schema Pack Version的Requirement集合通过数据库Trigger保护：写入按UUID确定性
顺序对父版本取得`FOR SHARE`锁并重新验证`DRAFT`，与版本发布更新串行化。该约束
同时作用于数据库Owner与应用角色，不能仅由应用预检或RLS表达。

## 8. 明确延后范围

### DEFERRED

“延后”列中的能力不进入CW-004生产验收。外围骨架只需身份、Tenant、状态、
Revision、关键关系和Synthetic Stub，不包含真实规则、网络、统计或自动化引擎。

## 9. 禁止事项

### PROHIBITED

- 使用`prisma db push`替代Migration；
- 把RLS只写在Repository；
- 使用数据库Owner账号运行应用；
- 核心金额使用Float；
- JSONB替代核心关系和可查询类型化字段；
- 无Tenant的唯一键或跨租户外键；
- Cascade删除核心历史、Evidence、Audit、Revision或已批准内容。

## 10. 验收或验证要点

- Prisma Schema、Migration SQL和本表清单三方一致；
- Migration包含RLS、Check、Partial Index和复合FK；
- CI清单识别所有Tenant表并验证ENABLE/FORCE、USING/WITH CHECK；
- 数据库角色测试确认应用账号非Owner/非Superuser/非BYPASSRLS；
- 数值精度、置信度范围、Revision不可变和删除策略有真实PostgreSQL测试；
- 每个表只归属一个工作包，延期字段没有被误当完整引擎。

### OPEN IMPLEMENTATION DETAIL

CW-004B已固定其表组的关系、索引、UUID应用端生成、Scope引用保护、审计时间戳、
GLOBAL Partial Unique Index、不可变Revision Trigger和RLS谓词，详见
[ADR-016](../adr/ADR-016-cw004b-product-core.md)。JSON Schema方言和其他工作包
的多态Subject拆分顺序仍由所属任务决定；不得改变本表定义的Tenant、Revision、
精度和删除不变量。

CW-004C通过`20260729000500_cw004c_assets_import_foundation`落地本表中12个
Assets/Import模型（包含合同修订批准的AssetSubjectLink），并以手写SQL增加
状态Trigger、append-only Trigger、ACCEPTED具体对象版本约束和FORCE RLS。
第一轮审查的前向Migration进一步冻结StorageObject绑定和生命周期字段、增加
ImportBatch失败证据、为七类AssetSubject建立物理删除RESTRICT，并确保
AssetVersion/DocumentRepresentation只绑定锁定验证的ACCEPTED精确版本。
第二轮审查前向Migration增加不可变ETag/上传时间、command-only Storage与
Import状态迁移、精确行版本递增、Import Row/Issue追加只读及Candidate
身份/Payload冻结。Import解析在外部I/O前公开持久PARSING v2，并在v3完成或失败。
最终验收前向Migration禁止物理删除StorageObject、ImportBatch和
ImportCandidate；后续独立Retention Command负责审计化清理。

CW-004D通过`20260730001200_cw004d_facts_evidence_governance`落地本表中的
Knowledge与Governance十个模型。Fact Revision的12种Typed Value使用互斥物理列、
`NUMERIC(24,8)`及确定性Hash；Fact/Evidence Revision、Link、Review Decision和
Issue受append-only或Verified冻结Trigger保护。十表全部强制RLS。继续前向的
`20260730001300_cw004d_reference_and_history_hardening`验证Governance多态引用，
保护被引用Product/Facility Subject，并禁止Stewardship和ReviewTask历史删除。
`20260730001400_cw004d_rls_policy_alignment`将十表Policy统一为
`platform_current_tenant_id()`并保持缺失Tenant默认拒绝。
`20260730001500_cw004d_first_review_hardening`增加Root/current归属、Root与治理
身份冻结、严格Revision状态矩阵、Link创建状态、每Root单一Verified Partial
Unique Index、数据库canonical Hash、REFERENCE目标校验、Stewardship有效区间
Exclusion Constraint及Data Quality Actor/Reason。正式Migration总数为21。
CW-004E-A已经人工接受。CW-004E-B通过唯一前向Migration
`20260801000400_cw004e_market_foundation`实现本表中的五个Market Foundation模型；
四张Tenant表强制RLS，Country明确只读，Observation采用数据库保护的行即Revision
历史。正式Migration总数为26，已于2026-08-02完成人工验收。CW-004E-C已接受。
CW-004E-D通过唯一前向Migration
`20260802000200_cw004e_experiment_learning_foundation`实现
`experiment_experiment`、`experiment_run`、`experiment_measurement`和
`experiment_learning`。四表强制RLS并使用Tenant复合外键；Snapshot和Measurement
Payload使用规范JSON/SHA-256，编号以父行锁分配，Check与Trigger保护状态、历史、
Reason、时间和禁止删除。四个跨表Trigger额外验证Ready/Complete条件及Run、Measurement、
Learning父状态和Tenant/父对象关系；Hypothesis与Experiment父行锁序关闭Snapshot和
Create Run并发窗口。CW-004E-D与CW-004E-E已完成人工验收。

CW-004F-A通过唯一前向Migration
`20260803000100_cw004f_catalog_offer_foundation`实现`commerce_catalog_item`与
`commerce_offer`。两表使用非空Tenant ID、复合外键、强制RLS、初始状态与历史Trigger、
禁止删除及父对象状态/快照Guard。Catalog冻结APPROVED Intent与可选COMPLETED Adapter；
Offer冻结ACTIVE Catalog版本、来源Hash与Revision Hash，进入READY和审核时重新验证。
Catalog存在开放Offer时禁止下架；数据库精确重算三类治理Hash，并要求Catalog/Offer写入
具有同版本且Payload Hash一致的Entity Revision。状态转换和父对象写入采用
`Intent → optional Adapter`及`Catalog → Offer`的确定性锁顺序，Retire/Create/READY共享
Catalog父行锁。正式Migration总数为30；CW-004F-A已于2026-08-03完成人工验收。

CW-004F-B通过唯一前向Migration
`20260803000200_cw004f_pricing_capacity_foundation`实现`commerce_price_definition`与
`commerce_capacity_plan`。两表使用非空Tenant ID、Offer与Member复合外键、FORCE RLS、
Initial/History/Hash/Deferred Revision/Delete Trigger；Price金额为BIGINT，Capacity上限
为NUMERIC(30,6)。创建与状态转换先锁Offer，Offer归档同样先锁父行并拒绝开放子对象，
关闭归档与创建/转换竞争窗口。正式Migration总数为31；CW-004F-B已于2026-08-03
完成人工验收。

CW-004F-C通过唯一前向Migration
`20260803000300_cw004f_order_commitment_foundation`实现`commerce_order`、
`commerce_order_line`与`commerce_capacity_reservation`。三表使用非空Tenant ID、复合
外键、FORCE RLS及Initial/History/Hash/Deferred Revision/Delete Trigger。Order Line冻结
Approved Offer、Approved Price和Active Capacity版本/状态/Hash；Order聚合Hash只包含目标
订单的活动Line并按`lineNo`排序。Commit锁定Capacity并原子创建Reservation，FINITE总量
不得超过上限；Cancel原子释放全部活动Reservation。Price Archive与Capacity Retire受到
开放Order/Reservation Guard保护。正式Migration总数为32；CW-004F-C等待人工审查，
CW-004F-D尚未开始。

## 11. 相关文档链接

- [文档集索引](README.md)
- [核心实体模型](01-core-entity-model.md)
- [事实与证据](02-product-fact-and-evidence.md)
- [资产与安全](09-assets-security-and-tenancy.md)
- [事件与一致性](10-domain-events-and-consistency.md)
- [CW-004总边界](12-cw-004-master-implementation-boundary.md)
