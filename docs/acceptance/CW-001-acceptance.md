# CW-001 Repository Bootstrap 验收记录

**任务：** CW-001 Repository Bootstrap

**日期：** 2026-07-23

**分支：** `codex/cw-001-bootstrap`

**结果：** PASS

## 1. 范围

本次验收覆盖pnpm Monorepo、Next.js Web、NestJS API、Node/BullMQ
Worker、Python/FastAPI AI Worker、PostgreSQL、Redis、MinIO、Prisma初始迁移、
健康检查、环境校验、结构化日志、Correlation ID、质量门禁和CI配置。

以下能力明确不在验收范围：SKU业务、食品合规业务逻辑、AI内容生成、真实
Ozon API、真实企业数据和真实密钥。

## 2. 环境

- Ubuntu开发机
- Node.js 22.23.1
- pnpm 10.13.1
- Python 3.10.18（本地质量门禁）
- Python 3.12.11（AI Worker容器）
- Docker Engine 29.6.2 / Docker Compose 5.3.1
- PostgreSQL 16.9、Redis 7.4.5、MinIO 2025-07-23版本

开发机已有服务占用5432和9000，因此本次运行态验收通过本地未跟踪`.env`
使用15432、19000和19001作为宿主机端口。容器内部端口和`.env.example`
标准默认值未改变。

## 3. 质量门禁

| 命令 | 结果 |
|---|---|
| `pnpm install --frozen-lockfile` | PASS，锁文件无变化 |
| `pnpm lint` | PASS |
| `pnpm typecheck` | PASS |
| `pnpm test` | PASS，Node唯一测试共10个 |
| `pnpm test:integration` | PASS，HTTP集成测试2个 |
| `pnpm build` | PASS，Next.js、NestJS和共享包构建成功 |
| `pnpm ci:check` | PASS，本地聚合质量门禁成功 |
| `pnpm secrets:scan` | PASS，未发现高置信度凭据 |
| `uv sync --frozen` | PASS |
| `uv run ruff check .` | PASS |
| `uv run mypy .` | PASS |
| `uv run pytest` | PASS，Python测试5个 |

## 4. 数据库

| 检查 | 结果 |
|---|---|
| `pnpm db:migrate` | PASS |
| `pnpm db:migrate:check` | PASS |
| 空库迁移 | PASS |
| 重复执行 | PASS，无待执行迁移 |

已应用迁移：

```text
20260723000100_repository_bootstrap
```

初始表包含`user_account`、`organization`、`organization_member`、
`audit_event`、`outbox_event`和Prisma迁移表。

## 5. 服务健康

| 服务 | 健康检查结果 |
|---|---|
| Web | healthy，`/health`返回`status=ok` |
| API live | `status=ok`，只检查进程 |
| API ready | DB、Redis、MinIO均为`ok` |
| Node Worker ready | process、DB、Redis、queue均为`ok` |
| AI Worker ready | process、Redis均为`ok` |
| PostgreSQL | healthy |
| Redis | healthy，`PING`返回`PONG` |
| MinIO | healthy，初始化桶任务退出码0 |

`GET /api/v1/system/info`返回版本、环境和请求Correlation ID。

## 6. 可恢复性

已执行：

```text
pnpm compose:reset
pnpm compose:up
```

PostgreSQL、Redis和MinIO测试卷删除后均重新创建；Prisma迁移从空库重新应用；
全部长运行服务恢复为healthy。随后执行`pnpm compose:down`成功。

## 7. 日志与安全

- API、Node Worker和AI Worker输出结构化JSON日志。
- 使用同一测试UUID验证`x-correlation-id`响应回传和日志记录。
- Node和Python日志测试验证密码、Token、Authorization、Secret和API Key字段脱敏。
- 仓库和测试不包含真实密钥、真实企业数据或在线模型/Ozon调用。

## 8. 已知限制

- GitHub Actions配置已通过本地等价命令验证，但本记录生成时尚未由远端
  GitHub Actions执行。
- 目标Ubuntu主机的默认容器DNS无法解析包仓库，因此Compose仅在镜像构建
  阶段使用host network；运行容器仍使用隔离网络。
- 当前Web仅为工程骨架状态页，不包含业务后台功能。

## 9. 审核修正

- 统一OpenAPI与运行时健康端点：readiness在依赖不可用时返回HTTP 503和
  未包装的`HealthResponse`。
- 将`/api/v1/system/info`明确标记为无需Bearer Token，与当前工程状态一致。
- 根目录Prisma命令在本地自动加载`.env`，CI仍可使用进程环境。
- 收紧Python环境枚举和日志级别校验，并将日志脱敏扩展到嵌套结构。
- 同步README、ADR索引、任务状态和本验收记录。

## 10. OPEN_DECISION

无。本次审核未发现文档冲突，也未引入需要升级决策的技术栈、外部服务或
食品/健康合规判断。

## 11. 结论

CW-001的十项验收标准全部满足，可以进入代码审核和后续数据库/认证基础任务。
