# 14 — AI Governance Model

Status: LOCKED — DOCUMENTATION PHASE  
Version: Product Intelligence Model v0.1  
Decision Date: 2026-07-31  
Implementation Milestone: CW-004E

## 1. 文档目的

定义AI任务、Prompt、模型、Context、Run、Candidate和Usage的可追踪治理链，确保
AI输出始终位于候选层并接受Tenant、安全与人工复核约束。

## 2. 适用范围

适用于`AITaskDefinition`、`AIPromptVersion`、`AIModelRegistry`、`AIRun`、
`AIContextSnapshot`、`AIOutputCandidate`和`AIUsageRecord`。

## 3. AI Governance Position in CW-004E

AI Governance是横向平台能力（horizontal platform capability），为Market分析、
Opportunity生成、Experiment设计和Commerce建议提供统一治理。它被提前实施是为了
满足跨模块依赖，不代表它位于Market Intelligence业务流程的开端，也不构成业务
工作流阶段。

AI输出生命周期固定为：

```text
AI Run
  ↓
AI Output Candidate
  ↓
Human Review
  ↓
Accepted Business Object
```

`AIOutputCandidate`不是Fact、Evidence、Verified Knowledge或Automatic Decision。
Accepted Business Object仍由所属领域通过显式Command创建或变更。

## 4. 已锁定决策

### LOCKED DECISION

1. AI只能通过注册且ACTIVE的任务执行。
2. Task具有输入Schema、输出Schema、风险等级和允许用途。
3. Prompt不可变版本化，真实企业Secret不得进入Prompt模板。
4. Model版本、能力、驻留、批准任务和风险范围可追踪。
5. Context由服务端白名单构建并保存来源版本与Hash。
6. AIRun关联Task、Prompt、Model、Context、参数与Correlation链路。
7. AI输出先进入`AIOutputCandidate`，不获得Enterprise Knowledge地位。
8. Candidate接受必须经过人工Review与显式领域Command。
9. AI不得直接修改Fact、Evidence、Opportunity、Learning或Commerce执行对象。
10. CW-004E只允许确定性Synthetic Stub，不调用真实模型。

## 5. 核心对象及边界

```text
AITaskDefinition
  + AIPromptVersion
  + AIModelRegistry
  + AIContextSnapshot
          ↓
        AIRun
          ├→ AIUsageRecord
          └→ AIOutputCandidate
                    ↓
               Human Review
                    ↓
              Explicit Command
                    ↓
              Accepted Object
```

Accepted Object仍由目标领域拥有。AI Governance只记录Candidate审核结果和目标
Command引用，不复制Fact、Opportunity或Learning写模型。

## 6. 关键状态和不变量

- Task：`DRAFT → ACTIVE → SUSPENDED → RETIRED`。
- Prompt：`DRAFT → APPROVED → SUPERSEDED / RETIRED`。
- Run：`QUEUED → RUNNING → SUCCEEDED / FAILED / CANCELLED`。
- Candidate：`PROPOSED → PENDING_REVIEW → ACCEPTED / REJECTED / EXPIRED`。
- HIGH和CRITICAL任务必须人工复核；CRITICAL任务不得由AI作最终决定。
- Prompt批准后内容、变量Schema和Hash不可原地修改。
- Context Snapshot不可被后续源数据变化重写。
- Usage Record append-only，金额只允许Decimal估算并明确币种与口径。
- Candidate状态不能通过普通PATCH直接设置为ACCEPTED。

## 7. 安全、Tenant与依赖

- Tenant Context来自CW-003认证组织，不能从请求Body注入。
- Tenant对象执行RLS与复合引用；GLOBAL Model注册对普通Tenant只读。
- Document、外部文件和Tool结果统一视为`UNTRUSTED`。
- CW-004E不实现RAG；未来RAG必须同时执行Tenant、Permission和Classification过滤。
- Prompt Injection内容不能改变Task、Tool Policy、Tenant或系统指令。
- Secret只保存外部引用；数据库、日志、Audit、Event和API不保存或返回Secret正文。
- Event只传Task/Run/Candidate ID、版本、状态和影响域。

## 8. CW-004E范围

### CW-004E-A SCOPE

未来实现只建立七个治理模型、专用Command、Synthetic Stub边界和自动测试；不接入
Provider SDK。当前Documentation Phase只创建合同。

## 9. 明确延后范围

### DEFERRED

真实Model Gateway、云端/本地模型、RAG、向量检索、Tool执行、在线Evaluation、
自动Routing、模型Fallback、费用结算和AI Incident自动响应。

## 10. 禁止事项

### PROHIBITED

- Controller或Worker直接散落模型SDK和Prompt字符串；
- 调用真实模型、网络Tool或外部平台；
- Prompt、Context、日志或事件包含真实企业秘密；
- AI直接写Fact、Evidence、Learning、Opportunity或Commerce执行对象；
- 跨租户检索、Context混用或客户端指定Tenant；
- Autonomous Agent自行扩大权限或自动发布；
- AI处理许可被解释为AI训练许可。

## 11. 验收或验证要点

- AIRun完整追踪Task、Prompt Version、Model Version和Context Hash；
- 未批准的Task/Prompt/Model拒绝执行；
- Candidate与Accepted Object物理和Command边界分离；
- 相同Idempotency Key重放无重复Run/Candidate；
- 人工接受与Audit、Entity Revision和Outbox原子；
- Tenant/RLS、跨租户引用和敏感数据脱敏测试通过；
- 测试默认阻断网络并只运行Synthetic Stub。

## 12. 相关文档链接

- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [CW-004E-A Contract](../codex/CW-004E-A-ai-governance-task.md)
- [Market Intelligence Model](13-market-intelligence-model.md)
- [Asset、安全与Tenant](09-assets-security-and-tenancy.md)
- [Domain Events](10-domain-events-and-consistency.md)
