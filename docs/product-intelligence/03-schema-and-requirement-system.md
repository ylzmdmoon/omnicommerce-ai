# 03 — Schema and Requirement System

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文件定义可版本化Attribute、Schema Pack、外部Schema快照、条件要求和
Readiness解析机制，使法律、平台、行业和企业要求可追踪、可解释且不可被低优先级
规则削弱。

## 2. 适用范围

适用于`AttributeDefinition`、`AttributeRequirement`、`SchemaPack`、
`SchemaPackVersion`、`ExternalSchemaSnapshot`、`ExternalAttributeMapping`和
`RequirementResolution`。

## 3. 已锁定决策

### LOCKED DECISION

Attribute命名使用稳定命名空间，例如：

```text
core.physical.net_weight
food.ingredients.list
```

支持类型：

```text
TEXT
INTEGER
DECIMAL
BOOLEAN
DATE
DURATION
ENUM
MEASUREMENT
RANGE
LIST
STRUCTURED_JSON
REFERENCE
```

Requirement等级：

```text
REQUIRED
CONDITIONAL_REQUIRED
RECOMMENDED
OPTIONAL
PROHIBITED
NOT_APPLICABLE
```

## 4. 核心对象及边界

- `AttributeDefinition`定义稳定Key、值类型、单位维度、枚举和数据分类。
- `SchemaPack`是可复用规则集合的稳定身份。
- `SchemaPackVersion`是不可变发布版本。
- `AttributeRequirement`把Attribute、级别、适用范围和条件AST绑定到Pack Version。
- `ExternalSchemaSnapshot`保存外部平台或法规Schema的时间点快照与Hash。
- `ExternalAttributeMapping`映射内部Attribute与外部字段，不改变内部定义。
- `RequirementResolution`记录某对象在某组Pack Version下的解析结果和理由。

JSON Schema负责结构和值约束；受限JSON AST负责条件。AST只允许布尔组合、比较、
集合包含、存在性和受控引用，不允许任意代码、网络调用或数据库查询。

## 5. 关键状态和不变量

规则优先级固定为：

```text
法律禁止
> 法律强制
> 平台禁止
> 平台强制
> 安全硬约束
> 行业和类目
> 企业强制
> 平台建议
> 企业建议
> AI优化
```

- 企业规则只能加强，不能削弱法律、平台和安全规则。
- Schema Pack Version发布后不可原地修改。
- Attribute Requirement集合随Schema Pack Version冻结；只有`DRAFT`版本允许
  Requirement新增、修改、迁移或删除，`RELEASED`与`SUPERSEDED`版本均不可变。
- Requirement写入对涉及的Schema Pack Version父行取得`FOR SHARE`锁后重新验证
  `DRAFT`状态；发布更新与集合写入必须串行化，不允许在未提交发布窗口改变集合。
- 外部Schema变化必须产生新Snapshot、Diff和影响分析。
- Readiness是多维结果：完整性、证据、合规、内容、商业和操作准备度分开。
- 任一硬阻断优先于总分；禁止用高分抵消`PROHIBITED`或缺失法律必填。
- Requirement Resolution必须引用确切Pack Version和输入版本。

## 6. 与其他模块的依赖关系

- Product/Variant/Trade Item使用Attribute Definition表达可扩展属性。
- Fact Revision依据Attribute类型执行Typed Value Check。
- Market/Channel规则以Schema Pack Version解析。
- Readiness Projection消费Requirement Resolution，但不是权威规则来源。
- 外部Snapshot由Integration Adapter采集；CW-004不调用真实平台。

## 7. CW-004实现范围

### CW-004 SCOPE

CW-004B实现Attribute Definition、Schema Pack、Version和Requirement基础表、
`DRAFT -> RELEASED`发布不变量、GLOBAL/TENANT可见性及Synthetic规则Fixture。
`SUPERSEDED`仅保留枚举，本阶段不实现后续状态命令。CW-004F实现可重建
Readiness Projection，证明硬阻断优先于分数。

## 8. 明确延后范围

### DEFERRED

- 完整法规和平台Schema内容；
- External Schema自动采集、Diff UI和影响修复工作流；
- 通用规则设计器；
- 食品合规分类和Claim决策引擎；
- AI生成优化规则。

## 9. 禁止事项

### PROHIBITED

- 在条件AST中执行JavaScript、SQL、网络或任意函数；
- 原地修改已发布Schema Pack Version；
- 用企业或AI规则弱化法律、平台和安全要求；
- 把外部字段名直接变成核心领域字段；
- 用单一Readiness分数掩盖硬阻断。

## 10. 验收或验证要点

- 同一Scope内Attribute Key唯一，GLOBAL定义普通租户只读；
- TENANT定义只在当前Tenant可见，跨租户写入被RLS与复合约束阻断；
- Schema Pack发布后不可修改；
- Schema Pack发布后，其Attribute Requirement集合不可增删改；
- 条件AST只接受白名单节点，非法节点返回`422 VALIDATION_FAILED`；
- 冲突规则按固定优先级解析并输出解释；
- 删除Projection后可从Pack Version、Fact和Evidence重新计算Readiness。

### OPEN IMPLEMENTATION DETAIL

CW-004B已固定条件AST字段：布尔节点为`and/or + args`与`not + arg`；叶节点为
`exists + attribute`、比较运算`eq/ne/gt/gte/lt/lte + attribute + value`及集合
运算`in/not_in + attribute + values`。最大深度8、布尔组最多20项、集合最多
100项；禁止任意代码、网络调用和数据库查询。缓存Key和批量Requirement
Resolution仍属于后续读取优化，不在CW-004B实现。

## 11. 相关文档链接

- [文档集索引](README.md)
- [事实与证据](02-product-fact-and-evidence.md)
- [物理数据模型](11-physical-data-model.md)
- [CW-004B合同](../codex/CW-004B-party-catalog-schema-task.md)
- [CW-004F合同](../codex/CW-004F-read-model-acceptance-task.md)
