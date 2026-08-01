# CW-004E-A AI Governance 实施合同

Status: ACCEPTED
Parent: [CW-004E Master](CW-004E-master-implementation-boundary.md)  
Decision Date: 2026-07-31

## 1. 目的

定义可追踪、可审计、受Tenant与人工批准约束的AI治理写模型。本合同不授权真实
模型调用，只为后续Synthetic Stub实现建立边界。

## 2. 模型归属

| 对象 | 唯一责任 |
|---|---|
| `AITaskDefinition` | 注册任务、输入/输出Schema、风险等级和允许用途 |
| `AIPromptVersion` | 不可变Prompt模板版本、Hash、批准状态和变量Schema |
| `AIModelRegistry` | 模型/部署标识、版本、能力、驻留和批准范围 |
| `AIContextSnapshot` | 本次运行白名单Context的来源版本、分类和Hash |
| `AIRun` | Task、Prompt、Model、Context、参数、状态和Correlation链路 |
| `AIOutputCandidate` | 与权威对象隔离的模型输出候选及人工审核状态 |
| `AIUsageRecord` | Append-only Token/延迟/成本估算/执行器类型使用记录 |

`AIModelRegistry`只注册允许的Synthetic执行器边界；CW-004E不得保存可调用真实模型
的Secret或Endpoint。

## 3. 锁定不变量

- AI必须通过ACTIVE `AITaskDefinition`运行，Task具有输入与输出Schema。
- AIRun必须引用明确Prompt Version、Model Registry版本和Context Snapshot。
- Context由服务端白名单构建并保存Hash；客户端不能指定Tenant或扩大分类上限。
- Prompt版本批准后不可原地修改；修正创建新版本。
- AI Output Candidate不是Enterprise Knowledge，也不是Fact。
- Candidate接受需要人工Reviewer与专用Command；接受只能调用目标领域的显式
  Candidate-to-Command边界，不能直接写权威表。
- HIGH/CRITICAL风险任务必须人工审核；CRITICAL任务不得由AI作最终决定。
- AIUsageRecord append-only，不能被用来反向修改AIRun输入或Candidate内容。
- 日志、Audit和事件不得包含完整Prompt、Context正文、Secret或Candidate敏感正文。

## 4. 状态合同

```text
AITaskDefinition: DRAFT → ACTIVE → SUSPENDED → RETIRED
AIPromptVersion: DRAFT → APPROVED → SUPERSEDED / RETIRED
AIRun: QUEUED → RUNNING → SUCCEEDED / FAILED / CANCELLED
AIOutputCandidate: PROPOSED → PENDING_REVIEW → ACCEPTED / REJECTED / EXPIRED
```

状态终结与批准使用专用Command和乐观并发，普通PATCH不能写最终状态。

## 5. 安全与Tenant

- Tenant对象使用Organization ID、RLS和Tenant复合外键；GLOBAL Model定义只读。
- RAG、在线Tool和网络访问在本包禁止；Document输入一律标记`UNTRUSTED`。
- AI处理许可与AI训练许可分离；Synthetic Stub不得暗示获得训练授权。
- Channel Account、平台Secret或CW-004D Fact正文不进入Prompt模板。
- Candidate事件只传Candidate ID、Run ID、版本、状态和影响域。

## 6. 未来验收合同

1. AIRun可追溯Task、Prompt、Model和Context Hash。
2. 同一Idempotency Key重放不重复Run或Candidate；不同Payload返回409。
3. 未批准Task/Prompt/Model拒绝运行且无Kernel残留。
4. Tenant A不能读取或引用Tenant B的Run、Context或Candidate。
5. Candidate不能直接修改Fact、Opportunity、Learning或Commerce对象。
6. 人工接受与Audit、Entity Revision、Outbox同事务。
7. 只使用确定性Synthetic Stub，测试阻断所有真实网络访问。
8. Event与日志通过敏感正文和Prompt泄露扫描。

## 7. 明确排除

真实Provider SDK、真实模型、RAG、向量库、Agent、Tool执行、自动Routing、在线
Evaluation、自动Candidate晋升和Prompt内容管理界面均不在本包。

## 8. 相关文档

- [AI Governance Model](../product-intelligence/14-ai-governance-model.md)
- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [CW-004D Facts与Evidence合同](CW-004D-facts-evidence-governance-task.md)

## Acceptance

- Status: ACCEPTED
- Accepted date: 2026-08-01
- Accepted baseline implementation commit: `ddda892064709d92d52553ef712a4c00d3d43cd1`
- A.1 Database Foundation: ACCEPTED
- A.2 Kernel Integration: ACCEPTED
- A.3 Command API Surface: ACCEPTED
- A.4 Synthetic Execution Boundary: ACCEPTED
- AI Governance models: 7
- Prisma migrations: 25
- Full unit tests: 115/115
- Full integration tests: 195/195
- RLS checks: 8/8
- `pnpm ci:check`: exit code 0
- Fresh database migration replay: 25/25
- Prisma drift: No difference detected
- Prisma Schema unchanged
- Synthetic execution is deterministic, local, zero-cost and network-disabled
- AI Output Candidate remains separate from Fact, Evidence, Opportunity, Learning and Commerce objects
- Real model Providers, SDKs, RAG, Agents, Tools and autonomous promotion remain deferred
