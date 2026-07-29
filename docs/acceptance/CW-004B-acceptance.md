# CW-004B Party、Catalog与Schema Registry验收记录

**任务：** CW-004B Product Core

**日期：** 2026-07-29

**分支：** `codex/cw-004b-product-core`

**基线：** `916b333f9e1b6feb36073cb68a681580848207c4`

**状态：** ACCEPTED — HUMAN VALIDATED 2026-07-29

**自动验证结果：** PASS；人工验收尚未完成。

## 1. 范围

实施Party、Facility、Brand、Product Family、Product Design、Product Design
Revision、Product Model、Product Variant、Variant Axis Value、Trade Item、
External Identifier、Attribute Definition、Schema Pack、Schema Pack Version和
Attribute Requirement基础。

未实施CW-004C资产/导入、CW-004D Fact/Evidence/Governance、CW-004E市场、
Listing、商业、实验和AI、CW-004F Read Model，以及BOM、制造、质量和追溯。

## 2. 固定实现参数

| 决策 | 固定值 |
|---|---|
| Code规范 | NFKC、Trim、Uppercase，`^[A-Z][A-Z0-9._-]{0,63}$` |
| Schema Key | NFKC、Trim、Lowercase、至少两段Dot Namespace |
| Variant Signature | 排序Axis的Canonical JSON SHA-256 |
| Revision状态 | CW-004B实现`DRAFT -> RELEASED`；`SUPERSEDED`仅保留枚举 |
| Condition AST | 受限布尔/比较/集合/存在运算 |
| GLOBAL发布 | 不暴露Tenant HTTP写接口，由Owner运维流程控制 |
| Tenant上下文 | `app.current_organization_id`事务GUC |
| HTTP并发 | 强ETag `"vN"` |

## 3. Migration与RLS

新增`20260729000100_cw004b_party_catalog_schema`实施领域基线，并新增前向
Migration `20260729000200_cw004b_global_rls_policy_fix`修复共享表写策略；未
回改前者或任何既有Migration。第三个前向Migration
`20260729000300_cw004b_requirement_immutability`冻结已发布Pack Version的
Requirement集合。第四个前向Migration
`20260729000400_cw004b_requirement_release_serialization`关闭Requirement写入
与Pack Version发布之间的并发窗口。领域Migration包含15张CW-004B表、12个枚举、
Tenant复合约束、Scope约束、Partial Unique Index、不可变Revision Trigger、
作用域引用Trigger、最小权限和RLS策略。

普通业务表的`organization_id`非空。四张Schema Registry表允许GLOBAL行
`organization_id IS NULL`。原单一`FOR ALL`策略的`USING`允许GLOBAL读取，因此
同时意外允许GLOBAL删除，以及先读取GLOBAL再把它更新为Tenant行。前向Migration
删除这四个策略，并为每表建立显式`SELECT`、`INSERT`、`UPDATE`、`DELETE`策略：
`SELECT`允许GLOBAL和当前Tenant；三个写命令只允许`scope = TENANT`且
`organization_id`等于当前Tenant。全部策略显式绑定`omnicommerce_app`。

RLS Manifest及数据库门禁检查`pg_policies.cmd`、角色、`USING`和`WITH CHECK`；
真实PostgreSQL测试覆盖四张共享表的GLOBAL读取、UPDATE拒绝、GLOBAL到TENANT劫持
拒绝、DELETE拒绝、失败后保持不变、Tenant自有行管理和无Tenant上下文写入拒绝。

`schema_attribute_requirement`数据库Trigger在INSERT时要求目标Pack Version为
`DRAFT`；UPDATE同时要求OLD和NEW引用的版本均为`DRAFT`；DELETE要求OLD引用版本
为`DRAFT`。因此`RELEASED`或`SUPERSEDED`版本的Requirement集合对Owner和应用
角色均不可新增、修改、迁移或删除。领域Command在同一Tenant事务内预读目标版本：
不可见引用返回`422 INVALID_REFERENCE`，非DRAFT返回
`409 RESOURCE_STATE_CONFLICT`。Trigger按UUID确定性顺序对INSERT、DELETE及
UPDATE的OLD/NEW父版本取得`FOR SHARE`行锁并重新读取状态：多个Requirement写
事务可并发持有共享锁，`DRAFT -> RELEASED`更新必须等待；发布已取得更新锁时，
后续Requirement写入等待发布完成，随后读取`RELEASED`并失败。数据库Trigger由此
同时承担顺序绕过与并发发布防线。

## 4. 事务、事件与幂等

所有领域Command复用CW-004A Tenant事务和Kernel，同事务写入领域状态、
AuditEvent、EntityRevision、OutboxEvent及Idempotency结果。相同Key/相同Payload
重放原响应；相同Key/不同Payload冲突。事件只包含ID、Aggregate Version、状态
摘要和影响域。

CW-004B测试发现并修复了领域唯一冲突被误分类为Idempotency竞争的内核缺陷；
CW-004A并发幂等回归保持通过。

## 5. 验收矩阵

| 合同项 | 结果 |
|---|---|
| 同Tenant Code不能重复 | PASS |
| 不同Tenant允许相同Code | PASS |
| Variant Signature不能重复 | PASS |
| 跨Tenant复合引用阻断 | PASS |
| 跨Tenant读写阻断 | PASS |
| RELEASED Revision不可更新或删除 | PASS |
| Requirement随Pack Version发布冻结 | PASS |
| Requirement写入与版本发布双向串行化 | PASS |
| GLOBAL定义可读、普通Tenant不可写 | PASS |
| TENANT定义只在所属Tenant可见 | PASS |
| Command失败全部事务写回滚 | PASS |
| 幂等重放与Payload冲突 | PASS |
| 乐观并发冲突 | PASS |
| 不包含BOM和制造表 | PASS |

## 6. API

新增Tenant派生的Party、Facility、Brand、产品身份、Trade Item、External
Identifier和Schema Registry创建端点，以及Party读取和Product Design Revision
Release端点。所有Product Core创建Command返回强ETag `"v1"`和
`Cache-Control: no-store`。Release使用：

```text
POST /api/v1/product-design-revisions/{id}/release
Idempotency-Key
If-Match
```

错误继续使用`application/problem+json`，新增稳定Code：
`RESOURCE_CONFLICT`、`RESOURCE_STATE_CONFLICT`、`INVALID_REFERENCE`和
`RESOURCE_NOT_FOUND`。
缺失或弱`If-Match`返回`422 VALIDATION_FAILED`，过期版本返回
`409 CONCURRENCY_CONFLICT`。

OpenAPI为13个Product Core写请求提供逐端点严格Schema，顶层均
`additionalProperties: false`且不接受`organizationId`。Variant Axis与受限
Requirement Condition AST均有结构化合同。真实Nest HTTP集成测试覆盖认证、权限、
Tenant派生、ETag、幂等重放/冲突、If-Match、可见性和跨Tenant引用错误映射。
Zod与领域层均要求比较节点具有`value`、集合节点具有1至100个`values`、布尔组
具有1至20个`args`且`not`具有`arg`；未知字段、脚本和超过8层的树返回422。
External Identifier Namespace执行NFKC、Trim和Lowercase后必须匹配
`^[a-z][a-z0-9._-]{1,63}$`，Value规范化后必须为1至128字符。

## 7. 测试证据

| 验证 | 结果 |
|---|---|
| `pnpm lint` | PASS |
| `pnpm typecheck` | PASS |
| `pnpm test` | PASS，47个单元测试 |
| `pnpm test:integration` | PASS，Database 22个、API 38个 |
| `pnpm db:rls:check` | PASS，6个RLS检查 |
| `pnpm build` | PASS |
| `pnpm secrets:scan` | PASS |
| `pnpm ci:check` | PASS，完整包装门禁 |
| Prisma validate / migrate status | PASS，10个Migration，数据库最新 |
| 全新空库Migration重放 | PASS，10/10 |
| 全新空库Prisma Schema Drift | PASS，`No difference detected` |
| OpenAPI YAML解析与严格Schema断言 | PASS，13个严格Product Core请求Schema |
| `git diff --check` | PASS |

当前长期开发库在CW-004B开始前已存在一个不属于Git Migration历史的
`JobAttemptOutcome.LEASE_EXPIRED`枚举值；PostgreSQL不能安全删除枚举值，且本任务
不回改CW-004A。该本地环境残留不影响Migration状态、运行时或测试。专用全新空库
重放确认Git中的10个Migration与Prisma Schema完全一致。

发布相关集成测试在长期开发库中会保留随机Synthetic Tenant历史；当前不关闭
Trigger或破坏历史约束进行清理。建议未来切换到每次运行创建并销毁的独立测试
数据库。HTTP测试创建的GLOBAL Attribute Definition由Owner连接跟踪ID并在
`afterAll`删除，不再持续污染共享GLOBAL Registry。

## 8. 安全声明

测试仅使用随机UUID和Synthetic名称。未导入真实企业、配方、成本、凭据或文件；
未调用Ozon、在线AI或其他外部平台API；未修改CW-003认证协议。

本记录已经完成实现验证、独立证据复核和最终人工验收。

## 9. 最终人工验收

验收日期：2026-07-29。

最终人工门禁确认：

- 干净环境完整`pnpm ci:check`退出码为0；
- Database Integration 22/22通过；
- API Integration 38/38通过；
- RLS Manifest 6/6通过；
- Product Core并发测试确认Requirement写入与版本发布双向串行化；
- 全新临时数据库完整重放10个正式Migration；
- Prisma Schema Drift结果为`No difference detected`；
- 临时验收数据库已成功删除；
- 未发现CW-004C及后续范围混入；
- 未发现真实密钥、真实企业数据、Ozon写入或在线AI调用。

CW-004B现正式验收为`ACCEPTED`。
