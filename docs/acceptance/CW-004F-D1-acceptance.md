# CW-004F-D1 Dispatch Authorization and Queue Foundation 验收记录

Status: CW-004F-D1 ACCEPTED — INDEPENDENT HUMAN REVIEW COMPLETE
Branch: `codex/cw-004f-d-adapter-dispatch`
Base: `a9cc41aeaaebfde7b2cf2d01787289c63251f9e4`
Date: 2026-08-06

## 1. 实施边界

新增三个Tenant模型：`CommerceAdapterDispatch`、`CommerceAdapterDispatchLine`和
`CommerceExecutionTicket`。D1只形成经过审批的内部Dispatch和不可变`QUEUED` Ticket；没有
HTTP客户端、DNS/TCP调用、凭据模型、外部请求/响应、执行尝试、Worker、重试、租约或外部副作用。

现有`CommerceAdapterRequest`没有独立Content/Source Hash字段。其正式版本Hash是对应
`platform_entity_revision.payload_hash`，D1将该值冻结为
`CommerceAdapterDispatch.adapterRequestPayloadHash`，没有复制或编造第二套Adapter Hash。
E-E的`COMPLETED`是不可变终态，因此未增加无意义的Adapter后续转换Trigger。

## 2. 状态机与父级边界

- Dispatch：`DRAFT → READY → PENDING_REVIEW → APPROVED/REJECTED`，以及
  `APPROVED → QUEUED → CANCELLED`；拒绝所有回退及终态迁移；
- Line：`ACTIVE → REMOVED`，且只允许在父Dispatch为`DRAFT`时增删；
- Ticket：`QUEUED → CANCELLED`，每个Dispatch永久最多一个Ticket；
- Dispatch只可冻结同Tenant的`COMMITTED` Order和`COMPLETED` Adapter Request；
- Order Line经Offer和Catalog解析到Adapter Request。同一Dispatch的ACTIVE Line必须解析到
  同一Adapter；一个包含多个Adapter来源的Order必须拆为多个Dispatch；
- READY与Queue均重锁并重验Order、Adapter、Line、Reservation、版本、状态和Hash；
- Order `COMMITTED → CANCELLED`在存在任一开放Dispatch时由
  `CW004FD_ORDER_HAS_OPEN_DISPATCH`阻断，并映射为
  `COMMERCE_ORDER_HAS_OPEN_DISPATCH`。

## 3. Hash、History与Revision

- `dispatchManifestHash`绑定Order快照、Adapter正式Revision Hash及按`lineNo`排序的ACTIVE
  Line集合；Line增删同步更新父Manifest和Content Hash；
- Dispatch Content、Line和Ticket Hash使用PostgreSQL与Command一致的Canonical JSON；空值显式
  为`null`，时间使用UTC ISO-8601；
- 三表具有Initial INSERT Guard、连续`rowVersion`、受限状态迁移、来源/冻结字段保护、Hash重算、
  DELETE禁止和复合Tenant外键；
- 三表分别使用`DEFERRABLE INITIALLY DEFERRED` EntityRevision Constraint Trigger；Line变化还要求
  匹配的父Dispatch Revision；
- 开放Dispatch Key由Partial Unique Index保护；同一Order Line不能进入两个开放Dispatch的
  不变量由数据库Trigger在锁定Order Line后强制；终态后允许重建；
- Queue在同一事务更新Dispatch、创建唯一Ticket并写入Ticket Revision；Cancel同步取消仍未执行的
  Ticket。任一失败回滚Domain与Kernel全部记录。

## 4. 并发、Kernel与权限

统一Command锁顺序为：Order → Adapter Request → Dispatch → Offer/Catalog → Order Line →
Capacity Reservation → Dispatch Line → Execution Ticket；UUID集合先排序。专项测试覆盖Order Cancel
与Dispatch Create/READY/Queue、同Line双Dispatch、同Dispatch READY/APPROVE/QUEUE/Cancel、
Queue与Cancel、以及Line Remove与READY竞态。

所有写Command同事务完成Domain、AuditEvent、EntityRevision、OutboxEvent和IdempotencyRecord；
支持规范等价Replay、同Key不同Payload冲突、强expectedVersion及失败零残留。

新增权限：

- `commerce-dispatch:view`
- `commerce-dispatch:manage`
- `commerce-dispatch:review`
- `commerce-dispatch:queue`

一次性Snapshot按合同继承View/Manage；Review要求同时具备Order Review与Adapter Review；Queue仅授予
`governance:manage`，普通Order Manage不会获得Queue。三张表均`ENABLE/FORCE RLS`，Policy角色为
`omnicommerce_app`并绑定`platform_current_tenant_id()`。

## 5. Outbox与HTTP

实现7类精确白名单事件：Dispatch created/updated/status changed、Line added/removed、Ticket
queued/cancelled。测试逐事件精确比较Payload Keys；Parameters、Reasons、金额、数量、Party、
Reservation ID及网络/凭据内容均不进入Outbox。

HTTP共14个操作：12个Dispatch写/读操作及2个Ticket读操作。创建要求`Idempotency-Key`和
`If-None-Match: *`，其余写操作要求`Idempotency-Key`和强`If-Match`；Line Remove同时验证子版本。
请求Schema拒绝Tenant/状态/版本/Hash/生命周期/Ticket服务端字段与网络、凭据、支付、发票、发运、
库存字段。Dispatch与Ticket列表使用独立脱敏摘要，详情保留受权限保护的治理字段。

生产目录No-Network Gate禁止网络客户端与进程调用；生命周期HTTP与数据库测试把全局网络函数替换为
失败桩并确认零调用。

## 6. 专项与回归结果

- D1 Database：21/21；Permission：2/2；HTTP：6/6；Schema：7/7；OpenAPI：5/5；
  No-Network：1/1；RLS Manifest：12/12；
- 终态复用专项证明：开放Dispatch继续禁止重复Order Line；REJECTED后允许复用同一Order Line和
  `dispatchKey`；CANCELLED后允许复用同一Order Line和`dispatchKey`；历史Ticket永久唯一且在
  复用过程中保持不可变；
- CW-004F-C Database：26/26；Permission：2/2；HTTP：7/7；Schema：7/7；OpenAPI：5/5；
- CW-004F-B Database：12/12；Permission：2/2；HTTP：7/7；Schema：4/4；OpenAPI：5/5；
- CW-004F-A Database：11/11；Permission：2/2；HTTP：5/5；Schema：4/4；OpenAPI：5/5；
- CW-004E-E Database：9/9；Permission：2/2；HTTP：5/5；Schema：2/2；OpenAPI：4/4；
- 此前全仓Unit：PASS；全仓Integration：472/472（Database 237、API 227、Worker 7、Assets 1）；
  本轮仅新增并串行通过2项D1 Database专项，按修复合同未重跑全仓；
- 全仓lint、typecheck、RLS、build及Secret Scan：PASS。

## 7. Migration验收

- 唯一正式Migration：
  `20260806000100_cw004fd_dispatch_queue_foundation`；总数32→33；
- 前32个历史Migration修改数0；长期开发库升级成功，`prisma migrate status`显示33个Migration且
  `Database schema is up to date!`；
- Prisma Generate与Validate退出码0；
- 独立Fresh数据库33/33重放成功；Fresh Drift与长期开发库Drift均为
  `No difference detected.`；临时数据库已删除。

## 8. 全仓CI

首次`pnpm ci:check`在lint阶段发现6个未使用import/变量后退出码1；修正这些纯静态问题后，先按
原脚本顺序分别验证全部阶段均通过。用户随后明确授权最终Wrapper重跑；最终`pnpm ci:check`
退出码0，lint、typecheck、Unit、Integration、RLS、build及Secret Scan全部通过。

## 9. Git纪律

HEAD保持`a9cc41aeaaebfde7b2cf2d01787289c63251f9e4`，暂存区为空；未Commit、Push、创建PR或Tag，
未启动CW-004F-D2/D3。
