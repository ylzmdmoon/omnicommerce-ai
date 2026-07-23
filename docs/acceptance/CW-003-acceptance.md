# CW-003 Authentication Foundation 验收记录

**任务：** CW-003 Authentication Foundation

**日期：** 2026-07-23

**分支：** `codex/cw-003-auth`

**结果：** PASS

## 1. 范围

本次验收覆盖邮箱密码登录、Argon2id、短期JWT Access Token、可轮换/撤销/过期的
Refresh Token、HttpOnly Cookie、默认保护的Authentication Guard、当前User和
Organization Context、`resource:action`Permission Guard、认证Audit Event、登录
失败限流、前向迁移、OpenAPI、配置、CI和文档。

以下能力明确不在范围：注册和找回密码、OAuth、Google/微信登录、LDAP、SSO、
MFA、组织管理端点、SKU、产品、食品合规、AI、Prompt、ERP和Ozon API。

## 2. 环境

- Ubuntu开发机
- Node.js 22.23.1
- pnpm 10.13.1
- Python 3.10.18，uv 0.11.21
- PostgreSQL 16.9、Redis 7.4.5、MinIO 2025-07-23版本
- 分支`codex/cw-003-auth`

本地未跟踪`.env`未修改。Compose验收通过进程环境使用合成占位JWT Secret，并
沿用开发机的15432、19000和19001宿主机端口。所有测试身份使用`.invalid`域名和
随机UUID，并在测试后清理。

## 3. 质量门禁

| 命令 | 结果 |
|---|---|
| `pnpm ci:check` | PASS |
| `pnpm lint` | PASS，全部Node工作区 |
| `pnpm typecheck` | PASS，TypeScript严格检查 |
| `pnpm test` | PASS，Node单元测试22个 |
| `pnpm test:integration` | PASS，数据库4个、API命令19个 |
| `pnpm build` | PASS，Web、API、Node Worker和共享包 |
| `pnpm db:migrate:check` | PASS，4个Migration，数据库最新 |
| `prisma validate` | PASS |
| `prisma migrate diff --exit-code` | PASS，无Schema Drift |
| `pnpm secrets:scan` | PASS，未发现高置信度凭据 |
| `uv sync --frozen` | PASS |
| `uv run ruff check .` | PASS |
| `uv run mypy .` | PASS，8个Source File |
| `uv run pytest` | PASS，Python测试5个 |
| OpenAPI YAML解析 | PASS |

## 4. 数据库与迁移

已应用迁移：

```text
20260723000100_repository_bootstrap
20260723000200_database_foundation
20260723000300_authentication_foundation
20260723000400_auth_session_constraint_name
```

验证结果：

- CW-001和CW-002 migration内容未修改；
- 临时空数据库从零连续应用四个migration成功，之后已删除该临时数据库；
- 当前项目数据库为最新状态；
- Prisma Schema与实际数据库无Drift；
- Auth Session新增Organization、Membership和User复合绑定以及轮换后继关系；
- 新增过期时间Check、轮换唯一约束和Organization/User查询索引；
- 新增`product:view`、`organization:view`、`audit:view`基础Permission；
- 第二个CW-003 migration仅以前滚方式规范复合外键名称，不改变架构方向。

## 5. API与认证

已实现：

```text
POST /api/v1/auth/login
POST /api/v1/auth/refresh
POST /api/v1/auth/logout
GET  /api/v1/auth/me
GET  /api/v1/auth/organization
```

登录显式接收`organizationId`。除标记为Public的健康、系统和认证入口外，API
路由由全局Guard默认保护。`/auth/organization`要求`organization:view`。

集成测试确认：

1. 错误密码返回通用401并写登录失败审计；
2. 成功登录返回短期Access Token并设置受保护Refresh Cookie；
3. 当前User、Organization、Permission和Tenant Context正确注入；
4. Refresh轮换成功，旧Token重用会撤销整个Token Family；
5. 过期Token被拒绝和撤销；
6. Logout撤销Session；
7. 无权限返回403，Organization Context不会跨租户漂移；
8. 连续失败登录触发429，Redis Key不含明文邮箱；
9. 无认证访问受保护端点返回401。

## 6. 安全设计

- Argon2id参数为64 MiB、3次迭代、并行度1、32字节输出；
- 数据库只保存`password_hash`，不存在明文密码字段；
- JWT校验算法、Issuer、Audience、过期和实时Session状态；
- Access Token最大有效期15分钟，默认10分钟；
- Refresh Token使用256-bit随机Secret，数据库只保存SHA-256 Hash；
- Token轮换和Session撤销在数据库事务中执行；
- Refresh Cookie为HttpOnly、Host-only、`/api/v1/auth`路径、Secure可配置、
  SameSite Strict/Lax；
- 日志额外脱敏Access/Refresh Token、Cookie及嵌套Header；
- Audit Event不包含密码、JWT或Refresh Token；
- 登录限流Key使用Organization、规范化邮箱和IP的SHA-256指纹；
- 未知Organization或无法解析的Session不伪造Organization审计记录。

## 7. 服务健康

最终Compose镜像重建成功。运行时COPY显式设置非root所有者，避免开发机严格
文件权限导致容器用户无法读取应用。

| 服务/端点 | 结果 |
|---|---|
| PostgreSQL | healthy |
| Redis | healthy |
| MinIO | healthy |
| Prisma migrate | 退出码0，数据库已最新 |
| Web `/health` | `status=ok` |
| API `/health/live` | `status=ok` |
| API `/health/ready` | database、redis、objectStorage均为`ok` |
| API未认证`/api/v1/auth/me` | 401 |
| Node Worker `/health/ready` | process、database、redis、queue均为`ok` |
| AI Worker `/health/ready` | process、redis均为`ok` |

## 8. 文档同步

- OpenAPI增加五个认证端点、DTO、Bearer和Refresh Cookie安全定义；
- README增加认证端点、配置和无公开注册说明；
- Schema文档同步Membership绑定和Refresh轮换链；
- 新增ADR-013并更新ADR摘要索引；
- 更新CHANGELOG、Open Decision和CW-003任务文档。

## 9. OPEN_DECISION

正式Web/API站点拓扑与CSRF策略尚未决定。CW-003只允许SameSite Strict/Lax。
若未来必须跨站并使用SameSite=None，上线前需要新ADR确定可信Origin、CSRF
Token或双重提交、Cookie Domain和HTTPS终止位置。

该决策不阻塞当前同站点和本地认证基础验收。

## 10. 已知风险

- JWT目前使用单个HS256 Secret；生产Secret管理和轮换需结合部署方案落实；
- Redis不可用时登录保护采用失败关闭，可能影响登录可用性但不会绕过限流；
- P0仍依赖应用层租户过滤和复合约束；第二家真实企业前必须实施RLS；
- CW-003首个migration会在发现意外的既有Auth Session时主动中止，部署到共享环境
  前必须调查并迁移这些会话，不能猜测其Organization Membership；
- 当前没有公开用户生命周期端点，测试用户只由合成Fixture创建；
- GitHub Actions尚未在远端执行，本记录为本地等价门禁和Compose证据。

## 11. 前滚修复

已应用migration不可修改。数据库缺陷使用新migration修正。签名Secret泄露时应
轮换Secret并撤销现有Session。Refresh Token重用时系统自动撤销整个Token
Family。

## 12. 结论

CW-003验收标准全部满足，可以进入主窗口审核。下一建议任务为
`CW-004 Project and SKU Import Skeleton`；开始前需按Open Decision清单提供脱敏
Excel样例，且不得使用真实企业数据。
