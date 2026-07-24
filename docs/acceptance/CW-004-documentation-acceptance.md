# PI-DOC-001 / CW-004 文档集验收记录

**任务：** Product Intelligence Model v0.1 最终架构决策文档集与 CW-004A—CW-004F 实施合同固化
**日期：** 2026-07-24
**分支：** `codex/cw-004-product-intelligence-docs`
**结果：** PASS（仅文档合同，不表示 CW-004 已实现）

## 1. 验收范围

本记录只验收 Product Intelligence Model v0.1 的 13 份编号主文档、README 索引、六份 CW-004 工作包合同、ADR-014、文档索引与范围一致性。没有创建业务表、Migration、API、Worker 或真实集成。

### 仓库基线检查

- Node.js 22.23.1、pnpm 10.13.1、TypeScript 5.8.3、Prisma 6.12.0、PostgreSQL 16.9。
- 仓库使用 `pnpm-lock.yaml`，当前 Prisma Schema 和 CW-001 至 CW-003 Migration 均未修改。
- 现有身份模型为 Organization、UserAccount、OrganizationMember、Role、Permission、RolePermission、MemberRole、AuthSession、AuditEvent 与 OutboxEvent。
- 当前 Tenant 隔离依赖 Application Tenant Context 与复合约束，尚无 RLS Migration；RLS 明确归属未来 CW-004A，本文档没有声称其已存在。
- 当前 API 使用 `application/problem+json` 与稳定内部 `code`；CW-004 合同沿用该错误格式。
- 认证与权限上下文由 CW-003 Guard 注入，CW-004 不接受客户端自由指定 Tenant，也不修改登录、Token 或 Cookie 协议。

## 2. 文档清单

- [文档集索引](../product-intelligence/README.md)
- [00 总纲](../product-intelligence/00-product-intelligence-overview.md)
- [01 核心实体模型](../product-intelligence/01-core-entity-model.md)
- [02 Product Fact 与 Evidence](../product-intelligence/02-product-fact-and-evidence.md)
- [03 Schema 与要求系统](../product-intelligence/03-schema-and-requirement-system.md)
- [04 Party、Brand 与制造](../product-intelligence/04-party-brand-and-manufacturing.md)
- [05 BOM、质量与追溯](../product-intelligence/05-bom-quality-and-traceability.md)
- [06 Market、Listing 与商业](../product-intelligence/06-market-listing-and-commercial.md)
- [07 市场智能与实验](../product-intelligence/07-market-intelligence-and-experiment.md)
- [08 AI 治理](../product-intelligence/08-ai-governance.md)
- [09 Asset、安全与租户](../product-intelligence/09-assets-security-and-tenancy.md)
- [10 领域事件与一致性](../product-intelligence/10-domain-events-and-consistency.md)
- [11 物理数据模型](../product-intelligence/11-physical-data-model.md)
- [12 CW-004 总实施边界](../product-intelligence/12-cw-004-master-implementation-boundary.md)
- [CW-004A 合同](../codex/CW-004A-kernel-events-task.md)
- [CW-004B 合同](../codex/CW-004B-party-catalog-schema-task.md)
- [CW-004C 合同](../codex/CW-004C-assets-import-task.md)
- [CW-004D 合同](../codex/CW-004D-facts-evidence-governance-task.md)
- [CW-004E 合同](../codex/CW-004E-peripheral-skeletons-task.md)
- [CW-004F 合同](../codex/CW-004F-read-model-acceptance-task.md)
- [ADR-014](../adr/ADR-014-product-intelligence-model-v0.1.md)

## 3. 决策覆盖

| 决策域 | 权威文档 | 结果 |
| --- | --- | --- |
| 总目标、价值链、模块导航 | `00-product-intelligence-overview.md` | PASS |
| 产品身份与 Trade Item 边界 | `01-core-entity-model.md` | PASS |
| Product Fact、Evidence、Market Claim | `02-product-fact-and-evidence.md` | PASS |
| Attribute、Requirement、Schema Pack | `03-schema-and-requirement-system.md` | PASS |
| Party、Facility、Brand 与制造关系 | `04-party-brand-and-manufacturing.md` | PASS |
| BOM、追溯、质量与召回延期边界 | `05-bom-quality-and-traceability.md` | PASS |
| Market、Listing、本地化与商业 | `06-market-listing-and-commercial.md` | PASS |
| 市场智能、实验与学习 | `07-market-intelligence-and-experiment.md` | PASS |
| AI 注册任务、Candidate 与安全治理 | `08-ai-governance.md` | PASS |
| Asset、Document、Tenant、RLS 与备份 | `09-assets-security-and-tenancy.md` | PASS |
| 模块化单体、事件与一致性 | `10-domain-events-and-consistency.md` | PASS |
| 物理表、约束、RLS、工作包归属 | `11-physical-data-model.md` | PASS |
| CW-004A—F、API、事件和迁移纪律 | `12-cw-004-master-implementation-boundary.md` | PASS |

## 4. 工作包边界

| 工作包 | 主要责任 | 重叠检查 |
| --- | --- | --- |
| CW-004A | Kernel、RLS、事件、幂等、后台任务 | 唯一 |
| CW-004B | Party、Catalog、Schema Registry | 唯一 |
| CW-004C | Asset、Document、Import Candidate | 唯一 |
| CW-004D | Product Fact、Evidence、Governance | 唯一 |
| CW-004E | Market、Commercial、Intelligence、Experiment、AI 骨架 | 唯一 |
| CW-004F | Read Model、Readiness、合成端到端验收 | 唯一 |

依赖固定为 A → B → C → D → E → F。外围对象只创建骨架，不被描述为生产完备能力。

## 5. API、事件与迁移合同

- API 基础路径、`Idempotency-Key`、`If-Match`、专用状态 Command、异步 `202`、`409 CONCURRENCY_CONFLICT`、`422 VALIDATION_FAILED` 和 `application/problem+json` 已统一。
- CloudEvents 兼容字段、`AT_LEAST_ONCE`、Inbox 去重和敏感内容禁传规则已统一。
- 每包独立分支、Migration、Acceptance、测试报告与聚焦 Commit 已固定；禁止 `prisma db push`、一次性实现和未审查 SQL。

## 6. 租户与安全检查

- 全部租户业务对象要求非空 Tenant ID。
- 全部租户表要求 `ENABLE` 与 `FORCE RLS`、`USING` 与 `WITH CHECK`。
- 唯一约束和外键要求包含 Tenant，跨 Tenant 引用被数据库拒绝。
- 应用账号不得是 Owner、Superuser 或具有 `BYPASSRLS`。
- Tenant 不接受客户端自由指定。
- Secret、正文、完整 Prompt、配方与成本不得进入日志或事件。

## 7. 一致性检查

- 目标文件存在且编号连续：PASS。
- README 完整索引：PASS。
- 相对 Markdown 链接解析：PASS。
- 重复标题、空章节、临时占位符与模糊补写标记：PASS。
- 13 份编号主文档元数据和 11 段统一结构：PASS。
- 要求的对象、状态、表名、API、事件字段和禁止范围覆盖：PASS。
- 术语与工作包主要归属一致：PASS。
- Git 变更仅为 Markdown 文档：PASS。
- 凭据模式扫描：PASS。

## 8. 术语冲突处理

- 原路线图的 `CW-004 Project and SKU Import Skeleton` 已由 `Product Intelligence Foundation Milestone` 取代。
- SKU 明确为 Inventory Item 内部编码，不等于 Trade Item。
- Product Model、Product Variant、Trade Item、Offer 与 Channel Listing 分离。
- Evidence 明确为事实依据，不等于文件；其文档来源引用明确 Document Version。
- AI Output Candidate 不等于 Product Fact，实验 Learning 也不进入 Product Fact。

## 9. OPEN IMPLEMENTATION DETAIL

真正未锁定的内容限于：Tenant Session GUC 和数据库角色命名、Lease/重试/批量参数、ETag 编码、受限条件 AST 字段、Variant Signature 标准化、上传限额与 URL 时长、Typed Value 物理列组合、外围骨架最小状态枚举、Read Model 路径/分页和 Projection 重建参数。

这些细节不得改变已锁定的领域语义、安全边界、工作包归属、延期范围或禁止事项。

## 10. 结论

PI-DOC-001 文档合同满足验收条件，可提交主窗口审核。CW-004A 至 CW-004F 尚未实施，必须按独立工作包顺序分别开发和验收。

未修改业务代码、数据库 Schema、Migration 或 CW-003 认证协议；未导入真实企业数据，未调用真实 AI、Ozon、Amazon 或其他平台 API。
