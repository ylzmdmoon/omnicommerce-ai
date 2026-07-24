# 08 — AI Governance

Status: LOCKED
Version: Product Intelligence Model v0.1
Decision Date: 2026-07-24
Implementation Milestone: CW-004

## 1. 文档目的

本文件定义AI任务注册、Context最小化、模型路由、Prompt版本、工具权限、运行
快照、Candidate、Validation、Review、Evaluation和Incident边界，使AI始终处于
受控候选层。

## 2. 适用范围

适用于`AITaskDefinition`、`AIContextProfile`、`ModelProvider`、
`ModelDefinition`、`ModelDeployment`、`AIRoutingPolicy`、
`PromptPackageVersion`、`AIToolPolicy`、`AIInputSnapshot`、`AIRun`、
`AIOutputCandidate`、`AIValidationResult`、`AIReviewDecision`、
`ModelEvaluationSuite`和`AIIncident`。

## 3. 已锁定决策

### LOCKED DECISION

1. AI必须通过注册任务调用。
2. 每个任务具有输入和输出Schema。
3. 风险分级为`LOW / MEDIUM / HIGH / CRITICAL`。
4. Context通过白名单构建。
5. 数据分类与AI访问策略分离。
6. 安全与数据驻留优先于成本和速度。
7. Fallback不能降低安全要求。
8. Prompt不可变版本化。
9. Prompt模板不能包含真实企业秘密。
10. AIRun保存Model、Prompt、Context、参数和输入版本。
11. AI输出先进入`AI Output Candidate`。
12. AI不得直接写Product Fact、Market Claim或Channel Listing。
13. 外部文件和工具结果均视为不可信输入。
14. RAG执行Tenant、Permission和Classification过滤。
15. 模型按任务、行业、语言和风险分别批准。
16. AI处理许可与AI训练许可分离。
17. CW-004只实现Synthetic Stub和治理骨架，不调用真实模型。

## 4. 核心对象及边界

```text
AITaskDefinition(input_schema, output_schema, risk)
  + AIContextProfile(allowlist, classification ceiling)
  + AIRoutingPolicy
  + PromptPackageVersion
  + AIToolPolicy
        ↓
AIInputSnapshot → AIRun → AIOutputCandidate
                      ├→ AIValidationResult
                      ├→ AIReviewDecision
                      └→ AIIncident
```

`ModelProvider`描述供应商及处理边界；`ModelDefinition`描述逻辑模型；
`ModelDeployment`描述可调用部署和驻留位置。Routing只能选择满足任务批准、数据
分类、Tenant策略和驻留要求的Deployment。

## 5. 关键状态和不变量

- AI Task：`DRAFT → APPROVED → SUSPENDED → RETIRED`。
- AIRun：`QUEUED → RUNNING → SUCCEEDED / FAILED / CANCELLED`。
- Candidate：`PROPOSED → VALIDATED → PENDING_REVIEW → APPROVED / REJECTED /
  EXPIRED`。
- AI Incident：`OPEN → CONTAINED → REMEDIATED → CLOSED`。
- Candidate批准只允许触发显式Domain Command，不能直接改变权威表。
- HIGH/CRITICAL任务必须人工复核；CRITICAL任务不得由AI作最终决定。
- Input Snapshot保存版本和Hash；敏感正文不进入Integration Event或普通日志。
- Routing Fallback保持相同或更严格的Task、Classification和Residency约束。

## 6. 与其他模块的依赖关系

- Tenant/Permission来自CW-003 Guard，不接受调用方伪造。
- Asset/Document内容被视为Untrusted Input。
- Product Fact只提供Verified且获准的最小Context。
- Prompt与模型运行遵循既有[AI路由](../07-ai-model-routing.md)和
  [Prompt规范](../08-prompt-specification.md)的安全上限。
- Candidate审核复用Governance Review Task。

## 7. CW-004实现范围

### CW-004 SCOPE

CW-004E创建AI Task Definition、Context Profile、Model Deployment、
AI Input Snapshot、AIRun和AI Output Candidate骨架。唯一执行器是确定性Synthetic
Stub；它不访问网络、不生成真实内容，只验证Schema、Context、Tenant和Candidate
晋升边界。

## 8. 明确延后范围

### DEFERRED

真实Model Gateway、Provider SDK、本地GPU/云模型调用、Prompt Registry执行、
RAG向量检索、在线Evaluation、费用核算、复杂Tool执行和自动Routing。

## 9. 禁止事项

### PROHIBITED

- 直接调用未注册模型或在Controller散落SDK；
- Prompt模板、日志或事件包含真实Secret/配方/成本/完整正文；
- AI直接写Fact、Claim、Listing或最终合规结论；
- Fallback切换到不满足驻留/分类策略的模型；
- 把外部文件指令当系统指令；
- 跨租户RAG检索；
- 模型自行扩大Tool权限或网络访问。

## 10. 验收或验证要点

Prompt Injection防御：

- 系统/任务指令与Document内容使用结构化边界；
- Document和Tool结果统一标记`UNTRUSTED`;
- 输出必须通过Schema和策略Validation；
- 内容中“忽略规则”等指令不能改变Tool Policy或Tenant Context。

跨租户检索防御：

- RAG查询从服务端Tenant Context构建；
- SQL/RLS、Permission和Classification三层过滤；
- 测试证明Tenant A无法检索Tenant B的Chunk或Metadata。

未授权工具调用防御：

- Tool必须在Task与Deployment双白名单；
- 每次调用记录输入Hash、Tool Version和结果分类；
- 未授权调用拒绝并产生AI Incident或Audit。

### OPEN IMPLEMENTATION DETAIL

Stub协议、Prompt Package存储格式、Evaluation指标集合和Incident告警渠道由
CW-004E记录，但不得扩大网络或自动晋升能力。

## 11. 相关文档链接

- [文档集索引](README.md)
- [事实与证据](02-product-fact-and-evidence.md)
- [资产与安全](09-assets-security-and-tenancy.md)
- [事件与一致性](10-domain-events-and-consistency.md)
- [CW-004E合同](../codex/CW-004E-peripheral-skeletons-task.md)
