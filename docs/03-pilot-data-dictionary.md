# 03 — 试点数据字典

**版本：** v0.1.0  
**用途：** 定义Pilot Enterprise A首轮数据采集、导入和数据库字段基线。

## 1. 字段通用规则

- 所有业务表包含`organization_id`、`project_id`、`created_at`、`updated_at`和版本字段；
- 重量、体积、温度、货币和营养值必须使用明确单位；
- 日期采用ISO 8601；
- 原始中文值与标准化俄语/英语值分别保存；
- 不覆盖历史值，使用版本或快照；
- 不确定值使用`unknown`和缺失原因，不允许AI自动补齐；
- 敏感证书、合同和成本字段按权限控制。

## 2. 企业表 `factory`

| 字段 | 类型 | 必填 | 说明 |
|---|---|---:|---|
| legal_name | text | 是 | 企业法定名称 |
| unified_credit_code | text | 是 | 中国统一社会信用代码，需加密/脱敏展示 |
| brand_names | jsonb | 否 | 品牌列表 |
| production_addresses | jsonb | 是 | 生产地址 |
| export_entity | text | 否 | 出口/收款主体 |
| certifications | jsonb | 否 | 企业级认证概览 |
| monthly_capacity | numeric | 否 | 总产能及单位 |
| contact_owner | text | 是 | 项目负责人 |

## 3. SKU主表 `sku`

| 字段 | 类型 | 必填 | 说明 |
|---|---|---:|---|
| internal_sku | text | 是 | 企业唯一SKU |
| product_name_zh | text | 是 | 中文名称 |
| product_form | enum | 是 | 食品形态，如固体、粉末、饮料等 |
| brand | text | 否 | 品牌 |
| barcode | text | 否 | EAN/GTIN等 |
| net_content_value | numeric | 是 | 净含量数值 |
| net_content_unit | text | 是 | g、kg、ml等 |
| package_count | integer | 是 | 每销售单元数量 |
| origin_country | text | 是 | 原产国 |
| status | enum | 是 | draft/active/blocked等 |

## 4. 配方版本 `formula_version`

| 字段 | 类型 | 必填 | 说明 |
|---|---|---:|---|
| sku_id | uuid | 是 | 关联SKU |
| version | text | 是 | 配方版本 |
| effective_date | date | 是 | 生效日期 |
| ingredients | jsonb | 是 | 按标签顺序保存 |
| active_components | jsonb | 否 | 活性/强化成分 |
| additives | jsonb | 否 | 添加剂与编号 |
| allergens | jsonb | 是 | 过敏原及交叉污染提示 |
| source_document_id | uuid | 是 | 企业配方依据 |
| approved_by | uuid | 是 | 企业责任人 |

## 5. 营养数据 `nutrition_fact`

- 基准量：每100g、每100ml或每份；
- 能量；
- 蛋白质、脂肪、碳水化合物；
- 糖、膳食纤维、钠/盐；
- 维生素和矿物质；
- 检测方法、实验室、报告编号、日期；
- 是否允许用于营销声明。

## 6. 包装版本 `packaging_version`

- 消费者包装尺寸和重量；
- 运输箱尺寸、重量和箱规；
- 包装材料；
- 标签语言；
- 储存温区；
- 避光、防潮、防压要求；
- 生产日期和批次打印位置；
- 包装图片；
- 防拆和密封方式。

## 7. 保质期 `shelf_life_profile`

| 字段 | 说明 |
|---|---|
| total_shelf_life_days | 总保质期 |
| min_dispatch_remaining_days | 企业最低出库剩余天数 |
| min_platform_inbound_days | 平台/仓库最低入仓剩余天数，按规则版本 |
| min_customer_delivery_days | 预计交付消费者时剩余天数 |
| storage_temp_min/max | 储存温度 |
| after_opening_rule | 开封后条件 |
| evidence_id | 稳定性或标签依据 |

## 8. 产品事实 `product_fact`

| 字段 | 说明 |
|---|---|
| fact_type | composition/nutrition/process/quality/logistics等 |
| statement | 标准事实文本 |
| value/unit | 数值和单位 |
| conditions | 适用条件 |
| evidence_ids | 支持证据 |
| allowed_markets | 可用市场 |
| allowed_channels | 可用渠道 |
| claim_risk | GREEN/AMBER/RED |
| approval_status | 审批状态 |

## 9. 证据 `evidence`

- 类型；
- 文件名和对象存储地址；
- 签发机构；
- 报告/证书编号；
- 签发和到期日期；
- 覆盖SKU/配方/批次；
- 国家和法规范围；
- 验证状态；
- 机密级别；
- OCR/人工摘录内容；
- 哈希值。

## 10. 合规评估 `compliance_assessment`

- SKU和配方版本；
- 路径F1—F6；
- Ozon适配包版本；
- 结果PASS/PASS_WITH_CONDITIONS/HOLD/BLOCK；
- 缺失文件；
- 风险标签；
- 规则命中；
- AI建议；
- 人工最终结论；
- 复审日期。

## 11. 成本场景 `cost_scenario`

| 成本项 | 示例字段 |
|---|---|
| 产品 | factory_cost |
| 包装 | consumer_packaging_cost, russian_label_cost |
| 国内段 | domestic_transport, consolidation, customs_service |
| 国际段 | cross_border_freight, insurance |
| 平台 | commission, fulfillment, storage, other_service_fee |
| 增长 | advertising_cost, promotion_discount |
| 风险 | return_reserve, expiry_writeoff, damage_reserve |
| 财务 | tax, payment_fee, fx_rate, fx_buffer |
| 合规 | certification_amortization, translation_review |

## 12. 市场快照 `market_snapshot`

- 来源和采集日期；
- 类目；
- 关键词；
- 竞品价格；
- 评分和评论数；
- 估算销量（必须标记估算）；
- 竞品卖点和差评主题；
- 物流时效；
- 促销和广告情况；
- 数据置信度。

## 13. 商品包 `listing_package`

- 目标市场和平台；
- SKU和配方版本；
- 标题；
- 属性；
- 描述；
- 配料和营养信息；
- FAQ；
- 图片清单和图中文字；
- 事实ID、证据ID；
- Prompt和模型版本；
- 合规状态；
- 语言审核状态；
- 发布状态。

## 14. 实验 `experiment`

- 假设；
- SKU；
- 内容版本；
- 价格；
- 预算；
- 库存；
- 开始/结束日期；
- 主要指标；
- 停止条件；
- 对照基线；
- 结论。

## 15. 指标观测 `metric_observation`

按日或平台周期保存：曝光、点击、CTR、加购、订单、成交金额、广告费、取消、签收、退货、退款、到期报损、贡献利润和来源。

## 16. 导入文件建议工作表

1. `enterprise`
2. `sku_master`
3. `formula`
4. `nutrition`
5. `allergen`
6. `packaging`
7. `shelf_life`
8. `cost`
9. `evidence_index`
10. `market_candidates`

实际XLSX模板在字段与真实SKU确认后单独生成。
