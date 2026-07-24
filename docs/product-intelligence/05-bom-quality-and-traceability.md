# 05 — BOM, Quality and Traceability

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文件固定BOM/配方、生产版本、批次追溯、质量检测和召回的领域边界，使CW-004
核心模型预留正确接口，同时明确这些执行能力不在CW-004完整实现范围。

## 2. 适用范围

适用于材料与组成、生产版本、Lot/Batch/Serial、Transformation、Inspection、
Test Result、Nonconformance、Disposition和Recall对象。

## 3. 已锁定决策

### LOCKED DECISION

工程BOM、制造BOM、配方、包装BOM和公开成分声明必须分离；Lot与生产活动分离；
检测结果与放行决定分离。AI不得自动放行、报废、销毁或召回。

## 4. 核心对象及边界

### A. BOM、配方与生产版本

```text
MaterialItem
MaterialSpecification
SupplierMaterial
CompositionSpecification
CompositionLine
SubstitutionGroup
ProcessSpecification
ManufacturingVersion
ProductDesignRevision
```

- 嵌套Composition引用明确Revision，禁止`LATEST`。
- 正式Revision不可修改。
- 内部完整配方、法规披露和营销披露分离。
- 实际批次消耗不能覆盖标准配方。
- 设计、材料或工艺变更必须执行影响评估。

### B. 批次与追溯

```text
TraceableLot
ProductionBatch
TraceabilityEvent
TransformationEvent
TransformationInput
TransformationOutput
SerialItem
LogisticUnit
```

- 支持多输入、多输出、分拆、混合、返工和重新包装。
- 已确认事件不可修改，更正通过新事件。
- 返工产生新Lot。
- 支持上游、下游和召回范围查询。
- 数量核对考虑产出率、损耗和容差。

### C. 质量与召回

```text
QualitySpecification
InspectionPlan
Sample
QualityInspection
TestResult
Nonconformance
DispositionDecision
RecallCase
```

- Test Result保留方法、单位、检出限和不确定度。
- `NOT_DETECTED`不能解释为数值零。
- Recall优先按Lot和Serial确定范围。

## 5. 关键状态和不变量

- Composition/Manufacturing Revision：`DRAFT → RELEASED → SUPERSEDED`。
- Traceability Event：`DRAFT → CONFIRMED → CORRECTED_BY_EVENT`。
- Inspection：`PLANNED → IN_PROGRESS → COMPLETED → VOIDED`。
- Nonconformance：`OPEN → UNDER_REVIEW → DISPOSITIONED → CLOSED`。
- Recall：`DRAFT → ACTIVE → CONTAINED → CLOSED`。
- 确认事件、Released Revision和已签署Disposition不可原地修改。
- Sample必须与Lot/Batch、采样时间和采样方法关联。
- 数量差异超过容差必须产生Data Quality Issue或Nonconformance。

## 6. 与其他模块的依赖关系

- Product Design Revision来自Catalog。
- Material与Quality对象将来使用Schema Attribute与Fact/Evidence。
- Document Version保存报告载体；Evidence表达报告支持的判断。
- Domain Event用于变更影响、证据失效、Recall和Projection重建。

## 7. CW-004实现范围

### CW-004 SCOPE

仅在Product Design Revision、Product Fact Subject类型、Event影响域和物理模型的
延后字段中保留接口。CW-004不创建完整BOM、生产、质量或追溯执行模块。

## 8. 明确延后范围

### DEFERRED

本文件全部A/B/C执行表、状态Command、数量平衡算法、检验计划、放行、Recall
编排和ERP/MES连接器均延后到独立里程碑。CW-004验收不得要求这些能力已运行。

## 9. 禁止事项

### PROHIBITED

- 使用`LATEST`解析嵌套Composition；
- 实际消耗覆盖标准配方；
- 将`NOT_DETECTED`存为0；
- 把Test Result自动晋升为产品级Fact；
- AI自动作放行、报废、销毁或召回决定；
- 通过删除/修改事件隐藏追溯更正。

## 10. 验收或验证要点

PI-DOC-001验证对象、状态和禁止项已被CW-004总边界标记为DEFERRED；CW-004B/D
只需证明Product Design Revision与Fact Subject未来可引用这些对象类型，不得为
通过验收而实现半成品质量逻辑。

### OPEN IMPLEMENTATION DETAIL

数量容差算法、单位换算库、GS1 EPCIS兼容范围、质量签名级别和Recall通知渠道在
对应未来里程碑决定。

## 11. 相关文档链接

- [文档集索引](README.md)
- [核心实体模型](01-core-entity-model.md)
- [事实与证据](02-product-fact-and-evidence.md)
- [事件与一致性](10-domain-events-and-consistency.md)
- [CW-004总边界](12-cw-004-master-implementation-boundary.md)
