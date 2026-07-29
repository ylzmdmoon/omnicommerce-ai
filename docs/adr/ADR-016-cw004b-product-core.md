# ADR-016 — CW-004B Product Core、Party与Schema Registry基础

**Status:** Accepted

**Date:** 2026-07-29

**Scope:** CW-004B

## Context

CW-004A已经建立Tenant事务、强制RLS、幂等命令、Entity Revision和Transactional
Outbox。CW-004B需要在不引入资产、Fact、市场或AI能力的条件下，将Party、品牌、
产品身份和Schema Registry落为最小权威写模型，并固定此前保留的低层实现细节。

## Decision

- 内部Code在写入前执行Unicode NFKC、去除首尾空白和大写转换，最终必须匹配
  `^[A-Z][A-Z0-9._-]{0,63}$`。Schema Key执行NFKC和小写转换，必须是至少两段的
  Dot Namespace。
- Product Variant Signature由按`attribute_definition_id`排序的Axis列表计算。
  每个Axis Value先进行Canonical JSON SHA-256，再对
  `attributeDefinitionId + valueSignature`列表计算SHA-256；同一Product Model内
  Signature唯一。
- Product Design Revision与Schema Pack Version采用`Record + immutable
  Revision`语义。只能由专用Release Command执行`DRAFT -> RELEASED`；
  `RELEASED`行的更新和删除由数据库Trigger阻断。`SUPERSEDED`只保留枚举，
  CW-004B不实现`RELEASED -> SUPERSEDED`命令。
- Attribute Requirement集合属于其Schema Pack Version内容。Requirement只有在
  OLD和NEW引用版本均为`DRAFT`时才可变；`RELEASED`或`SUPERSEDED`版本禁止
  Requirement INSERT、UPDATE、迁移和DELETE，数据库Owner也不能绕过Trigger。
  Trigger按UUID确定性顺序对涉及的父版本取得`FOR SHARE`锁后重新验证状态，使
  Requirement集合修改与`DRAFT -> RELEASED`父行更新串行化。
- Requirement条件只接受受限JSON AST：`and`、`or`、`not`、`exists`、
  `eq/ne/gt/gte/lt/lte`和`in/not_in`。最大深度8，布尔组最多20项，集合最多
  100项；比较节点必须显式具有`value`。禁止未知字段、代码、网络调用和数据库查询。
- Schema Registry采用`GLOBAL + TENANT`可见性。GLOBAL行的
  `organization_id`为空，是CW-004B锁定的共享引用数据特例；普通Tenant事务可读
  GLOBAL和本Tenant行。四张共享表分别使用显式`SELECT`、`INSERT`、`UPDATE`和
  `DELETE` Policy；`SELECT`允许GLOBAL和当前Tenant，所有写Policy只允许
  `scope = TENANT`且`organization_id`为当前Tenant。GLOBAL发布不暴露给HTTP
  API，仅由Migration Owner控制的运维流程承担。
- 所有其他CW-004B业务行具有非空`organization_id`、Tenant复合唯一约束、
  Tenant复合外键和`ENABLE/FORCE RLS`。跨Tenant引用由数据库阻断。
- HTTP写操作要求`Idempotency-Key`；Release还要求强`If-Match: "vN"`。
  领域写、Audit、Entity Revision、Outbox和幂等结果继续在同一Tenant事务提交。
- 所有Product Core创建Command返回与Aggregate Version一致的强ETag及
  `Cache-Control: no-store`。OpenAPI写请求使用逐端点严格Schema，禁止客户端
  传入`organizationId`。
- External Identifier在本工作包只接受`TRADE_ITEM`主体和受控Namespace字符串；
  Namespace在NFKC、Trim和Lowercase后匹配
  `^[a-z][a-z0-9._-]{1,63}$`，Value规范化后为1至128字符。校验位解析、其他
  主体类型和完整Registry继续延期。
- CW-004B新增`party:view`、`party:edit`、`product:edit`、`schema:view`和
  `schema:edit`权限Key，不改变CW-003 Token、Session、Cookie或认证协议。

## Consequences

- Party、Facility、Brand、Product Family、Product Design/Revision、Product
  Model、Product Variant/Axis、Trade Item与Schema Registry保持独立身份，不能
  被SKU、Offer或Listing替代。
- Prisma表达常规模型；Partial Unique Index、Check Constraint、不可变Trigger、
  GLOBAL/TENANT策略和复合保护继续由手写SQL Migration承担。
- GLOBAL复合引用的NULL语义由直接FK、作用域Trigger与RLS共同保护；Tenant引用
  同时受复合FK约束。
- 领域唯一冲突不得被幂等重放机制误分类。CW-004B回归测试据此收紧CW-004A内核：
  只有在失败事务外能读到相同Idempotency记录时才重放，否则保留原始`P2002`。

## Security and exclusions

Tenant ID只从认证上下文取得。Integration Event仅包含ID、版本、状态摘要和影响域，
不包含完整设计内容或Schema正文。本决定不实现CW-004C资产/导入、CW-004D
Fact/Evidence、CW-004E市场/商业/实验/AI、CW-004F Read Model，也不实现BOM、
制造、质量、追溯、真实Ozon或在线模型调用。

## Forward fix / rollback

Migration只前滚。已创建的核心记录默认`ON DELETE RESTRICT`，已Release Revision
不可覆盖。结构或策略缺陷必须通过新Migration前向修复；不得使用`prisma db push`
或回改CW-001至CW-004A Migration。

人工审查确认初始CW-004B Migration的单一`FOR ALL`共享表Policy存在权限表达缺陷：
其GLOBAL可读`USING`同时允许Tenant删除GLOBAL行，并可能通过UPDATE将GLOBAL行
改写为Tenant行。已应用的初始Migration保持不变；
`20260729000200_cw004b_global_rls_policy_fix`删除四个旧Policy并建立16个显式
command-specific Policy。RLS Manifest现在检查`pg_policies.cmd`并拒绝适用于
`omnicommerce_app`的`ALL` Policy。数据库测试覆盖GLOBAL update、delete和
scope-hijack拒绝；Nest HTTP测试及OpenAPI解析测试覆盖修正后的API合同。

第三轮审查确认Requirement集合缺少版本状态防线。已应用的前两个CW-004B
Migration保持不变；
`20260729000300_cw004b_requirement_immutability`新增Owner与应用角色共同生效的
状态Trigger。领域层在Kernel事务内预读目标Pack Version，并将不可见引用映射为
`INVALID_REFERENCE`、非DRAFT映射为`RESOURCE_STATE_CONFLICT`；失败事务不留下
Requirement、Audit、Entity Revision、Outbox或Idempotency记录。

最终Delta审查确认普通状态读取不能关闭并发发布窗口。前三个已应用的CW-004B
Migration保持不变；
`20260729000400_cw004b_requirement_release_serialization`通过
`CREATE OR REPLACE FUNCTION`强化同一Trigger。Requirement写入先取得父行
`FOR SHARE`锁时，发布更新等待写事务结束；发布更新先持有排他行锁时，Requirement
写入等待发布提交，随后看到`RELEASED`并以
`CW004B_REQUIREMENT_VERSION_IMMUTABLE`失败。双连接测试通过
`pg_blocking_pids()`确认两个方向均实际进入锁等待，而非依赖概率性时序。

## Related documents

- [CW-004B任务合同](../codex/CW-004B-party-catalog-schema-task.md)
- [产品身份模型](../product-intelligence/01-core-entity-model.md)
- [Schema与要求系统](../product-intelligence/03-schema-and-requirement-system.md)
- [CW-004B验收记录](../acceptance/CW-004B-acceptance.md)
