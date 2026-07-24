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
4. `CW-004 Product Intelligence Foundation Milestone`
   - `CW-004A Kernel、RLS、Outbox、Inbox、Idempotency、Background Job`
   - `CW-004B Party、Catalog、Schema Registry`
   - `CW-004C Asset、Document、Import Candidate`
   - `CW-004D Product Fact、Evidence、Governance`
   - `CW-004E Market、Commercial、Intelligence、Experiment、AI治理骨架`
   - `CW-004F Product Intelligence View、Readiness、合成端到端验收`

CW-004不是单一巨型任务。A—F必须按顺序使用独立分支、Migration、Acceptance、
测试报告和聚焦Commit实施。详细合同见
`docs/product-intelligence/12-cw-004-master-implementation-boundary.md`。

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

- CW-004只使用仓库生成的合成数据验证导入，不接入真实企业资料；
- M2结束并经独立安全审批后：可在非Git受控环境使用脱敏字段样本验证导入；
- M3结束：导入5个代表SKU；
- M5结束：扩展至30-50 SKU做评分Dry Run；
- M7结束：筛选5-8 SKU进入真实市场实验。

禁止在M1阶段把真实配方、证书或Ozon密钥提交到仓库。
