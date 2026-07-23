# OmniCommerce AI — Ozon食品试点可开工文档包

**版本：** v0.2.0  
**日期：** 2026-07-23  
**状态：** Codex Work CW-001 Ready  
**试点行业：** 小食品加工 / 大健康产业链

## 1. 文档清单

### 产品与业务

- `00-product-vision.md`
- `01-ozon-food-pilot-prd.md`
- `02-food-health-compliance-gate.md`
- `03-pilot-data-dictionary.md`

### 工程设计

- `04-system-architecture.md`
- `05-database-schema.md`
- `06-api-specification.md`
- `07-ai-model-routing.md`
- `08-prompt-specification.md`
- `09-ozon-connector-spec.md`
- `10-security-compliance.md`
- `11-mvp-acceptance-tests.md`
- `12-development-roadmap.md`
- `13-codex-work-instructions.md`
- `14-architecture-decisions.md`

### 开工与待确认

- `15-codex-bootstrap-task.md`
- `16-open-decisions-and-pilot-inputs.md`
- `specs/openapi-v1.yaml`
- `specs/initial-schema.prisma`
- `OmniCommerce_AI_Ozon_Food_Pilot_v0.2.0.md`
- `OmniCommerce_AI_Ozon_Food_Pilot_v0.2.0.docx`

## 2. 开工状态

当前文档已足够开启Codex Work的首个任务`CW-001 Repository Bootstrap`。

CW-001不依赖真实企业数据，可与主窗口的试点资料收集并行。完成CW-001验收后，再拆分数据库、认证和导入任务。

## 3. 重要边界

- 合规优先于评分和增长；
- 未注册膳食补充剂、药品属性、冷链易腐和RED宣称阻断；
- AI不作最终合规和发布决定；
- 不做刷评、刷量、买家账号和平台风控规避；
- Ozon先导出、后只读、最后受控写入；
- Ozon规则、费率、类目和限制必须版本化。
