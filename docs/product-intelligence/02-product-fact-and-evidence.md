# 02 — Product Fact and Evidence

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文件固定客观事实、证据、文件来源和市场声明之间的语义链，保证事实可验证、
冲突可见、修改可追踪，并阻止AI或市场推断污染权威产品知识。

## 2. 适用范围

适用于`FactRecord`、`FactRevision`、`Evidence`、`EvidenceRevision`、
`FactEvidenceLink`、`EvidenceDocumentLink`、`ProductFact`语义、`MarketClaim`、
审核任务和失效重评。

## 3. 已锁定决策

### LOCKED DECISION

```text
Evidence
   ↓
FactEvidenceLink
   ↓
Product Fact
   ↓
Market Claim
```

- Fact可作用于Family、Model、Variant、Trade Item、Manufacturing Assignment、
  Facility或Lot。
- 事实继承与覆盖必须由显式策略控制，禁止隐式“最近父级值”。
- Evidence过期触发Fact、Market Claim和Channel Listing重新评估。
- 检测结果只描述Sample与方法，不自动成为产品级Fact。
- AI置信度不等于事实可信度。
- 冲突不能采用最后写入覆盖。
- 已验证Fact不能原地修改；修正创建新Fact Revision。

## 4. 核心对象及边界

`FactRecord`保持稳定身份、Subject和Attribute；`FactRevision`保存类型化值、状态、
来源方式、有效期和Revision号。`Evidence`表达“依据是什么”，
`EvidenceRevision`保存依据的版本化判断与范围；`DocumentVersion`只是被引用的
载体。`MarketClaim`是经市场规则评估后的表达，不是Fact别名。

关系方向：

```text
DocumentVersion + SourceAnchor
  → EvidenceRevision
  → FactEvidenceLink(relation)
  → FactRevision
  → MarketClaim(country, channel, locale, purpose)
```

Evidence关系固定为：

```text
SUPPORTS
PARTIALLY_SUPPORTS
CONTRADICTS
SUPERSEDES
CONTEXT_ONLY
```

## 5. 关键状态和不变量

Fact状态：

```text
DRAFT
CANDIDATE
PENDING_REVIEW
VERIFIED
REJECTED
CONFLICTED
EXPIRED
SUPERSEDED
```

Claim判断：

```text
NOT_ASSESSED
ALLOWED
ALLOWED_WITH_QUALIFIER
REVIEW_REQUIRED
PROHIBITED
WITHDRAWN
```

不变量：

- 同一Fact Record只有一个当前Revision，但历史Revision不可删除或覆盖。
- `VERIFIED`必须引用明确Evidence Revision；Evidence关系可以包含反证。
- 发现不可调和的有效事实时状态为`CONFLICTED`，不得自动选最新值。
- Evidence失效不物理删除Fact，而是产生事件并进入重新评估。
- Fact值类型必须与Attribute Definition一致，数据库Check保证Typed Value有效。
- Candidate晋升必须记录Reviewer、Decision、Reason和源版本。

## 6. 与其他模块的依赖关系

- Attribute与Requirement来自[Schema系统](03-schema-and-requirement-system.md)。
- Document Version与Source Anchor来自[资产模型](09-assets-security-and-tenancy.md)。
- Review和Data Quality对象由CW-004D交付。
- Claim及Listing重评边界见[市场与商业](06-market-listing-and-commercial.md)。
- 失效事件遵循[事件合同](10-domain-events-and-consistency.md)。

## 7. CW-004实现范围

### CW-004 SCOPE

CW-004D实现Fact Record/Revision、Evidence/Revision、两类Link、Stewardship、
Review和Data Quality基础；支持验证Command、部分批准、冲突、失效事件和Synthetic
Document来源。CW-004F把Verified Facts和Evidence投影到Product Intelligence View。

## 8. 明确延后范围

### DEFERRED

- 完整Market Claim法规规则和食品合规结论；
- 复杂事实继承策略编辑器；
- 自动证据权重或可信度评分；
- OCR/LLM自动提取服务；
- 自动Listing撤回或发布。

## 9. 禁止事项

### PROHIBITED

- `Evidence = File`；
- AI Candidate直接写入Fact Revision或VERIFIED状态；
- 将搜索趋势、实验Learning或平台文案当作Product Fact；
- 通过普通PATCH设置`VERIFIED`；
- 删除反证、覆盖冲突或改写历史Revision；
- 用AI confidence替代审核与证据关系。

## 10. 验收或验证要点

- Typed Value Check拒绝与Attribute类型不一致的值；
- Verified Revision不可修改；
- Reviewer可以按候选字段部分批准；
- Verified Fact引用明确Evidence Revision，Evidence引用明确Document Version；
- Evidence失效产生事件，并使Fact与Readiness进入重评；
- 并发审核只有一个成功，其余返回`409 CONCURRENCY_CONFLICT`；
- AI Output Candidate不能绕过Review写入Fact。

### CW-004D IMPLEMENTATION

CW-004D已将12种Typed Value固定为互斥物理列及数据库Check，使用
`NUMERIC(24,8)`数值精度；数据库从物理值重建canonical表示并以`pgcrypto`
校验SHA-256 `valueHash`。Root/current Revision同Tenant同Root归属、严格状态矩阵、
Root与Revision身份冻结、Link创建窗口和每Root单一Verified均由数据库保护。
Evidence按`validUntil`建立PostgreSQL durable Job；失效、迟到反证和Evidence
取代会创建或复用Issue与ReviewTask并发布Fact重评事件，但不修改Fact值。
Expiry对`EXPIRED`、`SUPERSEDED`和`REJECTED`终态执行幂等无副作用成功；只有
`VERIFIED`可进入`EXPIRED`。Evidence Verify先锁定Evidence Root，同一Root的
不同Revision并发Verify只有一个成功。传播到Fact时先锁定Fact Root，再复用
Active Issue/ReviewTask并以连续Aggregate Version发布重评事件。
REFERENCE v0.1只允许当前已实现的十类Tenant目标。冲突使用`CONFLICTED`候选、
稳定Active Issue和显式解决Command，不采用最后写入覆盖。当前实现状态为
`ACCEPTED — HUMAN VALIDATED 2026-07-31`。

事实继承策略、冲突展示排序、Market Claim影响和Readiness投影仍为后续工作包；
不得原地修改Verified Revision或自动晋升。

## 11. 相关文档链接

- [文档集索引](README.md)
- [核心实体模型](01-core-entity-model.md)
- [Schema系统](03-schema-and-requirement-system.md)
- [资产与安全](09-assets-security-and-tenancy.md)
- [CW-004D合同](../codex/CW-004D-facts-evidence-governance-task.md)
