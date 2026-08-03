# ADR-022：CW-004F内部订单承诺与容量预留边界

Status: LOCKED — CW-004F-C IMPLEMENTED, AWAITING HUMAN REVIEW
Date: 2026-08-03
Implementation Milestone: CW-004F-C

## Context

CW-004F-B提供Approved Price Definition与Active Capacity Plan，但定义本身不是客户订单或
容量预留。订单承诺必须冻结其商业来源、精确计算金额、由人工作出承诺决定，并在并发下
保证内部容量不会超售，同时不得提前引入支付、库存、履约或外部平台执行。

## Decision

### 1. 内部Order与外部执行对象分离

`CommerceOrder`表达租户内治理订单；`COMMITTED`只表示内部人工承诺，不表示已支付、已扣库、
已履约或已发送外部平台。`CommerceCapacityReservation`是内部产能占用，不是Inventory或
External Reservation。

### 2. Line冻结已批准商业来源

每条Line同时引用同一Approved Offer下的Approved Price与Active Capacity，并冻结三者版本、
状态和Hash。当前只允许`FIXED`及`INTERNAL_TRANSFER`价格直接形成Order Line；其他计价模型
等待专用报价或计费流程。

### 3. 精确数值与规范Hash由数据库复核

金额与单位数量使用`BIGINT`，Capacity数量使用`NUMERIC(30,6)`，API均以字符串传输。
PostgreSQL与TypeScript采用相同Canonical JSON Hash；Line集合只按目标Order、活动状态和
`lineNo`稳定聚合。

### 4. Reservation是Order事务的组成部分

Commit在同一事务为全部活动Line创建Reservation；Cancel在同一事务释放全部活动Reservation。
FINITE Capacity父行锁串行化并发Commit，数据库Trigger核对总预留不超过上限。

### 5. 数据库承担最终状态与历史防线

Initial、History、Source、Hash、Deferred Entity Revision、Price Archive和Capacity Retire
Trigger对Owner与Runtime均有效。Order、Line及Reservation不可物理删除或绕过Command修改，
COMMITTED/CANCELLED与Reservation集合的一致性在提交点验证。

### 6. Kernel与事件最小披露

Domain、Audit、Entity Revision、Outbox和Idempotency同事务。事件只携带治理身份、状态、版本
和允许的Hash，不传播客户Party、金额、数量、Reason、支付数据或外部执行载荷。

## Consequences

- 内部订单承诺可以重放、审计、并发控制并从数据库证明容量上限；
- Price与Capacity的归档/退役无法绕过开放Order或活动Reservation；
- Tenant复合约束、FORCE RLS和专用权限保持最小授权；
- 外部订单、支付、库存、发票、发运和履约必须由后续独立里程碑显式承接。

## Related

- [CW-004F-C合同](../codex/CW-004F-C-order-commitment-task.md)
- [CW-004F-C验收](../acceptance/CW-004F-C-acceptance.md)
- [ADR-021](ADR-021-cw004f-pricing-capacity.md)
