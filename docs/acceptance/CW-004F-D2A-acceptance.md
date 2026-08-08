# CW-004F-D2A Execution Profile & Credential Reference Foundation 验收记录

Status: CW-004F-D2A ACCEPTED — INDEPENDENT HUMAN REVIEW COMPLETE
Branch: `codex/cw-004f-d-adapter-dispatch`
Base: `c272d7a2f796ff7eed2f84df1f9d60971d31771a`
Date: 2026-08-08

## 1. 实施边界

新增一个Tenant模型：`CommerceExecutionProfile`。D2A只建立
`targetKey + operationKey`到固定HTTPS执行配置之间的受治理映射；没有增加Secret Resolver、
Credential Secret、网络客户端、DNS/TCP/TLS调用、HTTP Header构造、Request Builder/Response
Parser执行、Execution Attempt、Lease、Retry、Reconciliation或Worker。

系统只保存未来执行所需的固定Host、443端口、固定Path、认证模式、不透明Credential Reference、
代码注册表Key及运行时上限；本阶段仍不具备任何外部执行能力。

## 2. 状态机与配置安全边界

- 状态机为`DRAFT → READY → PENDING_REVIEW → ACTIVE/REJECTED`及
  `ACTIVE → DISABLED`；`REJECTED`和`DISABLED`为不可修改终态；
- `targetKey`、`operationKey`、`credentialRef`、`requestBuilderKey`和
  `responseParserKey`均执行NFKC、trim、lowercase及1–100位机器键约束；
- Host执行NFKC、trim、lowercase和尾随点清理，只接受最长253字符、每Label最长63字符的ASCII DNS
  Hostname；Numeric IPv4 Form正则与本地WHATWG URL Canonicalization双重拒绝Canonical及Non-canonical
  IPv4 Literal，继续拒绝IPv6 Literal、`localhost`及`.localhost/.local/.lan/.home/.internal`；
- 数据库只保存`host + port + path`，不保存Scheme或完整URL；端口由应用与数据库共同固定为443；
- Path必须以单个`/`开头，最长500字符，拒绝双斜杠、Query、Fragment、反斜杠、控制字符、Dot
  Segment、编码Dot、编码Slash、编码Backslash及编码控制字节；`%25`重复编码的上述Octet同样被拒绝；
- 认证模式仅允许`NONE`和`BEARER_TOKEN`；`NONE`强制`credentialRef = NULL`，
  `BEARER_TOKEN`强制存在合法的不透明Alias；Alias拒绝JWT形态，不能通过API提交Token、Password、
  API Key、Header、Cookie、Private Key、Certificate或其他Secret/Runtime字段；
- Runtime Limits在HTTP与数据库两层固定为：Timeout 1000–30000ms、Request Body
  1024–1048576 bytes、Response Body 1024–8388608 bytes；默认值分别为10000、262144和1048576。

## 3. Hash、History与Revision

- `contentHash`绑定全部Canonical Content，包括Endpoint、认证模式、`credentialRef`、注册表Key、
  Limits、Owner、状态及完整Review/Disable生命周期字段；NULL显式为`null`，时间为UTC ISO-8601，
  Hash为SHA-256小写十六进制；
- Command与PostgreSQL继续复用现有`canonicalJsonHash`、`cw004fa_jsonb_hash`和
  `cw004fb_timestamp_text`规范，没有引入第二套Canonicalization；
- Initial Guard强制直接INSERT只能创建`DRAFT`、`rowVersion = 1`且所有Review/Terminal字段为空，
  并由CHECK/Trigger共同验证Owner、认证组合、Host、443、Path、Limits及Hash；
- History Guard禁止DELETE，保护ID、Tenant和创建时间，要求`rowVersion`仅`+1`，冻结非DRAFT配置，
  只允许合同状态迁移，保护写入后的Reason，并强制每次重算Hash；
- `COMMERCE_EXECUTION_PROFILE` EntityRevision使用`DEFERRABLE INITIALLY DEFERRED`
  Constraint Trigger，提交前必须存在同Tenant、Entity、Version和Payload Hash完全匹配的Revision；
- Partial Unique Index保证同Tenant的`targetKey + operationKey`在开放状态中最多一个；
  `REJECTED`或`DISABLED`后允许建立替代Profile，原终态记录保持不可变。

## 4. 权限、RLS与Kernel原子性

新增三个权限：

- `commerce-execution-config:view`
- `commerce-execution-config:manage`
- `commerce-execution-config:review`

一次性权限Snapshot仅让现有`governance:manage`继承全部三个权限；Dispatch View/Manage/Review/Queue
及Order Manage均不会自动获得配置管理或复审权限。

`commerce_execution_profile`启用并强制RLS，Policy角色为`omnicommerce_app`，读写均绑定
`platform_current_tenant_id()`；复合Tenant外键约束Owner与Reviewer归属。

所有写Command继续通过`executeIdempotentKernelCommand`在同一事务写Domain、AuditEvent、
EntityRevision、OutboxEvent和IdempotencyRecord，支持Canonical Replay、同Key不同Payload冲突、
强`expectedVersion`及并发转换单Winner；失败不会留下部分Kernel记录。

## 5. 脱敏、Outbox与HTTP

Audit摘要不包含Host、Path、`credentialRef`、Review Reason或Disable Reason；EntityRevision
Change Summary同样不包含这些敏感配置值。

实现三类Outbox事件：

- `commerce.execution.profile.created.v1`
- `commerce.execution.profile.updated.v1`
- `commerce.execution.profile.status.changed.v1`

每个Payload均使用精确白名单：`id`、`targetKey`、`operationKey`、`authMode`、`status`、
`aggregateVersion`、`contentHash`。Host、Port、Path、Credential、Builder/Parser Key、Limits和Reasons
均不进入Payload。

HTTP共9个操作：Create、Patch、List、Detail、READY、SUBMIT、ACTIVATE、REJECT和DISABLE。Create要求
`Idempotency-Key`与`If-None-Match: *`，其余写操作要求`Idempotency-Key`与强`If-Match`并拒绝弱
ETag。Zod请求Schema为Strict，显式拒绝Tenant、状态、版本、Hash、生命周期、Secret及Runtime字段。

列表不返回Host、Path、`credentialRef`或Reason；详情不返回`credentialRef`，两者只暴露
`credentialConfigured: boolean`。生产目录静态No-Network Gate覆盖数据库与API实现，完整生命周期
测试将`globalThis.fetch`替换为失败桩并确认调用数为0。

## 6. 专项与回归结果

- D2A Database：18/18；Permission：2/2；HTTP：8/8；Schema：7/7；OpenAPI：5/5；
  No-Network：1/1；
- D1回归：Database 21/21；Permission 2/2；HTTP 6/6；Schema 7/7；OpenAPI 5/5；
  No-Network 1/1；
- CW-004F-C回归：Database 26/26；Permission 2/2；HTTP 7/7；Schema 7/7；OpenAPI 5/5；
- CW-004F-B Database回归：12/12；CW-004E-E Database回归：9/9；
- RLS Manifest：13/13；专项数据库回归组合共9个文件、103/103；专项API回归组合共7个文件、38/38；
- 最终全仓Unit：214/214；Integration：511/511（Database 257、API 246、Worker 7、Assets 1）。

## 7. Migration验收

- 唯一正式Migration：`20260808000100_cw004fd2a_execution_profile_foundation`；总数33→34；
- 前33个历史Migration修改数0；长期开发库升级成功，`prisma migrate status`显示34个Migration且
  Database Schema已是最新；
- Prisma Generate与Validate退出码0；
- 独立Fresh数据库34/34重放成功；Fresh Drift与长期开发库Drift均为
  `No difference detected.`；Fresh临时数据库已删除；
- Independent Review Fix 1修改唯一未接受的D2A Migration后，先将长期开发库备份到
  `/tmp/omnicommerce-cw004fd2a-fix1-before-rebuild-20260808-184700.dump`，再从空库重新应用正式34条
  Migration链；没有修改`_prisma_migrations`Checksum；
- Independent Review Fix 2再次修改同一个未接受D2A Migration后，将Fix 1重建库独立备份到
  `/tmp/omnicommerce-cw004fd2a-fix2-before-rebuild-20260808-202000.dump`，保留Fix 1备份，再次从空库
  应用正式34条Migration链；没有修改`_prisma_migrations`Checksum。

## 8. 全仓CI与Git纪律

第一次Wrapper调用错误地把项目`.env`导出到整个进程，导致`NODE_ENV=development`污染Next生产构建；
该调用在Web Build前的lint、typecheck、Unit、Integration与RLS均已通过。正常环境下单独复核Web
Build通过；随后按合同允许的最终复验精确运行`corepack pnpm ci:check`，退出码0，lint、typecheck、
Unit、Integration、RLS、build及Secret Scan全部通过。

Independent Human Review Fix 1中，首次Runtime扫描失败确认为review-script对静态禁止词的False
Positive；独立人工复审随后发现真正的Encoded Path Separator Traversal缺口。本轮已在Command、Zod和
Database CHECK三层阻断`%2f`、`%5c`、任意层级`%25`重复编码的Separator，以及`%00–%1f/%7f`
及其重复编码形式。HTTP恶意Path全部返回422且Domain、Audit、Revision、Outbox、Idempotency均无残留；
带正确Content Hash和EntityRevision Payload Hash的直接SQL Update仍由Path CHECK拒绝。

Independent Human Review Fix 2发现Non-canonical IPv4 Literal绕过。Node WHATWG URL Parser证实
`127.1`、`127.0.1`、`2130706433`、`0177.0.0.1`、`0177.1`、`0x7f000001`、
`0x7f.0.0.1`和`0x7f.1`都会规范化为`127.0.0.1`。Command与Zod现在同时执行Numeric IPv4
Form拒绝和本地URL Canonicalization一致性检查；Database CHECK独立拒绝1–4个IPv4-number
Component。`api.partner.example`、`api1.partner.example`及`123.api.example`正向测试均通过。
HTTP攻击矩阵全部返回422且无Domain/Kernel残留；使用合法DRAFT、`rowVersion = 1`、正确Content Hash
和Revision Payload Hash的直接数据库插入仍由Host CHECK拒绝。URL Parser只进行本地解析，
No-Network Gate保持通过，Credential边界未改变。

按修复合同，本轮没有重复运行D1/C/F-B/E-E回归、全仓Unit、全仓Integration、完整Build或全仓
`ci:check`；仅运行D2A Database、Schema、HTTP、No-Network及Migration/Fresh/Drift专项。

HEAD保持`c272d7a2f796ff7eed2f84df1f9d60971d31771a`，暂存区为空；未Commit、Push、创建PR或Tag，
未启动CW-004F-D2B或CW-004F-D3。
