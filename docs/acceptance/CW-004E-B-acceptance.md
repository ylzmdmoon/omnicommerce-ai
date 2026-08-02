# CW-004E-B Market Foundation 验收记录

Status: ACCEPTED
Branch: `codex/cw-004e-market-foundation`
Base: `3932e1c30c5ffbd3ddd1ae48afaf5d1daa64d2c8`
Date: 2026-08-02

## 1. 实施范围

已实现Country、Market、MarketSegment、Channel和MarketObservation五个模型，唯一前向
Migration为`20260801000400_cw004e_market_foundation`。四张Tenant表由RLS、复合FK、
Tenant Transaction与Kernel Command保护；Country对Runtime Role只读。

## 2. Observation历史

MarketObservation采用行即Revision模型。Revision 1从DRAFT创建；Superseding Command
只创建DRAFT N+1；发布N+1时在同一事务发布新行并取代旧PUBLISHED行。数据库Trigger
禁止正文UPDATE与DELETE，并验证同Tenant、同Market、同Key、连续Revision引用。

## 3. Kernel与安全

七个写Command将领域变更、AuditEvent、EntityRevision、OutboxEvent和Idempotency
Result置于同一Tenant事务。强If-Match用于Activate、Supersede和Publish。Event、
Audit与Revision摘要不含Observation正文、完整Source Reference、Metric Value、
Method、Allowed Usage、Secret或Credential。HTTP测试将`fetch`替换为拒绝实现。

## 4. API与权限

已实现合同中的15个GET/POST路由。专用权限为`market-intelligence:view`、
`market-intelligence:manage`和`market-intelligence:observe`；旧权限仅作为Migration
执行时的一次性初始映射来源。列表使用`limit/cursor`和`meta.nextCursor`，所有响应
返回强ETag与`Cache-Control: no-store`。集合与Country使用规范化`data`及
`nextCursor`的SHA-256表示ETag；版本化单资源和Command继续使用`"vN"`。

Market Database和HTTP套件分别创建唯一、字符受限的一次性PostgreSQL数据库，使用
全部26个正式Migration初始化，并在`afterAll`中断开连接后强制删除。Synthetic Country、
Tenant、User、Market和不可删除Observation不再写入长期开发库。

所有Market Integration Event均按精确字段白名单验证：Market仅含ID、版本、状态和
domain；Segment/Channel额外含Market ID；Observation仅含ID、Market ID、Revision、
版本、状态、Source Type、Observation/Collection时间和domain。Timezone在HTTP Zod和
Database Command两层离线校验，接受`UTC`及有效IANA时区并拒绝不存在的时区。

## 5. 自动验证摘要

当前定向结果：

- Database Market Foundation：16/16；
- Market HTTP：8/8；
- Market OpenAPI Contract：10/10；
- Market Request Schema：5/5；
- RLS Manifest：8/8；
- 全项目Unit：130/130；
- 全项目Integration：234/234（Assets 1、Database 117、Worker 7、API 109）；
- `pnpm ci:check`（清除外层`NODE_ENV`）：退出码0；
- Prisma generate与validate：退出码0；
- 长期库`prisma migrate status`：26个Migration，Schema up to date；
- 独立临时库25→26升级：通过，三类Role一次性权限映射精确；
- 独立临时库26/26重放：通过；
- Fresh数据库对Prisma Schema Drift：`No difference detected.`；
- 临时数据库已删除。

长期开发库已由26个正式Migration重建；00400数据库校验和与仓库文件一致。指定的
重建前备份文件在本轮复核时已不在预期路径，因而尚不能生成PostgreSQL 16
`pg_restore --list`可读性证据；不得用当前数据库的新备份冒充该历史证据。原始输出和
备份不进入Git，本文件不保存本机路径、容器ID、临时URL或原始运行日志。

## 6. 人工验收状态

第一轮人工审查修复已实施，等待人工复审。本状态不得解释为ACCEPTED。验收人需复核Migration、RLS、
Country权限、Observation Trigger、HTTP合同、事件脱敏、Fresh Replay与完整CI证据。

## 7. 明确排除

未实现真实采集、第三方Provider、Marketplace执行、Listing/Offer/Order/Inventory/
Pricing、Opportunity、Experiment、Learning、评分、自动Fact写入、AI自动Observation、
Worker采集任务、CW-004E-C/D/E或CW-004F。

## 8. 相关文档

- [实施合同](../codex/CW-004E-B-market-foundation-task.md)
- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [Market Intelligence Model](../product-intelligence/13-market-intelligence-model.md)

## Final Human Acceptance

- Accepted date: 2026-08-02
- Accepted implementation commit: `2bdc8fcb705f4743c555125e0364c622f75cad25`
- Decision: ACCEPTED
- Formal Migration count: 26
- Full unit tests: 130/130
- Full integration tests: 234/234
- RLS: 8/8
- Full CI: exit code 0
- Fresh Replay: 26/26
- Drift: No difference detected
- Historical backup absence is recorded and was not used as acceptance evidence
- Existing historical test fixtures require a separate controlled cleanup task
