# CW-004F-A Commercial Catalog and Offer Foundation 实施合同

Status: CW-004F-A IMPLEMENTED — AWAITING HUMAN RE-REVIEW
Branch: `codex/cw-004f-a-catalog-offer`
Base: `cw-004e-e-accepted-20260803` / `0019c87a00667e7c05d4ac0e9840936aa2a520f4`
Date: 2026-08-03

## 1. 目的与边界

本包把已批准的 Commerce Intent 转换为受治理的内部 Commercial Catalog Item，并在
激活后的 Catalog Item 上定义内部 Commercial Offer。两者都不是外部发布或交易执行：

```text
Approved Commerce Intent
  → Commercial Catalog Item
  → Commercial Offer Definition
```

`Catalog Item != External Listing`、`Offer Definition != Price`、
`Offer Approval != Customer Order`、`Internal Approval != External Execution`。

## 2. 实施对象与状态机

- `CommerceCatalogItem`：`DRAFT → PENDING_REVIEW → ACTIVE | REJECTED`，以及
  `ACTIVE → RETIRED`；
- `CommerceOffer`：`DRAFT → READY → PENDING_REVIEW → APPROVED | REJECTED`，以及
  `APPROVED → ARCHIVED`。

Catalog只从同Tenant的`APPROVED` Commerce Intent创建；可选Adapter Request必须属于同一
Intent且为`COMPLETED`。Offer只从同Tenant的`ACTIVE` Catalog创建，进入READY及后续审核
时父Catalog仍须ACTIVE且版本、来源快照和Payload Hash必须与创建时冻结值一致。

## 3. 数据库合同

- 唯一前向Migration：`20260803000100_cw004f_catalog_offer_foundation`；
- 正式Migration从29增加为30，不修改任何历史Migration；
- 两表均使用非空`organization_id`、Tenant复合外键、`ENABLE/FORCE RLS`，Policy只绑定
  `omnicommerce_app`；
- Initial INSERT Trigger强制Catalog和Offer均从`DRAFT/v1`开始，所有审核人与生命周期
  字段为空；
- History Trigger保护来源、冻结快照、状态机、版本连续性、审核信息、生命周期时间、
  非DRAFT正文和物理删除；
- Cross-table Trigger对Owner与Runtime Role同时验证父对象、Tenant、父状态和Offer
  Snapshot新鲜度；Catalog进入`RETIRED`前必须不存在`DRAFT`、`READY`、
  `PENDING_REVIEW`或`APPROVED` Offer；
- 数据库递归规范JSON函数精确重算Catalog Source Snapshot、Offer Catalog Snapshot和
  Offer Content Hash；延迟约束Trigger要求Catalog/Offer每次治理写入具有同版本且Hash
  一致的`EntityRevision`，直接正文或Hash篡改无法绕过。

## 4. Snapshot、Hash与锁顺序

Catalog创建按`CommerceIntent → optional CommerceAdapterRequest`顺序加锁并冻结来源版本、
状态和Hash。Offer命令统一按`CommerceCatalogItem → CommerceOffer`顺序加锁。Catalog
状态转换先锁Catalog，Retire在锁内检查开放Offer；Offer Create与READY使用同一个Catalog
父行锁。因此Catalog Retire、Offer Create、Offer READY和并发审核只产生可串行化结果，
不会形成`RETIRED Catalog + open Offer`。

所有JSON使用规范JSON、递归Key排序和SHA-256。Catalog Revision Hash绑定完整治理内容、
来源快照、状态、版本、审核与生命周期；Offer Revision Hash绑定完整治理内容、Catalog
快照、状态、版本、审核与生命周期。正文不进入Audit Summary、Revision Change Summary
或Outbox。

## 5. Kernel、事件与权限

所有写Command在同一Tenant事务原子提交Domain Record、`AuditEvent`、
`EntityRevision`、`OutboxEvent`和`IdempotencyRecord`。规范化等价请求Replay原结果；同Key
不同Payload返回`IDEMPOTENCY_KEY_REUSED`；并发版本冲突返回稳定409。

事件白名单：

- `commerce.catalog.item.created.v1`
- `commerce.catalog.item.updated.v1`
- `commerce.catalog.item.status.changed.v1`
- `commerce.offer.created.v1`
- `commerce.offer.updated.v1`
- `commerce.offer.status.changed.v1`

Migration注册`commerce-catalog:view/manage/review`和
`commerce-offer:view/manage/review`。旧Commerce权限与`governance:manage`只用于一次性
Role Permission快照，不做持续同步。

## 6. HTTP合同

基础路径`/api/v1`，Catalog实现8个操作，Offer实现9个操作，共17个。全部写操作要求
`Idempotency-Key`、强`If-Match`和服务端Tenant Context；创建Catalog的`If-Match`绑定
Intent版本，创建Offer的`If-Match`绑定Catalog版本。成功响应返回强ETag与
`Cache-Control: no-store`，错误使用Problem Details。

列表只返回治理摘要，不返回Catalog Description/Specification Schema或Offer详细条款、
职责、Exclusions与Review Reason；详情接口通过专用View Permission返回完整治理内容。

## 7. 明确排除

未实现CW-004F-B/C/D、Pricing、Currency Amount、Discount、Tax、Inventory、Stock、
Capacity Reservation、Order、Payment、Invoice、Shipment、External Listing、Connector
Execution、外部凭据、外部请求Payload、Worker、真实AI或任何外部网络调用。

## 8. 验收

自动验收结果记录于[CW-004F-A验收记录](../acceptance/CW-004F-A-acceptance.md)。当前仅表示
实现与第一轮审查修正的自动验证完成，必须等待人工复审，不得写为`ACCEPTED`。

## 9. 相关文档

- [ADR-020](../adr/ADR-020-cw004f-commercial-catalog-offer.md)
- [Database Schema](../05-database-schema.md)
- [Market、Listing与Commercial模型](../product-intelligence/06-market-listing-and-commercial.md)
- [Physical Data Model](../product-intelligence/11-physical-data-model.md)
