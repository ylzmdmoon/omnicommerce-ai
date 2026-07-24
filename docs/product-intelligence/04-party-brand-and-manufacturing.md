# 04 — Party, Brand and Manufacturing

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文件把应用租户、法律/业务主体、设施、品牌、角色、协议和可执行授权分开，
确保制造、品牌、GTIN、进口和卖家责任可以按上下文与有效期表达。

## 2. 适用范围

适用于`Tenant Organization`、`Party`、`Facility`、`FacilityUnit`、`Brand`、
`TrademarkRegistration`、`PartyRoleAssignment`、`PartyRelationship`、
`Authorization`、`Agreement`、`ManufacturingAssignment`和`ChannelAccount`。

## 3. 已锁定决策

### LOCKED DECISION

- 现有`Organization`只表示应用租户，不表示所有法律主体。
- 法律主体、部门、个体经营者和外部组织统一使用`Party`。
- 工厂、仓库、实验室和办公室使用`Facility`；内部区域使用`FacilityUnit`。
- `Brand`是独立资产，不是Product Model上的自由文本。
- 品牌所有者、商标所有者、制造商、GTIN分配主体、进口商和卖家分别表达。
- 角色必须绑定上下文和有效期。
- 禁止永久布尔字段`is_manufacturer`。
- `Agreement`与可执行`Authorization`分离。
- 一个Product Design可被多个Brand和Manufacturing Assignment使用。
- 首版不进行跨租户Party自动合并。

## 4. 核心对象及边界

```text
Tenant Organization
  ├─ owns tenant-scoped Party records
  ├─ Party ─ PartyRelationship ─ Party
  │    ├─ PartyRoleAssignment(context, validity)
  │    ├─ Agreement
  │    └─ Authorization(scope, validity, revocation)
  ├─ Facility ─ FacilityUnit
  ├─ Brand ─ TrademarkRegistration
  ├─ ManufacturingAssignment
  └─ ChannelAccount
```

`Agreement`记录权利义务的法律/商业依据；`Authorization`是系统可执行的许可，
必须引用依据、授权方、被授权方、Scope、有效期和撤销状态。

## 5. 关键状态和不变量

- Party：`ACTIVE / SUSPENDED / INACTIVE`。
- Facility：`PLANNED / ACTIVE / SUSPENDED / CLOSED`。
- Brand：`DRAFT / ACTIVE / RETIRED`。
- Authorization：`DRAFT / ACTIVE / REVOKED / EXPIRED`。
- Manufacturing Assignment：`DRAFT / ACTIVE / SUSPENDED / ENDED`。
- 同一租户内部Party、Facility和Brand编码各自唯一。
- Role Assignment、Authorization和Manufacturing Assignment必须具有
  `valid_from`，`valid_to`可空但不能早于开始时间。
- Channel Account只保存Credential Reference，不保存Secret。
- 跨租户Party记录没有自动去重、共享主键或隐式关系。

## 6. 与其他模块的依赖关系

- Organization、Membership和认证协议保持
  [CW-003](../18-codex-authentication-task.md)不变。
- Product Model引用Brand；Product Design通过Manufacturing Assignment关联Party和
  Facility。
- Channel Account被Offer/Listing引用，但认证凭据归Integration治理。
- 权利证明可通过Asset/Document和Evidence关联。

## 7. CW-004实现范围

### CW-004 SCOPE

CW-004B实现Party、Facility和Brand核心骨架、租户编码、RLS和复合约束。
Facility Unit、Trademark Registration、Role/Relationship、Agreement、
Authorization、Manufacturing Assignment和Channel Account只固定接口与表归属；
Channel Account骨架由CW-004E创建。

## 8. 明确延后范围

### DEFERRED

- 法律实体KYC、工商数据同步和跨租户Party Master Data Management；
- 完整商标国家/类别生命周期；
- 合同签署、电子签名和授权工作流；
- 产能、排程、采购和ERP制造执行；
- 真实渠道凭据管理。

## 9. 禁止事项

### PROHIBITED

- 把Organization当成任意供应商、进口商或制造商；
- 使用`is_manufacturer`等永久布尔值代替角色Assignment；
- 通过名称相同自动合并跨租户Party；
- 在Channel Account表保存API Key、Token或Secret正文；
- 未经Authorization让一个Party代表另一Party发布或销售。

## 10. 验收或验证要点

- 同租户编码重复被拒绝，不同租户可使用相同代码；
- 跨租户Facility—Party、Brand—Party复合引用被数据库拒绝；
- RLS下Tenant A无法读取Tenant B的Party/Facility/Brand；
- Role和Authorization在无效时间范围内不可用于Command；
- Channel Account只有Secret Reference；
- Synthetic测试不得使用真实企业或商标。

### OPEN IMPLEMENTATION DETAIL

Party外部注册号的加密/脱敏字段布局、地址结构的国际化Schema和Authorization
Scope的最小枚举由后续工作包在不改变角色分离原则的前提下确定。

## 11. 相关文档链接

- [文档集索引](README.md)
- [核心实体模型](01-core-entity-model.md)
- [资产与安全](09-assets-security-and-tenancy.md)
- [市场与商业](06-market-listing-and-commercial.md)
- [CW-004B合同](../codex/CW-004B-party-catalog-schema-task.md)
