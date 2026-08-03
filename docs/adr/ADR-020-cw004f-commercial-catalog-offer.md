# ADR-020：CW-004F Commercial Catalog与Offer治理边界

Status: LOCKED — CW-004F-A IMPLEMENTED, AWAITING HUMAN RE-REVIEW
Date: 2026-08-03
Implementation Milestone: CW-004F-A

## Context

CW-004E-E已经接受从Experiment Learning到Commerce Intent和Adapter Request的执行前
治理边界。内部系统还需要表达“可以进入商业目录治理的对象”和“可向客户描述的方案”，
但如果此时混入价格、库存、订单、平台Listing或Adapter执行，就会把定义、承诺和执行
错误合并，并越过后续工作包的审批边界。

## Decision

### 1. Catalog Item与Offer是独立治理对象

`CommerceCatalogItem`表示来自已批准Intent的内部可销售对象定义；`CommerceOffer`表示
基于已激活Catalog Item的内部方案定义。Catalog不是外部Listing，Offer不是价格或订单。

### 2. 来源和父对象必须冻结且可验证

Catalog冻结Intent以及可选的已完成Adapter Request版本、状态和Hash。Offer冻结Catalog
版本、状态、Source Snapshot Hash和Entity Revision Payload Hash。进入Offer READY及后续
审核时必须再次验证父Catalog仍ACTIVE且冻结身份未过期。

### 3. 状态、历史和初始写入由数据库纵深保护

两个对象均只能以`DRAFT/v1`创建。数据库Trigger保护状态矩阵、版本连续性、审核信息、
生命周期、来源、Snapshot、离开DRAFT后的正文和禁止删除；Owner与Runtime Role都不能
绕过。Catalog有开放Offer时数据库拒绝下架；数据库精确重算Catalog Source、Offer
Catalog和Offer Content Hash，并通过延迟约束要求同版本`EntityRevision`与完整Payload
Hash一致。应用Command继续提供规范化、稳定Problem Details及事务语义。

### 4. 一致锁顺序关闭并发窗口

Catalog创建先锁Intent再锁可选Adapter；Catalog转换锁Catalog；Offer创建和转换统一先锁
Catalog再锁Offer。Retire在Catalog父行锁内检查开放Offer。并发Retire/Create或
Retire/READY只能有一个治理Command提交，不会形成`RETIRED Catalog + open Offer`，也不会
让过期Snapshot进入READY。

### 5. Kernel和事件不传播敏感正文

Domain、Audit、Entity Revision、Outbox与Idempotency同事务。Revision Hash绑定完整治理
内容，Audit/Revision摘要和事件只携带对象ID、状态、版本、类型与允许的Hash，不传播详细
规格、Offer条款、Reason或上游正文。

### 6. 商业执行继续拆分

CW-004F-A不实现CW-004F-B Pricing/Capacity、CW-004F-C Order Commitment或CW-004F-D
Adapter Dispatch/External Execution。任何内部批准都不等于外部发布、交易承诺或执行。

## Consequences

- 内部商业定义可独立审核、版本化、审计和回放；
- 来源Intent与父Catalog的身份在后续审核中可重算验证；
- RLS和复合约束保持Tenant隔离；
- 后续工作包必须通过新的显式对象和Command承接商业承诺与外部副作用。

## Related

- [CW-004F-A合同](../codex/CW-004F-A-commercial-catalog-offer-task.md)
- [CW-004F-A验收](../acceptance/CW-004F-A-acceptance.md)
- [ADR-019](ADR-019-market-intelligence-ai-governance.md)
- [Market、Listing与Commercial模型](../product-intelligence/06-market-listing-and-commercial.md)
