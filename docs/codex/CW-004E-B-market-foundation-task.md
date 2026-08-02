# CW-004E-B Market Foundation 实施合同

Status: ACCEPTED
Implementation Status: ACCEPTED
Parent: [CW-004E Master](CW-004E-master-implementation-boundary.md)  
Base: `cw-004e-a-accepted-20260801` / `3932e1c30c5ffbd3ddd1ae48afaf5d1daa64d2c8`
Decision Date: 2026-08-01

## 1. 目的与边界

本包一次性建立Country、Market、MarketSegment、Channel和MarketObservation的最小
可治理闭环。Market不等于Country，Channel不等于Marketplace Provider，Observation
不等于Product Fact、Evidence、Opportunity或Verified Knowledge。本包只记录有来源、
口径、时间与使用许可的外部市场信号，不采集真实外部数据，不进行推断、评分、预测、
自动决定或Fact写入。

## 2. 物理模型

| Prisma Model | Physical table | Scope | Aggregate/History |
|---|---|---|---|
| `Country` | `market_country` | GLOBAL，只读 | 全局参考，不创建Tenant Revision |
| `Market` | `market_market` | TENANT | Aggregate，`rowVersion` |
| `MarketSegment` | `market_segment` | TENANT | Aggregate，`rowVersion` |
| `Channel` | `market_channel` | TENANT | Aggregate，`rowVersion` |
| `MarketObservation` | `market_observation` | TENANT | 每行一个不可变Revision，`rowVersion` |

四张Tenant表的`organization_id`非空，使用Tenant复合唯一键和复合外键，并
`ENABLE/FORCE ROW LEVEL SECURITY`。Policy明确绑定`omnicommerce_app`。Country不使用
Tenant RLS；`omnicommerce_app`只保留`SELECT`，显式撤销`INSERT`、`UPDATE`、
`DELETE`、`TRUNCATE`、`REFERENCES`和`TRIGGER`。

## 3. 状态机

```text
Market: DRAFT → ACTIVE → RETIRED
MarketSegment: DRAFT / ACTIVE / RETIRED
Channel: DRAFT / ACTIVE / RETIRED
MarketObservation: DRAFT → PUBLISHED → SUPERSEDED
```

CW-004E-B只开放Market的Create与Activate、Segment/Channel的Create，以及Observation
的Create、Create Superseding Revision与Publish。Market Retire、Segment/Channel
Activate/Retire均延后。普通PATCH不得直接写状态。

## 4. Observation版本语义

- `revisionNo`从1开始，`(organization_id, observation_key, revision_no)`唯一。
- Revision 1没有`supersedesObservationId`；Revision N精确引用同Tenant、同Market、
  同`observationKey`且编号为N-1的PUBLISHED行。
- Create Superseding只创建新的DRAFT Revision，不修改旧PUBLISHED Revision。
- Publish新Revision时，新行变为PUBLISHED，旧行在同一事务中变为SUPERSEDED。
- `market_observation_history_guard`禁止DELETE和正文修改；创建后只允许状态、
  `rowVersion`、`publishedAt`、`supersededAt`与`updatedAt`变化。
- `market_observation_revision_insert_guard`在数据库中验证Revision链，并锁定前一行。
- Source、Hash、Metric Decimal、Unit、Geography、Method、License、Allowed Usage、
  `observedAt`和`collectedAt`全部必填；`observedAt <= collectedAt`。

## 5. Command与Kernel原子性

实现Command：

- `createMarket`
- `activateMarket`
- `createMarketSegment`
- `createChannel`
- `createMarketObservation`
- `createSupersedingMarketObservation`
- `publishMarketObservation`

所有写入统一执行：

```text
Command → Tenant Context → Idempotency Check → Tenant Transaction
        → Domain Mutation → AuditEvent → EntityRevision → OutboxEvent
        → Idempotency Result → Commit
```

同Key同Payload返回首次结果；同Key不同Payload返回
`409 IDEMPOTENCY_KEY_REUSED`；PROCESSING返回稳定冲突。任一步失败时Domain、Audit、
Revision、Outbox和Idempotency全部回滚。Activate、Supersede和Publish要求强
`If-Match`，并发失败映射`409 CONCURRENCY_CONFLICT`或锁定的Revision冲突。

## 6. Entity Revision与脱敏

Market、Segment、Channel和每个Observation Revision均创建EntityRevision。
Observation `payloadHash`绑定完整规范化正文及身份、Revision、状态和Aggregate Version。
Audit Summary、Change Summary、Outbox与公共Command Response不包含完整
`sourceReference`、`metricValue`、`method`、`allowedUsage`、License正文或外部数据正文。

## 7. Integration Events

- `market.created.v1`
- `market.status.changed.v1`
- `market.segment.created.v1`
- `market.channel.created.v1`
- `market.observation.created.v1`
- `market.observation.revision.created.v1`
- `market.observation.published.v1`
- `market.observation.superseded.v1`

事件只携带对象ID、Market ID（适用时）、Revision、Aggregate Version、状态、允许的
来源/时间摘要和`domain=MARKET_INTELLIGENCE`。不传Observation正文、Secret或Credential。

## 8. 权限

- `market-intelligence:view`：Country和所有Market Foundation只读API。
- `market-intelligence:manage`：Market Create/Activate及Segment/Channel Create。
- `market-intelligence:observe`：Observation Create/Supersede/Publish。

Migration执行时一次性将`organization:view`映射到`view`，将`governance:manage`
映射到全部三个新权限。该映射不是持续同步；运行时Guard只使用新权限。

## 9. HTTP API

基础路径为`/api/v1`：

```text
GET  /countries
GET  /countries/{id}
POST /markets
GET  /markets
GET  /markets/{id}
POST /markets/{id}/activate
POST /markets/{id}/segments
GET  /markets/{id}/segments
POST /markets/{id}/channels
GET  /markets/{id}/channels
POST /market-observations
GET  /market-observations
GET  /market-observations/{id}
POST /market-observations/{id}/supersede
POST /market-observations/{id}/publish
```

所有POST要求`Idempotency-Key`。Activate、Supersede和Publish还要求强`If-Match`。
客户端不能提交Tenant、Actor、状态、版本或系统时间字段；Supersede也不能提交Market、
Observation Key或前一Revision ID。响应使用`data/meta`、强ETag和`no-store`。
列表以`createdAt,id`升序，`limit`默认50、最大100，使用不透明`cursor`和
`meta.nextCursor`。Country与集合ETag由规范化`data`及`nextCursor`的SHA-256确定性
生成，不包含Correlation ID，不使用弱ETag；Command及版本化单资源仍使用`"vN"`。
Market Timezone先NFKC与trim，再由HTTP和Database Command两层离线验证为`UTC`或
有效IANA时区。

## 10. 稳定错误

`MARKET_KEY_CONFLICT`、`MARKET_NOT_ACTIVE`、`MARKET_NOT_DRAFT`、
`MARKET_SEGMENT_KEY_CONFLICT`、`MARKET_CHANNEL_KEY_CONFLICT`、
`MARKET_OBSERVATION_KEY_CONFLICT`、`MARKET_OBSERVATION_NOT_DRAFT`、
`MARKET_OBSERVATION_NOT_PUBLISHED`、`MARKET_OBSERVATION_REVISION_CONFLICT`、
`INVALID_REFERENCE`、`VALIDATION_FAILED`、`CONCURRENCY_CONFLICT`、
`IDEMPOTENCY_KEY_REUSED`和`IDEMPOTENCY_IN_PROGRESS`。Problem Details不得泄漏
Prisma、SQL、约束名或Stack Trace。

## 11. Migration合同

唯一前向Migration为
`20260801000400_cw004e_market_foundation`，正式Migration总数从25增至26。
它包含五个模型、Enum、Check、索引、复合FK、Trigger、RLS、Country只读授权、
Permission及一次性Role映射。不得修改25个历史Migration，不得增加第二个Migration。

## 12. 验收

- Prisma Schema、Migration与数据库无Drift，长期库25→26和Fresh 26/26通过。
- 五个模型、四表RLS、Country只读和三个Permission可由真实PostgreSQL验证。
- 创建、状态、历史、并发、幂等、回滚、跨租户与复合引用测试通过。
- Observation完整字段、Revision链、数据库不可变、原子取代和脱敏测试通过。
- 15个HTTP端点的401/403/404/409/422、ETag、分页和严格Schema测试通过。
- Database与HTTP Market套件各自使用完整26个Migration初始化的唯一临时数据库，
  结束时强制删除，不向长期开发库写Synthetic夹具。
- 每一种Market事件的Payload Object Keys必须精确匹配第7节白名单；幂等Replay不重复事件。
- 测试级`fetch`拒绝任何外部网络；不产生Fact、Evidence、Opportunity或Catalog对象。

## 13. 明确排除

真实数据爬取、搜索趋势/竞品采集、第三方Provider、Marketplace Provider、
ChannelAccount、Listing、Offer、Order、Inventory、Pricing、Opportunity、Experiment、
Learning、评分、Fact写入、AI自动生成/接受Observation、Worker采集任务和外部网络调用。
CW-004E-C/D/E与CW-004F均未开始。

## 14. 相关文档

- [Market Intelligence Model](../product-intelligence/13-market-intelligence-model.md)
- [Physical Data Model](../product-intelligence/11-physical-data-model.md)
- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [CW-004E-B Acceptance](../acceptance/CW-004E-B-acceptance.md)

## 15. Acceptance

- Status: ACCEPTED
- Accepted date: 2026-08-02
- Accepted implementation commit: `2bdc8fcb705f4743c555125e0364c622f75cad25`
- Formal Prisma migrations: 26
- Market Database focused tests: 16/16, two consecutive passes
- Market API, Schema and OpenAPI focused tests: 23/23, two consecutive passes
- Full unit tests: 130/130
- Full integration tests: 234/234
- RLS checks: 8/8
- `pnpm ci:check`: exit code 0
- Prisma Generate: exit code 0
- Prisma Validate: exit code 0
- Prisma Migrate Status: exit code 0
- Fresh database migration replay: 26/26
- Prisma drift: No difference detected
- Country runtime access: SELECT only
- Four Tenant Market tables: ENABLE/FORCE RLS
- Market Database and HTTP tests use isolated temporary databases and remove them after execution
- Country and collection responses use deterministic strong SHA-256 representation ETags
- Market Outbox payloads use exact locked field allowlists
- Market timezone is validated at both HTTP and Database Command boundaries
- No Observation-to-Fact, Evidence, Opportunity or Catalog write path was introduced
- No real external data collection, Provider, Marketplace execution or network access was introduced
- The historical pre-rebuild dump is unavailable and is not claimed as acceptance evidence
- Existing historical long-term database fixtures are deferred to a separate controlled maintenance task
