# CW-004E-E Commerce Adapter Boundary 验收记录

Status: IMPLEMENTED — AWAITING HUMAN RE-REVIEW
Branch: `codex/cw-004e-commerce-adapter`
Base: `9e04a170aae831e291b023c3d43c0c4b50cff21f`
Date: 2026-08-02
First Review Fix Date: 2026-08-03

## 1. 实施摘要

已实现`CommerceIntent`与`CommerceAdapterRequest`两个Tenant模型、唯一前向Migration、
强制RLS、数据库历史/父对象Trigger、六个权限、Kernel原子Command、四个事件白名单、
15个严格HTTP操作及OpenAPI合同。未创建任何Commerce Execution对象。

## 2. 自动验收语义

- Intent只从`ACCEPTED` Learning创建，并冻结Learning Revision、Experiment Version和
  Experiment Snapshot的规范SHA-256身份，不复制Learning正文；
- Intent与Adapter Request状态机均由Command和数据库Trigger双层保护；
- Initial INSERT Trigger强制Intent从`PROPOSED/v1`、Adapter Request从`DRAFT/v1`
  开始，审核人和Reason为空；Runtime直接写入不能伪造中间态、终态或版本；
- Intent、Adapter Request禁止物理删除，批准/审核理由及Snapshot/Request Schema不可
  篡改；
- Adapter Request只可从`APPROVED` Intent创建，`ACCEPTED/COMPLETED`均不表示执行；
- Audit、Revision Summary及Outbox不包含Learning、Intent Description、Reason或Request
  Schema；
- 所有写入与Audit、Entity Revision、Outbox、Idempotency同事务；Replay无重复副作用；
- 两表均启用并强制RLS，跨Tenant读写、引用和无Tenant Context被阻断；
- HTTP使用拒绝型`fetch` Mock，任何外部网络调用都会使测试失败。

## 3. Migration与Prisma

- Migration：`20260802000300_cw004e_commerce_adapter_boundary`；
- 正式Migration：29；CW-004E-E Migration：1；
- 28→29独立临时库前向升级成功，Migration Status为最新，
  Schema Drift为`No difference detected.`；
- 长期开发库已在仓库外备份后使用全29个正式Migration重建，唯一
  CW-004E-E Migration的文件与数据库Checksum一致，且包含2个Initial INSERT
  Guard；
- 长期开发库与Prisma Schema的Drift结果为`No difference detected.`；
- 全新临时数据库按29/29完整重放，`prisma migrate status`显示最新；
- Fresh Schema与`prisma/schema.prisma`比较结果为`No difference detected.`；
- 验证完成后已成功删除临时数据库；
- 未修改任何历史Migration。

## 4. 当前聚焦测试

- Commerce Database Integration：9/9；
- Commerce Permission Migration：2/2；
- Commerce HTTP Integration：5/5；
- Commerce Schema：2/2；
- Commerce OpenAPI Contract：4/4；
- RLS Manifest与Tenant隔离：9/9；
- 全仓Unit：158/158；
- 全仓Integration：328/328，其中Assets 1/1、Database 161/161、Worker 7/7、
  API 159/159；
- CW-004E-D回归：Database 19/19、HTTP 9/9、Schema 3/3、OpenAPI 6/6；
- `pnpm ci:check`退出码0，Lint、Typecheck、Unit、Integration、RLS、Build与
  Secret Scan全部通过；
- Prisma Generate、Validate及Migrate Status退出码均为0。

## 5. 待人工审查

人工复审需复核唯一Migration中的Initial INSERT Trigger、直接数据库绕过测试、Snapshot
构成、RLS与Permission一次性继承、Kernel事务与幂等、15个HTTP合同、事件脱敏、
Fresh 29/29、Drift和完整CI。
当前不得写为`ACCEPTED`。

## 6. 明确排除

未实施Product/SKU、Listing、Offer、Pricing、Inventory、Order、Payment、CRM、ERP、
MES、电商平台调用、真实AI、自动销售或CW-004F。

## 7. 相关文档

- [实施合同](../codex/CW-004E-E-commerce-boundary-task.md)
- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [Commerce Adapter Boundary](../product-intelligence/15-commerce-adapter-boundary.md)
