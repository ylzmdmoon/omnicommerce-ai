# CW-004F-B Pricing and Capacity Foundation 验收记录

Status: CW-004F-B ACCEPTED — HUMAN VALIDATED 2026-08-03
Branch: `codex/cw-004f-b-pricing-capacity`
Base: `88c4f05430137358a27391d1fed78000bc4e4679`
Date: 2026-08-03

## 1. 实施摘要

实现两个Tenant模型、唯一前向Migration、六个权限、强制RLS、数据库纵深约束、Kernel
原子Command和17个严格HTTP操作。实现没有创建任何订单、预留、库存、支付、外部Listing
或外部执行能力。

## 2. 数据库不变量

- Price和Capacity只能从当前`APPROVED` Offer创建，并冻结Offer版本与Hash；
- Initial INSERT、状态机、连续row version、审核字段、生命周期、正文冻结和禁止物理删除
  由数据库Trigger保护；
- PostgreSQL重算Offer Snapshot、Content和完整Revision Payload Hash；
- 延迟约束要求INSERT、DRAFT UPDATE与状态转换均具有匹配Entity Revision；
- Offer存在开放Price或Capacity时，Owner与Runtime写入均不能归档Offer；
- Offer与子对象共享父行锁顺序，归档/创建/转换竞争不会产生已归档父对象下的开放子对象；
- 两张表均`ENABLE/FORCE RLS`，Policy绑定`omnicommerce_app`。

## 3. Kernel与API

所有写Command在同一Tenant事务中完成Domain、Audit、Entity Revision、Outbox与
Idempotency。相同Key与规范等价Payload重放首次结果，不同Payload返回稳定409；强
If-Match控制乐观并发。HTTP共17个操作，列表脱敏、详情保留受权限保护的治理字段，金额
与Capacity Decimal均以字符串传输，测试使用拒绝型`fetch` Mock保证无外部网络调用。

## 4. 当前自动验证

- Pricing/Capacity Database与Permission：14/14；
- Pricing/Capacity HTTP、Schema与OpenAPI：16/16；
- RLS Manifest：11/11，包含两张新表的FORCE RLS及Runtime Policy验证；
- CW-004F-A Database/Permission：13/13，HTTP/Schema/OpenAPI：14/14；
- CW-004E-E Database/Permission：11/11，HTTP/Schema/OpenAPI：11/11；
- CW-004E-D Database：19/19，HTTP/Schema/OpenAPI：18/18；
- 全仓Unit：176/176；全仓Integration：385/385；
- `pnpm ci:check`退出码0，lint、typecheck、unit、integration、RLS、build和Secret Scan
  全部通过；
- Prisma Generate、Validate、Migrate Status与Migration Check退出码均为0；
- 长期开发库30→31升级完成，数据库状态为`Database schema is up to date!`；
- 独立Fresh数据库31/31重放成功，Fresh及长期库均为`No difference detected.`，临时库
  已成功删除；
- 30个历史Migration SHA-256保持一致，正式Migration总数31，CW-004F-B仅1个；
- `git diff --check`通过；
- 该自动验证基线已于2026-08-03完成人工复核并接受。

## 5. 人工审查重点

重点复核Migration中的金额/模型Check、初始与历史Trigger、数据库规范Hash、Deferred
Revision、Offer Archive Guard、部分唯一索引、父级锁顺序、权限快照、RLS、Outbox精确
白名单、17个HTTP操作及下游执行排除。

## 6. 明确排除

CW-004F-C/D、客户报价、订单、承诺、产能预留、库存、支付、发票、税费、折扣、退款、
发运、外部Listing/Dispatch、真实AI和外部平台调用均未实施。

## 7. 相关文档

- [实施合同](../codex/CW-004F-B-pricing-capacity-task.md)
- [ADR-021](../adr/ADR-021-cw004f-pricing-capacity.md)
- [数据库Schema](../05-database-schema.md)
