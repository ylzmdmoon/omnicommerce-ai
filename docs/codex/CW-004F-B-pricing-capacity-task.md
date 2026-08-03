# CW-004F-B Pricing and Capacity Foundation

Status: ACCEPTED — HUMAN VALIDATED 2026-08-03
Version: Product Intelligence Model v0.1
Decision Date: 2026-08-03
Implementation Milestone: CW-004F-B

## 1. 文档目的

本合同锁定已批准 Commerce Offer 之上的内部价格定义（Commerce Price Definition）与
产能计划（Commerce Capacity Plan）治理基础。它只表达可审核的内部定义，不产生客户
报价、订单、预留、库存、支付或外部执行。

## 2. 实施范围

- `CommercePriceDefinition`与`CommerceCapacityPlan`两个Tenant模型；
- 唯一前向Migration `20260803000200_cw004f_pricing_capacity_foundation`；
- PostgreSQL约束、状态/历史/Hash/Revision/父对象Trigger及FORCE RLS；
- Kernel原子Command、Idempotency、Audit、Entity Revision和Outbox；
- 六个专用权限、一次性Role Permission快照；
- 17个`/api/v1` HTTP操作、严格Schema、ETag、If-Match与Problem Details。

## 3. 锁定模型与状态机

Price Definition：

```text
DRAFT → READY → PENDING_REVIEW → APPROVED → ARCHIVED
                              ↘ REJECTED
```

Capacity Plan：

```text
DRAFT → PENDING_REVIEW → ACTIVE → RETIRED
                       ↘ REJECTED
```

Price金额使用PostgreSQL`BIGINT`并通过API十进制字符串传输；Capacity上限使用
`NUMERIC(30,6)`并通过API规范十进制字符串传输。二者均冻结父Offer版本、状态与Hash。

## 4. 一致性与锁顺序

- 创建：锁定Offer，再验证`APPROVED`并冻结Snapshot；
- 子对象转换：锁定Offer，再锁定Price/Capacity；
- Offer归档：锁定Offer，再检查所有开放Price/Capacity；
- 同一业务键的开放对象由部分唯一索引并发保护；
- 每次INSERT、DRAFT更新或状态转换都必须在提交前存在同版本、正确Payload Hash的
  `EntityRevision`；
- Domain、Audit、Revision、Outbox与Idempotency同事务提交或回滚。

## 5. 权限与租户

权限为`commerce-price:view/manage/review`和
`commerce-capacity:view/manage/review`。两张表Tenant ID非空，使用Tenant复合外键，
`ENABLE/FORCE RLS`且Policy只绑定`omnicommerce_app`。客户端不得指定Tenant。

## 6. 事件白名单

Price与Capacity分别产生created、updated和status-changed事件。Payload只携带ID、父Offer
ID、机器Key、模型、状态、Aggregate Version及允许的Hash；金额、Terms、审核Reason、
上游Offer正文和外部载荷不得进入Outbox。

## 7. 明确排除

CW-004F-C/D、Order、Order Line、Customer Quote/Commitment、Capacity Reservation、
Inventory/Stock Ledger、Payment、Invoice、Tax/Discount/Coupon、Refund、Shipment、
External Listing/Dispatch、ERP/CRM/MES写入、真实AI与平台API均未开始。

## 8. 验收

验收要求包括31个Migration完整重放与无Drift、RLS门禁、数据库/API/Schema/OpenAPI
专项、CW-004F-A及CW-004E-D/E回归、完整CI、历史Migration校验及干净暂存区。自动验收
结果记录在[CW-004F-B验收记录](../acceptance/CW-004F-B-acceptance.md)，最终人工接受已经完成。

## 9. 相关文档

- [ADR-021](../adr/ADR-021-cw004f-pricing-capacity.md)
- [数据库Schema](../05-database-schema.md)
- [Market、Listing与Commercial](../product-intelligence/06-market-listing-and-commercial.md)
- [物理数据模型](../product-intelligence/11-physical-data-model.md)
- [CW-004F-A合同](CW-004F-A-commercial-catalog-offer-task.md)
