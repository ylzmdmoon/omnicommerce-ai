# 14 — 架构决策记录（ADR摘要）

**版本：** v0.2.0

## ADR-001 模块化单体优先

**状态：** Accepted  
**决定：** NestJS模块化单体承载业务核心，耗时任务通过Worker解耦。  
**理由：** 业务规则高耦合、首个试点变化快、小团队更易维护。  
**后果：** 模块边界必须严格；未来按实际负载拆分。

## ADR-002 Monorepo

**状态：** Accepted  
**决定：** Web、API、Node Worker、共享包和Python Worker在同一仓库。  
**理由：** 契约、测试和文档同步，方便Codex分支协作。  
**后果：** CI需按变更范围优化，Python保持独立锁文件。

## ADR-003 PostgreSQL为唯一业务事实源

**状态：** Accepted  
**决定：** Redis和对象存储不保存唯一业务状态。  
**理由：** 事务、约束、历史和恢复要求。  
**后果：** 使用Outbox保证队列投递。

## ADR-004 Prisma + SQL约束

**状态：** Accepted  
**决定：** Prisma负责常规模型和迁移，复杂约束/RLS使用SQL迁移。  
**理由：** 开发效率与数据库能力平衡。  
**后果：** 不得只依赖应用验证。

## ADR-005 AI与规则分层

**状态：** Accepted  
**决定：** 硬性规则用代码/DSL；LLM只作提取、建议、草稿和辅助核验。  
**理由：** 食品和健康场景不能让生成模型作最终决定。  
**后果：** 最终合规和发布必须人工批准。

## ADR-006 Prompt作为版本化资产

**状态：** Accepted  
**决定：** Prompt以YAML+Schema+Golden Set存Git并同步Registry。  
**理由：** 可评估、可回滚、可审计。  
**后果：** 禁止在Controller散落Prompt字符串。

## ADR-007 市场适配器隔离

**状态：** Accepted  
**决定：** Ozon通过Anti-Corruption Layer接入。  
**理由：** 平台字段和版本变化频繁，核心需支持未来市场。  
**后果：** 外部DTO不得进入Domain。

## ADR-008 Ozon导出→只读→受控写入

**状态：** Accepted  
**决定：** 分三阶段接入，首个试点不直接全自动发布。  
**理由：** 降低平台、合规和重复写入风险。  
**后果：** 先实现Export Artifact和Mock。

## ADR-009 OAuth优先，API Key兼容

**状态：** Accepted  
**决定：** 正式连接优先Ozon私有应用OAuth；试点可用API Key。  
**理由：** 密钥轮换和权限治理。  
**后果：** Secret管理和到期预警从初始设计保留。

## ADR-010 本地/云端混合模型

**状态：** Accepted  
**决定：** 本地4080节点负责低中风险批量任务，云端模型按策略回退。  
**理由：** 成本、隐私和质量平衡。  
**后果：** 业务不得依赖单一模型或开发机在线。

## ADR-011 仓库工程基础

**状态：** Accepted

**决定：** Node 22 + pnpm Monorepo 承载Web、API和Node Worker；Python AI Worker保持独立uv锁文件；本地基线使用PostgreSQL、Redis和MinIO Compose。

**理由：** 建立可复现、可测试、可审计的CW-001工程基础，同时保持模块化单体和异步Worker边界。

**后果：** 全部服务提供健康检查；环境配置启动前校验；日志使用JSON、脱敏和Correlation ID。详细记录见`docs/adr/ADR-011-repository-foundation.md`。

## ADR-012 身份与租户数据库基础

**状态：** Accepted

**决定：** 单PostgreSQL共享Schema；User可加入多个Organization；Role属于Organization；Permission使用稳定`resource:action`Key；P0以应用层过滤和复合外键隔离租户。

**理由：** 在不提前实现CW-003认证的前提下，为后续所有业务资源建立可验证的跨租户边界。

**后果：** Refresh Token只存Hash；Repository显式接收`TenantContext`；第二家企业接入前另行启用RLS。详细记录见`docs/adr/ADR-012-identity-tenancy-database-foundation.md`。

## ADR-013 认证与会话安全

**状态：** Accepted

**决定：** 使用Argon2id密码Hash、最长15分钟HS256 JWT Access Token、数据库只
保存Hash的Opaque Refresh Token、单次轮换及Token Family重用撤销；Refresh Token
使用HttpOnly、路径受限、Secure可配置和Strict/Lax SameSite Cookie。NestJS全局
认证Guard默认保护路由，并以稳定`resource:action`Key执行权限检查。

**理由：** 在不引入OAuth、SSO或额外身份服务的前提下建立可撤销、可审计且明确
绑定Organization Membership的企业认证基线。

**后果：** 登录必须选择Organization；Redis承担登录失败限流但不保存明文身份；
正式跨站部署前必须决定Web/API站点拓扑并评估CSRF，当前不支持SameSite=None。
详细记录见`docs/adr/ADR-013-authentication-and-session-security.md`。

## ADR-014 Product Intelligence Model v0.1

**状态：** Accepted / LOCKED

**决定：** Product Model、Product Variant、Trade Item、Product Fact、Evidence、
Market Claim、Offer、Channel Listing和AI Output Candidate使用独立语义；产品智能
基础继续采用模块化单体和PostgreSQL事实源，并以Application Tenant Context、
PostgreSQL RLS及Tenant复合约束保护租户数据。CW-004定义为A—F六个顺序实施的
独立工作包，不作为单一巨型任务。

**理由：** 产品身份、知识治理、资产、市场、商业和AI候选层必须可验证、可审计且
不能互相覆盖；工作包拆分降低迁移、租户隔离和范围膨胀风险。

**后果：** CW-004A先实现Kernel和RLS，B—D建立核心写模型，E只建立外围骨架，
F建立可重建Read Model和纯合成验收。真实AI、平台API、完整BOM/质量/商业引擎及
真实企业数据继续延期。详细记录见
`docs/adr/ADR-014-product-intelligence-model-v0.1.md`。

## ADR-015 CW-004A Kernel、RLS与可靠事件基础

**状态：** Accepted

**决定：** 使用事务级`app.current_organization_id` GUC、NOLOGIN
`omnicommerce_app`策略角色、全部Tenant表的ENABLE/FORCE RLS和复合约束建立
数据库租户边界；PostgreSQL作为Outbox、Inbox、Idempotency和Background Job的
权威来源，事件采用至少一次交付，Worker采用Lease、Heartbeat、指数退避和
Dead Letter。

**理由：** 后续产品智能聚合需要统一的事务不变量、可恢复异步处理和数据库级
Tenant隔离，不能依赖应用过滤或Redis唯一状态。

**后果：** 运行时账号不得是Owner、Superuser或BYPASSRLS；所有业务数据库访问
必须位于Tenant事务；Consumer必须幂等；外部副作用不得位于数据库事务。
详细记录见`docs/adr/ADR-015-cw004a-kernel-rls-events.md`。

## ADR-016 CW-004B Product Core、Party与Schema Registry

**状态：** Accepted

**决定：** Party、Facility、Brand、Product Family、Product Design/Revision、
Product Model、Product Variant/Axis、Trade Item和Schema Registry使用独立模型；
Code与Namespaced Key规范化、Variant Signature SHA-256、不可变Release Revision、
受限条件AST和GLOBAL/TENANT可见性由数据库与领域命令共同保证。

**理由：** 产品身份与共享属性定义必须在进入资产、事实、市场和AI工作包前形成
可验证、可审计且严格隔离的权威基础。

**后果：** 普通Tenant只能写本Tenant Schema行但可读GLOBAL定义；所有领域写复用
CW-004A事务Kernel；External Identifier当前只绑定Trade Item；CW-004C至F及BOM、
制造、质量、真实Ozon和AI继续延期。详细记录见
`docs/adr/ADR-016-cw004b-product-core.md`。

## ADR-017 CW-004C Assets、Documents与Import Foundation

**状态：** Accepted — Human Validated 2026-07-30

**决定：** 使用PostgreSQL权威状态加Private/Versioned MinIO二进制，采用Opaque
Object Key、具体versionId绑定、不可变Asset/Document版本、严格Synthetic XLSX
候选导入和三个durable Worker Handler。第一轮审查固化绑定冻结、逐版本租户隔离
Reconcile、Import FAILED和多态Subject删除RESTRICT；第二轮增加上传时精确Key
Tenant归属、ETag/上传时间证据、独立PARSING v2、Import append-only保护及
Prepare会话TTL上限。AssetSubjectLink作为合同修订第12个模型。

**后果：** 真实杀毒、OCR、Rights、Evidence和自动产品晋升均延后。详见
`docs/adr/ADR-017-cw004c-assets-documents-import.md`。

## ADR-018 CW-004D Facts、Evidence与Governance Foundation

**状态：** Accepted — Human Validated 2026-07-31

**决定：** Product Fact与Evidence采用稳定Root加不可变Revision；12种Typed
Value使用互斥物理列、数据库Check与AttributeDefinition类型Trigger。Evidence
引用明确DocumentVersion和SourceAnchor；冲突、部分批准、显式解决、证据失效及
DataQualityIssue使用Tenant事务Kernel、Outbox与PostgreSQL durable Job。
第一轮审查前向加固Root/current归属、严格Revision状态矩阵、每Root单一Verified、
最终Review Command、数据库canonical Hash、REFERENCE目标、Evidence治理传播、
Stewardship排他区间和Data Quality Actor/Reason。

**理由：** 客观事实、依据、人工判断和数据质量历史必须可验证、可追溯且不能以
最后写入、AI输出或失效文件覆盖。

**后果：** 十张Tenant表强制RLS；Verified内容与历史Link/Decision由数据库冻结；
Evidence失效只触发重评，不改Fact值。Market Claim、Readiness、OCR、AI和平台
能力继续延期。详见`docs/adr/ADR-018-cw004d-facts-evidence-governance.md`。

## ADR-019 Market Intelligence与AI Governance边界

**状态：** Locked — CW-004E-A/B/C/D/E Accepted

**决定：** Market Intelligence Layer与Product Knowledge Layer分离；Fact、
Observation和Learning使用不同语义且不能自动转换。Opportunity是可证伪商业假设，
不是Fact或Verified Knowledge。AI输出必须经过`AIRun → AIOutputCandidate → Human
Review → Accepted Object`，不得直接修改Fact。Commerce Adapter注册与Commerce
Execution分离，CW-004E只定义Provider、Adapter和Channel Account边界。
CW-004E-D进一步锁定Experiment Ready冻结ACTIVE Hypothesis/Support快照、Measurement
追加不可变、Learning独立人工审核且不自动回写任何上游领域对象。

**理由：** 外部市场信号、实验学习和AI生成候选的可信度低于经Evidence治理的企业
产品事实；将它们混合会破坏审计、证据、Tenant和人工批准边界。

**后果：** CW-004E拆为AI Governance、Market Foundation、Opportunity、
Experiment和Commerce Adapter Boundary五个合同。Listing、Offer、Order、
Inventory、Pricing、Payment、Advertisement和Marketplace Execution由CW-004F
负责；真实AI、Amazon/Ozon/Shopify API、自动发布和自动销售执行继续禁止。详见
`docs/adr/ADR-019-market-intelligence-ai-governance.md`。

## ADR-020 CW-004F Commercial Catalog与Offer治理边界

**状态：** Accepted — Human Validated 2026-08-03

**决定：** `CommerceCatalogItem`只从已批准Commerce Intent创建，并冻结Intent与可选
已完成Adapter Request的来源身份；`CommerceOffer`只从ACTIVE Catalog创建并冻结父版本、
来源Hash与Revision Hash。两对象保持独立状态机、强制RLS、数据库历史与父对象Trigger、
Kernel原子事务和严格事件白名单。Catalog不是外部Listing，Offer不是价格或订单，内部
批准不产生外部执行。

**后果：** CW-004F-B Pricing/Capacity、CW-004F-C Order Commitment及CW-004F-D Adapter
Dispatch/External Execution继续独立延期。详见
`docs/adr/ADR-020-cw004f-commercial-catalog-offer.md`。

## ADR-021 CW-004F Pricing与Capacity治理边界

**状态：** Accepted — Human Validated 2026-08-03

**决定：** `CommercePriceDefinition`与`CommerceCapacityPlan`是已批准Offer之上的独立
内部治理对象；金额使用BIGINT字符串，Capacity使用NUMERIC(30,6)字符串。两对象冻结父
Offer身份，使用独立状态机、数据库Hash/Revision/历史保护、强制RLS、父行锁和Kernel原子
事务。Approved Price不等于报价或支付，Active Capacity不等于预留、库存或履约承诺。

**后果：** Order与Reservation由CW-004F-C承接；Inventory、Payment和外部执行继续延期。
详见`docs/adr/ADR-021-cw004f-pricing-capacity.md`。

## ADR-022 CW-004F内部订单承诺与容量预留边界

**状态：** Locked — CW-004F-C Implemented，等待人工审查

**决定：** `CommerceOrder`、`CommerceOrderLine`与`CommerceCapacityReservation`表达内部
治理订单、冻结商业来源的订单行及内部容量占用。金额/数量采用BIGINT与NUMERIC字符串，
数据库通过规范Hash、Deferred Revision、状态/历史Trigger、父级归档Guard及Capacity父行锁
证明完整性和防超售；COMMITTED不是履约，Reservation不是库存扣减。

**后果：** Payment、Inventory、Invoice、Shipment、Fulfillment和External Dispatch继续由
后续独立里程碑承接。详见`docs/adr/ADR-022-cw004f-order-commitment.md`。
