# CW-004F-C Order Commitment Foundation 验收记录

Status: CW-004F-C IMPLEMENTED — AWAITING HUMAN RE-REVIEW
Branch: `codex/cw-004f-c-order-commitment`
Base: `6c396da9d1936ae52364be599a4beb7a127b1849`
Date: 2026-08-06

## 1. 实施摘要

实现三个Tenant模型、唯一前向Migration、四个权限、FORCE RLS、数据库纵深约束、Kernel原子
Command和14个严格HTTP操作。实现没有创建外部订单、支付、发票、库存、发运、履约或外部
Dispatch能力。

## 2. 数据库不变量

- Order、Line和Reservation具有受限初态、连续版本、显式状态机和禁止物理删除保护；
- Line冻结同一Approved Offer下的Approved Price与Active Capacity来源；
- PostgreSQL重算Order/Line/Reservation内容Hash及完整Revision Payload Hash；
- 延迟Trigger要求父子Revision同步，COMMITTED具有完整Reservation，CANCELLED没有活动Reservation；
- FINITE Capacity通过父行锁及数据库总量检查阻止并发超售；
- 开放Order阻止Price Archive，开放Order或活动Reservation阻止Capacity Retire；
- 三张表均`ENABLE/FORCE RLS`，Policy绑定`omnicommerce_app`。
- 第一次人工复审修复后，Deferred Order Revision Trigger无条件复算ACTIVE Line总额、数量和币种；
  即使直接数据库写入同时提供正确Order Content Hash和完整EntityRevision，也不能伪造DRAFT
  Order派生聚合。

## 3. Kernel与API

所有写Command在同一Tenant事务中完成Domain、Audit、Entity Revision、Outbox及Idempotency。
相同Key与规范等价Payload重放首次结果，不同Payload返回稳定409；强ETag控制父Order并发，Line
命令同时验证子版本。HTTP共14个操作，列表脱敏、详情保留治理身份，金额和Capacity Decimal
均以字符串传输，拒绝型`fetch` Mock证明没有外部网络调用。

## 4. 当前自动验证

- Order Database：26/26；Permission：2/2，包含窗口过期纵深保护、四组同聚合并发证明及两个“正确Hash + 正确Revision + 错误聚合”回滚测试；
- Order HTTP、Schema与OpenAPI：19/19；
- RLS Manifest：11/11，包含三张新表的FORCE RLS及Runtime Policy验证；
- CW-004F-B Database/Permission：14/14，HTTP/Schema/OpenAPI：16/16；
- CW-004F-A Database/Permission：13/13，HTTP/Schema/OpenAPI：14/14；
- CW-004E-E Database/Permission：11/11，HTTP/Schema/OpenAPI：11/11；
- CW-004E-D Database：19/19，HTTP/Schema/OpenAPI：18/18；
- 全仓Unit：188/188；全仓Integration：432/432；
- `pnpm ci:check`退出码0，lint、typecheck、unit、integration、RLS、build和Secret Scan
  全部通过；
- Prisma Generate、Validate与Migrate Status退出码均为0，数据库状态为
  `Database schema is up to date!`；
- 唯一Migration完成31→32升级；在增加READY数据库窗口纵深检查后，长期开发库先保存custom-format备份，
  再仅按32个正式Migration重建，避免保留已应用文件的旧checksum；
- 独立Fresh数据库32/32重放成功，Fresh及长期库均为`No difference detected.`，临时库
  已成功删除；
- 31个历史Migration SHA-256保持一致，正式Migration总数32，CW-004F-C只有一个Migration；
- `git diff --check`通过，暂存区为空，HEAD保持候选提交；
- 现有`cw-004f-c-accepted-20260803` Tag是在独立人工复审前提前存在的历史接受痕迹，尚不能代替本次人工复审；本记录等待再次人工复审。

## 5. 人工审查重点

重点复核Hash函数参数无歧义、Initial/History/Deferred Trigger、精确金额、源Snapshot、容量父行
锁、防超售、Price/Capacity父级Guard、权限快照、RLS、Outbox白名单、14个HTTP操作及外部执行排除。

## 6. 明确排除

CW-004F-D、External/Marketplace Order、Payment、Invoice、Tax、Discount、Coupon、Refund、
Shipment、Fulfillment、Delivery、Inventory/Stock Ledger、External Reservation、ERP/CRM写入、
真实AI及外部平台调用均未实施。

## 7. 相关文档

- [实施合同](../codex/CW-004F-C-order-commitment-task.md)
- [ADR-022](../adr/ADR-022-cw004f-order-commitment.md)
- [数据库Schema](../05-database-schema.md)
