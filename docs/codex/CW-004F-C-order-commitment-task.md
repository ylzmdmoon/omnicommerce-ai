# CW-004F-C Order Commitment Foundation

Status: ACCEPTED
Version: Product Intelligence Model v0.1
Decision Date: 2026-08-03
Implementation Milestone: CW-004F-C

## 1. 文档目的

本合同锁定已批准Commerce Offer、Price Definition和Active Capacity Plan之上的内部订单承诺
基础。它建立可审计的Order、Line和内部Capacity Reservation，但不产生平台订单、支付、
库存扣减、发票、发运、履约或外部Dispatch。

## 2. 实施范围

- `CommerceOrder`、`CommerceOrderLine`与`CommerceCapacityReservation`三个Tenant模型；
- 唯一前向Migration `20260803000300_cw004f_order_commitment_foundation`；
- PostgreSQL Initial/History/Hash/Deferred Revision、父级归档与容量防超售Trigger；
- Kernel原子Command、Idempotency、Audit、Entity Revision及Outbox；
- 四个专用权限、一次性Role Permission快照和三张表的FORCE RLS；
- 14个`/api/v1` HTTP操作、严格Schema、ETag、If-Match/If-None-Match及Problem Details。

## 3. 锁定模型与状态机

Order：

```text
DRAFT → READY → PENDING_REVIEW → COMMITTED → CANCELLED
                              ↘ REJECTED
```

Order Line：`ACTIVE → REMOVED`。Capacity Reservation：`ACTIVE → RELEASED`。终态记录均禁止
物理删除，Reservation只能由Order Commit创建、由Order Cancel释放。

## 4. 金额、容量与快照

`unitQuantity`使用正`BIGINT`，金额使用最小币种单位`BIGINT`，API只传十进制字符串；
`capacityQuantity`和`reservedQuantity`使用`NUMERIC(30,6)`规范字符串。Line冻结Offer、Price
和Capacity的ID、版本、状态及Hash；`lineAmountMinor = unitAmountMinor × unitQuantity`，Order
总额和活动Line数量由数据库与Command双重核对，禁止浮点、隐式换汇、税费、折扣或支付推导。

## 5. 一致性与锁顺序

- Header：Order；Line：Order → Offer → Price → Capacity → Line；
- READY/Submit/Commit按父对象UUID排序并按`lineNo`处理Line；
- Commit锁定Capacity并在同一事务创建Reservation，FINITE总量不得超过上限；
- Cancel锁定Capacity与Reservation并在同一事务释放全部活动Reservation；
- Price Archive和Capacity Retire与开放Order/Reservation共享父行锁；
- Domain、Audit、Revision、Outbox和Idempotency同事务提交或回滚。

## 6. 数据库纵深保护

Initial与History Trigger锁定初态、连续版本、状态机、正文冻结及禁止删除；PostgreSQL规范
函数重算Order、Line、Reservation内容Hash和Revision Payload Hash；延迟Constraint Trigger
要求所有治理写入存在同版本Revision，并要求COMMITTED Order拥有完整Reservation、CANCELLED
Order没有活动Reservation。Order Line集合Hash的函数参数使用无歧义命名，确保只聚合目标订单。

## 7. 权限、RLS与事件

权限为`commerce-order:view/manage/review`和`commerce-capacity-reservation:view`。三张表均
Tenant ID非空、使用Tenant复合外键、`ENABLE/FORCE RLS`且Policy只绑定
`omnicommerce_app`。八类Outbox事件只披露对象ID、状态、版本及允许的Hash，不披露客户、
金额、数量、Reason或外部执行载荷。

## 8. HTTP合同

提供9个Order、3个Line和2个Reservation读取操作。创建Order要求`Idempotency-Key`和
`If-None-Match: *`；其余写操作要求`Idempotency-Key`与强`If-Match`，Line更新/移除还要求
`lineExpectedVersion`。列表脱敏，详情只返回治理字段与来源身份，不返回Offer/Price/Capacity
正文、Party全文或任何外部执行信息。

## 9. 明确排除

CW-004F-D、External Order、Marketplace Order、Payment、Invoice、Tax、Discount、Coupon、
Refund、Shipment、Fulfillment、Delivery、Inventory/Stock Ledger、External Reservation、
Customer Notification、ERP/CRM写入、真实AI、Provider SDK和外部平台调用均未实施。

## 10. 验收

验收包括32个Migration完整重放与无Drift、三张表RLS、数据库/权限/API/Schema/OpenAPI专项、
CW-004F-A/B与CW-004E-D/E回归、完整CI、31个历史Migration校验及干净暂存区。自动验证记录
在[CW-004F-C验收记录](../acceptance/CW-004F-C-acceptance.md)，最终人工接受尚未完成。

## 11. 相关文档

- [ADR-022](../adr/ADR-022-cw004f-order-commitment.md)
- [数据库Schema](../05-database-schema.md)
- [Market、Listing与Commercial](../product-intelligence/06-market-listing-and-commercial.md)
- [物理数据模型](../product-intelligence/11-physical-data-model.md)
- [CW-004F-B合同](CW-004F-B-pricing-capacity-task.md)
