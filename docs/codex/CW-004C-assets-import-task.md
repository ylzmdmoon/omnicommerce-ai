# CW-004C 资产、文档与导入任务合同

Status: ACCEPTED — HUMAN VALIDATED 2026-07-30
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004C

## 1. 任务目的

建立不可覆盖的资产与文档版本模型，以及使用纯合成 Excel 验证的导入候选流水线。

## 2. 前置条件

- CW-004A 已提供事务、RLS、Outbox、Idempotency 与 Worker 基础。
- CW-004B 已提供 Product 与 Trade Item 目标身份模型。
- MinIO 使用私有 Bucket，PostgreSQL 保存对象元数据和权威流程状态。

## 3. 实施范围

### CW-004 SCOPE

- StorageObject
- DigitalAsset
- AssetVersion
- AssetSubjectLink
- Document
- DocumentVersion
- DocumentRepresentation
- SourceAnchor
- ImportBatch
- ImportRow
- ImportCandidate
- ImportIssue

第一轮人工审查修复已锁定：StorageObject精确版本绑定与生命周期字段由数据库
冻结；Asset Subject删除采用数据库RESTRICT；ImportBatch永久失败保存稳定、
脱敏的失败码和摘要。

第二轮人工审查修复进一步锁定：独立`startImportBatchParsing()`在任何MinIO
读取或XLSX解析前提交`PENDING → PARSING` v2及
`ingestion.batch.parsing.v1`；完成或失败只从PARSING进入v3。
StorageObject在`PREPARED → UPLOADED`一次性绑定`versionId`、`etag`、
`uploadedAt`及实际Hash/Size/MIME，所有状态UPDATE均要求状态变化、
`rowVersion + 1`和同步`updatedAt`。Import Row/Issue为append-only，
Candidate身份与Payload不可变。

最终人工验收收口进一步锁定：成功Finalize及其Replay保持`202`；Hash、MIME和
缺失对象失败的首次调用与Replay均保持原`422`稳定Problem Details，且Replay在
MinIO访问前返回、不新增Kernel附属记录。StorageObject、ImportBatch和
ImportCandidate在CW-004C阶段均由数据库Trigger禁止物理删除；未来清理由独立、
审计化Retention Command负责。

上传流程固定为：

```text
Prepare
→ Upload
→ Finalize
→ Quarantine
→ Scan Stub
→ Accept
```

## 4. 数据与流程合同

- 二进制 StorageObject、逻辑 DigitalAsset 和不可变 AssetVersion 分离。
- DocumentVersion 明确关联 StorageObject；Evidence 后续必须引用明确的 DocumentVersion。
- Object Key 不包含业务名称，使用 SHA-256 校验完整性。
- SourceAnchor 支持 Sheet、Row、Cell 和文档位置的稳定来源锚点。
- ImportRow 独立记录解析结果；单行失败生成 ImportIssue，不回滚整个文件。
- ImportCandidate 先进入候选层，人工 Promotion 使用幂等 Command。
- 扫描只实现 Synthetic Stub，不声称具有生产恶意软件检测能力。

## 5. API、异步与错误合同

- Prepare、Finalize 与 Promotion 写操作使用 `Idempotency-Key`。
- 异步解析返回 `202 ACCEPTED`、`operationId` 和 `consistency = EVENTUAL`。
- Hash、MIME、OOXML结构或安全上限失败使用稳定`422` Problem Details；
  并发冲突使用`409 CONCURRENCY_CONFLICT`。
- Finalize在MinIO访问前重放幂等结果；相同Key不会再次访问对象存储。成功
  `QUARANTINED`重放保持`202`，`HASH_MISMATCH`、`MIME_MISMATCH`和
  `MISSING_OBJECT`重放保持原`422`稳定code。
- Tenant由服务器上下文注入。Prepare会话固定15分钟；每次签名URL TTL为
  `min(300, floor(expiresAt-now))`且至少1秒，过期重放在MinIO调用前返回409。
- Object Key由服务端随机生成、写入不可变Tenant行，并由Presigned PUT锁定精确
  Key；客户端不能替换Key或Tenant，因此同URL产生的每个未Finalize/重复PUT版本
  在上传时即归属同一Tenant。

## 6. 明确延后与禁止

### DEFERRED

真实杀毒引擎、OCR 服务、视频处理、复杂格式解析、真实企业导入、跨区域复制策略、
长期归档自动化及审计化Retention Cleanup。

### PROHIBITED

- 不引入真实文件、企业资料、配方、成本或凭据。
- 不原地覆盖 AssetVersion 或 DocumentVersion。
- 不将 OCR 或解析文本当作原始 Evidence。
- 不在数据库事务中执行 MinIO 上传。
- 不让 Candidate 自动晋升为正式主数据。
- 不物理删除StorageObject、ImportBatch或ImportCandidate来绕过归档、过期或
  后续Retention流程。

## 7. 验收合同

1. Hash 不匹配时拒绝 Finalize。
2. MIME 不匹配时进入隔离或拒绝。
3. Asset Version 不可覆盖。
4. 缺失对象标记 `MISSING_OBJECT`。
5. Reconcile只枚举当前Tenant数据库中不可变Object Key的版本，使用
   `object_key + version_id`复合身份求差，并只输出超过24小时版本的不可逆内部
   标识，不输出Key或裸versionId，也不删除对象。
6. 合成 Excel 生成 Row 与 Candidate。
7. Candidate 可追溯至 Sheet、Row 和 Cell。
8. 单行失败不回滚全文件。
9. Promotion 幂等。
10. 不引入真实文件。

## 8. 必需验证

- 使用仓库生成的最小合成 Excel、合成文档字节和合成元数据。
- 验证哈希、MIME、隔离、孤儿检测、行级失败、来源锚点、Promotion 幂等与跨 Tenant 隔离。
- Prisma、Migration、OpenAPI、Worker、Secret Scan 和独立 Acceptance 检查通过。

## 9. 交付纪律

- 分支：`codex/cw-004c-assets-import`
- 独立 Migration、任务文档、Acceptance、测试报告和聚焦 Commit。
- 测试资产必须是生成式合成数据且不含真实企业信息。

## 10. 相关文档

- [资产、安全与租户](../product-intelligence/09-assets-security-and-tenancy.md)
- [CW-004 总实施边界](../product-intelligence/12-cw-004-master-implementation-boundary.md)
- [CW-004B 合同](CW-004B-party-catalog-schema-task.md)

### LOCKED IMPLEMENTATION DETAIL

- Object Key：`objects/{random UUID}`。
- 上传签名URL不超过300秒且不超过Prepare剩余会话；下载签名URL为60秒；
  Prepare会话为15分钟。
- 通用文件上限25 MiB，Excel上限5 MiB；隔离保留7天；孤儿宽限24小时。
- Excel最多10个Sheet、5000个数据行、每Sheet 100列、单元格32768字符。
- OOXML累计解压上限50 MiB、单Entry上限10 MiB、压缩比上限100:1；所有
  Worksheet均禁止公式。
- MIME仅允许XLSX、PDF、PNG、JPEG；拒绝旧Excel、宏、外部链接、密码保护、
  压缩包、可执行文件、视频和octet-stream。
- `AssetSubjectLink`是本包获批的第12个模型，仅允许七类同Tenant Subject。
- 实施Migration：`20260729000500_cw004c_assets_import_foundation`。
- Trigger前向修复：`20260729000600_cw004c_accepted_storage_trigger_fix`。
- 第一轮审查前向迁移：
  `20260729000700_cw004c_review_hardening`、
  `20260729000800_cw004c_storage_trigger_dispatch_fix`和
  `20260729000900_cw004c_rejected_mime_evidence_fix`。
- 第二轮审查前向迁移：
  `20260729001000_cw004c_second_review_hardening`。
- 最终验收前向迁移：
  `20260730001100_cw004c_final_acceptance_hardening`。
- 最终人工验收已于2026-07-30完成；CW-004D尚未开始。
