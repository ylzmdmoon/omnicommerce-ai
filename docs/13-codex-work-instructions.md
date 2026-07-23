# 13 — Codex Work开发说明

**版本：** v0.2.0  
**状态：** 可执行

## 1. 文档优先级

冲突时按以下顺序：

1. `02-food-health-compliance-gate.md`
2. `01-ozon-food-pilot-prd.md`
3. `11-mvp-acceptance-tests.md`
4. `04-system-architecture.md`
5. `05-database-schema.md`
6. `06-api-specification.md`
7. 其他文档

若仍有冲突，停止相关实现并记录`OPEN_DECISION`，不得自行弱化合规边界。

## 2. 工作方式

每个Codex任务必须：

1. 先阅读任务指定文档；
2. 检查现有仓库和ADR；
3. 给出简短实施计划；
4. 只修改任务允许范围；
5. 编写/更新测试；
6. 运行验收命令；
7. 更新文档和CHANGELOG；
8. 输出改动、测试、风险、未完成项。

## 3. 禁止事项

- 不新增刷评、刷单、买家账号、验证码规避或平台风控绕过；
- 不调用非官方Ozon网页接口；
- 不用Selenium/Playwright自动操作卖家后台；
- 不让LLM直接批准合规或发布；
- 不硬编码费率、保质期、温区、类目和属性为永久规则；
- 不在代码、测试、日志或Commit中放真实密钥；
- 不在无迁移情况下改数据库；
- 不跳过失败测试或删除测试来“通过”；
- 不引入微服务、Kafka、Kubernetes等未批准基础设施；
- 不擅自改技术栈。

## 4. 代码规范

- TypeScript严格模式；
- 所有外部输入使用Schema验证；
- Controller薄、Application Service编排、Domain承载规则；
- 数据访问经Repository；
- 金额使用Decimal；
- 时间统一UTC；
- 错误使用稳定错误码；
- 日志结构化并脱敏；
- 任务幂等；
- 任何跨组织查询必须有自动测试。

## 5. 分支和工作树

建议：

```text
main                 受保护
codex/cw-001-bootstrap
codex/cw-002-db
codex/cw-003-auth
...
```

并行任务使用独立Git worktree。共享契约文件的任务不得同时未经协调修改。

## 6. 提交规范

提交应小而完整：

```text
feat(api): add organization project foundation
fix(compliance): block unregistered supplement path
chore(ci): add migration and contract checks
docs(adr): record modular monolith decision
```

禁止把无关格式化和业务变更混入同一提交。

## 7. 测试命令基线

仓库完成Bootstrap后至少提供：

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
pnpm db:migrate
pnpm compose:up
pnpm compose:down
```

Python：

```bash
uv sync --frozen
uv run ruff check .
uv run mypy .
uv run pytest
```

具体命令可调整，但README和CI必须一致。

## 8. 数据库变更

每次变更需：

- Prisma Schema；
- Migration；
- 约束/索引；
- Seed或Fixture（如需）；
- 集成测试；
- 回滚或前滚修复说明；
- 数据字典同步。

## 9. API变更

- 先更新OpenAPI；
- 生成或校验DTO；
- 增加授权、验证、错误和审计测试；
- 破坏性变更需新版本或明确ADR；
- 不在前端复制API类型。

## 10. AI变更

- Prompt放`/prompts`；
- 输出必须有Schema；
- 测试默认使用Stub；
- 在线模型评估是显式命令，不进普通CI；
- 记录模型/Prompt版本；
- 未知值不允许补写；
- 修改Prompt需更新Golden Set结果。

## 11. Ozon变更

- 使用连接器接口和Mock；
- 所有调用有超时、限流、重试和脱敏日志；
- 写入需要批准对象和幂等键；
- API方法/字段变化通过适配器处理；
- 不让Ozon DTO进入核心Domain。

## 12. 完成报告模板

```text
Task:
Status:
Files changed:
Key implementation:
Migrations:
Tests run and results:
Acceptance criteria:
Security/compliance impact:
Known risks:
Open decisions:
Rollback/forward-fix:
Suggested next task:
```

## 13. 决策升级

出现以下情况必须返回主窗口讨论：

- 文档冲突；
- 需要改变技术栈；
- 需要新增外部服务；
- Ozon官方行为与设计不符；
- 食品/健康合规无法确定；
- 真实企业字段无法映射；
- 需要降低验收门槛；
- 任何可能自动发布高风险内容的设计。
