# CW-004C 资产、文档与导入任务合同

Status: LOCKED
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
- Document
- DocumentVersion
- DocumentRepresentation
- SourceAnchor
- ImportBatch
- ImportRow
- ImportCandidate
- ImportIssue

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
- Hash 或结构校验失败使用 `422 VALIDATION_FAILED`；并发冲突使用 `409 CONCURRENCY_CONFLICT`。
- Tenant 由服务器上下文注入，签名 URL 短时有效且只授权单一操作。

## 6. 明确延后与禁止

### DEFERRED

真实杀毒引擎、OCR 服务、视频处理、复杂格式解析、真实企业导入、跨区域复制策略和长期归档自动化。

### PROHIBITED

- 不引入真实文件、企业资料、配方、成本或凭据。
- 不原地覆盖 AssetVersion 或 DocumentVersion。
- 不将 OCR 或解析文本当作原始 Evidence。
- 不在数据库事务中执行 MinIO 上传。
- 不让 Candidate 自动晋升为正式主数据。

## 7. 验收合同

1. Hash 不匹配时拒绝 Finalize。
2. MIME 不匹配时进入隔离或拒绝。
3. Asset Version 不可覆盖。
4. 缺失对象标记 `MISSING_OBJECT`。
5. 可识别孤儿对象。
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

### OPEN IMPLEMENTATION DETAIL

允许的 MIME 清单、大小上限、签名 URL 时长、隔离保留期、孤儿宽限期和 Excel 单批限制在实施时固定。
