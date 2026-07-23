# CW-002 Database Foundation 验收记录

**任务：** CW-002 Database Foundation

**日期：** 2026-07-23

**分支：** `codex/cw-002-db`

**结果：** PASS

## 1. 范围

本次验收覆盖身份数据结构、外部身份、Refresh Token会话Hash、Organization和
Membership扩展、Organization范围RBAC、租户上下文、复合租户约束、Prisma
前向迁移、数据库集成测试、CI顺序和相关文档。

以下能力明确不在范围：登录和令牌签发、组织/RBAC HTTP端点、SKU和食品合规
业务、AI内容生成、真实Ozon API、RLS、真实企业数据和真实凭据。

## 2. 环境

- Ubuntu开发机
- Node.js 22.23.1
- pnpm 10.13.1
- Python 3.10.18（本地质量门禁）
- Python 3.12.11（AI Worker容器）
- PostgreSQL 16.9、Redis 7.4.5、MinIO 2025-07-23版本

开发机已有服务占用5432和9000，本地未跟踪`.env`继续使用15432、19000和
19001作为宿主机端口。测试数据使用`.invalid`域名和随机UUID，并在测试后清理。

## 3. 质量门禁

| 命令 | 结果 |
|---|---|
| `pnpm install --frozen-lockfile` | PASS，锁文件一致 |
| `pnpm db:generate` | PASS，Prisma Client生成成功 |
| `pnpm lint` | PASS |
| `pnpm typecheck` | PASS，包含数据库集成测试 |
| `pnpm test` | PASS，Node单元测试12个 |
| `pnpm test:integration` | PASS，数据库4个、API 4个，共8个 |
| `pnpm build` | PASS，全部Node工作区构建成功 |
| `pnpm db:migrate:check` | PASS，Schema有效且数据库最新 |
| `pnpm secrets:scan` | PASS，未发现高置信度凭据 |
| `pnpm ci:check` | PASS，本地聚合质量门禁成功 |
| Compose `config --quiet` | PASS |
| `uv sync --frozen` | PASS |
| `uv run ruff check .` | PASS |
| `uv run mypy .` | PASS |
| `uv run pytest` | PASS，Python测试5个 |

## 4. 数据库与迁移

已应用迁移：

```text
20260723000100_repository_bootstrap
20260723000200_database_foundation
```

验证结果：

- 在保留CW-001数据卷时，CW-002前向迁移成功应用；
- 删除一次性本地Compose卷后，两个迁移从空库依次成功应用；
- 重复执行`pnpm db:migrate`无待执行迁移；
- 初始迁移未修改；
- 新迁移增加身份安全字段、`external_identity`、`auth_session`、成员状态、
  `role`、`permission`、`role_permission`、`member_role`、索引、Check和复合
  Foreign Key。

## 5. 租户与安全约束

真实PostgreSQL集成测试确认：

1. 同一User可以加入两个Organization；
2. Tenant Repository在Organization A上下文中不能读取Organization B成员；
3. 数据库以复合Foreign Key拒绝跨Organization的Member-Role绑定；
4. Permission接受`resource:action`Key并拒绝无冒号的无效Key；
5. Auth Session只包含`refresh_token_hash`，不存在原始Refresh Token字段。

`TenantContext`要求Organization、Actor和Correlation ID；Repository方法必须
显式接收该上下文。CW-002未实现认证逻辑或RLS。

## 6. 服务健康

从空卷完成迁移后，Compose状态如下：

| 服务 | 结果 |
|---|---|
| PostgreSQL | healthy |
| Redis | healthy |
| MinIO | healthy，初始化任务退出码0 |
| Prisma migrate | 两个迁移成功，退出码0 |
| Web | healthy，`/health`返回`status=ok` |
| API live | `status=ok` |
| API ready | database、redis、objectStorage均为`ok` |
| Node Worker ready | process、database、redis、queue均为`ok` |
| AI Worker ready | process、redis均为`ok` |

## 7. CI与文档

- GitHub Actions在数据库集成测试前执行`pnpm db:migrate`；
- README的本地验收顺序与CI一致；
- 数据Schema文档、ADR索引、决策状态、Changelog和任务文档已同步；
- 新增ADR-012，记录共享Schema、租户复合约束、RBAC和RLS时点；
- GitHub Actions尚未在远端运行，本记录使用本地等价命令和Compose验证。

## 8. OPEN_DECISION

CW-002范围内无未决项。认证基线和租户实施深度已关闭。

项目级仍待提供或确认的输入包括：

- 试点企业、脱敏SKU样例和产品资料完整度；
- 合规证书、俄语审核、卖家主体、物流、预算和外部顾问；
- 正式部署、域名、模型策略、Secret管理和备份目标；
- 产品名称、品牌视觉、后台语言和白标需求。

这些输入不影响CW-002验收，按`docs/16-open-decisions-and-pilot-inputs.md`
规定的后续里程碑处理。

## 9. 已知风险

- P0依赖应用层Organization过滤和复合约束；RLS必须在第二家真实企业接入前
  通过新ADR和前向迁移启用；
- CW-003必须实现密码Hash、短期Access Token、Refresh Token轮换/撤销和
  安全Cookie，不能把本次数据结构误认为已提供登录能力；
- 角色显示名称不能作为授权判断，后续代码必须检查稳定Permission Key。

## 10. 前滚修复

已应用迁移不可修改。后续字段或约束缺陷使用新的Prisma前向迁移修正。仅一次性
本地环境可使用`pnpm compose:reset`删除测试卷并重建。

## 11. 结论

CW-002验收标准全部满足，可以进入代码审核；下一建议任务为CW-003
Authentication Foundation。
