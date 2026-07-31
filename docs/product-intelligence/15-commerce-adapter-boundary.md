# 15 — Commerce Adapter Boundary

Status: LOCKED — DOCUMENTATION PHASE  
Version: Product Intelligence Model v0.1  
Decision Date: 2026-07-31  
Implementation Milestone: CW-004E

## 1. 文档目的

固化Commerce Provider、Adapter和Tenant Channel Account的注册边界，并将外部平台
执行对象明确移交CW-004F，防止“声明存在Adapter”被误解为“已经可以发布或销售”。

## 2. 适用范围

适用于`MarketplaceProvider`、`CommerceAdapter`、`ChannelAccount`以及它们与
Market、Channel、Tenant Secret引用和未来CW-004F执行模块的关系。

## 3. 已锁定决策

### LOCKED DECISION

- Commerce Adapter与Commerce Execution分离。
- CW-004E只定义Adapter边界，不实现外部平台API。
- Channel不是Marketplace Provider；Channel Account不是Channel。
- Channel Account只保存Secret Reference和授权元数据，不保存真实凭据。
- 外部平台DTO通过Anti-Corruption Layer转换，不进入Product Knowledge。
- 能力声明不等于执行授权、连接成功或平台支持已经验证。

## 4. 核心对象及边界

```text
Channel (business route)
        ↓
MarketplaceProvider (external platform identity)
        ↓
CommerceAdapter (internal capability contract + version)
        ↓
ChannelAccount (tenant-owned account + secret reference)
        ↓
CW-004F Commerce Execution
```

- Provider描述稳定平台Key、区域、版本策略和能力词汇。
- Adapter描述内部实现Key、版本、支持能力、Provider兼容性和启停声明。
- Channel Account描述Tenant账号外部引用、Market范围、请求能力、Secret版本与到期
  元数据。

## 5. 关键状态和不变量

- Provider/Adapter可采用GLOBAL平台注册，普通Tenant只读。
- Channel Account为Tenant对象，必须RLS、Tenant复合约束和无Tenant默认拒绝。
- Secret值不落库；Secret Reference与账号身份分离并可轮换。
- Adapter版本不可原地覆盖；兼容性或能力变化创建新版本。
- 当前阶段不允许`CONNECTED`、`SYNCED`或`PUBLISHED`等暗示真实调用的状态。
- 删除或禁用账号只能影响注册边界，不能伪造平台侧撤销成功。

## 6. CW-004E与CW-004F明确边界

Commerce Adapter是集成边界（integration boundary），不是商业执行模块。

CW-004E提供：

- Commerce Adapter Contract；
- Provider Registry；
- Capability Discovery。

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

未来只实现Provider、Adapter和Channel Account注册、能力白名单、Secret引用、Tenant
隔离和零网络调用测试。当前Documentation Phase不实施模型或连接器。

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

- Provider、Adapter、Channel与Channel Account身份和责任清晰；
- GLOBAL注册只读和Tenant Account隔离合同完整；
- Secret只保存引用且不进入日志、Audit、Event或响应；
- 能力词汇和Adapter版本可验证；
- 测试默认阻断DNS/HTTP且证明零网络调用；
- Schema和API不存在Offer、Listing、Order、Inventory或Pricing；
- 文档不声称真实平台集成已完成。

## 11. 相关文档链接

- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [CW-004E-E Contract](../codex/CW-004E-E-commerce-boundary-task.md)
- [Market Intelligence Model](13-market-intelligence-model.md)
- [Market、Listing与Commercial历史决策](06-market-listing-and-commercial.md)
- [CW-004E Master](../codex/CW-004E-master-implementation-boundary.md)
