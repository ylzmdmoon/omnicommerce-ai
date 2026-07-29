# 01 — Core Entity Model

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文件固定产品身份（Product Identity）从技术设计到可售贸易单元、库存编码、
商业Offer和平台Listing的边界，防止把渠道表现误建模为内部产品身份。

## 2. 适用范围

适用于`ProductFamily`、`ProductDesign`、`ProductDesignRevision`、
`ProductModel`、`ProductVariant`、`TradeItem`、`InventoryItem / SKU`、
`Offer`、`ChannelListing`、`Bundle`、`PackagingSpecification`、
`TradeItemComposition`和`ExternalIdentifier`。

## 3. 已锁定决策

### LOCKED DECISION

- `ProductFamily`是分类与共享语义容器，不是可售商品。
- `ProductDesign`表达非品牌技术设计、配方或BOM；其正式内容由
  `ProductDesignRevision`不可变版本化。
- `ProductModel`表达品牌化商业产品。
- `ProductVariant`表达同一产品身份下明确、有限、可枚举的变体轴组合。
- `TradeItem`表达可独立定价、订购、开票或运输的贸易单元。
- `InventoryItem / SKU`是企业内部库存编码，不定义贸易身份。
- GTIN绑定`TradeItem`，不能只绑定Product Model。
- `Offer`表达卖家、市场、价格和履约等商业条件。
- `ChannelListing`表达平台展示与发布对象。
- 平台父子Listing不等于内部Product Model与Product Variant。
- 批次和序列号不是Variant。
- 适配关系不为每个适配对象创建Variant。

## 4. 核心对象及边界

```text
ProductFamily
  ├─ ProductDesign ─ ProductDesignRevision
  └─ ProductModel
       └─ ProductVariant
            ├─ TradeItem ─ ExternalIdentifier(GTIN)
            │    ├─ InventoryItem / SKU
            │    ├─ PackagingSpecification
            │    └─ TradeItemComposition
            └─ Bundle（组合贸易身份）

TradeItem + Seller + Market + Commercial Terms → Offer
Offer + Channel Marketplace → ChannelListing → ListingVersion
```

`Bundle`必须有自身贸易身份；其组成由`TradeItemComposition`引用明确的
Trade Item及数量。包装层级变化只有在形成可独立交易或物流识别的单元时才创建
新的Trade Item。

## 5. 关键状态和不变量

- Product Design Revision：`DRAFT → RELEASED → SUPERSEDED`。
- Product Model/Variant：`DRAFT → ACTIVE → SUSPENDED → RETIRED`。
- Trade Item：`DRAFT → ACTIVE → DISCONTINUED`。
- `RELEASED`Design Revision不可修改。
- 同一租户、Product Model下`variant_signature`唯一。
- 同一租户内部SKU编码唯一；不同租户可重复。
- 一个有效GTIN只能指向一个Trade Item，跨租户共享必须通过受控
  `ExternalIdentifier`归属规则处理。
- 批次、序列、仓位、库存量和实时价格不得进入Variant Signature。

## 6. 与其他模块的依赖关系

- Party/Brand/制造身份见[Party与制造](04-party-brand-and-manufacturing.md)。
- 变体属性由[Schema Registry](03-schema-and-requirement-system.md)定义。
- Product Fact作用范围见[事实与证据](02-product-fact-and-evidence.md)。
- Offer与Listing见[市场与商业](06-market-listing-and-commercial.md)。

## 7. CW-004实现范围

### CW-004 SCOPE

CW-004B实现Product Family、Design、Design Revision、Model、Variant、
Variant Axis Value和Trade Item基础表、租户约束、Release Command与Synthetic
测试。`InventoryItem / SKU`、Bundle、Packaging和Composition只在合同中保留边界，
不要求CW-004B完整实现。

## 8. 明确延后范围

### DEFERRED

- 完整Inventory、仓位、批号和序列管理；
- 多层包装、Bundle拆装和物流单位执行；
- 完整BOM/配方与制造版本；
- GTIN外部注册或校验服务；
- 平台父子Listing映射自动化。

## 9. 禁止事项

### PROHIBITED

- 用`sku`字段作为Product Variant主键或全球身份；
- 为每个国家、语言、平台、卖家、批次或适配对象复制Variant；
- 把平台Listing ID写进Product Model身份；
- 修改已`RELEASED`Revision；
- 从外部平台回写覆盖内部产品身份。

## 10. 验收或验证要点

身份判断流程：

```text
是否仅为分类/系列？ → ProductFamily
是否为非品牌技术设计？ → ProductDesign + Revision
是否为品牌化产品身份？ → ProductModel
是否为稳定且明确的变体轴组合？ → ProductVariant
是否可独立交易/开票/运输？ → TradeItem
是否只是内部库存编码？ → InventoryItem / SKU
是否只是卖家商业条件？ → Offer
是否只是渠道展示对象？ → ChannelListing
```

错误建模示例：

| 错误 | 正确 |
|---|---|
| 俄语标题不同就建新Variant | 创建Localized Content或Listing Version |
| 不同Ozon父子关系改变内部Model | 使用渠道映射，不改变Product Identity |
| 生产批次建Variant | 建Traceable Lot/Production Batch |
| 同一Trade Item不同价格建Variant | 建不同Offer Price Version |
| 每个兼容设备建Variant | 建适配关系或Attribute，不复制Variant |

### OPEN IMPLEMENTATION DETAIL

CW-004B已固定内部Code为NFKC、Trim、Uppercase后匹配
`^[A-Z][A-Z0-9._-]{0,63}$`。Variant Signature为按Attribute Definition ID排序的
Axis列表：每个Canonical JSON Value先计算SHA-256，再对ID与Value Hash列表计算
SHA-256。External Identifier当前仅允许Trade Item主体；完整Namespace Registry、
校验位解析和兼容关系表继续延期。不得合并Product Model、Product Variant、Trade
Item、SKU、Offer或Channel Listing的身份边界。

## 11. 相关文档链接

- [文档集索引](README.md)
- [总纲](00-product-intelligence-overview.md)
- [物理数据模型](11-physical-data-model.md)
- [CW-004B合同](../codex/CW-004B-party-catalog-schema-task.md)
- [CW-004E合同](../codex/CW-004E-peripheral-skeletons-task.md)
