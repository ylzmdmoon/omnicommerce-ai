# 15 — Commerce Adapter Boundary

Status: LOCKED — CW-004E-E IMPLEMENTED, AWAITING HUMAN RE-REVIEW
Version: Product Intelligence Model v0.1  
Decision Date: 2026-07-31  
Implementation Milestone: CW-004E

## 1. 文档目的

固化Commerce Intent与Adapter Request的执行前治理边界，并将外部平台
执行对象明确移交CW-004F，防止“声明存在Adapter”被误解为“已经可以发布或销售”。

## 2. 适用范围

适用于`CommerceIntent`、`CommerceAdapterRequest`以及它们与Experiment Learning和
未来CW-004F执行模块的关系。

## 3. 已锁定决策

### LOCKED DECISION

- Commerce Adapter与Commerce Execution分离。
- CW-004E只定义Intent和Adapter Request治理边界，不实现外部平台API。
- `CommerceIntent`只从已接受Learning派生，但不是Learning或Verified Knowledge。
- `CommerceAdapterRequest`只表示未来接入许可，不是连接器或执行结果。
- 外部平台DTO通过Anti-Corruption Layer转换，不进入Product Knowledge。
- 能力声明不等于执行授权、连接成功或平台支持已经验证。

## 4. 核心对象及边界

```text
Accepted Experiment Learning
        ↓
CommerceIntent (governed business intent)
        ↓
CommerceAdapterRequest (future integration approval)
        ↓
CW-004F or later Commerce Execution
```

- Intent冻结Learning Revision和Experiment Snapshot身份，不复制Learning正文。
- Adapter Request保存受控Adapter Type、Operation Type和Request Schema；Schema一经创建
  不可修改。
- Provider Registry、真实Channel Account与Secret Reference仍然延期，当前Schema中不
  创建这些对象。

## 5. 关键状态和不变量

- 两个对象都是Tenant对象，必须RLS、Tenant复合约束和无Tenant默认拒绝。
- Intent只允许`PROPOSED → PENDING_REVIEW → APPROVED/REJECTED`以及Approved归档。
- Adapter Request只允许`DRAFT → READY → SUBMITTED → ACCEPTED/REJECTED`及Accepted关闭。
- `ACCEPTED`和`COMPLETED`都不得解释为已连接、同步、发布或执行。
- Snapshot、正文、Reason与Request Schema受到数据库历史Trigger保护，两个对象禁止
  物理删除。
- 数据库Initial INSERT Trigger强制Intent从`PROPOSED/v1`、Adapter Request从
  `DRAFT/v1`开始，禁止直接写入伪造审核状态、终态或初始版本。

## 6. CW-004E与CW-004F明确边界

Commerce Adapter是集成边界（integration boundary），不是商业执行模块。

CW-004E提供Intent与Adapter Request治理合同，不提供Provider Registry、Capability
Discovery或连接执行。上述注册能力如有需要，必须由后续独立合同重新授权。

CW-004F提供：

- Listing Execution；
- Offer Management；
- Order Processing；
- Inventory Sync；
- Pricing Operations；
- Marketplace Execution。

CW-004F拥有以下写模型和行为：

```text
Offer
Listing / ListingVersion
Order
Inventory
Pricing
Payment
Advertisement
Publication
Synchronization
Marketplace execution and controlled write-back
```

因此CW-004E不得创建这些对象的Schema、API、Job、Stub执行或状态投影。

## 7. CW-004E范围

### CW-004E-E SCOPE

实现`CommerceIntent`与`CommerceAdapterRequest`、状态审批、Learning/Experiment
Snapshot Hash、Tenant隔离、Kernel事务、严格HTTP合同和零网络调用测试。该边界不注册
真实Provider，不保存Secret，也不实施连接器或执行。

## 8. 明确延后范围

### DEFERRED TO CW-004F OR LATER

OAuth/API Key交换、Connectivity Test、Webhook、Polling、Rate Limit处理、Listing、
Order、Inventory、Pricing、Payment、Advertisement、发布、同步和平台回写。

## 9. 禁止事项

### PROHIBITED

- 连接Amazon、Ozon、Shopify或其他平台API；
- 提交真实平台账号、Token、Secret或企业数据；
- 把Adapter能力声明成已验证平台能力；
- 自动发布、自动销售、自动价格或库存变更；
- 平台回写直接覆盖Product Fact；
- 在数据库事务中执行任何外部调用。

## 10. 验收或验证要点

- Learning、Intent、Adapter Request和执行身份与责任清晰；
- 两个Tenant对象强制RLS且跨Tenant引用被阻断；
- Snapshot Hash可重算，正文、Reason及Schema不进入治理摘要或事件；
- Permission只作一次性Migration快照，不持续同步；
- 测试默认阻断DNS/HTTP且证明零网络调用；
- Schema和API不存在Offer、Listing、Order、Inventory或Pricing；
- 文档不声称真实平台集成已完成。

## 11. 相关文档链接

- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [CW-004E-E Contract](../codex/CW-004E-E-commerce-boundary-task.md)
- [Market Intelligence Model](13-market-intelligence-model.md)
- [Market、Listing与Commercial历史决策](06-market-listing-and-commercial.md)
- [CW-004E Master](../codex/CW-004E-master-implementation-boundary.md)
