# CW-004F-A Commercial Catalog and Offer Foundation 验收记录

Status: CW-004F-A IMPLEMENTED — AWAITING HUMAN RE-REVIEW
Branch: `codex/cw-004f-a-catalog-offer`
Base: `0019c87a00667e7c05d4ac0e9840936aa2a520f4`
Date: 2026-08-03

## 1. 实施摘要

已实现`CommerceCatalogItem`与`CommerceOffer`两个Tenant模型、唯一前向Migration、强制
RLS、初始状态/历史/父对象Trigger、六个专用权限、Kernel原子Command、六个脱敏事件、
17个严格HTTP操作与OpenAPI合同。未实现CW-004F-B/C/D或任何外部执行对象。

## 2. 自动验收语义

- Catalog只从`APPROVED` Intent创建；可选Adapter必须`COMPLETED`且属于同一Intent；
- Offer只从`ACTIVE` Catalog创建，READY与审核继续验证冻结父版本和Hash；
- Catalog存在`DRAFT`、`READY`、`PENDING_REVIEW`或`APPROVED` Offer时，Command与数据库
  Trigger均阻断`ACTIVE → RETIRED`；仅无Offer或全部为`REJECTED/ARCHIVED`时允许下架；
- Catalog和Offer只能直接插入为`DRAFT/v1`且审核/生命周期字段为空；
- History Trigger阻断非法转换、版本跳跃、历史篡改、离开DRAFT后的正文修改及物理删除；
- Catalog、Offer、Intent和Adapter引用都使用Tenant复合约束；
- Catalog来源快照、Offer Catalog快照、Offer Content和Entity Revision均使用规范JSON与
  SHA-256；数据库使用与TypeScript相同的递归规范JSON规则精确重算三类治理Hash；
- 延迟约束Trigger要求每次Catalog/Offer治理写入存在同版本且Payload Hash一致的
  `EntityRevision`；正文修改、Hash-only篡改及“正文+重算Hash但无Revision”均被拒绝；
- Intent/Adapter、Catalog/Offer使用确定性父行锁顺序，覆盖Retire/Create、父状态变更/
  READY、同Catalog并发Create与并发审核；Retire、Create和READY共享Catalog父行锁，
  两个并发方向都只允许一个治理Command提交；
- Domain、Audit、Revision、Outbox和Idempotency同事务，Replay不重复副作用；
- Outbox严格比较Payload Keys，不包含Catalog/Offer正文、Reason或上游正文；
- 列表响应脱敏，详情响应完整；所有HTTP测试使用拒绝型`fetch` Mock证明零外部网络调用。

## 3. Migration与Prisma

- Migration：`20260803000100_cw004f_catalog_offer_foundation`；
- 正式Migration：30；CW-004F-A Migration：1；
- 长期开发数据库29→30前向升级成功；
- Fresh数据库30/30重放成功，Fresh Drift与长期库Drift均为`No difference detected.`；
- Fresh临时数据库已成功删除；
- `prisma generate`、`validate`和`migrate status`退出码均为0，数据库状态为
  `Database schema is up to date!`；
- 未修改任何历史Migration。

## 4. 当前聚焦测试

- Commercial Database Integration：11个测试；
- Commercial Permission Migration：2个测试；
- Commercial HTTP Integration：5个测试；
- Commercial Schema：4个测试；
- Commercial OpenAPI Contract：5个测试；
- RLS Manifest：10/10，包含两张新表并验证FORCE RLS、Runtime Policy及Tenant隔离；
- CW-004E-D Database回归：19/19；CW-004E-E Database回归：9/9；
- CW-004E-E Permission回归：2/2；CW-004E-D/E HTTP回归：14/14；
- CW-004E-D/E Schema与OpenAPI回归：15/15；
- 全仓Unit：167/167；全仓Integration：355/355；
- `pnpm ci:check`退出码0，lint、typecheck、unit、integration、RLS、build和
  secret scan全部通过；
- `git diff --check`通过。

第一轮审查Delta已验证开放Offer下架阻断、三类数据库精确Hash、直接数据库绕过和
Retire/Create及Retire/READY并发一致性。以上仍为自动验收结果；本记录不得被解释为
人工复审完成。

## 5. 人工审查重点

复核唯一Migration中的Initial INSERT、History、精确Hash、Revision及开放Offer
Cross-table Trigger；Retire/Create/READY父行锁；来源和Catalog冻结快照；Permission
一次性继承；Kernel原子性与幂等；Outbox白名单；17个HTTP合同；列表脱敏；Fresh 30/30、
Drift、RLS及完整CI。

## 6. 明确排除

未实施CW-004F-B/C/D、定价、库存、容量预留、订单、支付、发票、发运、外部Listing、
Adapter Dispatch、外部凭据、真实AI或平台API。

## 7. 相关文档

- [实施合同](../codex/CW-004F-A-commercial-catalog-offer-task.md)
- [ADR-020](../adr/ADR-020-cw004f-commercial-catalog-offer.md)
- [Database Schema](../05-database-schema.md)
