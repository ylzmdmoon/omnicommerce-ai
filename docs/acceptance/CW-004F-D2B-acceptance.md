# CW-004F-D2B Controlled External Execution Runtime 验收记录

Status: CW-004F-D2B ACCEPTED — INDEPENDENT HUMAN REVIEW COMPLETE

Branch: `codex/cw-004f-d2b-controlled-execution`

Base: `0f70e708e6f26e553fa266aa6579394a91c82448`

Date: 2026-08-08

Independent Human Review Fix 1 Date: 2026-08-09

## 1. 实施边界

D2B新增受控的单次外部执行能力，但没有后台Worker、轮询、自动Retry、Backoff、Reconciliation、
Compensation或Manual Resolution。真实执行只由显式HTTP操作
`POST /api/v1/commerce-execution-tickets/{id}/execute-once`触发。

一个Ticket永久最多一个`CommerceExecutionAttempt`，一个Attempt最多跨越一次外部HTTP发送边界。
Dispatch继续保持D1的`QUEUED/CANCELLED`语义；执行生命周期由Ticket和Attempt独立记录。

## 2. Ticket、Attempt与UNKNOWN

- Ticket状态扩展为`QUEUED`、`RUNNING`、`SUCCEEDED`、`FAILED`、`UNKNOWN`和`CANCELLED`；
- Attempt状态为`CLAIMED`、`IN_FLIGHT`、`SUCCEEDED`、`FAILED`和`UNKNOWN`；
- 正常版本为Ticket `v1 QUEUED → v2 RUNNING → v3 terminal`，取消为
  `v1 QUEUED → v2 CANCELLED`；
- Claim冻结ACTIVE Execution Profile的ID、版本、Content Hash、Request Builder Key和Response
  Parser Key；Claim、Dispatch、Ticket和Profile使用数据库锁序列化；
- CLAIMED Lease过期只允许Reclaim同一Attempt，更新Lease和Attempt版本，不创建第二个Attempt；
- IN_FLIGHT Lease过期永久转为`UNKNOWN / IN_FLIGHT_LEASE_EXPIRED`，不会重新发送；
- `CLAIMED → IN_FLIGHT`在独立数据库事务提交后才调用Transport。IN_FLIGHT后的Transport异常、
  不完整响应、超限、编码拒绝或Parser失败均保守进入UNKNOWN；
- Cancel与Claim采用一致锁顺序，只允许“取消且无Attempt”或“唯一Attempt且取消被拒绝”；
- IN_FLIGHT前再次锁定并验证冻结Profile仍为ACTIVE且版本/Hash未变；失效时以
  `PROFILE_NO_LONGER_ACTIVE`确定性失败，Transport调用为0。

## 3. Request Builder与请求边界

静态Registry只注册`commerce.dispatch.manifest.v1`。Builder仅使用受治理的Ticket、Dispatch和ACTIVE
Dispatch Lines，按`lineNo`稳定排序并生成Canonical JSON；相同冻结输入产生byte-for-byte相同Body和
SHA-256，不同受治理输入改变Hash。

Attempt只保存`requestBodyHash`和UTF-8字节数，不保存Request Body。超过Profile
`maxRequestBytes`时在IN_FLIGHT前以`REQUEST_TOO_LARGE`失败。Builder不读取Credential、用户Header、
客户PII或任意未治理JSON。

## 4. DNS、Credential与HTTPS Transport

DNS使用可注入Resolver并Fail Closed。阻断的IPv4网段为`0.0.0.0/8`、`10.0.0.0/8`、
`100.64.0.0/10`、`127.0.0.0/8`、`169.254.0.0/16`、`172.16.0.0/12`、
`192.0.0.0/24`、`192.0.2.0/24`、`192.168.0.0/16`、`198.18.0.0/15`、
`198.51.100.0/24`、`203.0.113.0/24`、`224.0.0.0/4`和`240.0.0.0/4`；IPv6阻断
`::/128`、`::1/128`、`::ffff:0:0/96`、`fc00::/7`、`fe80::/10`、`ff00::/8`和
`2001:db8::/32`。空结果、解析异常以及public/private混合结果均拒绝。

全部地址安全后按family/address稳定排序选定一个地址；HTTPS使用自定义Lookup固定到该地址，并在TLS
连接后复核`socket.remoteAddress`，不一致时在写Body前中止并进入UNKNOWN。

`EnvironmentCredentialResolver`只接受machine-key Alias到合法大写环境变量名的绑定；Secret限制为
1–8192 UTF-8 bytes并拒绝CR、LF和NUL。数据库仍只保存D2A的Credential Reference，不保存Secret。
Secret不进入Attempt、Audit、Revision、Outbox、Idempotency Response、API响应或应用日志。

生产网络Primitive只存在于批准的`https-transport.ts`。Transport固定为HTTPS POST、443、证书验证、
TLS 1.2以上、原始Hostname SNI、无Redirect Follow和Pinned Lookup。系统Header精确为JSON
Content-Type/Accept、`Accept-Encoding: identity`、固定User-Agent、Content-Length、
`Idempotency-Key: Ticket.id`及BEARER_TOKEN模式下的Authorization；不接受用户或Profile Header。

## 5. Response Parser与终态

静态Registry只注册`generic.reference.v1`。204返回SUCCEEDED且External Reference为空；其他2xx必须是
完整JSON响应，只从顶层`externalId`、`referenceId`、`id`或`reference`提取首个1–200字符字符串。
3xx、4xx和5xx分别映射`FAILED / REMOTE_REDIRECT`、`REMOTE_4XX`和`REMOTE_5XX`，全部不Retry。

Transport Error/Timeout、Remote Address不匹配、Response过大、非identity编码、截断以及2xx Parser
失败均映射UNKNOWN。Attempt只保存Response Status、Body Hash、字节数、允许的External Reference和
稳定Result Code，不保存Response Body、Headers、Cookie或TLS Session。

## 6. 数据库治理、RLS与权限

`commerce_execution_attempt`具备Tenant复合外键、每Ticket唯一Attempt、Initial Guard、History
Guard、Content Hash、禁止DELETE、严格状态迁移和不可变Profile快照。Attempt与Ticket使用双向
`DEFERRABLE INITIALLY DEFERRED`同步Constraint Trigger；每次业务版本变更必须存在完整
`COMMERCE_EXECUTION_ATTEMPT` EntityRevision。D1 Dispatch/Ticket Deferred Guard已扩展为接受运行中和
执行终态，但没有修改D1历史Migration。

Attempt启用并强制RLS，Policy绑定`platform_current_tenant_id()`；RLS Manifest共14项。新增权限仅为
`commerce-execution-runtime:view`和`commerce-execution-runtime:execute`，Migration Snapshot只从现有
`governance:manage`继承，不自动授予Order、Dispatch或Execution Config管理角色。

Audit与三个Outbox事件仅使用受控摘要/精确Payload；不包含Host、Path、Resolved Address、Credential
Reference、Secret、Request/Response Body、External Reference或Lease信息。

## 7. HTTP与测试结果

新增3个HTTP操作：Execute Once、Attempt Detail和Ticket Attempt Detail。写操作要求
`Idempotency-Key`、强`If-Match`和Strict Empty Body；GET与写操作分别要求专用View/Execute权限。
API资源不返回Resolved Address、Lease、Credential或Body。

- D2B Database：8/8；Permission：2/2；HTTP：10/10；
- D2B Runtime：45/45，其中Request Builder 3、DNS 19、Credential 3、Response Parser 10、
  HTTPS Transport 2、Schema 1、OpenAPI 5、Static Network/Transaction Gate 2；
- D1回归：Database 21/21；Permission 2/2；HTTP 6/6；Schema 7/7；OpenAPI 5/5；
  No-Network 1/1；
- D2A回归：Database 18/18；Permission 2/2；HTTP 8/8；Schema 7/7；OpenAPI 5/5；
  No-Network 1/1；
- RLS Manifest：14/14；
- Fix 1前最终全仓Unit：255/255；Integration：573/573（Database 269、API 296、Worker 7、
  Assets 1）；Fix 1按合同未重新运行全仓测试。

全部D2B测试使用Fake DNS Resolver、Fake Credential Resolver、Fake Transport或Mock
`node:https`，没有访问公共Internet、真实Partner API或真实Credential。

## 8. Migration、CI与Git纪律

唯一正式Migration为`20260808000200_cw004fd2b_controlled_execution_runtime`，总数34→35；前34个
历史Migration修改数0。Prisma Generate、Validate、Migrate Status及`db:migrate:check`通过；长期
开发库升级成功。独立Fresh数据库35/35重放成功，Fresh Drift与Long Drift均为
`No difference detected.`，Fresh临时数据库已删除，未修改`_prisma_migrations`Checksum。

最终只正常运行一次`corepack pnpm ci:check`，退出码0；lint、typecheck、Unit、Integration、RLS、
Build和Secret Scan全部通过，没有使用额外并发参数或无上限Worker。

HEAD保持`0f70e708e6f26e553fa266aa6579394a91c82448`，暂存区为空；未Commit、Push、创建PR或Tag，
未启动CW-004F-D3。

## 9. Independent Human Review Fix 1 — Remote HTTP Status Classification

状态保持`CW-004F-D2B IMPLEMENTED — AWAITING HUMAN RE-REVIEW`。本Fix只收紧
`response-parser.ts`的完整远端HTTP Status分类并扩展直接相关测试；没有修改Transport、DNS、
Credential Resolver、Lease、Attempt、Migration或数据库实现。

- `response.complete === false`优先返回`UNKNOWN / RESPONSE_TRUNCATED`；
- `204`返回`SUCCEEDED / REMOTE_SUCCESS`且`externalReference = null`；
- 其他2xx继续使用`generic.reference.v1` JSON Parser，不能证明结果时保持UNKNOWN；
- 3xx、4xx、5xx分别精确返回`FAILED / REMOTE_REDIRECT`、`FAILED / REMOTE_4XX`和
  `FAILED / REMOTE_5XX`；不Follow Redirect、不Retry；
- Parser专项测试10/10，明确覆盖200、204、302、400、404、500、503、Incomplete Response和
  Invalid 2xx JSON；
- D2B Runtime专项测试45/45；
- D2B HTTP Integration 10/10；302、400和500各自只有一次Transport调用，第二次Execute不增加
  调用，Ticket和唯一Attempt均保持FAILED，Result Code精确匹配，Attempt Count保持1；
- API Workspace Lint通过；API Workspace Typecheck通过；
- `git diff --check`通过；
- Migration总数仍为35，前34个历史Migration修改数0；
- 未重新运行全仓CI、全仓Unit、全仓Integration、Build、Fresh Replay、Drift、D1完整回归或
  D2A完整回归；
- 未Commit、Push、创建PR或Tag；未启动CW-004F-D3。
