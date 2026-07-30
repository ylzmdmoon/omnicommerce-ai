# CW-004C Assets、Documents 与 Import Foundation 验收记录

Status: ACCEPTED — HUMAN VALIDATED 2026-07-30

Version: Product Intelligence Model v0.1  
Decision Date: 2026-07-24  
Implementation Milestone: CW-004C

## 1. 验收范围

覆盖`StorageObject`、`DigitalAsset`、`AssetVersion`、
`AssetSubjectLink`、`Document`、`DocumentVersion`、
`DocumentRepresentation`、`SourceAnchor`、`ImportBatch`、`ImportRow`、
`ImportCandidate`和`ImportIssue`。`AssetSubjectLink`由主窗口批准为第12个
CW-004C模型；CW-004D至F对象未实施。

## 2. 数据库与租户

- `20260729000500_cw004c_assets_import_foundation`新增12张Tenant表、复合外键、
  Check、状态Trigger和权限种子。
- `20260729000600_cw004c_accepted_storage_trigger_fix`以前向替换消除共享
  accepted-storage Trigger在Representation表解析AssetVersion专属字段的问题；
  已应用的首个Migration未被回改。
- `20260729000700_cw004c_review_hardening`冻结StorageObject精确版本与生命周期
  字段，增加Import失败字段，并为七类多态Subject建立删除RESTRICT Trigger。
- `20260729000800_cw004c_storage_trigger_dispatch_fix`保持多表Trigger按表分支
  解析；`20260729000900_cw004c_rejected_mime_evidence_fix`允许拒绝态保留安全
  检测到的MIME。所有修正均为前向Migration。
- `20260729001000_cw004c_second_review_hardening`增加`etag`与`uploaded_at`，
  禁止Storage/Import同状态或非连续版本UPDATE，冻结Import来源与解析结果；
  既有五个CW-004C Migration均未修改。
- `20260730001100_cw004c_final_acceptance_hardening`以前向DELETE Trigger禁止
  StorageObject、ImportBatch和ImportCandidate物理删除；既有16个正式
  Migration均未修改。
- 12表均`ENABLE/FORCE RLS`并绑定`omnicommerce_app` Tenant-only Policy。
- Asset/Document Version、Representation、Subject Link和Source Anchor由
  数据库Trigger禁止UPDATE和DELETE。
- ORIGINAL Representation只绑定ACCEPTED且具有具体MinIO `versionId`的对象；
  DocumentVersion与ORIGINAL Representation同事务提交。

## 3. 对象存储与状态

Bucket保持Private并启用Versioning。Root仅供`minio-init`初始化；API与Worker
仅使用目标Bucket最小权限应用账号。对象键为随机UUID，不含业务文本。

Storage状态由Trigger限制为
`PREPARED→UPLOADED→FINALIZED→QUARANTINED→SCAN_PENDING→终态`。
Finalize先读取Kernel幂等结果，再在事务外读取MinIO并校验SHA-256、大小、
Sniffed MIME及OOXML结构；`PREPARED → UPLOADED`一次写入不可变`versionId`、
`etag`、`uploadedAt`与实际Hash/Size/MIME，每个状态变化在同一事务写Audit、
EntityRevision和脱敏Outbox。Presigned PUT锁定服务端生成、不可变Tenant行拥有的
精确Object Key，未Finalize和重复PUT版本在上传时即具备Tenant归属。Reconcile
仅枚举当前Tenant登记Key的版本，以`objectKey + versionId`求差；孤儿应用24小时
宽限，对外只返回不可逆内部标识，不执行删除或跨Tenant输出Key。

Finalize幂等记录按结果保存HTTP状态：`QUARANTINED`为`202`，
`HASH_MISMATCH`、`MIME_MISMATCH`和`MISSING_OBJECT`为`422`。Service在任何
MinIO调用前恢复Replay；三类失败Replay重新抛出相同稳定Problem Details，不再次
访问MinIO，也不增加Audit、Revision、Outbox、Job或Idempotency记录。

## 4. Excel与Promotion

解析器只从`Candidates`生成数据，但检查全部`.rels`的External关系、所有
Worksheet公式与100列上限，并拒绝重复ZIP Entry、普通ZIP、宏、外部链接、
密码保护、危险路径、缺失OOXML关系、50 MiB累计解压、10 MiB单Entry或100:1
压缩比超限。每行独立产生append-only Row，以及Candidate或append-only Issue；
Sheet、Row和三个相关Cell产生不可变SourceAnchor。Job重放通过业务唯一键与
Kernel Idempotency去重。

Promotion只执行`READY→PROMOTED`，要求Actor、权限、`Idempotency-Key`和强
`If-Match`；不创建或修改Product、Variant、TradeItem、Fact或Evidence。

## 5. API、Worker与事件

14个`/api/v1`端点使用严格请求Schema且不接受`organizationId`。成功Finalize和
Import返回`202`、`operationId`和`EVENTUAL`；Finalize校验失败返回并重放
`422`。Worker注册Synthetic Scan、
Reconcile及XLSX Parse并复用Lease/Heartbeat/Retry/Dead Letter。
`startImportBatchParsing()`在任何MinIO读取和解析前独立提交PARSING v2及
`ingestion.batch.parsing.v1`；HTTP在Promise Gate期间返回PARSING与`ETag "v2"`，
释放后完成或失败为v3。永久错误或重试耗尽把Batch幂等置为`FAILED`，查询返回
稳定`failureCode`和脱敏摘要。事件只含ID、版本、状态摘要和影响域，不含
Object Key、URL、正文、Excel行或Candidate Payload。

## 6. 自动验证与已知风险

2026-07-30最终验收Delta验证结果：

| 验证 | 结果 |
|---|---|
| `pnpm ci:check` | PASS |
| Unit | 60 passed |
| Integration | 85 passed（MinIO 1、Database 29、Worker 5、API/OpenAPI 50） |
| RLS Manifest | 6/6 passed；CW-004C 12表Policy快照齐全 |
| Prisma validate/status | PASS；17 migrations，up to date |
| 全新空库重放 | PASS，17/17 |
| 全新空库Schema Drift | PASS，`No difference detected.` |
| 临时数据库清理 | PASS |
| API / Worker镜像 | 均构建成功；无MinIO Root凭据引用 |
| MinIO init | 空App Key与App=Root均退出64；正确配置连续两次退出0 |
| MinIO安全 | Bucket Private，Versioning Enabled，应用账号Delete为AccessDenied |
| Secret scan / `git diff --check` | PASS |

原始CI、容器、临时数据库和本机路径日志不进入Git；本记录仅保留实际执行的命令、
退出状态、测试数量、17/17空库重放、Drift和临时库清理摘要。

不可变历史测试在长期开发库会保留随机
Synthetic Tenant历史；未来应改用每次销毁的独立测试数据库。当前正式Migration
总数为17。Synthetic Scan不可替代生产检测；StorageObject、ImportBatch和
ImportCandidate物理清理需后续独立、审计化Retention流程。

## 7. 最终人工验收

CW-004C于2026-07-30通过最终人工验收，结论为
`ACCEPTED — HUMAN VALIDATED 2026-07-30`。最终核验记录如下：

- Assets Package：9/9通过；
- Database Assets：7/7通过；
- API Assets：8/8通过；
- Worker Assets：5/5通过；
- 完整`pnpm ci:check`退出码为0；
- RLS：6/6通过；
- 正式Migration总数为17；
- 全新临时空库完成17/17 Migration重放；
- Prisma Drift结果为`No difference detected.`；
- 临时数据库成功删除；
- Finalize成功Replay保持HTTP 202；
- `HASH_MISMATCH`、`MIME_MISMATCH`和`MISSING_OBJECT`首次响应与Replay均保持
  HTTP 422；
- 失败Replay不访问MinIO，且不重复产生Audit、EntityRevision、Outbox、Job或
  Idempotency等Kernel附属记录；
- StorageObject、ImportBatch和ImportCandidate物理删除由Owner与Runtime数据库
  Trigger共同阻断；
- 原始运行日志保留在仓库外，不进入公开Git仓库；
- 验收范围未混入CW-004D至CW-004F能力，CW-004D尚未开始。
