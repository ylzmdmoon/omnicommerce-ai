# 18 — Codex Work任务：CW-003 Authentication Foundation

**状态：** Completed

**目标：** 建立企业身份认证、会话、租户上下文、权限Guard和认证审计基础，不进入
产品业务领域

## 1. 已确认决策

- 登录必须显式选择Organization；
- 密码只保存Argon2id Hash；
- Access Token为最长15分钟的JWT；
- Refresh Token只保存Hash，支持轮换、撤销、过期和Token Family重用检测；
- Refresh Token使用HttpOnly、安全属性可配置的路径受限Cookie；
- API路由默认需要认证，权限使用稳定`resource:action`Key；
- 不实现注册、OAuth、SSO、LDAP、MFA或其他身份源。

## 2. 实现范围

- NestJS Auth Module、密码、Token、登录、Refresh、Logout；
- 当前User和当前Organization查询；
- 全局Authentication Guard、上下文注入、Permission装饰器和Guard；
- Redis登录失败限流；
- `AuditEvent`认证事件；
- Auth Session组织/成员绑定和轮换链的前向迁移；
- OpenAPI、配置、Compose、CI、README、ADR和自动测试。

## 3. 禁止范围

- 不实现SKU、产品、食品合规、AI、Prompt、Ozon、ERP等业务；
- 不实现OAuth、Google/微信登录、LDAP、SSO或MFA；
- 不修改CW-001/CW-002迁移；
- 不保存或记录密码、JWT、Refresh Token；
- 不使用真实用户、企业或Secret。

## 4. 验收

```bash
pnpm install --frozen-lockfile
pnpm db:generate
pnpm lint
pnpm typecheck
pnpm test
pnpm db:migrate
pnpm test:integration
pnpm build
pnpm db:migrate:check
pnpm secrets:scan
pnpm ci:check
```

还必须验证：

1. 四个迁移可从空PostgreSQL依次执行，旧迁移内容未修改；
2. Prisma Schema和数据库无Drift；
3. Argon2id Hash不包含密码明文；
4. 登录、Refresh轮换/重用、过期、Logout、权限和Tenant Context测试通过；
5. Refresh Cookie和日志脱敏符合安全策略；
6. Compose全部长期服务健康；
7. 没有真实数据、凭据或业务范围扩张。

## 5. 前滚修复

已应用迁移不可修改。数据库缺陷使用新的前向迁移。签名Secret泄露时轮换Secret并
撤销现有Session；正式跨站Cookie拓扑在新ADR中决定。

## 6. 完成记录

实现和本地验收于2026-07-23完成。详细证据见
`docs/acceptance/CW-003-acceptance.md`。
