# 15 — Codex Work首个任务：CW-001 Repository Bootstrap

**状态：** Completed（2026-07-23）

**目标：** 只建立可重复运行的工程基础，不实现食品业务功能

## 1. 开工前阅读

必须阅读：

- `00-product-vision.md`
- `01-ozon-food-pilot-prd.md`
- `02-food-health-compliance-gate.md`
- `04-system-architecture.md`
- `13-codex-work-instructions.md`
- `14-architecture-decisions.md`

## 2. 允许范围

创建：

```text
apps/web
apps/api
apps/worker-node
apps/worker-ai
packages/contracts
packages/config
packages/database
packages/observability
packages/test-fixtures
prompts
adapters/ozon
infra/compose
prisma
docs/adr
```

实现：

- pnpm Monorepo；
- Next.js Web骨架；
- NestJS API和Node Worker；
- Python AI Worker骨架；
- PostgreSQL、Redis、MinIO Docker Compose；
- 健康检查；
- 环境配置校验；
- Prisma初始迁移（只放系统基础表和占位Organization/User，可按任务设计）；
- 结构化日志和Correlation ID；
- CI执行lint/typecheck/test/build/migration check；
- README、开发命令和`.env.example`；
- ADR文件。

## 3. 不允许范围

- 不实现完整SKU、合规、AI、Ozon业务；
- 不连接真实Ozon；
- 不调用在线模型；
- 不提交真实密钥或企业数据；
- 不引入Kubernetes、Kafka和微服务网关；
- 不做界面美化和复杂设计系统。

## 4. 技术基线

- Node/TypeScript使用当前稳定LTS兼容版本并锁定；
- pnpm workspace；
- Next.js；
- NestJS；
- Prisma + PostgreSQL；
- BullMQ + Redis；
- MinIO/S3兼容；
- Python使用`uv`、FastAPI、pytest、ruff和mypy；
- Docker Compose；
- 所有容器提供健康检查。

## 5. 初始端点

```text
GET /health/live
GET /health/ready
GET /api/v1/system/info
```

`ready`验证必要依赖；`live`不因外部模型/Ozon不可用而失败。

## 6. 验收

1. 新环境按README一条流程启动；
2. Web、API、Worker健康；
3. PostgreSQL、Redis、MinIO健康；
4. Prisma迁移可从空库执行；
5. Node和Python测试通过；
6. CI配置可本地复现；
7. Secret扫描无真实密钥；
8. 日志包含correlation ID且不记录Secret；
9. `docker compose down -v`后可重建；
10. 输出完成报告和下一任务建议。

## 7. 建议提交

```text
chore(repo): bootstrap omnicommerce monorepo
chore(infra): add local compose dependencies
feat(api): add health and system endpoints
chore(ci): add quality gates
 docs(adr): record foundation decisions
```

## 8. 可直接粘贴给Codex Work的指令

```text
请执行 docs/15-codex-bootstrap-task.md 中的 CW-001 Repository Bootstrap。

开始前完整阅读该任务列出的文档，并遵守 docs/13-codex-work-instructions.md。
本次只建立仓库、基础设施、健康检查、初始迁移、测试和CI，不实现SKU、食品合规、AI内容或真实Ozon连接。

先检查当前目录是否已有仓库；如为空则按文档创建。给出简短计划后直接实施。完成后运行全部验收命令，并按“完成报告模板”输出结果。不要提交真实密钥，不要降低测试要求，不要擅自改变架构。
```

## 9. 完成记录

- 实现分支：`codex/cw-001-bootstrap`
- 验收记录：`docs/acceptance/CW-001-acceptance.md`
- ADR：`docs/adr/ADR-011-repository-foundation.md`
- 结果：Node/Python质量门禁、空库迁移、Compose健康检查、Secret扫描和`down -v`后重建均通过。
- 范围确认：未实现SKU、食品合规、AI内容生成或真实Ozon连接。
