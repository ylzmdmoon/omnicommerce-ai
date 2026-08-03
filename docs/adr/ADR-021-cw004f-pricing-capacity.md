# ADR-021：CW-004F Pricing与Capacity治理边界

Status: LOCKED — CW-004F-B IMPLEMENTED, AWAITING HUMAN REVIEW
Date: 2026-08-03
Implementation Milestone: CW-004F-B

## Context

CW-004F-A提供已批准内部Offer，但Offer本身不应承载金额、计价规则或可承诺产能。把这些
定义直接等同于客户报价、订单、库存或履约承诺，会提前形成未经治理的外部商业执行路径。

## Decision

### 1. Price Definition与Capacity Plan是独立治理对象

`CommercePriceDefinition`表达Offer下的内部价格定义；`CommerceCapacityPlan`表达内部
产能边界。Approved Price不是报价或支付请求，Active Capacity不是预留、库存或履约承诺。

### 2. 精确数值使用数据库原生定点类型

价格最小币种单位使用`BIGINT`，API只接受和返回十进制字符串；Capacity使用
`NUMERIC(30,6)`，API使用最多六位小数的规范字符串。禁止浮点金额和指数表示法。

### 3. 父对象身份冻结并在关键转换重验

创建时锁定`APPROVED` Offer并冻结其row version、状态、Content Hash和Catalog Snapshot
Hash。Price READY/SUBMIT/APPROVE与Capacity SUBMIT/ACTIVATE重新验证冻结身份仍有效。

### 4. 数据库承担最终治理防线

Initial、History、Hash、Deferred Entity Revision和Offer Archive Trigger对Owner与Runtime
均有效。正文、Hash、状态、审核与生命周期不能通过绕过Command的直接SQL篡改；正式记录
不得物理删除。

### 5. 锁顺序关闭父子竞争窗口

创建与状态转换先锁Offer；转换随后锁子记录；Offer归档也先锁Offer再查询开放子对象。
因此归档与创建/转换串行化，同业务Key并发由部分唯一索引保护。

### 6. Kernel与事件保持最小披露

Domain、Audit、Entity Revision、Outbox和Idempotency同事务。事件携带治理身份、状态、
版本及允许的Hash，不传播金额、Terms、Reason或上游正文。

## Consequences

- Price和Capacity可独立审核、重放、审计和验证；
- Tenant复合约束、FORCE RLS和专用权限保持最小授权；
- 后续订单、预留、库存、支付与外部执行必须由CW-004F-C/D显式承接；
- 任何内部批准都不会自动产生客户或平台承诺。

## Related

- [CW-004F-B合同](../codex/CW-004F-B-pricing-capacity-task.md)
- [CW-004F-B验收](../acceptance/CW-004F-B-acceptance.md)
- [ADR-020](ADR-020-cw004f-commercial-catalog-offer.md)
