# CW-004B Party、Catalog 与 Schema Registry 任务合同

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004B

Implementation Status: ACCEPTED — HUMAN VALIDATED 2026-07-29

## 1. 任务目的

在 CW-004A 的事务与 RLS 基础上建立主体、设施、品牌、产品身份和属性 Schema Registry 的最小权威写模型。

## 2. 前置条件

- CW-004A 已验收，Tenant Context、RLS Manifest、Entity Revision、Outbox 与 Idempotency 可用。
- 现有 Organization 继续只表示 Tenant，不被 Party 替代。

## 3. 实施范围

### CW-004 SCOPE

- Party
- Facility
- Brand
- ProductFamily
- ProductDesign
- ProductDesignRevision
- ProductModel
- ProductVariant
- VariantAxisValue
- TradeItem
- AttributeDefinition
- SchemaPack
- SchemaPackVersion
- AttributeRequirement
- ExternalIdentifier（使用 `platform_external_identifier`，由本工作包承担唯一主要责任）

对象边界必须遵循[产品身份模型](../product-intelligence/01-core-entity-model.md)、[Party 与制造关系](../product-intelligence/04-party-brand-and-manufacturing.md)和[Schema 与要求系统](../product-intelligence/03-schema-and-requirement-system.md)。

## 4. 数据与状态合同

- 所有租户业务表具有非空 Tenant ID、Tenant 复合唯一约束、Tenant 复合外键和 `ENABLE/FORCE RLS`。
- ProductDesignRevision 与 SchemaPackVersion 使用不可变 Revision；`RELEASED` 版本不得原地修改。
- AttributeRequirement是SchemaPackVersion内容的一部分；只有`DRAFT`版本允许
  Requirement的新增、修改、迁移和删除，发布后集合冻结。Requirement写事务对
  所涉及的父版本取得`FOR SHARE`锁，与父版本发布更新串行化。
- CW-004B只实现`DRAFT -> RELEASED`命令；`SUPERSEDED`是保留枚举，不在本阶段
  实现`RELEASED -> SUPERSEDED`命令。
- ProductVariant 的标准化 Variant Signature 在同一 Product Model 下唯一。
- Trade Item 是贸易单元，SKU 只是企业内部库存编码，GTIN 绑定 Trade Item。
- `GLOBAL` AttributeDefinition 只读共享；`TENANT` 定义只对所属 Tenant 可见和可改。
- 状态变更使用专用 Command，不能通过普通 `PATCH` 直接写 `RELEASED`。

## 5. API 与事件合同

- API 基础路径为 `/api/v1`，Tenant 不接受客户端自由传入。
- 幂等写使用 `Idempotency-Key`，并发敏感写使用 `If-Match`。
- Release 使用 `POST /product-design-revisions/{id}/release`。
- Command、Audit、Entity Revision 和 Outbox 同事务。
- Integration Event 只传 ID、Revision、Aggregate Version、变化摘要和影响域。

## 6. 明确延后与禁止

### DEFERRED

Bundle、PackagingSpecification、TradeItemComposition、完整 ExternalIdentifier 解析、完整 BOM、制造任务和 Product Fact 在后续工作包或里程碑实现。

### PROHIBITED

- 不把 ProductFamily、ProductModel、ProductVariant、TradeItem、SKU、Offer 或 Listing 合并为同一对象。
- 不实现完整 BOM、配方、制造流程、质量或追溯能力。
- 不允许跨 Tenant 外键或由客户端覆盖 Tenant。
- 不修改既有认证协议或已验收 Migration。

## 7. 验收合同

1. 同 Tenant 内部编码不能重复。
2. 不同 Tenant 允许相同内部编码。
3. Variant Signature 不能重复。
4. 跨 Tenant 复合外键被数据库阻断。
5. `RELEASED` Revision 不可修改。
6. `RELEASED`或`SUPERSEDED` SchemaPackVersion的Requirement不可增删改。
7. `GLOBAL` 定义可读但普通 Tenant 不可修改。
8. `TENANT` 定义只在当前 Tenant 可见。
9. 不实现完整 BOM 和制造流程。

## 8. 必需验证

- Prisma validate、Migration 状态、Schema 与手写 SQL 审查通过。
- 编码唯一性、Revision 不可变、跨 Tenant 外键、RLS 与 GLOBAL/TENANT 可见性测试通过。
- OpenAPI、README、CHANGELOG、ADR 索引和独立 Acceptance 同步。

## 9. 交付纪律

- 分支：`codex/cw-004b-catalog-schema`
- 独立 Migration、任务文档、Acceptance、测试报告和聚焦 Commit。
- 不使用 `prisma db push`，不合并 `main`。

## 10. 相关文档

- [CW-004 总实施边界](../product-intelligence/12-cw-004-master-implementation-boundary.md)
- [物理数据模型](../product-intelligence/11-physical-data-model.md)
- [CW-004A 合同](CW-004A-kernel-events-task.md)

### OPEN IMPLEMENTATION DETAIL

以下细节已由[ADR-016](../adr/ADR-016-cw004b-product-core.md)固定：Code与
Namespaced Key规范、Variant Signature的Canonical JSON SHA-256算法、受限条件
AST边界，以及不向Tenant HTTP API暴露GLOBAL发布能力。合同建议分支名由本次人工
确认的`codex/cw-004b-product-core`替代，不改变范围。

人工审查发现原始Migration中的单一`FOR ALL`策略仅通过`WITH CHECK`限制写后行，
仍可能允许普通Tenant删除GLOBAL行，或把GLOBAL行更新为本Tenant行。该问题不回改
已经应用的Migration，而由
`20260729000200_cw004b_global_rls_policy_fix`前向修复：四张共享Schema
Registry表分别使用显式`SELECT`、`INSERT`、`UPDATE`和`DELETE`策略。实现修复及
自动验证已经完成，但本任务尚未获得人工验收。

第三轮审查确认Requirement集合原先未随Pack Version冻结。该问题通过新的前向
Migration `20260729000300_cw004b_requirement_immutability`修复：数据库Trigger
要求Requirement INSERT/UPDATE/DELETE涉及的版本均为`DRAFT`，领域层同时提供
`INVALID_REFERENCE`和`RESOURCE_STATE_CONFLICT`稳定错误。条件AST递归Zod、
External Identifier规范化校验、HTTP GLOBAL Fixture清理和相关测试亦已补齐。
状态保持`ACCEPTED — HUMAN VALIDATED 2026-07-29`。

最终Delta审查发现第三个前向Migration的状态读取未显式锁定父版本，发布事务与
Requirement写事务之间仍可能出现并发窗口。第四个前向Migration
`20260729000400_cw004b_requirement_release_serialization`使用
`CREATE OR REPLACE FUNCTION`强化原Trigger：INSERT、DELETE以及UPDATE涉及的
OLD/NEW父版本均按UUID确定性顺序取得`FOR SHARE`锁，再重新确认`DRAFT`状态。
因此Requirement先写时发布等待其提交，发布先更新时Requirement写入等待并在看到
`RELEASED`后失败。该修复不回改前三个Migration，已于2026-07-29完成人工验收。
