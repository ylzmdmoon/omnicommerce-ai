# OmniCommerce AI — 工程与产品智能文档索引

**版本：** Product Intelligence Model v0.1
**日期：** 2026-07-24
**状态：** PI-DOC-001 Ready for Review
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

### Product Intelligence Model v0.1

- [Product Intelligence 文档集索引](product-intelligence/README.md)
- [CW-004 总实施边界](product-intelligence/12-cw-004-master-implementation-boundary.md)
- [CW-004A Kernel、RLS 与事件合同](codex/CW-004A-kernel-events-task.md)
- [CW-004B Party、Catalog 与 Schema 合同](codex/CW-004B-party-catalog-schema-task.md)
- [CW-004C 资产、文档与导入合同](codex/CW-004C-assets-import-task.md)
- [CW-004D Product Fact、Evidence 与治理合同](codex/CW-004D-facts-evidence-governance-task.md)
- [CW-004E Market Intelligence与AI Governance总合同](codex/CW-004E-master-implementation-boundary.md)
- [CW-004E-A AI Governance合同](codex/CW-004E-A-ai-governance-task.md)
- [CW-004E-B Market Foundation合同](codex/CW-004E-B-market-foundation-task.md)
- [CW-004E-C Opportunity合同](codex/CW-004E-C-opportunity-task.md)
- [CW-004E-D Experiment合同](codex/CW-004E-D-experiment-task.md)
- [CW-004E-E Commerce Adapter Boundary合同](codex/CW-004E-E-commerce-boundary-task.md)
- [CW-004F-A Commercial Catalog与Offer合同](codex/CW-004F-A-commercial-catalog-offer-task.md)
- [CW-004F-B Pricing与Capacity合同](codex/CW-004F-B-pricing-capacity-task.md)
- [CW-004F-C Order Commitment合同](codex/CW-004F-C-order-commitment-task.md)
- [CW-004F Read Model 与合成验收合同](codex/CW-004F-read-model-acceptance-task.md)
- [PI-DOC-001 文档验收](acceptance/CW-004-documentation-acceptance.md)
- [ADR-014 Product Intelligence Model v0.1](adr/ADR-014-product-intelligence-model-v0.1.md)
- [CW-004A Kernel、RLS与可靠事件验收](acceptance/CW-004A-acceptance.md)
- [ADR-015 CW-004A Kernel、RLS与可靠事件](adr/ADR-015-cw004a-kernel-rls-events.md)
- [CW-004B Product Core验收](acceptance/CW-004B-acceptance.md)
- [ADR-016 CW-004B Product Core、Party与Schema Registry](adr/ADR-016-cw004b-product-core.md)
- [CW-004C Assets、Documents与Import验收](acceptance/CW-004C-acceptance.md)
- [ADR-017 CW-004C Assets、Documents与Import](adr/ADR-017-cw004c-assets-documents-import.md)
- [CW-004D Facts、Evidence与Governance验收](acceptance/CW-004D-acceptance.md)
- [ADR-018 CW-004D Facts、Evidence与Governance](adr/ADR-018-cw004d-facts-evidence-governance.md)
- [CW-004E-B Market Foundation验收](acceptance/CW-004E-B-acceptance.md)
- [CW-004E-D Experiment and Learning Foundation验收](acceptance/CW-004E-D-acceptance.md)
- [CW-004E-E Commerce Adapter Boundary验收](acceptance/CW-004E-E-acceptance.md)
- [CW-004F-A Commercial Catalog与Offer验收](acceptance/CW-004F-A-acceptance.md)
- [CW-004F-B Pricing与Capacity验收](acceptance/CW-004F-B-acceptance.md)
- [CW-004F-C Order Commitment验收](acceptance/CW-004F-C-acceptance.md)
- [ADR-019 Market Intelligence与AI Governance](adr/ADR-019-market-intelligence-ai-governance.md)
- [ADR-020 CW-004F Commercial Catalog与Offer](adr/ADR-020-cw004f-commercial-catalog-offer.md)
- [ADR-021 CW-004F Pricing与Capacity](adr/ADR-021-cw004f-pricing-capacity.md)
- [ADR-022 CW-004F Order Commitment](adr/ADR-022-cw004f-order-commitment.md)
- [Market Intelligence Model](product-intelligence/13-market-intelligence-model.md)
- [AI Governance Model](product-intelligence/14-ai-governance-model.md)
- [Commerce Adapter Boundary](product-intelligence/15-commerce-adapter-boundary.md)

## 2. 开工状态

- CW-004B：`ACCEPTED`。
- CW-004C：`ACCEPTED`。
- CW-004D：`ACCEPTED — HUMAN VALIDATED 2026-07-31`。
- CW-004E-A：`ACCEPTED — HUMAN VALIDATED 2026-08-01`。
- CW-004E-B：`ACCEPTED — HUMAN VALIDATED 2026-08-02`。
- CW-004E-C：`ACCEPTED — HUMAN VALIDATED 2026-08-02`。
- CW-004E-D：`ACCEPTED — HUMAN VALIDATED 2026-08-02`。
- CW-004E-E：`ACCEPTED — HUMAN VALIDATED 2026-08-03`。
- CW-004F-A：`ACCEPTED — HUMAN VALIDATED 2026-08-03`。
- CW-004F-B：`ACCEPTED — HUMAN VALIDATED 2026-08-03`。
- CW-004F-C：`IMPLEMENTED — AWAITING HUMAN REVIEW`。
- CW-004F-D：`NOT STARTED`。

CW-004整体尚未完成。CW-004F-C等待人工审查，CW-004F-D仍未开始。

## 3. 重要边界

- 合规优先于评分和增长；
- 未注册膳食补充剂、药品属性、冷链易腐和RED宣称阻断；
- AI不作最终合规和发布决定；
- 不做刷评、刷量、买家账号和平台风控规避；
- Ozon先导出、后只读、最后受控写入；
- Ozon规则、费率、类目和限制必须版本化。
