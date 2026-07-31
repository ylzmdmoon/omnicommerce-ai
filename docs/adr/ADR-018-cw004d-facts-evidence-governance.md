# ADR-018：CW-004D Facts、Evidence 与 Governance Foundation

Status: ACCEPTED — HUMAN VALIDATED 2026-07-31  
Date: 2026-07-30

## Context

Product Intelligence需要把客观、类型化事实与其明确证据版本连接起来，同时保留
冲突、人工审核、证据失效和数据质量历史。该能力必须复用CW-004A事务Kernel、
CW-004B产品与AttributeDefinition，以及CW-004C DocumentVersion和SourceAnchor，
且不得提前实现Market Claim、Readiness或AI候选晋升。

## Decision

1. 只实施FactRecord、FactRevision、Evidence、EvidenceRevision、
   FactEvidenceLink、EvidenceDocumentLink、StewardshipAssignment、ReviewTask、
   ReviewDecision和DataQualityIssue十个Tenant模型。
2. FactRevision使用12种互斥物理Typed Value；数据库Check与类型Trigger共同验证
   列组合、AttributeDefinition类型、Enum集合、范围、单位和确定性值Hash。
3. Fact和Evidence采用稳定Root加append-only Revision。Verified内容、来源、
   有效期、Hash及所有历史Link由数据库Trigger冻结，Owner与Runtime均不能绕过。
4. Verify是唯一最终批准入口。`PARTIAL_APPROVE`只追加字段级JSON Pointer决定；
   最终审核由行版本和强`If-Match`串行化。
5. 不同值或有效反证不采用最后写入覆盖：候选进入`CONFLICTED`，创建唯一Active
   DataQualityIssue并返回可幂等重放的`409 FACT_CONFLICT`。显式解决命令原子地
   更新旧/新Revision、当前指针、审核任务、Issue、Audit、EntityRevision和Outbox。
6. Evidence必须引用明确且匹配的DocumentVersion与SourceAnchor。验证时按
   `validUntil`创建PostgreSQL durable Job；失效只触发Issue、ReviewTask和重评事件，
   不修改Fact值，也不创建Readiness模型。
7. 十表全部`ENABLE/FORCE RLS`，绑定`omnicommerce_app` Tenant Policy；复合外键、
   多态Subject Trigger及父Subject删除Trigger共同阻断跨Tenant或悬空引用。
8. Integration Event只携带ID、Revision ID、版本、状态和影响域，不携带完整Fact
   值、文档正文、Anchor内容或审核Reason。
9. Root只能指向同Tenant、同Root的current Revision；Root、Revision、Link及治理
   身份由数据库Trigger冻结。部分唯一索引保证每个Root最多一个`VERIFIED`
   Revision，合法状态变化必须使`rowVersion`精确增加1。
10. Verify同时锁定Revision与Active ReviewTask，要求ACTIVE Tenant Member，并
    append-only写入最终`APPROVE` Decision；Verify、Reject和Request Changes并发
    只能有一个成功。
11. `valueCanonical`由数据库与物理Typed Value重新计算比对，再由`pgcrypto`
    校验SHA-256。REFERENCE v0.1只允许已实现的十类Tenant目标，并阻断跨Tenant
    引用与被引用目标删除。
12. Evidence迟到反证、取代与过期会创建或复用Issue和ReviewTask、增加Fact
    Aggregate Version，并原子写Audit、EntityRevision和脱敏Outbox；不修改已验证
    Fact值。
13. Evidence Expiry先执行Idempotency Replay校验。`EXPIRED`、`SUPERSEDED`和
    `REJECTED`对新Key返回无副作用成功；只有`VERIFIED`执行状态变化与传播，
    `DRAFT`和`PENDING_REVIEW`返回稳定状态冲突。
14. Evidence Verify先锁定Evidence Root并在锁内重读Root、目标Revision、旧
    Verified Revision和ReviewTask。同一Root的并发Verify只有一个成功，失败事务
    不产生Audit、EntityRevision、Outbox或ReviewDecision。
15. Evidence验证或到期传播影响Fact时，按Fact ID稳定顺序获取Fact Root锁；在锁内
    重读版本、创建或复用Active Issue和ReviewTask，并使用连续Aggregate Version
    写入EntityRevision与Outbox。

## Consequences

事实、证据和治理决定具有可审计、可重放且租户隔离的最小权威链路。证据失效后，
事实保持原值并进入人工重评。当前不提供Fact继承、Market Claim、Readiness、
OCR、AI抽取、自动合规或外部平台能力。

## Migration

- `20260730001200_cw004d_facts_evidence_governance`创建10表、枚举、约束、
  索引、RLS、权限种子及初始状态/历史Trigger。
- `20260730001300_cw004d_reference_and_history_hardening`以前向方式增加
  Governance多态引用校验、Product/Facility被引用Subject删除保护、
  Stewardship/ReviewTask历史删除保护及Fact来源词汇约束。
- `20260730001400_cw004d_rls_policy_alignment`以前向方式将十表Policy谓词统一为
  CW-004A接受的`platform_current_tenant_id()`函数，保持缺失Tenant默认拒绝。
- `20260730001500_cw004d_first_review_hardening`以前向方式增加Root/current归属、
  严格Revision状态机与身份冻结、Link创建状态、每Root单一Verified、数据库
  canonical Hash与REFERENCE校验、Stewardship排他区间及Data Quality Actor/Reason。

既有CW-001至CW-004C的17个已接受Migration以及CW-004D的01200、01300、01400
均未修改。正式Migration总数为21；后续缺陷只能继续追加前向Migration。

2026-07-31发现长期开发库曾加载01500早期定义。处理方式是先将custom-format
备份与Migration/Enum/函数/Trigger快照保存到仓库外，再删除长期库并仅使用上述
21个正式Migration完整重建；未使用`db push`或手工SQL修补。重建后
`LEASE_EXPIRED`残留消失，01500文件和数据库Checksum一致，长期库与Fresh
21/21数据库无结构差异。

## Human Validation

CW-004D于2026-07-31完成人工验收。验收确认十个领域模型、Evidence Expiry幂等、
Evidence Root并发Verify、Fact重评并发去重、21个正式Migration以及完整自动化
门禁均符合本ADR；CW-004E与CW-004F未混入本决策范围。

## Related

- [CW-004D任务合同](../codex/CW-004D-facts-evidence-governance-task.md)
- [CW-004D验收记录](../acceptance/CW-004D-acceptance.md)
- [Product Fact与Evidence](../product-intelligence/02-product-fact-and-evidence.md)
- [Domain Events与一致性](../product-intelligence/10-domain-events-and-consistency.md)
