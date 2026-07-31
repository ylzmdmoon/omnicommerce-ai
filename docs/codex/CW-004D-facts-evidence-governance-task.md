# CW-004D Product Fact、Evidence 与治理任务合同

Status: ACCEPTED — HUMAN VALIDATED 2026-07-31
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004D

## 1. 任务目的

建立 Product Fact、Evidence、明确 Revision、人工审核和数据质量治理的最小权威链路。

## 2. 前置条件

- CW-004A 的事务、RLS、幂等、事件与 Worker 基础已验收。
- CW-004B 的产品身份与 AttributeDefinition 可用。
- CW-004C 的 DocumentVersion 与 SourceAnchor 可用。

## 3. 实施范围

### CW-004 SCOPE

- FactRecord
- FactRevision
- Evidence
- EvidenceRevision
- FactEvidenceLink
- EvidenceDocumentLink
- StewardshipAssignment
- ReviewTask
- ReviewDecision
- DataQualityIssue

状态与关系必须遵循[Product Fact 与 Evidence 决策](../product-intelligence/02-product-fact-and-evidence.md)。

## 4. 数据与治理合同

- Fact 使用稳定 FactRecord 加不可变 FactRevision；Verified Revision 不得原地修改。
- Typed Value 必须与 AttributeDefinition 类型一致，并由数据库 Check Constraint 与应用校验共同保护。
- Evidence 使用稳定记录加不可变 Revision，并通过 EvidenceDocumentLink 引用明确 DocumentVersion。
- FactEvidenceLink 引用明确 FactRevision 与 EvidenceRevision，保留关系类型。
- 人工 ReviewTask 支持逐项或部分批准；并发决定通过 Aggregate Version 与 `If-Match` 保护。
- Evidence 失效产生事件，触发相关 Fact、Market Claim、Listing 与 Readiness 重新评估。
- AI Output Candidate 和 ImportCandidate 不得直接写入正式 Fact。

## 5. API 与事件合同

- 验证使用 `POST /facts/{id}/verify` 和 `POST /evidence-revisions/{id}/verify`，不得普通 `PATCH status`。
- 写操作使用 `Idempotency-Key`，并发审核使用 `If-Match`。
- Command、Audit、Entity Revision 和 Outbox 同事务。
- Integration Event 不传完整 Fact 值或文档正文。

## 6. 明确延后与禁止

### DEFERRED

完整 Market Claim 规则引擎、自动 Fact 继承、法规判断、OCR、外部检测机构集成和自动内容生成。

### PROHIBITED

- 不以最后写入覆盖 Fact 冲突。
- 不把 AI 置信度当作事实可信度。
- 不把检测结果自动提升为产品级 Fact。
- 不让 AI 自动批准、验证或晋升 Candidate。
- 不修改已验证 Revision。

## 7. 验收合同

1. Fact 使用 Record 加 Revision。
2. Typed Value Check 有效。
3. 已验证 Revision 不可修改。
4. Reviewer 支持部分批准。
5. Verified Fact 引用明确 Evidence Revision。
6. Evidence 引用明确 Document Version。
7. Evidence 失效产生事件。
8. Fact 和 Readiness 进入重新评估。
9. 并发审核只有一个成功。
10. AI Candidate 不能直接写 Fact。

## 8. 必需验证

- 覆盖全部 Fact 状态、Evidence 关系与 Review 决定。
- 验证类型约束、Revision 不可变、并发冲突、证据失效传播、租户隔离和事件脱敏。
- Prisma、Migration、OpenAPI、Secret Scan 与独立 Acceptance 通过。

## 9. 交付纪律

- 分支：`codex/cw-004d-facts-evidence`
- 独立 Migration、任务文档、Acceptance、测试报告和聚焦 Commit。
- 仅使用纯合成事实值、证据与文档。

## 10. 相关文档

- [Product Fact 与 Evidence](../product-intelligence/02-product-fact-and-evidence.md)
- [Schema 与要求系统](../product-intelligence/03-schema-and-requirement-system.md)
- [CW-004 总实施边界](../product-intelligence/12-cw-004-master-implementation-boundary.md)
- [CW-004C 合同](CW-004C-assets-import-task.md)

## 11. 实施落印

- Typed Value使用12组互斥物理列，数值为`NUMERIC(24,8)`，并保存确定性
  SHA-256 `valueHash`。
- Evidence验证时按`validUntil`写入PostgreSQL权威
  `knowledge.evidence.expire` Job；Worker幂等地产生失效和Fact重评事件。
- Review使用Active Task部分唯一约束、append-only Decision及强`If-Match`；
  `PARTIAL_APPROVE`不验证Revision，最终批准只允许专用Verify Command。
- 四条独立前向Migration建立10表、RLS、Check、Trigger、多态引用、删除保护，
  并将Tenant Policy统一到CW-004A的`platform_current_tenant_id()`。
- 第一轮审查前向Migration绑定Root与其current Revision，冻结Root、Revision与
  治理身份，执行严格状态矩阵、Link创建窗口和每Root单一Verified约束。
- Verify要求ACTIVE Tenant Actor及带版本的Active ReviewTask，在同一事务追加
  `APPROVE` Decision；Verify、Reject与Request Changes并发仅一个成功。
- 数据库从物理Typed Value重建canonical表示并校验SHA-256，实施REFERENCE v0.1
  目标白名单、Stewardship排他有效期，以及Evidence反证、取代和过期的治理传播。
- Evidence Expiry先执行Kernel Replay校验；`EXPIRED`、`SUPERSEDED`和`REJECTED`
  对新Job安全无副作用成功，`DRAFT`与`PENDING_REVIEW`稳定返回状态冲突，同Key
  不同Payload继续返回`IDEMPOTENCY_KEY_REUSED`。
- Evidence Verify以Root `FOR UPDATE`锁串行化同一Root的不同Revision；Fact重评
  以Fact Root锁串行化Issue、ReviewTask、Aggregate Version、EntityRevision和
  Outbox，关闭并发唯一约束窗口。
- 长期开发库在仓库外保留custom-format备份后，仅通过21个正式Migration重建；
  01500文件与数据库Checksum一致，`LEASE_EXPIRED`残留已消失，长期库与Fresh
  21/21结构无差异。
- CW-004D已于2026-07-31完成人工验收；CW-004E与CW-004F仍明确排除且尚未开始。
