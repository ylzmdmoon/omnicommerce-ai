# 09 — Assets, Security and Tenancy

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文件固定二进制对象、逻辑资产、文档版本、来源锚点、媒体派生、权利记录以及
Tenant/RLS/复合约束的安全合同。

## 2. 适用范围

适用于`StorageObject`、`DigitalAsset`、`AssetVersion`、`Document`、
`DocumentVersion`、`DocumentRepresentation`、`SourceAnchor`、
`ExtractionRun`、`MediaDerivative`、`ArtworkVersion`、`RightsRecord`以及所有
租户业务表。

## 3. 已锁定决策

### LOCKED DECISION

- 二进制Storage Object、逻辑Digital Asset和Asset Version分离。
- 文件不可原地覆盖；新内容形成新Object与Version。
- MinIO Object Key不得包含业务名称。
- SHA-256用于完整性校验。
- Evidence引用明确Document Version。
- OCR是派生数据，不是原始Evidence。
- 原始媒体、批准母版和平台派生版本分层。
- AI生成媒体标识来源和真实性。
- 文件所有权与使用权分离。
- AI处理权和训练权分离。

## 4. 核心对象及边界

```text
StorageObject(bucket, opaque_key, sha256, size, mime, state)
  ← AssetVersion ← DigitalAsset
  ← DocumentRepresentation ← DocumentVersion ← Document
                              └─ SourceAnchor
  ← MediaDerivative / ArtworkVersion

RightsRecord
  ├─ ownership
  ├─ permitted use
  ├─ AI processing permission
  └─ AI training permission
```

上传状态固定为：

```text
PREPARED → UPLOADED → FINALIZED → QUARANTINED
→ SCAN_PENDING → ACCEPTED / REJECTED / MISSING_OBJECT
```

## 5. 关键状态和不变量

Tenant安全采用：

```text
Application Tenant Context
＋PostgreSQL RLS
＋Tenant Composite Constraints
```

- 所有租户业务表Tenant ID非空。
- 应用数据库角色不是Owner、Superuser或`BYPASSRLS`。
- 所有租户表`ENABLE ROW LEVEL SECURITY`和`FORCE ROW LEVEL SECURITY`。
- Policy同时配置`USING`和`WITH CHECK`。
- 外键、唯一约束和自然键包含Tenant。
- 客户端不能自行指定Tenant；事务从已认证Context设置Tenant变量。
- 查看、下载、导出、分享和AI使用分别授权。
- Secret仅保存Reference。
- MinIO使用Private Bucket和短时签名URL。
- Redis不保存正式事实。
- 日志不记录正文、Secret和完整Prompt。
- 导出必须经过Export Request。

## 6. 与其他模块的依赖关系

- CW-003注入的Tenant Context是事务Tenant的唯一调用方来源。
- CW-004A建立事务Tenant Context、RLS Manifest和CI覆盖检查。
- CW-004C建立Storage/Asset/Document/Import。
- CW-004D的Evidence Document Link引用Document Version。
- AI Context需同时校验Rights、Permission和Classification。

## 7. CW-004实现范围

### CW-004 SCOPE

- CW-004A：RLS基础、非Owner应用角色合同、Tenant事务变量和Manifest检查。
- CW-004C：Storage Object、Asset、Document、Source Anchor及Synthetic上传流程。
- 所有B—F租户表：非空Tenant ID、FORCE RLS和复合约束。
- MinIO只用本地Synthetic对象，不导入真实文件。

## 8. 明确延后范围

### DEFERRED

真实恶意软件引擎、OCR、视频转码、数字水印、完整Rights工作流、Export Request
执行、Secret Manager、生产备份调度和跨区域复制。

删除策略固定为归档、逻辑删除和物理清理分层；具体保留期延后。PostgreSQL生产
备份采用基础备份+WAL，MinIO采用版本控制+异机副本，必须定期恢复验证。

## 9. 禁止事项

### PROHIBITED

- 业务名称、企业名、产品名或邮箱进入Object Key；
- Public Bucket或永久签名URL；
- 文件原地覆盖或Document Version漂移；
- 应用角色使用Owner/Superuser/BYPASSRLS；
- 只在应用代码过滤Tenant而不启用RLS；
- 客户端通过Body/Header任意选择Tenant；
- 跨租户外键或RAG检索；
- 在Git、事件或日志保存真实文件/Secret/完整Prompt。

## 10. 验收或验证要点

- CI从Schema/Manifest比对所有租户表的ENABLE/FORCE RLS、USING和WITH CHECK；
- 无Tenant Context默认拒绝；
- Tenant A读写Tenant B均被RLS拒绝；
- Composite FK拒绝跨租户引用；
- 应用角色属性检查确认非Owner、非Superuser、非BYPASSRLS；
- Hash/MIME失败进入拒绝或隔离；
- Asset Version不可覆盖，缺失对象标记`MISSING_OBJECT`并可识别孤儿对象。

### OPEN IMPLEMENTATION DETAIL

事务级Tenant GUC名称、应用/迁移数据库角色名称、Presigned URL TTL和上传大小限制
由所属工作包固定。CW-004C负责MIME Sniffer与Scan Stub接口；CW-004A只提供其使用
的通用Background Job合同。具体限制写入CW-004C Acceptance。

## 11. 相关文档链接

- [文档集索引](README.md)
- [AI治理](08-ai-governance.md)
- [事件与一致性](10-domain-events-and-consistency.md)
- [物理数据模型](11-physical-data-model.md)
- [CW-004A合同](../codex/CW-004A-kernel-events-task.md)
- [CW-004C合同](../codex/CW-004C-assets-import-task.md)
