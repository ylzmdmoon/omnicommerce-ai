# CW-004E-E Commerce Adapter Boundary 实施合同

Status: LOCKED — DOCUMENTATION PHASE  
Parent: [CW-004E Master](CW-004E-master-implementation-boundary.md)  
Decision Date: 2026-07-31

## 1. 目的

定义外部Commerce Provider、Adapter能力和Tenant Channel Account的注册边界，供
CW-004F执行层未来引用。本包不连接平台、不验证真实凭据，也不执行销售操作。

## 2. 模型归属

- `MarketplaceProvider`：平台级Provider标识、版本策略、区域和能力词汇。
- `CommerceAdapter`：内部Adapter类型、实现版本、支持能力和启停状态声明。
- `ChannelAccount`：Tenant对Provider的账号引用、市场范围、权限声明和Secret
  Reference；不保存Secret值。

`Channel`表达企业触达/销售渠道；`MarketplaceProvider`表达具体外部平台；
`ChannelAccount`表达Tenant在该Provider下的受控账号。三者不能合并。

## 3. 锁定不变量

- Commerce Adapter与Commerce Execution分离。
- Provider和Adapter注册可以是GLOBAL只读；Channel Account必须属于Tenant。
- Channel Account只保存Secret Manager引用、Key版本和到期元数据，不保存Token、
  API Key、Client Secret或Cookie正文。
- Adapter能力采用显式白名单，例如`CATALOG_READ`、`LISTING_WRITE`、
  `ORDER_READ`；能力声明不代表当前阶段允许调用。
- CW-004E禁止Connectivity Test、Token Exchange、Webhook、Polling和任何网络请求。
- 平台DTO不能进入Product Knowledge；未来回写必须经过CW-004F
  Anti-Corruption Layer和Candidate/Command边界。
- Channel Account删除、授权变更和Secret轮换必须可审计；当前只定义合同。

## 4. CW-004F所有权

以下对象和行为全部由CW-004F或更后阶段拥有：

```text
Offer
Listing / ListingVersion
Order
Inventory
Pricing
Payment
Advertisement
Publication / Synchronization / Marketplace execution
```

CW-004E-E不得创建这些表、API、Job或Stub执行逻辑。

## 5. 未来验收合同

1. Provider、Adapter、Channel和Channel Account身份独立。
2. Tenant只能读取和管理自己的Channel Account。
3. GLOBAL Provider/Adapter对普通Tenant只读。
4. Secret正文永不进入数据库、日志、Audit、事件或API响应。
5. 能力白名单、版本和市场范围可验证。
6. 测试环境阻断所有DNS/HTTP请求并证明零平台调用。
7. 不存在Listing、Order、Inventory或Pricing写模型。
8. 不引用真实Amazon、Ozon、Shopify账号或凭据。

## 6. 明确排除

Amazon、Ozon、Shopify和其他外部API；OAuth/API Key交换；Webhook；自动发布；
订单、库存、价格、支付、广告和销售执行均禁止。

## 7. 相关文档

- [Commerce Adapter Boundary](../product-intelligence/15-commerce-adapter-boundary.md)
- [Market Foundation Contract](CW-004E-B-market-foundation-task.md)
- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
