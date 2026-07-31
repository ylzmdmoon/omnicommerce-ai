# CW-004D Facts、Evidence 与 Governance Foundation 验收记录

Status: ACCEPTED — HUMAN VALIDATED 2026-07-31

Version: Product Intelligence Model v0.1  
Decision Date: 2026-07-24  
Implementation Milestone: CW-004D

## 1. 验收范围

本工作包只实施`FactRecord`、`FactRevision`、`Evidence`、
`EvidenceRevision`、`FactEvidenceLink`、`EvidenceDocumentLink`、
`StewardshipAssignment`、`ReviewTask`、`ReviewDecision`和
`DataQualityIssue`十个Tenant模型。

未实施Market Claim、Market、Offer、Channel Listing、Listing Version、
Commercial、Opportunity、Experiment、AI治理对象、Product Intelligence View、
Readiness Projection、OCR、自动合规、自动发布或外部平台连接。CW-004E和
CW-004F尚未开始。

## 2. 数据库与租户边界

- `20260730001200_cw004d_facts_evidence_governance`创建十表、枚举、索引、
  Check、RLS、权限种子和初始状态/历史Trigger。
- `20260730001300_cw004d_reference_and_history_hardening`增加治理多态引用校验、
  Product/Facility被引用Subject删除保护、Stewardship/ReviewTask历史删除保护
  及Fact来源类型约束。
- `20260730001400_cw004d_rls_policy_alignment`将十表Policy统一为CW-004A
  接受的`platform_current_tenant_id()`Tenant谓词。
- `20260730001500_cw004d_first_review_hardening`增加Root/current归属、严格
  Revision状态矩阵、Root和治理身份冻结、Link创建状态、每Root单一Verified、
  canonical Hash、REFERENCE目标、Stewardship排他有效期及Data Quality
  Actor/Reason。
- 十表全部`ENABLE/FORCE RLS`，绑定`omnicommerce_app`；Tenant ID非空，
  权威引用使用Tenant复合外键或数据库多态引用Trigger。
- Revision、Link和Decision不可物理删除；Verified Fact/Evidence内容及Link
  不可更新。Owner和Runtime Role均受到数据库Trigger约束。
- 既有CW-001至CW-004C的17个已接受Migration及CW-004D的01200、01300、01400
  未修改；正式Migration总数为21。

## 3. Typed Value与事实状态

`FactRevision`使用互斥物理列表示十二类值：

| Attribute Value Type | 物理表示 |
|---|---|
| `TEXT` | `textValue` |
| `INTEGER` | `integerValue` |
| `DECIMAL` | `decimalValue NUMERIC(24,8)` |
| `BOOLEAN` | `booleanValue` |
| `DATE` | `dateValue DATE` |
| `DURATION` | `durationSeconds` |
| `ENUM` | `enumValue` |
| `MEASUREMENT` | `measurementValue + unitCode` |
| `RANGE` | `rangeMin + rangeMax + unitCode` |
| `LIST` | Array形态`jsonValue` |
| `STRUCTURED_JSON` | Object形态`jsonValue` |
| `REFERENCE` | `referenceType + referenceId` |

数据库Check和类型Trigger共同保证每个Revision只使用一种表示、类型匹配
AttributeDefinition、Range有序、Duration非负、Measurement具有单位、Enum属于
声明集合。数据库从实际物理值生成canonical JSON，要求`valueCanonical`完全
一致，并通过`pgcrypto`校验SHA-256 `valueHash`；Owner与Runtime伪造Hash均被拒绝。

Fact采用稳定Root加append-only Revision。专用Command实现
`DRAFT → CANDIDATE → PENDING_REVIEW → VERIFIED`，以及拒绝、冲突、过期和
取代边界；普通PATCH不能写入最终状态。Root只能指向同Tenant、同Root的Revision，
合法状态变化精确递增`rowVersion`，终态不能离开；部分唯一索引使每Root最多一个
Verified Revision。Evidence采用对应的严格状态矩阵。

## 4. Evidence、Review与Data Quality

Evidence采用稳定Root加append-only Revision。Verified Evidence必须至少引用一个
明确、同Tenant且相互匹配的DocumentVersion和SourceAnchor。Fact Verify必须具有
有效的`SUPPORTS`或`PARTIALLY_SUPPORTS` Evidence Revision；有效
`CONTRADICTS`关系阻断Verify并创建`CONTRADICTORY_EVIDENCE` Issue。

ReviewDecision为append-only并保存Reason。字段级决定使用JSON Pointer；
非结构化值只接受`/`。`PARTIAL_APPROVE`只把Task置为
`PARTIALLY_APPROVED`，不验证Revision；最终决定通过强`If-Match`和行版本保护，
并发最终决定仅一个成功。

Verify请求必须包含`reviewTaskId`、`reviewTaskVersion`和Reason，Actor必须是当前
Tenant的ACTIVE OrganizationMember，且同时具备Verify与`review:decide`权限。
Verify在锁定事务中追加根路径`APPROVE` Decision并关闭Task；Generic Review
Decision继续以`409 VERIFY_COMMAND_REQUIRED`拒绝APPROVE。

不同值的候选Fact不采用最后写入覆盖：候选进入`CONFLICTED`，当前Verified
Revision保持不变，创建唯一Active `FACT_VALUE_CONFLICT` Issue并返回可幂等重放
的`409 FACT_CONFLICT`。显式冲突解决原子更新Revision、当前指针、ReviewTask、
Issue、Audit、EntityRevision和Outbox。

DataQualityIssue使用稳定Code、Severity和状态；Active Issue由数据库Partial
Unique Index去重，不允许物理删除。Acknowledge保存处理Member；Resolve要求
Reason并保存处理Member、Reason和时间。Stewardship Assignment的相同Subject、
Member、Role有效区间由数据库Exclusion Constraint并发安全地禁止重叠。

REFERENCE v0.1允许PARTY、FACILITY、BRAND、PRODUCT_FAMILY、PRODUCT_DESIGN、
PRODUCT_MODEL、PRODUCT_VARIANT、TRADE_ITEM、DIGITAL_ASSET和DOCUMENT；类型必须
出现在Attribute Definition的`referenceTypes`，目标必须存在且属于当前Tenant，
被Fact Revision引用后禁止物理删除。

## 5. Evidence到期与事件

验证带`validUntil`的Evidence时，同事务创建
`knowledge.evidence.expire` durable Background Job，`availableAt`等于
`validUntil`。Worker Handler幂等执行`VERIFIED → EXPIRED`，更新Evidence Root，
写Audit、EntityRevision和Outbox，并创建或复用`EVIDENCE_EXPIRED` Issue与
ReviewTask。

Expiry Command先读取Kernel Idempotency结果。相同Key与相同Payload返回首次结果，
相同Key与不同Payload返回`409 IDEMPOTENCY_KEY_REUSED`。新的Key遇到
`EXPIRED`、`SUPERSEDED`或`REJECTED` Revision时只保存无副作用的幂等结果；
不新增Audit、EntityRevision、Outbox、Issue或ReviewTask。`DRAFT`或
`PENDING_REVIEW`仍返回`409 RESOURCE_STATE_CONFLICT`。因此旧到期Job在Revision
已经被取代时可安全完成，Worker不会错误进入Permanent Failure。

迟到`CONTRADICTS` Evidence和Evidence Revision取代同样创建或复用Fact Issue与
ReviewTask、增加Fact Aggregate Version，并写Fact Audit、EntityRevision和脱敏
Outbox。它们不改变Verified Fact值，也不会自动选择替代Evidence。

Evidence Verify先锁定`knowledge_evidence` Root，再重新读取current Revision、
目标Revision、旧Verified Revision与ReviewTask；同一Root的并发Verify只有一个
成功，失败方稳定返回`409 CONCURRENCY_CONFLICT`。Evidence传播与到期传播在处理
每个Fact前锁定`knowledge_fact_record`，在锁内重新读取版本、复用Active Issue和
ReviewTask，并以连续Fact Aggregate Version写EntityRevision和Outbox。

受影响Fact只收到`knowledge.fact.reevaluation_requested.v1`；Fact值不修改，
不创建Readiness模型。事件仅含对象ID、Revision ID、Aggregate Version、状态摘要
和影响域，不含完整Fact值、文档正文、SourceAnchor内容或Reviewer Reason。

## 6. API与并发合同

CW-004D端点统一位于`/api/v1`。Tenant只来自认证上下文；请求Schema禁止
`organizationId`。所有POST Command要求`Idempotency-Key`；Revision追加、
Submit、Verify、Expire、Review Decision、Revoke和Issue状态变化同时要求强
`If-Match`。成功响应返回强ETag和`Cache-Control: no-store`。

稳定错误使用`application/problem+json`，覆盖401、403、409、422、
`IDEMPOTENCY_KEY_REUSED`、`CONCURRENCY_CONFLICT`、`FACT_CONFLICT`和
`INVALID_REFERENCE`。

## 7. 自动验证

2026-07-31第二轮Delta实施侧验收结果：

| 验证 | 结果 |
|---|---|
| Unit | PASS，90/90；CW-004D Typed Value/Hash 26/26 |
| Database Integration | PASS，48/48；CW-004D 19/19 |
| Worker Integration | PASS，7/7；CW-004D 2/2 |
| API / OpenAPI / Project Contract | PASS，61/61；CW-004D HTTP 7/7、OpenAPI 4/4 |
| MinIO Integration | PASS，1/1 |
| 全部Integration / Contract | PASS，117/117 |
| RLS Manifest | PASS，6/6；CW-004D十表全部覆盖 |
| Lint / Typecheck / Build / Secret Scan | PASS |
| `pnpm ci:check` | PASS，退出码0 |
| Prisma validate/status | PASS；21 migrations，up to date |
| 全新空库重放 | PASS，21/21 |
| 全新空库Schema Drift | PASS，`No difference detected.` |
| 长期库→全新空库Schema Drift | PASS，`No difference detected.` |
| 01500 Checksum | PASS，文件与数据库均为`40eae5136656b8eee4c2a2c0a84eb0a6d7f0a9e7b7a1247d591313de614094f3` |
| 长期开发库重建 | PASS，备份后仅用21个正式Migration完整重建；无手工SQL修补 |
| 临时数据库清理 | PASS，删除后不存在 |
| `git diff --check` | PASS |

使用的测试数据均为随机Synthetic数据，不包含真实企业事实、证据、文档或凭据。

## 8. 最终人工验收

CW-004D于2026-07-31完成人工验收，结论为
`ACCEPTED — HUMAN VALIDATED 2026-07-31`。最终确认：

- 十个CW-004D模型全部完成，CW-004E与CW-004F能力明确排除且未开始；
- 正式Migration总数为21，全新空库完成21/21重放；
- Fresh → Prisma与Long-term → Fresh均为`No difference detected.`；
- 01500文件与数据库Checksum完全匹配；
- 长期开发数据库已在备份后仅基于正式Migration完成重建；
- Evidence Expiry幂等、Evidence Verify并发以及Fact Reevaluation并发去重通过；
- Unit 90/90、Database 48/48、Worker 7/7、API Contract 61/61、
  Integration 117/117、RLS 6/6全部通过；
- `pnpm ci:check`退出码为0；
- 原始运行日志继续保存在仓库外，未创建
  `docs/acceptance/evidence/CW-004D*`。

## 9. Known Risks

- Readiness Projection未实现。
- Market Claim未实现。
- Retention与审计化物理清理未实现。
- Fact继承未实现。
