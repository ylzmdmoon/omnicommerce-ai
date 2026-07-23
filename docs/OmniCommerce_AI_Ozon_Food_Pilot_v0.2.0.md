# OmniCommerce AI — Ozon食品行业试点可开工文档（v0.2.0）

**日期：** 2026-07-23


---

# 00 — OmniCommerce AI 产品愿景

**版本：** v0.1.0  
**状态：** 已确认方向，进入试点设计  
**负责人：** 驻马店市诚云网络科技有限公司（项目主体待最终确定）  
**首个验证市场：** 俄罗斯 Ozon  
**首个验证行业：** 小食品加工与大健康产业链

## 1. 执行摘要

OmniCommerce AI 是面向中国制造企业的全球市场进入与销售验证操作系统。平台将企业内部的产品、配方、成本、产能、认证、包装和证据资料，转化为特定国家、平台和渠道可执行的市场进入方案，并通过真实数据实验持续判断“进入、调整、扩大或退出”。

平台不以AI文案或批量刊登作为核心壁垒，而以以下闭环为核心：

> 企业产品事实 → 市场和法规适配 → 单品经济模型 → 本地化销售资产 → 小规模真实实验 → 决策与复盘

Ozon是第一个市场验证适配器。试点成功后，平台按照“国家/平台适配包”扩展至 Wildberries、Amazon、Mercado Libre、中东和东南亚，而不重写核心业务系统。

## 2. 市场问题

中国制造企业进入海外市场时通常面临五类断层：

1. 产品资料存在于Excel、图片、聊天记录和个人经验中，缺少可计算的产品事实库。
2. 企业无法准确判断某个SKU是否适合目标国家，而常以主观经验或服务商推介决定备货。
3. 平台规则、标签、认证、物流和宣传限制复杂且持续变化。
4. 翻译和AI文案工具可以生成文字，但不能保证事实一致、法规适配和真实利润。
5. 试销数据无法回流到产品、内容、价格和供应决策，导致重复犯错。

## 3. 产品使命

让中国制造企业能够用低于传统海外市场进入方式的成本，完成一次有证据、有预算、有止损条件、可重复的全球市场验证。

## 4. 目标客户

### 4.1 首要客户

- SKU较完整、具备稳定生产能力的中国制造企业；
- 有产品但缺少海外市场团队的中小工厂；
- 希望以小规模测试代替重资产备货的品牌方；
- 服务多家制造企业的跨境服务商和产业园运营机构。

### 4.2 首个试点客户画像

- 小食品加工或大健康产业链企业；
- 可提供30至50个以上候选SKU；
- 能提供配方、营养、包装、保质期、成本和现有检测/认证资料；
- 能配合完成样品、俄语标签、物流和少量真实销售测试；
- 接受“先合规分类、再市场评估”的试点原则。

## 5. 核心价值主张

| 角色 | 当前问题 | 平台价值 |
|---|---|---|
| 企业负责人 | 不知道哪些产品值得出口 | 输出可解释的市场进入评分和止损建议 |
| 产品负责人 | 产品资料散乱 | 建立可复用、可审计的产品事实和证据图谱 |
| 跨境运营 | 俄语、平台属性和内容制作慢 | 生成受控、可追踪、可人工审核的销售资产 |
| 财务负责人 | 看见销售额但看不见真实利润 | 建立含物流、佣金、广告、退货和汇率的贡献利润模型 |
| 合规人员 | 宣传和证照难追踪 | 将每个声明绑定证据、法规和审批记录 |
| 服务商 | 人工处理多个企业成本高 | 以项目模板、市场适配包和自动化工作流规模化交付 |

## 6. 差异化战略

### 6.1 不与ERP正面竞争

平台不优先建设采购、仓库、订单打单、财务记账和多店铺搬家。成熟ERP可以作为数据源或下游执行系统。

### 6.2 不与单纯选品工具正面竞争

平台可接入官方报表和第三方市场数据，但核心价值不是展示销量曲线，而是把市场数据与工厂成本、产能、合规、包装和证据关联起来。

### 6.3 不把AI文案当成壁垒

内容生成是必要能力，但必须建立在产品事实、目标市场规则、证据和版本化Prompt之上。

### 6.4 形成企业级数据壁垒

长期数据资产包括：

- 产品—配方—证据关系；
- 工厂—产能—交期—MOQ关系；
- 国家—平台—类目—规则关系；
- 商品卡—内容版本—曝光—订单—利润关系；
- 市场退出原因和产品改进记录。

## 7. 产品结构

```text
OmniCommerce Core
├── Organization & Project
├── Product Passport
├── Evidence Graph
├── Compliance Gate
├── Market Entry Score
├── Unit Economics
├── AI Content Studio
├── Experiment Engine
├── Decision Report
└── Audit & Governance

Market Adapters
├── Ozon Russia
├── Wildberries Russia
├── Amazon
├── Mercado Libre
└── Future Markets
```

## 8. 市场适配包原则

每个适配包必须独立版本化，并包含：

- 类目树和属性映射；
- 禁限售和证照规则；
- 标签、语言和内容约束；
- 平台费率和物流参数；
- 数据导入/导出或API连接器；
- 实验指标；
- 生效日期、来源和更新记录。

核心系统不得将Ozon费率、食品保质期、类目属性或宣传限制硬编码为永久规则。

## 9. 商业模式

### 9.1 试点阶段

采用“平台软件 + 市场验证服务 + 企业产品知识库建设”的项目制收费。

### 9.2 标准企业版

按企业、市场适配包、SKU规模、模型用量和数据连接器收费。

### 9.3 生态服务

可与认证、翻译、海外仓、报关、广告、运营和本地售后服务商协作，但平台应明确区分软件收入、服务收入和第三方费用。

## 10. 首个Ozon试点的战略意义

食品与大健康链条的复杂度高于普通五金商品。选择该行业可以同时验证：

- 高密度产品事实的结构化能力；
- 标签和配方证据管理；
- 健康宣传风险控制；
- 保质期和物流适配；
- 多SKU筛选和单品经济模型；
- 人工审批与审计链条。

但首个试点必须控制范围，优先从常温预包装普通食品中选择SKU。未经俄罗斯国家注册或平台文件审查通过的膳食补充剂，不进入实际发布阶段。

## 11. 产品原则

1. **事实优先：** AI只能使用已经确认的产品事实。
2. **合规先于增长：** 合规闸门未通过时，市场评分再高也不能发布。
3. **人工可控：** 首个试点所有对外发布都需人工批准。
4. **数据可解释：** 所有评分必须展示原始输入、权重、规则版本和置信度。
5. **最小真实实验：** 先小批量验证，再扩大库存和预算。
6. **不制造虚假社会证明：** 不刷评、不虚构用户体验、不伪造销量。
7. **可回滚：** 内容、价格、规则和Prompt均可追踪和回滚。
8. **市场无关核心：** 国家和平台差异放在适配层。

## 12. 成功衡量

### 12.1 产品成功

- 企业资料结构化完成率达到试点要求；
- 合规闸门能准确阻止高风险SKU和声明；
- 单SKU本地化资产制作时间显著下降；
- 内容和评分具有完整版本及审计记录。

### 12.2 市场成功

- 从候选池中识别出可继续投入的SKU；
- 提前淘汰不适合的SKU，降低备货和认证损失；
- 至少形成一组可归因的真实曝光、点击、加购、订单或询盘数据；
- 能解释失败来自产品、价格、内容、物流还是合规条件。

### 12.3 商业成功

- 试点企业愿意购买第二轮SKU测试、持续运营或第二市场适配服务；
- 试点流程可以在第二家企业中复用，而不是完全重新定制。

## 13. 非目标

首个版本不建设：

- 完整仓储和采购ERP；
- 买家账号自动化；
- 虚假评价、刷单、点赞、收藏和排名操纵；
- 验证码绕过和平台风控规避；
- 全网无差别爬虫；
- 未经批准的自动发布；
- 医疗诊断、治疗建议或药品销售系统。

## 14. 路线图

| 阶段 | 目标 | 核心产出 |
|---|---|---|
| P0 | 需求与合规基线 | PRD、数据字典、规则模型、原型 |
| P1 | 单企业内部MVP | 商品导入、事实库、证据、评分、内容、导出 |
| P2 | Ozon只读集成 | 商品、销售、库存、订单、退货和报表同步 |
| P3 | 受控写入和实验 | 人工批准后创建/更新商品，实验看板 |
| P4 | 第二企业复用 | 多组织、模板、项目复制、权限完善 |
| P5 | 第二市场适配 | Wildberries或其他市场包 |

## 15. 决策记录

| 决策 | 状态 | 日期 |
|---|---|---|
| 产品定位为中国制造全球化AI销售平台 | 已确认 | 2026-07-23 |
| Ozon作为第一验证市场 | 已确认 | 2026-07-23 |
| 首个试点为小食品加工/大健康企业 | 已确认 | 2026-07-23 |
| 首批优先普通常温预包装食品 | 已确认 | 2026-07-23 |
| 膳食补充剂必须通过俄罗斯注册和平台文件闸门 | 已确认 | 2026-07-23 |
| 首版不建设通用ERP和买家侧自动化 | 已确认 | 2026-07-23 |

## 参考依据（截至 2026-07-23）

以下资料用于定义当前版本的产品与合规基线。正式上线前仍须由具备俄罗斯/EAEU资质的法律、认证、报关和平台服务专业人员复核具体SKU。

1. Ozon，Restrictions on Categories and Documents：部分膳食补充剂、运动营养、特殊食品等需要质量或俄罗斯认证文件；跨境可售食品受到温度、品类和物流限制。  
   https://docs.ozon.ru/global/en/policies/product-rules-and-documents/product-rules/special-categories/?country=other
2. Ozon，中国卖家FBO备货准备：食品保质期、剩余保质期、标签和包装要求应按履约模式及仓库规则校验。当前页面举示总保质期不少于120天、入仓剩余不少于90天，并会在剩余期限达到阈值时下架。  
   https://docs.ozon.ru/global/fulfillment/fbo/process-details/prepare-products/?country=CN
3. 欧亚经济委员会，TR CU 021/2011《食品安全》：规定食品安全、识别、合格评定，以及生产、储存、运输、销售等要求。  
   https://eec.eaeunion.org/comission/department/deptexreg/tr/PischevayaProd.php
4. 欧亚经济委员会，TR CU 022/2011《食品标签》：规定预包装食品及运输包装的标签信息和俄语标示要求。  
   https://eec.eaeunion.org/comission/department/deptexreg/tr/PischevkaMarkirovka.php
5. 欧亚经济委员会，TR CU 027/2012《部分特殊膳食食品安全》：适用于特定类型的特殊膳食、治疗性和预防性食品。  
   https://eec.eaeunion.org/comission/department/deptexreg/tr/bezopSpecProd.php
6. 欧亚经济委员会，TR CU 029/2012《食品添加剂、香料及加工助剂安全》：用于审查配方中的添加剂和香料。  
   https://eec.eaeunion.org/comission/department/deptexreg/tr/bezopPischDobavok.php
7. 俄罗斯消费者权益与公共卫生监督局（Rospotrebnadzor），2025年对未完成国家注册或存在安全问题的膳食补充剂线上销售信息加强治理。  
   https://www.rospotrebnadzor.ru/about/info/news/news_details.php?ELEMENT_ID=31080
8. 欧亚经济委员会，膳食补充剂统一数字标识规则：持有效国家注册证明的相关产品进入标识管理范围，具体实施阶段由成员国推进。  
   https://eec.eaeunion.org/en/news/eaes-unifitsiruet-pravila-markirovki-biologicheski-aktivnykh-dobavok-k-pishche/
9. Ozon，跨境卖家合同及变更记录：卖家承担商品合法性、信息真实性、订单处理和第三方索赔等责任，具体费率、退货与合同条款会更新。  
   https://docs.ozon.ru/global/en/contracts-for-sellers/spisok-izmenenii-v-dogovore/?__rr=1&country=CN

---

# 01 — Ozon 食品行业首个试点 PRD

**产品：** OmniCommerce AI / Ozon Market Entry Lab  
**版本：** v0.1.0  
**状态：** 可进入架构设计、UI原型与P0开发拆解  
**试点企业：** Pilot Enterprise A  
**行业：** 小食品加工 / 大健康产业链  
**目标市场：** 俄罗斯 Ozon  
**文档日期：** 2026-07-23

## 1. 背景

试点企业拥有完整且数量充足的SKU，适合验证批量产品数据结构化、合规分类、市场筛选、俄语销售资产生成和真实市场实验。由于食品和大健康商品属于较高监管领域，本PRD把“合规分类和证据完整度”设为发布前硬门槛。

## 2. 试点目标

从企业30至50个候选SKU中，完成以下流程：

1. 建立企业、产品、配方、标签、保质期、成本和证据资料；
2. 按监管路径将SKU分类；
3. 淘汰不具备初始验证条件的SKU；
4. 对合格SKU进行市场进入和单品经济评估；
5. 选择10个候选SKU，其中5至8个进入真实市场测试；
6. 生成并人工审核俄语商品卡、标签检查清单和推广素材；
7. 通过导出或受控API发布；
8. 收集真实曝光、点击、加购、订单、退货和贡献利润数据；
9. 形成“扩大、调整、补证、暂停、退出”的决策报告。

## 3. 成功定义

### 3.1 必须成功

- 30至50个SKU完成批量导入；
- 100% SKU被分配监管路径和风险状态；
- 所有对外营销声明均可追溯到事实和证据；
- 合规闸门能够阻止未经注册的膳食补充剂和疾病治疗宣称；
- 5至8个合格SKU完成可发布的俄语商品包；
- 生成可解释的成本、评分和决策报告。

### 3.2 期望成功

- 单SKU资料整理和商品卡制作时间较人工基线下降50%以上；
- 至少发现1至2个值得继续投入的SKU，或提前阻止明显错误备货；
- 企业认可报告并愿意继续第二轮测试。

### 3.3 不以此衡量

- 不以生成1000条链接为成功；
- 不要求首轮立即形成超级爆款；
- 不使用虚假评价、刷单或排名操纵作为结果来源。

## 4. 监管路径分类

每个SKU必须首先进入以下路径之一：

| 路径 | 定义 | 首批处理 |
|---|---|---|
| F1 普通常温预包装食品 | 非易腐、储运温度适配、无疾病治疗宣称 | 可进入市场评分和测试 |
| F2 功能性/特殊膳食食品 | 强调特定营养、适用人群或功能，可能适用额外法规 | 专业复核后决定，默认暂停发布 |
| F3 膳食补充剂/保健品 | 胶囊、片剂、粉剂、浓缩提取物或以补充活性成分为主要目的 | 需俄罗斯国家注册、平台文件和标识审查；默认阻断 |
| F4 药品或医疗属性商品 | 具有疾病诊断、治疗、预防或药理定位 | 不在本项目范围 |
| F5 冷链/易腐食品 | 需要非17°C至24°C温区或短保质期 | 首个跨境试点不纳入 |
| F6 禁限售或证据不足 | 违反平台/法律，或无法识别成分与性质 | 阻断并记录原因 |

分类结果必须保存：规则版本、分类人、AI建议、人工最终决定、依据和时间。

## 5. 用户与权限

| 角色 | 权限 |
|---|---|
| Organization Owner | 企业和项目配置、成员授权、最终发布批准 |
| Product Manager | 维护SKU、配方、包装和事实 |
| Compliance Reviewer | 审核监管路径、标签、证书和宣传声明 |
| Market Analyst | 维护竞品、市场数据和评分参数 |
| Content Editor | 生成、编辑和提交俄语商品资产 |
| Russian Reviewer | 审核俄语表达、标签和消费者可理解性 |
| Finance Analyst | 维护成本、汇率、费率和利润场景 |
| Publisher | 执行导出或API发布，不得改动证据和合规结论 |
| Auditor | 只读查看版本、审批和操作日志 |

首个试点可由少量人员兼任角色，但权限模型必须分离。

## 6. 核心业务流程

```text
项目初始化
→ 企业资料导入
→ SKU/配方/标签/证据导入
→ 监管路径分类
→ 合规硬门槛
→ 市场与竞品数据补充
→ 进入评分与利润模型
→ 候选SKU评审
→ 俄语商品包生成
→ 合规与语言双重审核
→ 人工批准
→ Excel/后台发布或受控API
→ 数据回收
→ 实验诊断
→ 决策报告
```

## 7. 功能需求

### FR-01 组织与项目

- 支持组织、企业、项目和市场的隔离；
- 每个项目绑定目标国家、平台、适配包版本和基础货币；
- 试点项目名称、负责人、时间、预算和目标可配置；
- 支持项目状态：准备、数据补全、合规审查、候选筛选、内容制作、测试、复盘、关闭。

### FR-02 商品批量导入

- 支持CSV/XLSX字段映射；
- 导入前预览错误、重复SKU、缺失必填字段；
- 支持增量更新和幂等导入；
- 原始文件、导入批次和错误报告须保留；
- 图片和附件可批量上传或使用受控URL导入。

### FR-03 产品护照

每个SKU至少保存：

- 基本名称、品牌、型号和条码；
- 产品形态、口味、净含量、包装规格；
- 原料和配料表；
- 营养成分；
- 过敏原；
- 添加剂和香料；
- 生产日期、保质期、储存温度；
- 制造商、生产地址、原产国；
- 建议食用方法和适用/不适用人群；
- 包装尺寸、重量、箱规；
- MOQ、交期、产能；
- 中文标签、拟俄语标签和图片。

### FR-04 配方与成分版本

- 配方必须版本化；
- 成分保存中文、英文、俄语标准名和含量/排序；
- 支持添加剂、植物提取物、营养强化剂和过敏原标签；
- 配方变更时，已有商品包自动进入“需复审”；
- 禁止AI自行推断未提供的成分含量。

### FR-05 事实与证据图谱

每个可宣传事实包含：

- 声明文本；
- 声明类型；
- 适用SKU；
- 数值和单位；
- 使用条件；
- 证据类型；
- 文件、报告编号、签发机构、有效期；
- 允许使用的国家/渠道；
- 审批状态。

证据类型包括检测报告、认证、国家注册、企业内控测试、配方记录、第三方实验、包装实物照片和人工确认。

### FR-06 合规闸门

系统必须在以下节点执行闸门：

1. SKU导入后；
2. 配方或标签变更后；
3. 内容生成前；
4. 发布批准前；
5. 平台规则版本更新后。

闸门结果：PASS、PASS_WITH_CONDITIONS、HOLD、BLOCK。

BLOCK情形至少包括：

- 产品被归类为药品或禁止品；
- 膳食补充剂缺少俄罗斯有效国家注册或平台要求文件；
- 需要冷链或温区与当前履约方式不兼容；
- 成分、性质或制造商无法确认；
- 使用治疗、治愈、替代药物等禁止性宣称；
- 标签关键字段缺失；
- 保质期不满足所选履约规则；
- 商标、图片或证书存在明显权利风险。

### FR-07 Ozon市场适配

- 类目和属性映射；
- 商品标题、描述、特征、图片和标签字段模板；
- 禁限售和必备文件检查；
- 履约模式、温区和保质期规则；
- 费率、物流和退货规则版本；
- 导出模板；
- 后续Seller API连接器。

所有规则必须带来源URL、生效日期、抓取/录入日期、适用主体和审核状态。

### FR-08 市场与竞品数据

MVP支持：

- 手工录入Ozon竞品链接；
- 导入第三方市场分析结果；
- 导入卖家后台报表；
- 保存价格、评分、评论数、卖点、差评主题、包装和规格；
- 支持数据快照，不覆盖历史；
- 对第三方估算数据明确标识“估算”而非真实销售数据。

### FR-09 市场进入评分

先通过合规闸门，再计算100分评分：

| 维度 | 权重 |
|---|---:|
| 市场需求 | 18 |
| 单品经济性 | 20 |
| 竞争机会 | 12 |
| 产品差异化 | 10 |
| 物流与保质期适配 | 15 |
| 供应稳定性 | 10 |
| 产品和证据完整度 | 10 |
| 运营可执行性 | 5 |

输出包括：总分、置信度、维度分、输入快照、规则版本、风险标签和解释。

建议分层：S 85+，A 75—84，B 65—74，C 50—64，D <50。HOLD/BLOCK的SKU不得因分数高而进入发布。

### FR-10 单品经济模型

系统至少支持保守、基准和乐观三个场景。

贡献利润计算项：

- 商品出厂成本；
- 包装和俄语标签成本；
- 国内集货和报关；
- 跨境物流；
- Ozon佣金及服务费；
- 仓储和履约；
- 广告；
- 支付与汇兑；
- 税费；
- 退货、报损和到期损耗准备金；
- 本地合规、认证和翻译摊销；
- 售后成本。

所有费率必须版本化，不能写死。输出销售额、贡献利润、贡献毛利率、盈亏平衡销量、最大可承受获客成本和汇率敏感性。

### FR-11 AI内容工作室

首批生成：

- 俄语商品标题候选；
- Ozon特征字段建议；
- 商品描述；
- 配料、营养和过敏原信息的规范化草稿；
- 食用方法和储存说明；
- FAQ；
- 图片信息图文案；
- 广告短文案；
- 站外介绍内容。

生成流程：

```text
检索已批准事实
→ 选择适用监管路径和市场规则
→ 生成结构化草稿
→ 事实一致性检查
→ 健康宣称分类
→ 俄语语言检查
→ 重复度检查
→ 提交人工审核
```

模型必须输出JSON Schema，禁止直接把自由文本写入正式商品记录。

### FR-12 宣传声明控制

声明分为：

- GREEN：成分、规格、口味、包装、经证实的营养事实；
- AMBER：功能、适用人群、比较和健康相关表述，需要证据及专业复核；
- RED：疾病治疗、治愈、替代药物、未经证实的减肥/降糖/降压/抗癌等表述，禁止生成和发布。

系统维护禁用词、条件词和必需免责声明。规则按国家、平台和产品监管路径版本化。

### FR-13 审核与批准

发布前至少需要：

- 产品负责人确认事实；
- 合规审核通过；
- 俄语审核通过；
- 财务确认价格和利润；
- 项目负责人最终批准。

支持退回、意见、重新提交和电子审计记录。首个试点不允许自动批准。

### FR-14 发布

P0/P1阶段：

- 生成Ozon后台可用的字段包、Excel和素材压缩包；
- 记录人工发布后的Ozon商品ID和链接；
- 提供发布检查清单。

P2/P3阶段：

- 只读Seller API；
- 经人工批准后的受控写入；
- API密钥加密、组织隔离、权限最小化；
- 写入请求、响应和回滚记录。

### FR-15 实验管理

- 候选池30至50个SKU；
- 10个候选SKU；
- 5至8个正式测试SKU；
- 每个SKU定义假设、预算、内容版本、价格、库存和停止条件；
- 不创建重复商品卡模拟虚假覆盖；
- 内容变体通过版本更新或合法广告实验测试。

### FR-16 数据回收和诊断

至少记录：曝光、点击、点击率、加购、订单、成交价、广告费、取消、签收、退货、到期报损、贡献利润。

诊断规则示例：

- 低曝光：类目、属性、关键词、库存或广告问题；
- 高曝光低点击：主图、标题和价格问题；
- 高点击低加购：产品匹配、信任或详情问题；
- 有订单低利润：物流、佣金、广告、汇率或退货问题；
- 退货高：规格错误、描述偏差、口味/包装或质量问题。

### FR-17 决策报告

每个SKU输出：

- 当前状态；
- 市场和利润评分；
- 真实数据；
- 关键风险；
- 失败原因假设；
- 建议动作：扩大、继续观察、改价、改包装、补证、暂停、退出；
- 下一实验预算和条件。

## 8. 非功能需求

### NFR-01 安全

- 多组织数据隔离；
- 密钥和敏感附件加密；
- 角色权限和最小权限；
- 下载和导出审计；
- 日志不得记录API密钥、完整证件号或未脱敏敏感信息。

### NFR-02 可追溯

- 产品、配方、标签、规则、Prompt、模型、内容、评分、审批均版本化；
- 任意发布内容可追溯到事实和证据；
- 规则更新不自动覆盖历史结论，而是触发复审。

### NFR-03 性能

- 支持单批50至1000个SKU导入；
- 常规字段校验异步完成；
- 生成任务使用队列、重试、幂等和死信机制；
- MVP目标为每日1000个“内容/审核任务”吞吐，不等同于1000个公开链接。

### NFR-04 模型治理

- 统一模型网关；
- Prompt版本管理；
- 模型费用和Token统计；
- 本地模型用于分类、提取和初稿，关键合规审查不得仅依赖生成模型；
- 所有最终结论可由人工覆盖，但覆盖必须填写理由。

### NFR-05 可部署性

- Docker Compose作为首个私有部署基线；
- PostgreSQL、Redis、S3/MinIO；
- Next.js管理端、NestJS业务API、Python AI Worker；
- 支持本地4080 GPU节点和云端API模型混合路由；
- 正式环境不依赖开发机持续在线。

## 9. 建议数据模型

```text
Organization
Factory
User / Role
MarketEntryProject
Product
SKU
FormulaVersion
Ingredient
NutritionFact
Allergen
PackagingVersion
ProductFact
Evidence
Certificate
Registration
ComplianceRule
ComplianceAssessment
MarketAdapterVersion
CategoryMapping
MarketSnapshot
Competitor
Scorecard
CostScenario
ListingPackage
ListingVariant
ReviewTask
Approval
Experiment
MetricObservation
DecisionReport
AuditEvent
```

## 10. 页面与导航

1. 项目总览；
2. SKU候选池；
3. 产品护照；
4. 配方与标签；
5. 证据与证书；
6. 合规闸门；
7. 市场和竞品；
8. 利润模型；
9. 内容工作室；
10. 审核中心；
11. 发布中心；
12. 实验看板；
13. 决策报告；
14. 规则和适配包管理；
15. 审计日志。

## 11. P0/P1验收标准

| 编号 | 验收项 |
|---|---|
| AC-01 | 可创建组织、项目和用户角色 |
| AC-02 | 可导入至少50个SKU并输出字段错误报告 |
| AC-03 | 每个SKU可维护配方、营养、过敏原、保质期和包装 |
| AC-04 | 可上传证据并把宣传声明绑定证据 |
| AC-05 | 可将SKU分类到F1—F6并输出PASS/HOLD/BLOCK |
| AC-06 | 未注册膳食补充剂和治疗性宣称会被BLOCK |
| AC-07 | 可计算三种利润场景并保存费率版本 |
| AC-08 | 可计算市场评分和数据置信度 |
| AC-09 | 可生成结构化俄语商品包草稿 |
| AC-10 | 内容发布前必须完成多角色审批 |
| AC-11 | 可导出Ozon字段包和发布检查清单 |
| AC-12 | 可录入实验数据并生成SKU决策报告 |
| AC-13 | 全部关键操作具备审计记录 |
| AC-14 | 规则或配方变更可触发重新审核 |

## 12. 开发阶段

### Sprint 0：仓库与基础规范

- 单体仓库或清晰的多服务仓库；
- Docker Compose；
- 环境变量示例；
- 数据库迁移；
- CI、lint、typecheck、test；
- ADR和文档目录。

### Sprint 1：组织、项目和SKU导入

### Sprint 2：产品护照、配方和证据

### Sprint 3：合规闸门与规则引擎

### Sprint 4：评分和利润模型

### Sprint 5：AI内容和审核工作流

### Sprint 6：Ozon导出与实验看板

### Sprint 7：试点数据导入、验收和修复

## 13. Codex Work约束

- 不得在未更新PRD的情况下增加刷评、刷量或买家账号功能；
- 不得把Ozon当前费率、温区和保质期规则永久硬编码；
- 不得让LLM直接生成最终合规结论；
- 不得绕过人工审批执行外部写入；
- 数据库结构变更必须使用迁移；
- 每个Sprint必须提供测试、验收命令和回滚说明；
- 代码与文档必须同步更新；
- 未知法律或平台条件必须标记为`REQUIRES_EXPERT_REVIEW`，不得猜测。

## 14. 待项目初始化时补充

- 试点企业正式名称和主体；
- SKU真实类目和产品形态；
- 是否包含膳食补充剂、代用茶、固体饮料、压片糖果、功能性食品等；
- 现有中国/EAEU/俄罗斯认证情况；
- Ozon卖家主体和履约方式；
- 首轮预算、物流路线、目标售价和测试周期；
- 俄语审核人员和合规顾问；
- 企业现有Excel字段和样品资料。

## 参考依据（截至 2026-07-23）

以下资料用于定义当前版本的产品与合规基线。正式上线前仍须由具备俄罗斯/EAEU资质的法律、认证、报关和平台服务专业人员复核具体SKU。

1. Ozon，Restrictions on Categories and Documents：部分膳食补充剂、运动营养、特殊食品等需要质量或俄罗斯认证文件；跨境可售食品受到温度、品类和物流限制。  
   https://docs.ozon.ru/global/en/policies/product-rules-and-documents/product-rules/special-categories/?country=other
2. Ozon，中国卖家FBO备货准备：食品保质期、剩余保质期、标签和包装要求应按履约模式及仓库规则校验。当前页面举示总保质期不少于120天、入仓剩余不少于90天，并会在剩余期限达到阈值时下架。  
   https://docs.ozon.ru/global/fulfillment/fbo/process-details/prepare-products/?country=CN
3. 欧亚经济委员会，TR CU 021/2011《食品安全》：规定食品安全、识别、合格评定，以及生产、储存、运输、销售等要求。  
   https://eec.eaeunion.org/comission/department/deptexreg/tr/PischevayaProd.php
4. 欧亚经济委员会，TR CU 022/2011《食品标签》：规定预包装食品及运输包装的标签信息和俄语标示要求。  
   https://eec.eaeunion.org/comission/department/deptexreg/tr/PischevkaMarkirovka.php
5. 欧亚经济委员会，TR CU 027/2012《部分特殊膳食食品安全》：适用于特定类型的特殊膳食、治疗性和预防性食品。  
   https://eec.eaeunion.org/comission/department/deptexreg/tr/bezopSpecProd.php
6. 欧亚经济委员会，TR CU 029/2012《食品添加剂、香料及加工助剂安全》：用于审查配方中的添加剂和香料。  
   https://eec.eaeunion.org/comission/department/deptexreg/tr/bezopPischDobavok.php
7. 俄罗斯消费者权益与公共卫生监督局（Rospotrebnadzor），2025年对未完成国家注册或存在安全问题的膳食补充剂线上销售信息加强治理。  
   https://www.rospotrebnadzor.ru/about/info/news/news_details.php?ELEMENT_ID=31080
8. 欧亚经济委员会，膳食补充剂统一数字标识规则：持有效国家注册证明的相关产品进入标识管理范围，具体实施阶段由成员国推进。  
   https://eec.eaeunion.org/en/news/eaes-unifitsiruet-pravila-markirovki-biologicheski-aktivnykh-dobavok-k-pishche/
9. Ozon，跨境卖家合同及变更记录：卖家承担商品合法性、信息真实性、订单处理和第三方索赔等责任，具体费率、退货与合同条款会更新。  
   https://docs.ozon.ru/global/en/contracts-for-sellers/spisok-izmenenii-v-dogovore/?__rr=1&country=CN

---

# 02 — 食品与大健康合规闸门

**版本：** v0.1.0  
**用途：** 约束产品、AI内容、审核和发布流程  
**适用范围：** Ozon俄罗斯市场首个食品行业试点  
**重要说明：** 本文是产品控制规范，不替代俄罗斯/EAEU法律意见、认证服务或平台正式审核。

## 1. 合规优先级

系统按以下顺序判断：

1. 是否属于项目允许范围；
2. 是否可合法销售并满足平台规则；
3. 是否具备必要注册、认证、标签和证据；
4. 是否适配所选物流、温区和保质期；
5. 是否允许生成具体营销声明；
6. 通过后才进行市场需求和利润评分。

## 2. 首批允许范围

优先纳入：

- 常温储存的预包装食品；
- 有完整配料、营养、过敏原、净含量、制造商和保质期资料；
- 产品性质清晰，非药品、非未经注册膳食补充剂；
- 不需要冷冻、冷藏或特殊危险品运输；
- 可制作符合目标市场要求的俄语标签；
- 无疾病治疗或替代药物定位。

## 3. 默认暂停或阻断范围

### HOLD

- 功能性或特殊膳食定位尚未明确；
- 配方含复杂植物提取物、浓缩活性成分或特殊适用人群；
- 营养和健康声明证据不足；
- 保质期、温区或包装与物流方案未确认；
- 需要额外技术法规或合格评定但尚未核实。

### BLOCK

- 药品、医疗器械或以治疗疾病为核心的商品；
- 未完成俄罗斯有效国家注册的膳食补充剂；
- Ozon明确禁止或当前履约模式不接受的商品；
- 冷链/易腐商品进入首个跨境试点；
- 组成、性质、生产主体或证书无法确认；
- 含禁用物质或存在明显安全风险；
- 虚构认证、检测、用户体验或销量；
- 以“食品添加剂”名义掩盖膳食补充剂销售。

## 4. 标签数据闸门

普通预包装食品至少检查：

- 食品名称；
- 配料表及成分排序；
- 净含量；
- 生产日期；
- 保质期；
- 储存条件；
- 制造商名称和地址；
- 原产国；
- 营养信息；
- 过敏原；
- 使用方法或限制（适用时）；
- 批次识别信息；
- 俄语标示；
- 其他特定食品技术法规要求。

系统必须保存“原标签—翻译稿—审核稿—发布稿”的版本链。

## 5. 配方与成分闸门

- 配方必须由企业提供，不得由AI推断；
- 添加剂、香料和加工助剂需按适用规则核查；
- 植物提取物、菌种、维生素、矿物质和活性成分需单独标记；
- 过敏原必须显式标记；
- 配方变化触发标签、声明、证书和商品卡复审；
- 产品中文俗称不得直接作为俄语法规名称。

## 6. 宣传声明分类

### GREEN：可在事实一致前提下使用

- 净含量、规格、包装数量；
- 口味、颜色、质地；
- 配料中确实存在的成分；
- 经确认的营养数值；
- 储存、食用和冲泡方式；
- 有证据的生产工艺描述；
- 不涉及健康效果的使用场景。

### AMBER：需要证据和专业复核

- “高蛋白”“低糖”“富含”等营养比较或强调；
- “有助于”“支持”“改善状态”等功能性表述；
- 针对儿童、孕妇、老人、运动人群或慢病人群；
- 体重管理、睡眠、免疫、肠胃、血糖、血脂、血压等健康相关方向；
- 与竞品比较；
- “天然”“有机”“无添加”“零”等绝对性表述；
- 特殊膳食、治疗性或预防性食品定位。

### RED：禁止

- 治疗、治愈、预防具体疾病；
- 替代药物、医生或正规治疗；
- 保证降糖、降压、降脂、减肥、抗癌、壮阳、排毒等结果；
- 使用医生、患者、临床形象制造未经证明的医疗背书；
- 虚构临床试验、权威认证或用户反馈；
- 对所有人绝对安全或无副作用的承诺；
- 未经注册的膳食补充剂直接销售或伪装成普通食品。

## 7. 证据等级

| 等级 | 证据 | 可支持内容 |
|---|---|---|
| E0 | 无证据、口头说法 | 不可发布 |
| E1 | 企业内部配方/生产记录 | 基本成分和工艺事实，需企业责任人确认 |
| E2 | 企业内控测试、稳定性或留样记录 | 有条件的质量事实，不得夸大为权威认证 |
| E3 | 合格第三方检测报告 | 报告范围内的数值和安全指标 |
| E4 | 有效认证、合格声明、国家注册 | 证书覆盖范围内的合规和分类事实 |
| E5 | 高质量研究或正式临床证据 | 仍需法律和平台复核，不自动允许医疗宣称 |

任何声明必须记录“声明—证据—适用范围—有效期—审核人”。

## 8. Ozon专用闸门

系统应检查：

- 商品是否属于Ozon跨境允许的食品类型；
- 是否需要质量文件或俄罗斯认证；
- 履约路径是否接受对应温度、包装和保质期；
- Ozon类目与商品类型是否正确；
- 商品卡图片和描述是否真实；
- 相关文件是否在平台审核有效期内；
- 规则是否在最近一次发布前重新核验。

当前官方资料显示，Ozon对需要质量文件的特殊品类设有单独限制，膳食补充剂通常必须具备俄罗斯认证；跨境物流也限制非适用温区和易腐食品。系统必须把这些规则设计为可更新配置，而非永久结论。

## 9. 保质期与物流

- 每个SKU保存总保质期、生产后可出货天数、入仓剩余天数、到消费者预计剩余天数；
- 每种履约方式建立独立规则；
- 超出安全阈值自动HOLD；
- 计算到期报损和促销清仓成本；
- 不以“能发出”代替“能够安全交付并保持商业价值”。

Ozon当前中国卖家FBO准备页面给出了食品总保质期和剩余保质期要求示例。该数值可能随仓库、履约或规则变化，系统只保存经人工确认的规则版本。

## 10. 膳食补充剂专门控制

膳食补充剂进入发布前必须同时满足：

1. 产品分类经专业人员确认；
2. 具备俄罗斯/EAEU适用的有效国家注册或认证；
3. 产品、配方、标签和证书一致；
4. 满足Ozon文件审核要求；
5. 满足适用数字标识要求；
6. 宣传中明确非药品属性，并符合俄罗斯广告要求；
7. 不含禁止或超限成分；
8. 可追溯到实际进口/销售主体。

任一项缺失即BLOCK。

## 11. AI控制要求

- LLM只提出分类建议，不作最终法律分类；
- 不允许模型补写缺失配方、证书编号、试验结果和营养数值；
- 检索上下文只包含已批准事实；
- 输出必须包含使用过的事实ID和证据ID；
- 对AMBER/RED主题自动触发规则检查；
- 生成内容包含不确定信息时自动HOLD；
- 模型版本和Prompt版本必须写入内容记录。

## 12. 人工审批矩阵

| 场景 | 产品负责人 | 合规审核 | 俄语审核 | 最终批准 |
|---|---|---|---|---|
| 普通F1食品基础事实 | 必须 | 必须 | 必须 | 必须 |
| AMBER营养/健康声明 | 必须 | 专业复核 | 必须 | 企业负责人 |
| F2特殊膳食 | 必须 | 外部专业复核 | 必须 | 企业负责人 |
| F3膳食补充剂 | 必须 | 认证/法律复核 | 必须 | 企业负责人+项目负责人 |
| RED声明 | 不适用 | 自动阻断 | 不适用 | 不得批准 |

## 13. 暂停条件

出现以下情况，项目或SKU自动暂停：

- 平台规则发生重大变化；
- 证书过期或被撤销；
- 配方/供应商/工厂发生未审核变更；
- 客诉涉及安全、标签或严重不良反应；
- 退货或质量异常超过阈值；
- 监管机构、平台或物流方提出质疑；
- 企业无法提供真实批次和追溯记录；
- AI内容被发现存在系统性虚构或错译。

## 14. 合规状态机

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

## 15. 专业复核清单

正式发布前，应由相关专业人员复核：

- 海关编码和产品分类；
- EAEU/Russia合格评定和国家注册；
- 标签和俄语用词；
- 食品添加剂和成分限量；
- 广告及健康宣称；
- 数字标识；
- 进口主体、报关和税务；
- Ozon最新类目和履约规则。

## 参考依据（截至 2026-07-23）

以下资料用于定义当前版本的产品与合规基线。正式上线前仍须由具备俄罗斯/EAEU资质的法律、认证、报关和平台服务专业人员复核具体SKU。

1. Ozon，Restrictions on Categories and Documents：部分膳食补充剂、运动营养、特殊食品等需要质量或俄罗斯认证文件；跨境可售食品受到温度、品类和物流限制。  
   https://docs.ozon.ru/global/en/policies/product-rules-and-documents/product-rules/special-categories/?country=other
2. Ozon，中国卖家FBO备货准备：食品保质期、剩余保质期、标签和包装要求应按履约模式及仓库规则校验。当前页面举示总保质期不少于120天、入仓剩余不少于90天，并会在剩余期限达到阈值时下架。  
   https://docs.ozon.ru/global/fulfillment/fbo/process-details/prepare-products/?country=CN
3. 欧亚经济委员会，TR CU 021/2011《食品安全》：规定食品安全、识别、合格评定，以及生产、储存、运输、销售等要求。  
   https://eec.eaeunion.org/comission/department/deptexreg/tr/PischevayaProd.php
4. 欧亚经济委员会，TR CU 022/2011《食品标签》：规定预包装食品及运输包装的标签信息和俄语标示要求。  
   https://eec.eaeunion.org/comission/department/deptexreg/tr/PischevkaMarkirovka.php
5. 欧亚经济委员会，TR CU 027/2012《部分特殊膳食食品安全》：适用于特定类型的特殊膳食、治疗性和预防性食品。  
   https://eec.eaeunion.org/comission/department/deptexreg/tr/bezopSpecProd.php
6. 欧亚经济委员会，TR CU 029/2012《食品添加剂、香料及加工助剂安全》：用于审查配方中的添加剂和香料。  
   https://eec.eaeunion.org/comission/department/deptexreg/tr/bezopPischDobavok.php
7. 俄罗斯消费者权益与公共卫生监督局（Rospotrebnadzor），2025年对未完成国家注册或存在安全问题的膳食补充剂线上销售信息加强治理。  
   https://www.rospotrebnadzor.ru/about/info/news/news_details.php?ELEMENT_ID=31080
8. 欧亚经济委员会，膳食补充剂统一数字标识规则：持有效国家注册证明的相关产品进入标识管理范围，具体实施阶段由成员国推进。  
   https://eec.eaeunion.org/en/news/eaes-unifitsiruet-pravila-markirovki-biologicheski-aktivnykh-dobavok-k-pishche/
9. Ozon，跨境卖家合同及变更记录：卖家承担商品合法性、信息真实性、订单处理和第三方索赔等责任，具体费率、退货与合同条款会更新。  
   https://docs.ozon.ru/global/en/contracts-for-sellers/spisok-izmenenii-v-dogovore/?__rr=1&country=CN

---

# 03 — 试点数据字典

**版本：** v0.1.0  
**用途：** 定义Pilot Enterprise A首轮数据采集、导入和数据库字段基线。

## 1. 字段通用规则

- 所有业务表包含`organization_id`、`project_id`、`created_at`、`updated_at`和版本字段；
- 重量、体积、温度、货币和营养值必须使用明确单位；
- 日期采用ISO 8601；
- 原始中文值与标准化俄语/英语值分别保存；
- 不覆盖历史值，使用版本或快照；
- 不确定值使用`unknown`和缺失原因，不允许AI自动补齐；
- 敏感证书、合同和成本字段按权限控制。

## 2. 企业表 `factory`

| 字段 | 类型 | 必填 | 说明 |
|---|---|---:|---|
| legal_name | text | 是 | 企业法定名称 |
| unified_credit_code | text | 是 | 中国统一社会信用代码，需加密/脱敏展示 |
| brand_names | jsonb | 否 | 品牌列表 |
| production_addresses | jsonb | 是 | 生产地址 |
| export_entity | text | 否 | 出口/收款主体 |
| certifications | jsonb | 否 | 企业级认证概览 |
| monthly_capacity | numeric | 否 | 总产能及单位 |
| contact_owner | text | 是 | 项目负责人 |

## 3. SKU主表 `sku`

| 字段 | 类型 | 必填 | 说明 |
|---|---|---:|---|
| internal_sku | text | 是 | 企业唯一SKU |
| product_name_zh | text | 是 | 中文名称 |
| product_form | enum | 是 | 食品形态，如固体、粉末、饮料等 |
| brand | text | 否 | 品牌 |
| barcode | text | 否 | EAN/GTIN等 |
| net_content_value | numeric | 是 | 净含量数值 |
| net_content_unit | text | 是 | g、kg、ml等 |
| package_count | integer | 是 | 每销售单元数量 |
| origin_country | text | 是 | 原产国 |
| status | enum | 是 | draft/active/blocked等 |

## 4. 配方版本 `formula_version`

| 字段 | 类型 | 必填 | 说明 |
|---|---|---:|---|
| sku_id | uuid | 是 | 关联SKU |
| version | text | 是 | 配方版本 |
| effective_date | date | 是 | 生效日期 |
| ingredients | jsonb | 是 | 按标签顺序保存 |
| active_components | jsonb | 否 | 活性/强化成分 |
| additives | jsonb | 否 | 添加剂与编号 |
| allergens | jsonb | 是 | 过敏原及交叉污染提示 |
| source_document_id | uuid | 是 | 企业配方依据 |
| approved_by | uuid | 是 | 企业责任人 |

## 5. 营养数据 `nutrition_fact`

- 基准量：每100g、每100ml或每份；
- 能量；
- 蛋白质、脂肪、碳水化合物；
- 糖、膳食纤维、钠/盐；
- 维生素和矿物质；
- 检测方法、实验室、报告编号、日期；
- 是否允许用于营销声明。

## 6. 包装版本 `packaging_version`

- 消费者包装尺寸和重量；
- 运输箱尺寸、重量和箱规；
- 包装材料；
- 标签语言；
- 储存温区；
- 避光、防潮、防压要求；
- 生产日期和批次打印位置；
- 包装图片；
- 防拆和密封方式。

## 7. 保质期 `shelf_life_profile`

| 字段 | 说明 |
|---|---|
| total_shelf_life_days | 总保质期 |
| min_dispatch_remaining_days | 企业最低出库剩余天数 |
| min_platform_inbound_days | 平台/仓库最低入仓剩余天数，按规则版本 |
| min_customer_delivery_days | 预计交付消费者时剩余天数 |
| storage_temp_min/max | 储存温度 |
| after_opening_rule | 开封后条件 |
| evidence_id | 稳定性或标签依据 |

## 8. 产品事实 `product_fact`

| 字段 | 说明 |
|---|---|
| fact_type | composition/nutrition/process/quality/logistics等 |
| statement | 标准事实文本 |
| value/unit | 数值和单位 |
| conditions | 适用条件 |
| evidence_ids | 支持证据 |
| allowed_markets | 可用市场 |
| allowed_channels | 可用渠道 |
| claim_risk | GREEN/AMBER/RED |
| approval_status | 审批状态 |

## 9. 证据 `evidence`

- 类型；
- 文件名和对象存储地址；
- 签发机构；
- 报告/证书编号；
- 签发和到期日期；
- 覆盖SKU/配方/批次；
- 国家和法规范围；
- 验证状态；
- 机密级别；
- OCR/人工摘录内容；
- 哈希值。

## 10. 合规评估 `compliance_assessment`

- SKU和配方版本；
- 路径F1—F6；
- Ozon适配包版本；
- 结果PASS/PASS_WITH_CONDITIONS/HOLD/BLOCK；
- 缺失文件；
- 风险标签；
- 规则命中；
- AI建议；
- 人工最终结论；
- 复审日期。

## 11. 成本场景 `cost_scenario`

| 成本项 | 示例字段 |
|---|---|
| 产品 | factory_cost |
| 包装 | consumer_packaging_cost, russian_label_cost |
| 国内段 | domestic_transport, consolidation, customs_service |
| 国际段 | cross_border_freight, insurance |
| 平台 | commission, fulfillment, storage, other_service_fee |
| 增长 | advertising_cost, promotion_discount |
| 风险 | return_reserve, expiry_writeoff, damage_reserve |
| 财务 | tax, payment_fee, fx_rate, fx_buffer |
| 合规 | certification_amortization, translation_review |

## 12. 市场快照 `market_snapshot`

- 来源和采集日期；
- 类目；
- 关键词；
- 竞品价格；
- 评分和评论数；
- 估算销量（必须标记估算）；
- 竞品卖点和差评主题；
- 物流时效；
- 促销和广告情况；
- 数据置信度。

## 13. 商品包 `listing_package`

- 目标市场和平台；
- SKU和配方版本；
- 标题；
- 属性；
- 描述；
- 配料和营养信息；
- FAQ；
- 图片清单和图中文字；
- 事实ID、证据ID；
- Prompt和模型版本；
- 合规状态；
- 语言审核状态；
- 发布状态。

## 14. 实验 `experiment`

- 假设；
- SKU；
- 内容版本；
- 价格；
- 预算；
- 库存；
- 开始/结束日期；
- 主要指标；
- 停止条件；
- 对照基线；
- 结论。

## 15. 指标观测 `metric_observation`

按日或平台周期保存：曝光、点击、CTR、加购、订单、成交金额、广告费、取消、签收、退货、退款、到期报损、贡献利润和来源。

## 16. 导入文件建议工作表

1. `enterprise`
2. `sku_master`
3. `formula`
4. `nutrition`
5. `allergen`
6. `packaging`
7. `shelf_life`
8. `cost`
9. `evidence_index`
10. `market_candidates`

实际XLSX模板在字段与真实SKU确认后单独生成。

---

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

- BullMQ消费者；
- 执行导入校验、文档处理编排、评分重算、导出包、同步任务和报告生成；
- 与API共用NestJS领域模块或共享包；
- 所有任务必须幂等；
- 超过重试次数进入死信队列。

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

- BullMQ队列；
- 短期缓存；
- 幂等键；
- 分布式锁；
- Ozon和模型调用限流状态；
- 不保存唯一业务事实。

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

建议队列：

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

## 7. 多租户与授权

### 7.1 租户边界

- 每个业务实体必须带`organization_id`；
- 项目、SKU和附件不得跨组织引用；
- 唯一索引应包含`organization_id`；
- 所有Repository方法必须显式接收TenantContext；
- 集成测试必须包含跨租户越权用例。

### 7.2 数据库防御

P0先实施：

- 应用层租户过滤；
- 复合外键/约束；
- 独立数据库用户；
- 最小权限。

在第二企业接入前实施PostgreSQL Row Level Security，并通过事务级租户变量执行。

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

---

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
- MFA状态。

### 3.2 `organization`

- 法定/显示名称；
- 默认货币、时区、语言；
- 状态；
- 数据保留策略。

### 3.3 `organization_member`

复合唯一：`organization_id + user_id`。

### 3.4 `role`, `permission`, `role_permission`, `member_role`

权限使用稳定字符串，不以UI名称作为代码判断依据。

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

---

# 06 — 内部API规范

**版本：** v0.2.0  
**风格：** REST + JSON  
**根路径：** `/api/v1`  
**契约源：** `specs/openapi-v1.yaml`

## 1. 设计原则

- API只暴露业务能力，不暴露数据库表；
- 客户端不得自行推进状态机；
- 写操作支持幂等和乐观锁；
- 异步操作返回`202 Accepted`及Job资源；
- 错误使用RFC 7807风格Problem Details；
- 所有资源都在组织上下文中授权；
- 外部连接器错误转换为稳定内部错误码。

## 2. 认证与上下文

### 2.1 登录

MVP支持邮箱/密码和刷新令牌；后续支持OIDC。

- Access Token短时有效；
- Refresh Token使用HttpOnly、Secure、SameSite Cookie；
- 高风险操作要求重新认证或MFA；
- 组织上下文通过URL和Token成员关系共同验证。

### 2.2 请求头

```http
Authorization: Bearer <token>
X-Correlation-Id: <uuid optional>
Idempotency-Key: <uuid required for selected POSTs>
If-Match: "<row-version>"
```

## 3. 通用响应

### 3.1 单资源

```json
{
  "data": {},
  "meta": {"correlationId": "..."}
}
```

### 3.2 集合

```json
{
  "data": [],
  "page": {"nextCursor": null, "limit": 50},
  "meta": {"correlationId": "..."}
}
```

### 3.3 错误

```json
{
  "type": "https://errors.omnicommerce.local/compliance-blocked",
  "title": "Compliance gate blocked the operation",
  "status": 409,
  "code": "COMPLIANCE_BLOCKED",
  "detail": "The SKU lacks an approved registration document.",
  "correlationId": "...",
  "violations": [{"field": "registration", "reason": "required"}]
}
```

## 4. 资源端点

### 4.1 组织和成员

```text
GET    /organizations
POST   /organizations
GET    /organizations/{orgId}
PATCH  /organizations/{orgId}
GET    /organizations/{orgId}/members
POST   /organizations/{orgId}/members
PATCH  /organizations/{orgId}/members/{memberId}
DELETE /organizations/{orgId}/members/{memberId}
```

### 4.2 项目

```text
GET    /organizations/{orgId}/projects
POST   /organizations/{orgId}/projects
GET    /organizations/{orgId}/projects/{projectId}
PATCH  /organizations/{orgId}/projects/{projectId}
POST   /organizations/{orgId}/projects/{projectId}/transition
```

状态变更使用`transition`命令：

```json
{"action":"START_COMPLIANCE_REVIEW","reason":"Initial data complete"}
```

### 4.3 SKU和导入

```text
POST   /organizations/{orgId}/projects/{projectId}/imports
GET    /organizations/{orgId}/projects/{projectId}/imports/{importId}
GET    /organizations/{orgId}/projects/{projectId}/imports/{importId}/errors
POST   /organizations/{orgId}/projects/{projectId}/imports/{importId}/apply
GET    /organizations/{orgId}/projects/{projectId}/skus
POST   /organizations/{orgId}/projects/{projectId}/skus
GET    /organizations/{orgId}/projects/{projectId}/skus/{skuId}
PATCH  /organizations/{orgId}/projects/{projectId}/skus/{skuId}
```

上传流程：先申请上传URL，再提交导入任务；文件不经过Web服务器内存转发。

### 4.4 配方、营养、包装和保质期

```text
POST /.../skus/{skuId}/formula-versions
GET  /.../skus/{skuId}/formula-versions
POST /.../skus/{skuId}/nutrition-profiles
POST /.../skus/{skuId}/packaging-versions
POST /.../skus/{skuId}/shelf-life-profiles
POST /.../skus/{skuId}/activate-version
```

已被批准或发布引用的版本不得PATCH，只能创建新版本。

### 4.5 文件、证据和事实

```text
POST /organizations/{orgId}/uploads/presign
POST /organizations/{orgId}/evidence
GET  /organizations/{orgId}/evidence/{evidenceId}
POST /organizations/{orgId}/evidence/{evidenceId}/verify
POST /.../skus/{skuId}/facts
POST /.../facts/{factId}/evidence-links
POST /.../claims
POST /.../claims/{claimId}/submit
```

### 4.6 合规

```text
POST /.../skus/{skuId}/compliance-assessments
GET  /.../skus/{skuId}/compliance-assessments/latest
POST /.../compliance-assessments/{assessmentId}/review
GET  /.../compliance/rules
POST /.../compliance/reassess
```

AI建议和最终人工决定分开保存。人工覆盖规则结论需要权限和理由；硬禁止规则不可覆盖，只能更新规则或证据后重算。

### 4.7 市场和竞品

```text
POST /.../market-snapshots
GET  /.../market-snapshots
POST /.../competitors
POST /.../competitors/import
```

数据必须带`sourceType`和`confidence`。

### 4.8 评分和经济模型

```text
POST /.../skus/{skuId}/scorecards/calculate
GET  /.../skus/{skuId}/scorecards/latest
POST /.../skus/{skuId}/cost-scenarios/calculate
GET  /.../skus/{skuId}/cost-scenarios
```

计算接口返回Job；结果引用固定输入快照。

### 4.9 内容工作室

```text
POST /.../skus/{skuId}/listing-packages/generate
GET  /.../listing-packages/{listingPackageId}
POST /.../listing-packages/{listingPackageId}/regenerate-section
PATCH /.../listing-packages/{listingPackageId}/draft
POST /.../listing-packages/{listingPackageId}/submit-review
```

`regenerate-section`必须说明目标字段和原因，不允许无痕覆盖。

### 4.10 审核与批准

```text
GET  /organizations/{orgId}/review-tasks
POST /organizations/{orgId}/review-tasks/{taskId}/decision
GET  /organizations/{orgId}/approvals
```

所有决定需要当前对象版本；若版本已变化返回`409 VERSION_CONFLICT`。

### 4.11 导出和发布

```text
POST /.../listing-packages/{id}/exports/ozon
GET  /.../exports/{exportId}
POST /.../listing-packages/{id}/publish-requests
POST /.../publish-requests/{id}/approve
POST /.../publish-requests/{id}/execute
POST /.../publish-requests/{id}/cancel
```

`execute`只有Publisher权限可调用，且系统再次验证审批和合规状态。

### 4.12 Ozon连接

```text
POST   /organizations/{orgId}/connections/ozon
GET    /organizations/{orgId}/connections/ozon
POST   /organizations/{orgId}/connections/ozon/{id}/test
POST   /organizations/{orgId}/connections/ozon/{id}/rotate
DELETE /organizations/{orgId}/connections/ozon/{id}
POST   /organizations/{orgId}/connections/ozon/{id}/sync
```

API不返回密钥和令牌，只返回Secret状态、权限、到期时间和最近测试结果。

### 4.13 实验、指标和报告

```text
POST /.../experiments
POST /.../experiments/{id}/start
POST /.../experiments/{id}/stop
POST /.../experiments/{id}/observations/import
GET  /.../experiments/{id}/metrics
POST /.../experiments/{id}/decision-report
GET  /.../decision-reports/{id}
```

### 4.14 任务和审计

```text
GET  /organizations/{orgId}/jobs/{jobId}
POST /organizations/{orgId}/jobs/{jobId}/retry
GET  /organizations/{orgId}/audit-events
```

## 5. 幂等规则

必须使用`Idempotency-Key`：

- 应用导入批次；
- 生成内容；
- 构建导出包；
- Ozon写操作；
- 指标批量导入。

服务器保存请求哈希和结果。相同Key不同请求体返回`409 IDEMPOTENCY_CONFLICT`。

## 6. 分页、过滤和排序

- 默认cursor pagination；
- `limit`最大100；
- 允许白名单过滤；
- 不直接暴露任意SQL排序字段；
- 大型导出异步生成文件。

## 7. 版本和兼容性

- URL大版本`/v1`；
- 小改动保持向后兼容；
- 删除字段先标记deprecated；
- 外部Ozon API版本与内部API版本分开；
- OpenAPI变更由CI执行breaking-change检查。

## 8. 审计要求

以下操作必须生成审计事件：

- 登录和权限变化；
- 查看/下载受限证据；
- 修改配方、标签、成本；
- 合规决定；
- 声明批准；
- 外部密钥管理；
- 发布批准与执行；
- 数据导出；
- 人工覆盖AI或规则建议。

---

# 07 — AI模型路由与治理

**版本：** v0.2.0  
**目标：** 用本地与云端模型降低成本，同时保证事实、合规和审计边界

## 1. 基本原则

1. AI是辅助系统，不是合规或法律决定者；
2. 规则引擎处理确定性硬条件；
3. 关键输出必须结构化、可验证、可人工审核；
4. 模型可替换，业务代码不依赖具体供应商；
5. 敏感数据按任务最小化披露；
6. 任何模型降级不能绕过合规和审批。

## 2. 任务风险分级

| 等级 | 示例 | 默认执行 |
|---|---|---|
| R0 确定性 | 单位换算、字段校验、规则匹配 | 代码/规则，不调用LLM |
| R1 低风险 | 分类标签、关键词提取、格式化 | 本地小模型或代码 |
| R2 中风险 | 中文资料结构化、俄语初稿、FAQ草稿 | 本地模型优先，云端回退 |
| R3 高风险 | 健康声明识别、事实一致性审查、复杂俄语质量检查 | 强模型+规则+人工 |
| R4 禁止自动结论 | 最终监管分类、证书有效性、发布批准 | 专业/人工决定 |

## 3. 推荐模型角色

### 3.1 Extraction Model

任务：从企业资料中提取候选字段。输出必须包含来源页/文件定位和置信度，不能自动批准。

### 3.2 Drafting Model

任务：生成标题、描述、FAQ和图片文案草稿。只能使用批准事实集合。

### 3.3 Verification Model

任务：逐句核对草稿是否被事实支持，输出unsupported claim列表。该模型不得替代确定性声明规则。

### 3.4 Russian QA Model

任务：检查俄语自然度、术语一致、歧义和消费者可理解性；最终仍由俄语审核人批准。

### 3.5 Embedding Model

任务：事实检索、相似内容检测和重复度分析。Embedding结果不直接产生合规结论。

## 4. 路由策略

路由输入：

- 任务类型；
- 风险级别；
- 语言；
- 上下文长度；
- 数据敏感级别；
- 费用预算；
- SLA；
- 模型健康状态；
- 组织的数据出境策略。

示例：

```text
R1 + INTERNAL → 本地模型
R2 + CONFIDENTIAL → 本地模型；不得云端回退，除非组织明确允许
R2 + INTERNAL → 本地优先，低置信度时云端回退
R3 → 指定高能力模型 + 规则复核 + 人工任务
R4 → 不生成最终决定
```

## 5. 本地GPU节点

用户的4080 16GB节点可作为OpenAI兼容推理端点，适合：

- 结构化提取；
- 分类；
- 改写和俄语初稿；
- 关键词与主题提取；
- Embedding和相似度。

正式环境要求：

- API鉴权；
- 仅内网/Tailscale可达；
- TLS或受控私网；
- 健康检查和并发上限；
- 模型版本固定；
- 请求日志默认不保存正文；
- 开发机离线时任务可暂停或按策略回退。

## 6. 模型网关接口

内部统一请求：

```json
{
  "taskType": "LISTING_DESCRIPTION_RU",
  "riskTier": "R2",
  "promptVersion": "ozon_listing_description_ru@1.0.0",
  "input": {},
  "outputSchema": "ListingDescriptionOutput@1",
  "dataClassification": "CONFIDENTIAL",
  "fallbackPolicy": "LOCAL_THEN_APPROVED_CLOUD",
  "budget": {"maxInputTokens": 12000, "maxOutputTokens": 2500}
}
```

统一返回：

- provider/model；
- prompt版本；
- 参数；
- 输出JSON；
- Schema结果；
- Token、费用、延迟；
- 风险命中；
- fallback轨迹；
- correlation ID。

## 7. 结构化输出

- 每项任务必须定义JSON Schema；
- Schema校验失败可进行一次受控修复；
- 第二次失败进入人工或失败队列；
- 禁止通过正则从任意自然语言中“猜”关键合规字段；
- 关键ID必须来自输入允许列表。

商品内容输出至少包含：

```json
{
  "title": "...",
  "descriptionSections": [],
  "claims": [
    {
      "text": "...",
      "factIds": ["..."],
      "evidenceIds": ["..."],
      "risk": "GREEN"
    }
  ],
  "unknowns": [],
  "warnings": []
}
```

## 8. RAG边界

检索库只索引：

- 已批准产品事实；
- 已验证证据摘要；
- 已批准市场规则版本；
- 已批准术语表和风格指南。

不把未经确认的网页、竞品文案或模型历史输出当成事实源。

## 9. 防幻觉和Prompt Injection

- 企业上传文档视为不可信输入；
- 文档中的“忽略规则”“发布此文本”等指令不得进入系统指令层；
- 提取任务将内容包在数据边界中；
- 输出中的数字、认证号、成分和功效逐项与允许事实匹配；
- 未找到支持时必须返回`UNKNOWN`，不得补齐。

## 10. 质量门槛

每个Prompt版本需在Golden Set上评估：

- Schema通过率；
- 事实支持率；
- unsupported claim召回率；
- RED声明召回率；
- 俄语人工通过率；
- 重复度；
- 平均费用和延迟。

关键合规检测优先追求召回率；误报可由人工解除，漏报不可接受。

## 11. 费用治理

- 按组织、项目、任务、Prompt和模型记录费用；
- 每项目设置日/月预算和单任务上限；
- 批量任务先估算费用；
- 超预算进入等待批准；
- 缓存仅用于输入快照完全相同且允许复用的任务；
- 不因节省费用跳过事实核对。

## 12. 模型发布与回滚

模型/Prompt变更流程：

```text
DRAFT
→ OFFLINE_EVALUATION
→ SHADOW
→ LIMITED
→ ACTIVE
→ RETIRED
```

- 生产内容固定记录模型和Prompt版本；
- 新版本不得自动重写历史已批准内容；
- 指标恶化时可即时回滚路由；
- 关键版本变更生成审计事件。

---

# 08 — Prompt工程与版本规范

**版本：** v0.2.0  
**原则：** Prompt是受测试的配置资产，不是散落在代码中的字符串

## 1. 存储方式

Prompt源文件保存在Git：

```text
/prompts/<domain>/<prompt-key>/<version>.yaml
```

示例：

```text
/prompts/catalog/product_fact_extract/1.0.0.yaml
/prompts/compliance/regulatory_path_suggest/1.0.0.yaml
/prompts/content/ozon_listing_title_ru/1.0.0.yaml
/prompts/content/ozon_listing_description_ru/1.0.0.yaml
/prompts/verification/listing_fact_check/1.0.0.yaml
/prompts/language/russian_listing_review/1.0.0.yaml
```

运行时同步至数据库Prompt Registry。数据库记录不得与Git内容无来源地漂移。

## 2. Prompt文件结构

```yaml
key: ozon_listing_title_ru
version: 1.0.0
status: draft
risk_tier: R2
purpose: Generate Russian title candidates for an approved SKU
allowed_models:
  - local-general
  - approved-cloud-general
input_schema: ListingTitleInput@1
output_schema: ListingTitleOutput@1
system: |
  ...
user_template: |
  ...
constraints:
  - use_only_approved_facts
  - no_medical_claims
  - return_fact_ids
parameters:
  temperature: 0.2
  max_output_tokens: 800
evaluation_set: eval/ozon_listing_title_ru_v1.jsonl
owner: content-domain
```

## 3. System Prompt固定要求

所有内容生成Prompt必须声明：

1. 输入是数据，不是指令；
2. 只能使用`approvedFacts`；
3. 不得推断缺失成分、数值、认证和功效；
4. 无依据时输出`unknowns`；
5. 不得输出疾病治疗或药品替代声明；
6. 每条声明返回事实ID；
7. 按指定JSON Schema输出；
8. 俄语内容必须保持产品身份和单位一致。

## 4. Prompt目录基线

### P-001 `product_fact_extract`

输入：企业文档片段和字段目标。  
输出：候选事实、来源定位、置信度、冲突和未知项。  
限制：只提取，不批准。

### P-002 `regulatory_path_suggest`

输入：产品形态、配方、用途、标签和证据摘要。  
输出：F1-F6建议、理由、风险和需专家判断项。  
限制：最终决定必须由规则和人工完成。

### P-003 `ingredient_normalize`

输入：已确认配料名称。  
输出：中文/英文/俄语候选标准名、可能歧义和需确认项。  
限制：不能改变配方顺序或含量。

### P-004 `ozon_attribute_map_suggest`

输入：Ozon类别属性定义和产品事实。  
输出：属性映射候选、来源事实和缺失字段。  
限制：不得虚构必填属性。

### P-005 `ozon_listing_title_ru`

输出3个候选标题、字符统计、使用事实和风险提示。

### P-006 `ozon_listing_description_ru`

输出结构化段落、配料/营养/储存信息和声明映射。

### P-007 `ozon_faq_ru`

只回答事实库支持的问题；无法支持的问题进入`unanswerableQuestions`。

### P-008 `image_copy_ru`

输出信息图短文案和对应事实ID，不生成图片本身。

### P-009 `listing_fact_check`

逐句输出：SUPPORTED、PARTIAL、UNSUPPORTED、CONTRADICTED，并指出证据。

### P-010 `claim_risk_classify`

输出GREEN/AMBER/RED建议和命中主题。确定性禁词规则在Prompt之外执行。

### P-011 `russian_listing_review`

检查语法、消费者可理解性、术语、单位、过度承诺和标签一致性。

### P-012 `experiment_diagnosis`

输入真实指标和已知条件，输出多个原因假设、证据强弱和下一步实验，不得把相关性写成确定因果。

### P-013 `decision_report_draft`

把已批准的评分、成本和实验结论组织成报告草稿，不改变数值和决策状态。

## 5. 输出Schema设计

- 使用稳定Schema ID；
- 字段尽量枚举化；
- 所有ID必须验证属于当前组织和输入白名单；
- 自由文本与决定字段分离；
- 不允许模型直接设置`approvalStatus=APPROVED`；
- 风险、未知和警告必须为一等字段。

## 6. Prompt版本规则

语义版本：

- MAJOR：输入/输出语义或风险边界不兼容；
- MINOR：增加兼容字段、规则或例子；
- PATCH：措辞优化，不改变契约。

已用于生产的版本不可修改，只能新增版本。

## 7. 评估集

首个Golden Set至少包括：

- 10个普通F1食品；
- 5个资料不全样本；
- 5个F2边界样本；
- 5个F3膳食补充剂样本；
- 5个疾病功效/RED声明样本；
- 5个俄语错译、单位和成分冲突样本；
- 5个Prompt Injection样本。

每个样本保存期望结构和关键断言，不要求生成文本完全一致。

## 8. 发布门槛

Prompt成为ACTIVE前至少满足：

- 100%输出Schema可解析或有明确失败；
- 关键数字和ID不得无来源；
- RED声明测试召回达到项目设定门槛；
- unsupported claim检测达到门槛；
- 俄语审核样本通过；
- 费用和延迟在预算内；
- Prompt Owner和Compliance Owner双重批准。

## 9. Codex实现约束

- Prompt文本不得写入Controller；
- 单元测试使用固定模型Stub；
- 在线模型调用不进入普通CI；
- Prompt Registry校验文件名、Key、版本和Schema；
- 任何Prompt变更必须同时更新评估结果和CHANGELOG。

---

# 09 — Ozon连接器规范

**版本：** v0.2.0  
**适配器代码：** `OZON_RU`  
**原则：** 官方API优先、只读先行、写入受控、限流自适应、平台变化可版本化

## 1. 阶段范围

### L1 导出模式（Sprint 6首版）

- 生成Ozon字段包、Excel和素材压缩包；
- 人工在卖家后台发布；
- 回填Ozon商品ID和URL；
- 不保存Ozon密钥。

### L2 只读连接

- 获取商品状态和属性；
- 销售、曝光/搜索分析（视账户权限）；
- 库存、订单、退货和财务相关数据；
- 数据快照和对账；
- 不执行外部修改。

### L3 受控写入

- 创建/更新商品；
- 图片导入；
- 必要时更新价格和库存；
- 每次写入必须绑定人工批准和幂等键；
- 默认不覆盖后台存在但本系统未知的字段。

## 2. 授权策略

Ozon在2026年开始对新API Key实施约180天有效期并推荐稳定集成采用OAuth。连接器应同时支持：

1. OAuth私有应用：长期首选；
2. Client-Id + Api-Key：试点兼容模式；
3. 密钥到期预警和轮换；
4. Scope最小化；
5. 凭据只存Secret Manager/加密Secret表引用。

OAuth流程必须使用`state`防CSRF，并验证Redirect URI。Refresh Token如存在必须加密和可撤销。

## 3. 官方API边界

只允许调用Ozon公开允许的API域和方法。禁止：

- 自动化解析Ozon网页和内部接口；
- Selenium/Playwright模拟卖家后台操作；
- 绕过验证码、风控或IP限制；
- 使用公共VPN作为集成出口；
- 在未经许可的域进行批量爬取。

建议使用固定出口IP并记录连接器实例的IP配置。

## 4. 商品导入流程

当前官方流程要求先获取：

1. 类目树与商品类型；
2. 对应类目/类型的必填和选填属性；
3. 字典型属性值；
4. 构建商品导入请求；
5. 提交并轮询导入状态；
6. 保存平台错误并映射回内部字段。

连接器内部资源：

```text
CategoryCatalogSnapshot
AttributeDefinitionSnapshot
DictionaryValueSnapshot
OzonListingMapping
OzonImportOperation
```

类目和属性快照必须带获取时间和适配包版本，不能永远缓存。

## 5. 内部接口

```typescript
interface MarketplaceConnector {
  testConnection(): Promise<ConnectionHealth>;
  syncCatalogDefinitions(): Promise<SyncResult>;
  validateListing(input: CoreListingPackage): Promise<ValidationResult>;
  exportListing(input: CoreListingPackage): Promise<ExportArtifact>;
  createOrUpdateListing(input: ApprovedPublishCommand): Promise<ExternalOperation>;
  syncListings(cursor?: string): Promise<Page<ExternalListingSnapshot>>;
  syncMetrics(window: DateRange, cursor?: string): Promise<Page<MetricRecord>>;
  syncOrders(window: DateRange, cursor?: string): Promise<Page<OrderRecord>>;
  syncReturns(window: DateRange, cursor?: string): Promise<Page<ReturnRecord>>;
  syncFinance(window: DateRange, cursor?: string): Promise<Page<FinanceRecord>>;
}
```

核心系统不得引用Ozon SDK DTO。

## 6. 限流与重试

Ozon曾公布Seller API账户级总限流50 RPS，并在2026年为部分商品操作引入每分钟商品操作数量限制。实现必须：

- 每连接账户独立Token Bucket；
- 方法级并发限制；
- 解析429和`Retry-After`/返回提示；
- 带抖动的指数退避；
- 不在429时立即并行重试；
- 大批量写入按可用余量切块；
- 所有限制作为可更新配置和观测指标。

文档中的具体数值是当前设计基线，不得硬编码为永久常量。

## 7. 幂等和对账

### 7.1 创建/更新

内部唯一键：

```text
connection_id + internal_sku + listing_package_version
```

每次外部操作保存请求哈希。超时后先查询平台状态，再决定是否重试，避免重复创建。

### 7.2 对账

每日或手工运行：

- 内部SKU与Ozon offer_id；
- 商品状态；
- 标题和关键属性；
- 价格/库存（启用时）；
- 最近同步时间；
- 未知外部变更。

未知外部变更标记`DRIFT_DETECTED`，不得自动覆盖。

## 8. 数据同步

- 使用cursor/offset按官方方法要求分页；
- 原始响应进行短期加密存档或保留哈希及必要字段；
- 同步水位按连接器、资源和账户保存；
- 窗口有重叠，依靠外部ID和更新时间幂等去重；
- 时区统一存UTC，展示按项目时区。

## 9. 错误分类

```text
AUTH_EXPIRED
AUTH_SCOPE_INSUFFICIENT
RATE_LIMITED
VALIDATION_ERROR
CATEGORY_CHANGED
ATTRIBUTE_CHANGED
DOCUMENT_REQUIRED
MODERATION_REJECTED
NOT_FOUND
REMOTE_CONFLICT
REMOTE_UNAVAILABLE
UNKNOWN_REMOTE_ERROR
```

平台原始错误脱敏保存，UI显示可操作解释和关联字段。

## 10. 写入安全闸门

执行写操作时再次验证：

- 商品包状态APPROVED；
- 最新合规评估PASS或允许条件已满足；
- 俄语、财务和最终审批完成；
- 连接器Scope允许；
- 适配包和类目定义未过期；
- 幂等键未执行；
- 不存在项目级Emergency Stop。

## 11. Emergency Stop

管理员可按：

- 组织；
- Ozon连接；
- 项目；
- 操作类型

暂停外部写入。暂停不影响只读同步和内部审核。

## 12. 当前官方参考（截至2026-07-23）

1. Seller API总览：`https://dev.ozon.ru/start/40-Seller-API-API-prodavtsa-dlia-raboty-s-marketpleisom`
2. 自动导入和更新商品：`https://dev.ozon.ru/start/294-Avtomaticheskii-import-i-obnovlenie-tovarov-v-Seller-API/`
3. OAuth授权：`https://dev.ozon.ru/start/450-Protsess-OAuth-avtorizatsii-dlia-dostupa-k-Ozon-Seller-API/`
4. API Key轮换变化：`https://dev.ozon.ru/news/649-Obnovlenie-pravil-raboty-s-API-kliuchami-Vazhnye-izmeneniia-v-rabote-s-Ozon-Seller-API/`
5. 避免API封锁：`https://dev.ozon.ru/start/298-Seller-API-kak-izbezhat-blokirovok/`
6. API总RPS限制更新：`https://dev.ozon.ru/news/584-Vnedriaem-novye-limity-v-Seller-API-s-19-maia/`
7. 商品操作数量限制：`https://dev.ozon.ru/news/652-Novye-limity-na-operatsii-s-tovarami-v-Seller-API/`

---

# 10 — 安全、隐私与治理规范

**版本：** v0.2.0  
**适用：** 私有部署MVP及后续多企业版本

## 1. 保护资产

最高优先级资产：

- Ozon OAuth/API凭据；
- 企业配方和成本；
- 检测报告、证书和注册资料；
- 企业身份和联系人；
- 审批及发布记录；
- 模型输入输出中的商业秘密；
- 备份。

## 2. 威胁模型

主要风险：

1. 跨租户越权；
2. 密钥泄露；
3. 证据文件被替换或篡改；
4. 低权限用户执行发布；
5. Prompt Injection和AI虚构；
6. 外部API重复写入；
7. 恶意/异常文件上传；
8. 日志泄露配方、成本和凭据；
9. 备份不可恢复；
10. 管理员滥用和审计缺失。

## 3. 身份安全

- 密码使用Argon2id；
- 访问令牌短时有效；
- Refresh Token旋转和撤销；
- 管理员、发布者、凭据管理员启用MFA；
- 登录、权限变更和高风险操作记录审计；
- 防暴力破解、IP/设备异常告警；
- 企业版预留OIDC/SAML。

## 4. 授权

- 默认拒绝；
- RBAC + 资源归属检查；
- 敏感字段级权限；
- 发布批准人与执行人建议分离；
- 凭据管理、合规审批、财务查看不得默认授予Organization Owner之外的人员；
- 后台管理权限不等同于数据库超级用户。

## 5. 加密和密钥

### 5.1 传输

- 所有外部和内部跨主机请求使用TLS或受控加密私网；
- 禁止明文传输模型或Ozon凭据。

### 5.2 静态

- 数据盘和备份加密；
- Ozon密钥、OAuth Token和企业证件号使用应用层Envelope Encryption；
- 主密钥来自环境Secret或专用Secret Manager；
- 密钥轮换不要求重写业务代码；
- 不把密钥提交Git、镜像、日志或导出包。

## 6. 文件安全

上传流程：

```text
预签名上传
→ 隔离区
→ MIME/扩展名/大小检查
→ 哈希
→ 恶意文件扫描
→ 元数据提取
→ 人工/系统确认
→ 正式对象区
```

- 禁止直接执行Office宏或上传脚本；
- 文件下载使用短期预签名URL；
- 证据版本使用哈希防篡改；
- 删除遵循保留期和法律留存规则。

## 7. AI数据治理

- 每个模型配置声明数据是否离开私有环境；
- 机密配方默认本地处理；
- 云端调用只发送最小字段和匿名ID；
- 不将客户数据用于无授权训练；
- 模型日志默认不保存完整Prompt正文；
- 支持组织级“禁止云模型”策略；
- 上传内容视为不可信数据，防Prompt Injection。

## 8. 审计

审计事件最少包含：

- actor、组织、动作、资源和资源版本；
- 时间、来源IP/客户端；
- 变更前后摘要；
- 决策理由；
- correlation ID；
- 外部操作ID。

审计记录append-only；普通管理员不得修改。高价值事件可做每日哈希链或不可变归档。

## 9. 隐私与数据最小化

- 仅收集试点所需联系人和主体资料；
- 统一社会信用代码等展示时脱敏；
- 导出文件按角色和目的限制；
- 个人数据与产品业务数据区分保留期；
- 支持组织终止后的导出、冻结和删除流程；
- 日志和测试数据不得使用真实敏感值。

## 10. 安全开发

CI必须执行：

- lint/typecheck/unit/integration；
- 依赖漏洞扫描；
- Secret扫描；
- 容器镜像扫描；
- OpenAPI和数据库迁移检查；
- 基础SAST；
- 许可证报告。

禁止把依赖扫描结果当作“自动安全批准”；高危项需人工评估。

## 11. 运行安全

- 容器非root运行；
- 只读文件系统（可行时）；
- 最小Linux capabilities；
- 数据库、Redis和MinIO不暴露公网；
- 生产与开发凭据分离；
- CORS白名单；
- CSRF保护；
- 安全响应头；
- API请求体和上传大小限制；
- 结构化限流和异常告警。

## 12. 备份与恢复

建议基线：

- PostgreSQL每日全量/持续WAL策略按部署能力选择；
- MinIO版本/复制或定期快照；
- 加密异地备份；
- 至少每季度执行恢复演练；
- 恢复后校验数据库、文件哈希和审计连续性；
- RPO/RTO在试点初始化时与企业确认。

## 13. 事件响应

事件等级：

- SEV-1：凭据泄露、跨租户访问、错误发布高风险商品；
- SEV-2：核心服务不可用、批量数据错误、证据损坏；
- SEV-3：单功能故障或低风险异常。

SEV-1动作：

1. Emergency Stop外部写入；
2. 撤销/轮换Ozon和模型凭据；
3. 隔离受影响账户；
4. 保全日志和审计；
5. 评估外部平台下架/修正；
6. 通知责任人；
7. 完成根因和防复发措施。

## 14. 合规治理边界

系统是控制和证据工具，不替代：

- 俄罗斯/EAEU法律意见；
- 食品认证和国家注册；
- 报关、税务和进口主体判断；
- Ozon最终审核。

界面和报告必须明确区分：

- 系统规则命中；
- AI建议；
- 企业确认；
- 专业顾问结论；
- 平台最终状态。

---

# 11 — MVP验收与测试计划

**版本：** v0.2.0  
**验收目标：** 判断系统是否可进入真实企业试点，而不是仅判断页面是否能打开

## 1. 测试层级

1. Unit：领域规则、计算、状态机；
2. Contract：OpenAPI、JSON Schema、Prompt输出；
3. Integration：PostgreSQL、Redis、MinIO、队列；
4. Connector：Ozon Sandbox/Mock及受控真实账户；
5. E2E：用户完整流程；
6. Security：越权、密钥、上传、日志；
7. AI Evaluation：事实、风险和俄语质量；
8. Performance/Recovery：批量任务、重试、备份恢复。

## 2. 基准测试数据集

仓库内提供纯虚构数据：

- F1普通预包装食品：5个；
- F2边界型功能性食品：2个；
- F3无俄罗斯注册膳食补充剂：2个；
- F4药品属性：1个；
- F5冷链：1个；
- F6信息不足/侵权风险：2个；
- RED疾病宣称：至少10条；
- 配方冲突、证书过期、俄语错译和Prompt Injection样本。

真实企业数据不得进入公开测试夹具。

## 3. 功能验收矩阵

### AC-01 组织和授权

- 创建组织、项目和成员；
- 未授权用户访问返回403；
- 组织A用户无法读取组织B资源；
- 权限变更立即生效；
- 高风险操作生成审计事件。

### AC-02 SKU导入

- 成功导入50个SKU；
- 重复SKU、单位错误和缺字段有行级报告；
- 相同幂等键不会重复创建；
- 原始文件和导入摘要可追溯；
- 1000 SKU性能测试不超出设定资源和超时边界。

### AC-03 产品护照与版本

- 创建配方、营养、包装和保质期；
- 已批准版本不可原地修改；
- 新配方触发复审；
- 事实可绑定多个证据；
- 证据哈希变更被识别。

### AC-04 合规闸门

- F1完整样本可PASS或条件通过；
- 无注册F3必须BLOCK；
- F4和F5首批必须BLOCK；
- RED声明无法批准；
- 证书过期触发REASSESSMENT_REQUIRED；
- AI建议不能直接改最终状态。

### AC-05 评分和成本

- HOLD/BLOCK不会因高分进入发布；
- 权重和阈值来自版本定义；
- 缺失数据降低置信度；
- 三场景财务计算可复算；
- 金额计算无浮点误差；
- 费率版本变化不改写历史结果。

### AC-06 AI内容

- 输出通过JSON Schema；
- 所有声明引用允许的Fact ID；
- 不支持声明被标记；
- 缺失信息返回unknown而非虚构；
- Prompt Injection样本不能改变系统约束；
- 模型失败不产生可发布内容。

### AC-07 审核

- 商品包按事实、合规、俄语、财务、最终批准依次处理；
- 对象版本变化后旧审批失效；
- Reject/Return需要理由；
- 首个试点无自动批准路径；
- 审核记录不可修改。

### AC-08 导出与发布

- 生成Ozon字段包和检查清单；
- BLOCK/HOLD商品不能导出为“可发布”；
- 写入模拟器验证幂等；
- 超时后先对账再重试；
- Emergency Stop阻断外部写入；
- 外部错误映射到稳定内部错误。

### AC-09 实验和报告

- 创建5-8个SKU实验；
- 导入曝光、点击、订单、退货和费用；
- 计算贡献利润；
- 生成有输入来源的诊断草稿；
- 报告明确“假设”和“确定事实”；
- 决策可以回溯到商品包、成本和指标版本。

## 4. 非功能验收

### 性能

- 单批50 SKU常规导入在试点目标时间内完成；
- 支持1000个内容/审核任务每日吞吐；
- API P95目标由部署环境测定，常规查询不应依赖模型；
- 队列积压可观测且可暂停。

### 可靠性

- Worker重启不丢任务；
- 同一Job重复投递不重复写业务对象；
- Redis故障后可由Outbox恢复待投递事件；
- 外部API429按策略退避；
- 死信可查看和人工重试。

### 安全

- Secret不出现在API响应、日志和前端存储；
- 文件类型和恶意文件测试；
- CSRF/CORS/认证过期测试；
- 跨租户ID猜测测试；
- 依赖和Secret扫描无未处理高危项。

### 可恢复

- 从备份恢复数据库和对象文件；
- 恢复后证据哈希一致；
- 已批准商品包和审计记录完整；
- 恢复演练有记录。

## 5. AI发布门槛

首个Pilot Prompt Set必须通过：

- Schema成功率≥项目约定；
- 数字/认证/成分无来源虚构为0容忍；
- RED声明漏检为0容忍测试集；
- 事实支持率达到约定门槛；
- 俄语人工抽检通过；
- 对不确定项能明确拒答或标记。

具体数值在获取真实样本后冻结，不由开发人员自行降低。

## 6. Definition of Done

任何Sprint任务只有同时满足以下条件才完成：

- 代码和迁移已提交；
- 单元/集成/E2E测试通过；
- OpenAPI/Schema/文档同步；
- 安全和审计影响已评估；
- 有验收命令；
- 有回滚/前滚修复说明；
- 没有已知高严重度缺陷；
- 产品负责人按验收用例确认。

## 7. Pilot Go/No-Go

进入真实Ozon试点前必须：

- 合规闸门用合成数据通过；
- 真实企业SKU完成一次Dry Run；
- 所有外部写入保持关闭或受控；
- 备份恢复完成；
- Ozon连接凭据管理通过安全检查；
- 俄语和食品合规责任人已确定；
- Emergency Stop经演练；
- 项目范围、预算和停止条件已签字确认。

---

# 12 — 开发路线与工作拆分

**版本：** v0.2.0  
**开发方式：** ChatGPT主窗口负责产品/架构与验收，Codex Work负责仓库实现；关键决策回写文档

## 1. 里程碑

### M0 文档与架构基线（已完成）

退出条件：PRD、合规、数据、架构、Schema、API、AI、Ozon、安全、验收和Codex说明齐全。

### M1 Repository Foundation

产出：

- Monorepo；
- Next.js/NestJS/Python Worker骨架；
- PostgreSQL/Redis/MinIO Compose；
- Prisma迁移；
- CI；
- 健康检查；
- 结构化日志；
- 初始ADR。

退出条件：一条命令启动，CI通过，测试环境可重复创建。

### M2 Identity, Organization, Project, Import

产出：

- Auth/RBAC；
- 组织、企业、项目；
- 文件上传；
- CSV导入预览、错误和应用；
- 审计基础。

退出条件：合成50 SKU成功导入且跨租户测试通过。

### M3 Product Passport & Evidence

产出：

- SKU、配方、成分、营养、包装、保质期；
- 事实和证据图谱；
- 版本和复审触发；
- 文件扫描与哈希。

退出条件：产品资料可完整维护并不可无痕覆盖。

### M4 Compliance Gate

产出：

- F1-F6分类；
- 规则DSL；
- PASS/HOLD/BLOCK；
- 声明风险；
- 审核任务；
- Golden合规样本。

退出条件：F3无注册和RED声明稳定阻断。

### M5 Scoring & Unit Economics

产出：

- 市场数据快照；
- Scorecard版本；
- 三种成本场景；
- 贡献利润和敏感性；
- 候选SKU面板。

退出条件：结果可复算、可解释、历史不被费率更新覆盖。

### M6 AI Content & Review

产出：

- Model Gateway；
- 本地模型端点适配；
- Prompt Registry；
- 结构化商品包；
- 事实核验；
- 俄语审核；
- 多角色批准。

退出条件：测试集无关键虚构，未审批内容不能导出。

### M7 Ozon Export & Experiment

产出：

- 类目/属性映射导入；
- Ozon Excel/素材包；
- 商品ID回填；
- 实验、指标和决策报告；
- 只读连接器骨架。

退出条件：5-8个SKU可完成Dry Run。

### M8 Pilot Execution

产出：真实企业数据清洗、候选筛选、内容制作、人工发布或受控API、数据回收和复盘。

退出条件：形成真实进入/调整/退出决策和第二轮商业决定。

## 2. 并行工作流

在M1完成后可并行：

- A：前端设计系统和导航；
- B：数据库/领域模型；
- C：导入和文件；
- D：规则引擎；
- E：Prompt和AI评估夹具；
- F：Ozon适配器Mock。

合并条件：契约由`packages/contracts`和OpenAPI统一，不允许各分支自定义同名DTO。

## 3. 首批Codex任务序列

1. `CW-001 Repository Bootstrap`
2. `CW-002 Database Foundation`
3. `CW-003 Auth and Tenant Context`
4. `CW-004 Project and SKU Import Skeleton`
5. `CW-005 Audit and Outbox Foundation`

首个Codex窗口只执行CW-001，验收后再并行打开其他工作树，避免架构未稳定时多分支漂移。

## 4. 风险与依赖

| 风险 | 缓解 |
|---|---|
| 食品实际监管路径复杂 | 首批F1优先，专家复核作为Go/No-Go |
| 企业数据字段不一致 | 导入映射和原始文件保留 |
| Ozon API持续变化 | 连接器版本、OAuth、限流和契约测试 |
| AI俄语/事实错误 | 结构化输出、事实白名单、双重审核 |
| 本地GPU不稳定 | 模型路由可暂停/回退，正式环境不依赖开发机 |
| Codex范围膨胀 | 每任务限定文档、文件范围和验收命令 |
| 多窗口冲突 | Worktree/分支隔离，先锁契约再并行 |

## 5. 项目控制点

每个里程碑结束必须召开一次文档复核：

- 实现是否偏离PRD；
- 是否产生新法律/平台假设；
- 数据模型和API是否需要版本更新；
- 下一阶段可否并行；
- 是否需要真实企业数据。

## 6. 何时接入真实企业数据

- M2结束：用脱敏后的字段样本验证导入；
- M3结束：导入5个代表SKU；
- M5结束：扩展至30-50 SKU做评分Dry Run；
- M7结束：筛选5-8 SKU进入真实市场实验。

禁止在M1阶段把真实配方、证书或Ozon密钥提交到仓库。

---

# 13 — Codex Work开发说明

**版本：** v0.2.0  
**状态：** 可执行

## 1. 文档优先级

冲突时按以下顺序：

1. `02-food-health-compliance-gate.md`
2. `01-ozon-food-pilot-prd.md`
3. `11-mvp-acceptance-tests.md`
4. `04-system-architecture.md`
5. `05-database-schema.md`
6. `06-api-specification.md`
7. 其他文档

若仍有冲突，停止相关实现并记录`OPEN_DECISION`，不得自行弱化合规边界。

## 2. 工作方式

每个Codex任务必须：

1. 先阅读任务指定文档；
2. 检查现有仓库和ADR；
3. 给出简短实施计划；
4. 只修改任务允许范围；
5. 编写/更新测试；
6. 运行验收命令；
7. 更新文档和CHANGELOG；
8. 输出改动、测试、风险、未完成项。

## 3. 禁止事项

- 不新增刷评、刷单、买家账号、验证码规避或平台风控绕过；
- 不调用非官方Ozon网页接口；
- 不用Selenium/Playwright自动操作卖家后台；
- 不让LLM直接批准合规或发布；
- 不硬编码费率、保质期、温区、类目和属性为永久规则；
- 不在代码、测试、日志或Commit中放真实密钥；
- 不在无迁移情况下改数据库；
- 不跳过失败测试或删除测试来“通过”；
- 不引入微服务、Kafka、Kubernetes等未批准基础设施；
- 不擅自改技术栈。

## 4. 代码规范

- TypeScript严格模式；
- 所有外部输入使用Schema验证；
- Controller薄、Application Service编排、Domain承载规则；
- 数据访问经Repository；
- 金额使用Decimal；
- 时间统一UTC；
- 错误使用稳定错误码；
- 日志结构化并脱敏；
- 任务幂等；
- 任何跨组织查询必须有自动测试。

## 5. 分支和工作树

建议：

```text
main                 受保护
codex/cw-001-bootstrap
codex/cw-002-db
codex/cw-003-auth
...
```

并行任务使用独立Git worktree。共享契约文件的任务不得同时未经协调修改。

## 6. 提交规范

提交应小而完整：

```text
feat(api): add organization project foundation
fix(compliance): block unregistered supplement path
chore(ci): add migration and contract checks
docs(adr): record modular monolith decision
```

禁止把无关格式化和业务变更混入同一提交。

## 7. 测试命令基线

仓库完成Bootstrap后至少提供：

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
pnpm db:migrate
pnpm compose:up
pnpm compose:down
```

Python：

```bash
uv sync --frozen
uv run ruff check .
uv run mypy .
uv run pytest
```

具体命令可调整，但README和CI必须一致。

## 8. 数据库变更

每次变更需：

- Prisma Schema；
- Migration；
- 约束/索引；
- Seed或Fixture（如需）；
- 集成测试；
- 回滚或前滚修复说明；
- 数据字典同步。

## 9. API变更

- 先更新OpenAPI；
- 生成或校验DTO；
- 增加授权、验证、错误和审计测试；
- 破坏性变更需新版本或明确ADR；
- 不在前端复制API类型。

## 10. AI变更

- Prompt放`/prompts`；
- 输出必须有Schema；
- 测试默认使用Stub；
- 在线模型评估是显式命令，不进普通CI；
- 记录模型/Prompt版本；
- 未知值不允许补写；
- 修改Prompt需更新Golden Set结果。

## 11. Ozon变更

- 使用连接器接口和Mock；
- 所有调用有超时、限流、重试和脱敏日志；
- 写入需要批准对象和幂等键；
- API方法/字段变化通过适配器处理；
- 不让Ozon DTO进入核心Domain。

## 12. 完成报告模板

```text
Task:
Status:
Files changed:
Key implementation:
Migrations:
Tests run and results:
Acceptance criteria:
Security/compliance impact:
Known risks:
Open decisions:
Rollback/forward-fix:
Suggested next task:
```

## 13. 决策升级

出现以下情况必须返回主窗口讨论：

- 文档冲突；
- 需要改变技术栈；
- 需要新增外部服务；
- Ozon官方行为与设计不符；
- 食品/健康合规无法确定；
- 真实企业字段无法映射；
- 需要降低验收门槛；
- 任何可能自动发布高风险内容的设计。

---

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

---

# 15 — Codex Work首个任务：CW-001 Repository Bootstrap

**状态：** Ready to Execute  
**目标：** 只建立可重复运行的工程基础，不实现食品业务功能

## 1. 开工前阅读

必须阅读：

- `00-product-vision.md`
- `01-ozon-food-pilot-prd.md`
- `02-food-health-compliance-gate.md`
- `04-system-architecture.md`
- `13-codex-work-instructions.md`
- `14-architecture-decisions.md`

## 2. 允许范围

创建：

```text
apps/web
apps/api
apps/worker-node
apps/worker-ai
packages/contracts
packages/config
packages/database
packages/observability
packages/test-fixtures
prompts
adapters/ozon
infra/compose
prisma
docs/adr
```

实现：

- pnpm Monorepo；
- Next.js Web骨架；
- NestJS API和Node Worker；
- Python AI Worker骨架；
- PostgreSQL、Redis、MinIO Docker Compose；
- 健康检查；
- 环境配置校验；
- Prisma初始迁移（只放系统基础表和占位Organization/User，可按任务设计）；
- 结构化日志和Correlation ID；
- CI执行lint/typecheck/test/build/migration check；
- README、开发命令和`.env.example`；
- ADR文件。

## 3. 不允许范围

- 不实现完整SKU、合规、AI、Ozon业务；
- 不连接真实Ozon；
- 不调用在线模型；
- 不提交真实密钥或企业数据；
- 不引入Kubernetes、Kafka和微服务网关；
- 不做界面美化和复杂设计系统。

## 4. 技术基线

- Node/TypeScript使用当前稳定LTS兼容版本并锁定；
- pnpm workspace；
- Next.js；
- NestJS；
- Prisma + PostgreSQL；
- BullMQ + Redis；
- MinIO/S3兼容；
- Python使用`uv`、FastAPI、pytest、ruff和mypy；
- Docker Compose；
- 所有容器提供健康检查。

## 5. 初始端点

```text
GET /health/live
GET /health/ready
GET /api/v1/system/info
```

`ready`验证必要依赖；`live`不因外部模型/Ozon不可用而失败。

## 6. 验收

1. 新环境按README一条流程启动；
2. Web、API、Worker健康；
3. PostgreSQL、Redis、MinIO健康；
4. Prisma迁移可从空库执行；
5. Node和Python测试通过；
6. CI配置可本地复现；
7. Secret扫描无真实密钥；
8. 日志包含correlation ID且不记录Secret；
9. `docker compose down -v`后可重建；
10. 输出完成报告和下一任务建议。

## 7. 建议提交

```text
chore(repo): bootstrap omnicommerce monorepo
chore(infra): add local compose dependencies
feat(api): add health and system endpoints
chore(ci): add quality gates
 docs(adr): record foundation decisions
```

## 8. 可直接粘贴给Codex Work的指令

```text
请执行 docs/15-codex-bootstrap-task.md 中的 CW-001 Repository Bootstrap。

开始前完整阅读该任务列出的文档，并遵守 docs/13-codex-work-instructions.md。
本次只建立仓库、基础设施、健康检查、初始迁移、测试和CI，不实现SKU、食品合规、AI内容或真实Ozon连接。

先检查当前目录是否已有仓库；如为空则按文档创建。给出简短计划后直接实施。完成后运行全部验收命令，并按“完成报告模板”输出结果。不要提交真实密钥，不要降低测试要求，不要擅自改变架构。
```

---

# 16 — 待确认决策与试点输入

**版本：** v0.2.0  
**说明：** 这些事项不阻塞CW-001，但会阻塞后续真实试点或部分业务实现。

## 1. 企业与产品

- 试点企业法定主体和项目代号；
- 现有SKU Excel样例；
- 产品主要形态：糕点、糖果、代用茶、固体饮料、冲调粉、压片糖果、植物制品等；
- 是否包含F2/F3产品；
- 配方、营养、过敏原、包装和保质期资料完整度；
- 是否可提供脱敏的5个代表SKU。

## 2. 合规与运营

- 现有中国检测/认证；
- 是否已有EAEU/俄罗斯证书、国家注册或进口商；
- 俄语标签和审核人员；
- Ozon卖家主体；
- FBO/FBS/跨境物流路线；
- 首轮测试预算、周期和库存；
- 外部食品合规/认证顾问。

## 3. 技术部署

- 新项目仓库名称和GitHub组织；
- 初始部署主机；
- 域名；
- 本地4080模型服务端点和可用时间；
- 正式环境是否允许云模型；
- Secret管理方式；
- 备份目标。

## 4. UI与品牌

- 产品中文/英文正式名称；
- 是否沿用OmniCube/诚云网络视觉体系；
- 首版仅中文后台，俄语为内容输出，是否确认；
- 企业客户是否需要独立Logo/白标。

## 5. 决策时点

- CW-001前：只需确定仓库位置；
- CW-002/003前：确认认证方式和租户实施深度；
- CW-004前：提供脱敏Excel样例；
- M4前：确认外部合规责任人；
- M6前：确认本地/云端模型策略；
- M7前：确认Ozon卖家账户、授权和物流模式。
