# 09 — Ozon连接器规范

**版本：** v0.2.0  
**适配器代码：** `OZON_RU`  
**原则：** 官方API优先、只读先行、写入受控、限流自适应、平台变化可版本化

## 1. 阶段范围

### L1 导出模式（Sprint 6首版）

- 生成Ozon字段包、Excel和素材压缩包；
- 人工在卖家后台发布；
- 回填Ozon商品ID和URL；
- 不保存Ozon密钥。

### L2 只读连接

- 获取商品状态和属性；
- 销售、曝光/搜索分析（视账户权限）；
- 库存、订单、退货和财务相关数据；
- 数据快照和对账；
- 不执行外部修改。

### L3 受控写入

- 创建/更新商品；
- 图片导入；
- 必要时更新价格和库存；
- 每次写入必须绑定人工批准和幂等键；
- 默认不覆盖后台存在但本系统未知的字段。

## 2. 授权策略

Ozon在2026年开始对新API Key实施约180天有效期并推荐稳定集成采用OAuth。连接器应同时支持：

1. OAuth私有应用：长期首选；
2. Client-Id + Api-Key：试点兼容模式；
3. 密钥到期预警和轮换；
4. Scope最小化；
5. 凭据只存Secret Manager/加密Secret表引用。

OAuth流程必须使用`state`防CSRF，并验证Redirect URI。Refresh Token如存在必须加密和可撤销。

## 3. 官方API边界

只允许调用Ozon公开允许的API域和方法。禁止：

- 自动化解析Ozon网页和内部接口；
- Selenium/Playwright模拟卖家后台操作；
- 绕过验证码、风控或IP限制；
- 使用公共VPN作为集成出口；
- 在未经许可的域进行批量爬取。

建议使用固定出口IP并记录连接器实例的IP配置。

## 4. 商品导入流程

当前官方流程要求先获取：

1. 类目树与商品类型；
2. 对应类目/类型的必填和选填属性；
3. 字典型属性值；
4. 构建商品导入请求；
5. 提交并轮询导入状态；
6. 保存平台错误并映射回内部字段。

连接器内部资源：

```text
CategoryCatalogSnapshot
AttributeDefinitionSnapshot
DictionaryValueSnapshot
OzonListingMapping
OzonImportOperation
```

类目和属性快照必须带获取时间和适配包版本，不能永远缓存。

## 5. 内部接口

```typescript
interface MarketplaceConnector {
  testConnection(): Promise<ConnectionHealth>;
  syncCatalogDefinitions(): Promise<SyncResult>;
  validateListing(input: CoreListingPackage): Promise<ValidationResult>;
  exportListing(input: CoreListingPackage): Promise<ExportArtifact>;
  createOrUpdateListing(input: ApprovedPublishCommand): Promise<ExternalOperation>;
  syncListings(cursor?: string): Promise<Page<ExternalListingSnapshot>>;
  syncMetrics(window: DateRange, cursor?: string): Promise<Page<MetricRecord>>;
  syncOrders(window: DateRange, cursor?: string): Promise<Page<OrderRecord>>;
  syncReturns(window: DateRange, cursor?: string): Promise<Page<ReturnRecord>>;
  syncFinance(window: DateRange, cursor?: string): Promise<Page<FinanceRecord>>;
}
```

核心系统不得引用Ozon SDK DTO。

## 6. 限流与重试

Ozon曾公布Seller API账户级总限流50 RPS，并在2026年为部分商品操作引入每分钟商品操作数量限制。实现必须：

- 每连接账户独立Token Bucket；
- 方法级并发限制；
- 解析429和`Retry-After`/返回提示；
- 带抖动的指数退避；
- 不在429时立即并行重试；
- 大批量写入按可用余量切块；
- 所有限制作为可更新配置和观测指标。

文档中的具体数值是当前设计基线，不得硬编码为永久常量。

## 7. 幂等和对账

### 7.1 创建/更新

内部唯一键：

```text
connection_id + internal_sku + listing_package_version
```

每次外部操作保存请求哈希。超时后先查询平台状态，再决定是否重试，避免重复创建。

### 7.2 对账

每日或手工运行：

- 内部SKU与Ozon offer_id；
- 商品状态；
- 标题和关键属性；
- 价格/库存（启用时）；
- 最近同步时间；
- 未知外部变更。

未知外部变更标记`DRIFT_DETECTED`，不得自动覆盖。

## 8. 数据同步

- 使用cursor/offset按官方方法要求分页；
- 原始响应进行短期加密存档或保留哈希及必要字段；
- 同步水位按连接器、资源和账户保存；
- 窗口有重叠，依靠外部ID和更新时间幂等去重；
- 时区统一存UTC，展示按项目时区。

## 9. 错误分类

```text
AUTH_EXPIRED
AUTH_SCOPE_INSUFFICIENT
RATE_LIMITED
VALIDATION_ERROR
CATEGORY_CHANGED
ATTRIBUTE_CHANGED
DOCUMENT_REQUIRED
MODERATION_REJECTED
NOT_FOUND
REMOTE_CONFLICT
REMOTE_UNAVAILABLE
UNKNOWN_REMOTE_ERROR
```

平台原始错误脱敏保存，UI显示可操作解释和关联字段。

## 10. 写入安全闸门

执行写操作时再次验证：

- 商品包状态APPROVED；
- 最新合规评估PASS或允许条件已满足；
- 俄语、财务和最终审批完成；
- 连接器Scope允许；
- 适配包和类目定义未过期；
- 幂等键未执行；
- 不存在项目级Emergency Stop。

## 11. Emergency Stop

管理员可按：

- 组织；
- Ozon连接；
- 项目；
- 操作类型

暂停外部写入。暂停不影响只读同步和内部审核。

## 12. 当前官方参考（截至2026-07-23）

1. Seller API总览：`https://dev.ozon.ru/start/40-Seller-API-API-prodavtsa-dlia-raboty-s-marketpleisom`
2. 自动导入和更新商品：`https://dev.ozon.ru/start/294-Avtomaticheskii-import-i-obnovlenie-tovarov-v-Seller-API/`
3. OAuth授权：`https://dev.ozon.ru/start/450-Protsess-OAuth-avtorizatsii-dlia-dostupa-k-Ozon-Seller-API/`
4. API Key轮换变化：`https://dev.ozon.ru/news/649-Obnovlenie-pravil-raboty-s-API-kliuchami-Vazhnye-izmeneniia-v-rabote-s-Ozon-Seller-API/`
5. 避免API封锁：`https://dev.ozon.ru/start/298-Seller-API-kak-izbezhat-blokirovok/`
6. API总RPS限制更新：`https://dev.ozon.ru/news/584-Vnedriaem-novye-limity-v-Seller-API-s-19-maia/`
7. 商品操作数量限制：`https://dev.ozon.ru/news/652-Novye-limity-na-operatsii-s-tovarami-v-Seller-API/`
