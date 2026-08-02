# CW-004E-C Opportunity Foundation 实施合同

Status: IMPLEMENTED — AWAITING HUMAN RE-REVIEW

Parent: [CW-004E Master](CW-004E-master-implementation-boundary.md)

Base: `cw-004e-b-accepted-20260802` / `c6f63d63694316b0360d2db3f7fe40787aa212a6`

Implementation Milestone: CW-004E-C
Decision Date: 2026-08-02

## 1. 目的与边界

本包建立可证伪、有明确版本化来源并受人工治理的商业机会基础。Opportunity用于组织
决策，不是Product Fact、Evidence、Verified Enterprise Knowledge或自动商业决定。

仅实现四个Tenant模型：

- `OpportunityCandidate`：人工或已接受AI输出提出、尚未晋升的候选；
- `OpportunityHypothesis`：由人工接受Candidate后创建的机会假设；
- `OpportunitySupportLink`：指向明确Fact、Evidence或Observation Revision的不可变关系；
- `OpportunityAssessment`：人工提交的独立评估分数及服务器生成的支持快照。

数据库变化仅使用前向Migration
`20260802000100_cw004e_opportunity_foundation`。它把正式Migration总数从26增加到27，
不修改任何历史Migration。

## 2. Candidate合同

### 2.1 来源与内容

`OpportunityCandidate.sourceType`仅允许：

- `HUMAN_PROPOSED`；
- `AI_GENERATED`。

Human Command接受Market、可选Segment、Owner、标题、假设、证伪条件和支持引用；
`organizationId`来自Tenant Context，来源、状态、版本和审核字段由服务器设置。

AI Command只接受`aiOutputCandidateId`。服务器要求目标AI Output Candidate：

- 属于当前Tenant；
- 状态为`ACCEPTED`；
- 类型为`OPPORTUNITY_PROPOSAL`；
- 未被其他Opportunity Candidate使用；
- Payload严格符合锁定的`opportunityProposal`结构。

Opportunity正文只从服务器持久化的AI Payload读取。客户端不能覆盖正文，系统不读取
Prompt、Context或模型Secret，也不调用任何模型或网络。

### 2.2 状态机与历史保护

```text
PROPOSED → PENDING_REVIEW → ACCEPTED
                          → REJECTED
PROPOSED / PENDING_REVIEW → EXPIRED
```

Candidate正文、来源、Market、Segment、Owner和初始支持集合创建后不可原地修改；数据库
Trigger强制逐次`rowVersion + 1`、合法状态转换并禁止物理删除。

## 3. Candidate接受事务

`acceptOpportunityCandidate`只允许ACTIVE Organization Member执行，并在一个Tenant
事务中原子完成：

1. `PENDING_REVIEW → ACCEPTED`；
2. 创建一个`DRAFT` Opportunity Hypothesis；
3. 创建全部初始Support Links；
4. 写入Audit Event；
5. 写入Candidate及Hypothesis Entity Revision；
6. 写入Outbox Events；
7. 完成Idempotency Result。

接受前重新验证Market、Segment、Owner及全部支持来源。任一步失败全部回滚；并发接受
只能一个成功；Replay返回同一个Hypothesis ID且不重复Kernel附属记录。

## 4. Support来源合同

Support Link只允许引用：

```text
FactRevision
EvidenceRevision
MarketObservation
```

共同要求：当前Tenant、明确`sourceVersion`和关系`SUPPORTS / CONTRADICTS /
CONTEXT_ONLY`。Fact/Evidence必须为`VERIFIED`且版本匹配；Observation必须为
`PUBLISHED`、版本匹配并与Hypothesis属于同一Market。数据库Trigger在插入时对来源取
共享锁并重复验证，关闭并发失效窗口。

Candidate及Hypothesis至少保留一条`SUPPORTS`。Support Link为append-only，禁止
UPDATE和DELETE；相同来源、版本和关系不能重复。追加Link会递增Hypothesis版本、创建
新的Hypothesis Revision，并使旧Assessment通过版本或Snapshot Hash自然失效。

稳定错误包括：

- `OPPORTUNITY_SUPPORT_REQUIRED`；
- `OPPORTUNITY_SUPPORT_DUPLICATE`；
- `OPPORTUNITY_SUPPORT_SOURCE_STALE`；
- `OPPORTUNITY_SUPPORT_VERSION_MISMATCH`；
- `INVALID_REFERENCE`。

## 5. Hypothesis合同

Hypothesis只由Candidate接受事务创建，不提供直接Create API。状态机为：

```text
DRAFT → READY_FOR_ASSESSMENT → ACTIVE
ACTIVE → SUPPORTED / NOT_SUPPORTED / INCONCLUSIVE
DRAFT / READY_FOR_ASSESSMENT / ACTIVE / 结论状态 → RETIRED
```

Tenant、Candidate、Market、Segment、Owner和假设正文创建后不可修改。数据库Trigger
强制版本、状态机、生命周期时间及人工决策Reason的一致性，并禁止物理删除。同状态
Support追加只允许在`DRAFT`、`READY_FOR_ASSESSMENT`和`ACTIVE`发生，且只能改变
`rowVersion`与`updatedAt`，不得改写生命周期时间或Reason。

进入`READY_FOR_ASSESSMENT`需要证伪条件及有效`SUPPORTS`。进入`ACTIVE`需要当前
Hypothesis Version和当前Support Snapshot对应的Assessment，且
`complianceBlocked=false`、`commercialThresholdMet=true`。结论必须由人工提交，并
使用ACTIVE版本下的新Assessment。分数不触发自动激活或自动结论。

Activate、Conclude和Retire分别持久化NFKC规范化、trim后1至2000字符的
`activationReason`、`conclusionReason`和`retirementReason`。每个Reason只能在对应
状态转换时首次写入，之后不可改写；DRAFT/READY不能携带生命周期Reason，ACTIVE必须有
Activation Reason，结论状态必须同时有Activation和Conclusion Reason，RETIRED必须有
Retirement Reason并保留此前已经发生的生命周期时间与Reason。

三个Reason只在有`opportunity:view`权限的单个Hypothesis详情响应中返回，不进入
Hypothesis列表。Reason绑定Entity Revision Payload Hash，但不得进入Audit Summary、
Revision Change Summary或Outbox Payload。Idempotency使用规范化Reason：同Key下仅空格或
Unicode兼容形式不同的等价Reason为Replay，真实内容不同则返回
`IDEMPOTENCY_KEY_REUSED`。

## 6. Assessment合同

Assessment为不可变历史，包含三个互相独立的0至100整数：

- Potential Score；
- Evidence Confidence Score；
- Execution Risk Score，0为低风险、100为高风险。

不计算综合分数。服务器在Hypothesis行锁下连续生成`assessmentNo`，保存当前
Hypothesis Version及Canonical Support Snapshot。Snapshot只包含对象ID、版本、状态和
关系，不包含Fact值、Evidence摘要、Observation正文、Metric Value、Candidate正文、
Secret或Credential。Assessment创建不改变Hypothesis状态或版本，禁止UPDATE和DELETE。

## 7. Kernel一致性

所有写Command遵循：

```text
Command → Tenant Context → Idempotency Check → Transaction
        → Domain Mutation → Audit → Entity Revision → Outbox
        → Idempotency Result → Commit
```

独立Idempotency Scope覆盖Human/AI Candidate创建、Candidate提交/接受/拒绝/过期、
Support追加、Assessment创建及Hypothesis Ready/Activate/Conclude/Retire。相同Key和
相同Payload返回原结果；相同Key不同Payload返回`IDEMPOTENCY_KEY_REUSED`；并发版本
冲突返回`CONCURRENCY_CONFLICT`。

Entity Revision覆盖Candidate每个版本、Hypothesis每个版本和Assessment创建版本1。
Support Link不单独创建Revision，追加Support产生Hypothesis Revision。

## 8. Audit、事件与脱敏

CloudEvents兼容Outbox事件：

- `opportunity.candidate.created.v1`；
- `opportunity.candidate.status.changed.v1`；
- `opportunity.hypothesis.created.v1`；
- `opportunity.support.added.v1`；
- `opportunity.assessment.created.v1`；
- `opportunity.hypothesis.status.changed.v1`。

事件仅传对象ID、Market ID、来源类型、状态、版本、关系和Domain等白名单元数据。Audit、
Revision Summary及Outbox不得包含Opportunity正文、来源正文、分数、Assessment Summary、
Candidate Review Reason、Hypothesis Lifecycle Reason、AI Payload、Secret或Credential。

## 9. Permission合同

运行时只使用四个专用Permission：

- `opportunity:view`；
- `opportunity:manage`；
- `opportunity:review`；
- `opportunity:assess`。

Migration执行时进行一次性Role映射：`organization:view`继承View；
`governance:manage`继承View、Manage和Assess；`review:decide`继承View和Review。
这是Migration时快照，不是持续同步规则；后续授权必须显式管理。

人工复核发现的长期库缺口均来自Migration完成后创建的随机CW-004D HTTP测试Role，
不是Migration映射缺陷，因此不追补权限、不增加Trigger或持续同步任务。

## 10. HTTP与OpenAPI

基础路径为`/api/v1`，共18个操作：

```text
POST /opportunity-candidates
POST /opportunity-candidates/from-ai
GET  /opportunity-candidates
GET  /opportunity-candidates/{id}
POST /opportunity-candidates/{id}/submit
POST /opportunity-candidates/{id}/accept
POST /opportunity-candidates/{id}/reject
POST /opportunity-candidates/{id}/expire

GET  /opportunity-hypotheses
GET  /opportunity-hypotheses/{id}
GET  /opportunity-hypotheses/{id}/support-links
POST /opportunity-hypotheses/{id}/support-links
GET  /opportunity-hypotheses/{id}/assessments
POST /opportunity-hypotheses/{id}/assessments
POST /opportunity-hypotheses/{id}/ready
POST /opportunity-hypotheses/{id}/activate
POST /opportunity-hypotheses/{id}/conclude
POST /opportunity-hypotheses/{id}/retire
```

写操作要求`Idempotency-Key`，版本化操作同时要求强`If-Match`。Candidate和Hypothesis
使用`"vN"` ETag；列表使用基于Canonical Response的强SHA-256 ETag。所有响应使用
`data/meta` Envelope及`Cache-Control: no-store`。请求Schema为
`additionalProperties: false`，不接受Tenant、生命周期、审核、版本、快照或时间戳字段。
Hypothesis列表不返回人工Reason；单资源详情返回三个可空Reason用于授权审计。

## 11. Tenant与RLS

四张表均满足：

- `organization_id NOT NULL`；
- Tenant复合外键和唯一约束；
- `ENABLE ROW LEVEL SECURITY`；
- `FORCE ROW LEVEL SECURITY`；
- Policy仅绑定`omnicommerce_app`；
- 无Tenant Context默认拒绝；
- Tenant A不能读取、引用或修改Tenant B数据。

RLS Manifest包含全部四表。应用账号不是Owner、Superuser或`BYPASSRLS`。

## 12. 验收要点

1. 26→27升级、Fresh 27/27、Prisma Drift和Migration Status全部通过。
2. Database及API测试均使用可创建并销毁的独立临时数据库，不污染长期开发库。
3. Candidate、Hypothesis、Support和Assessment数据库不可变与状态Trigger有效；生命周期
   时间及Reason不能伪造或改写。
4. Human与AI Candidate不能绕过审核；AI Payload由服务器所有。
5. Candidate接受、Support追加和Assessment创建满足事务、幂等及并发合同。
6. Snapshot、Audit、Revision Summary、Outbox和HTTP响应均满足字段白名单与脱敏。
7. 18个API操作、严格Schema、权限、Problem Details、ETag和分页合同同步。
8. RLS覆盖、跨租户读写阻断、无外网调用及完整CI通过。

## 13. 明确排除

本包不实现自动机会评分、综合机会分、Market Size或TAM/SAM/SOM引擎、AI自动接受或
激活、真实模型调用、RAG、Agent、真实外部数据采集、Fact/Evidence写回、Experiment、
Learning、Marketplace Provider、Channel Account、Listing、Offer、Order、Inventory、
Pricing、Opportunity Worker、CW-004E-D/E或CW-004F。

## 14. 相关文档

- [CW-004E Master](CW-004E-master-implementation-boundary.md)
- [Market Intelligence Model](../product-intelligence/13-market-intelligence-model.md)
- [AI Governance Model](../product-intelligence/14-ai-governance-model.md)
- [Domain Events and Consistency](../product-intelligence/10-domain-events-and-consistency.md)
- [Physical Data Model](../product-intelligence/11-physical-data-model.md)
- [AI Governance Contract](CW-004E-A-ai-governance-task.md)
- [Market Foundation Contract](CW-004E-B-market-foundation-task.md)
- [Experiment Contract](CW-004E-D-experiment-task.md)
