# ADR-017：CW-004C Assets、Documents 与 Import Foundation

Status: ACCEPTED — HUMAN VALIDATED 2026-07-30  
Date: 2026-07-29

## Context

Product Intelligence必须分离二进制、逻辑资产、不可变版本和导入候选，同时保持
CW-004A事务Kernel、Tenant RLS与durable jobs，且不得在数据库事务内访问MinIO。

## Decision

本ADR设计已接受；实现经过全部前向Migration修复，并于2026-07-30完成人工验证。

1. PostgreSQL保存对象元数据、具体MinIO `versionId`、状态机、Import和Job；
   MinIO只保存Private、Versioned二进制。
2. 实施12个模型，包含经合同修订批准的`AssetSubjectLink`。
3. Object Key为`objects/{random UUID}`；不自动去重或清理。
4. API/Worker使用目标Bucket最小权限账号，Root只用于初始化。
5. Asset/Document版本、Representation、SourceAnchor和Subject Link由数据库
   append-only保护；ORIGINAL只引用ACCEPTED具体对象版本。
6. Finalize在事务外Hash/MIME Sniff，再以Kernel Command提交状态、审计、事件和Job。
7. XLSX只接受锁定模板与合成数据；Candidate不能写正式主数据。
8. 三个Handler复用PostgreSQL Lease、Heartbeat、Retry和Dead Letter。
9. StorageObject绑定字段与状态时间戳只在合法迁移首次写入并永久冻结；版本表
   插入以父对象`FOR SHARE`锁确认ACCEPTED精确版本。
10. Presigned PUT锁定服务端生成的精确Object Key，该Key由不可变数据库行绑定
    Tenant；因此未Finalize和同URL重复PUT版本在创建时即继承同一Tenant归属，
    无需客户端Tag或Finalize后补Tag。
11. Reconcile仅枚举当前Tenant已登记Key的版本，并以
    `objectKey + versionId`复合身份求差；对外只返回不可逆内部标识，孤儿应用
    24小时宽限。
12. Import永久失败及重试耗尽通过幂等Command写FAILED、Audit、Revision和Outbox。
13. `startImportBatchParsing()`在MinIO读取/解析前独立提交PARSING v2；解析完成
    或失败只从PARSING提交v3，不在数据库事务内访问MinIO或解析XLSX。
14. Storage绑定证据包含不可变`etag`和`uploaded_at`；Storage和Import状态表
    禁止同状态UPDATE并强制精确`row_version + 1`。Import Row/Issue追加只读，
    Candidate来源、Payload与Hash永久冻结。
15. Finalize幂等结果保存原HTTP语义；成功和三类失败Replay均在MinIO访问前恢复，
    分别保持`202`或稳定`422`，且不重复写Kernel附属记录。
16. CW-004C禁止物理删除StorageObject、ImportBatch和ImportCandidate；Owner与
    Runtime Role均受数据库DELETE Trigger保护，Retention Cleanup延后到独立的
    审计化Command。

## Consequences

对象重写不改变已绑定版本；失败状态和导入来源可审计、可重放。MinIO与
PostgreSQL采用显式最终一致流程。生产杀毒、OCR、Rights、Evidence和自动主数据
晋升延后。

## Migration

`20260729000500_cw004c_assets_import_foundation`是独立前向Migration，不修改
CW-001至CW-004B历史Migration。应用后发现的多表Trigger字段解析问题由
`20260729000600_cw004c_accepted_storage_trigger_fix`前向修复，不回改已应用SQL。
第一轮审查继续追加`20260729000700_cw004c_review_hardening`；
应用后发现的共享Trigger按表解析与拒绝态MIME证据约束分别由
`20260729000800_cw004c_storage_trigger_dispatch_fix`和
`20260729000900_cw004c_rejected_mime_evidence_fix`前向修正。
第二轮审查继续以前向
`20260729001000_cw004c_second_review_hardening`增加对象ETag/上传时间、
Storage/Import数据库不变量及append-only解析结果保护；既有五个CW-004C
Migration均未修改。
最终验收继续追加
`20260730001100_cw004c_final_acceptance_hardening`，以数据库Trigger禁止三类
权威记录物理删除；此前16个正式Migration均未修改。

## Related

- [CW-004C合同](../codex/CW-004C-assets-import-task.md)
- [CW-004C验收](../acceptance/CW-004C-acceptance.md)
- [资产、安全与租户](../product-intelligence/09-assets-security-and-tenancy.md)
