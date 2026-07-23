# 17 — Codex Work任务：CW-002 Database Foundation

**状态：** Completed

**目标：** 建立身份、组织、RBAC和租户隔离的数据基础，不实现登录或业务资源

## 1. 已确认决策

- MVP认证采用邮箱/密码、短期JWT Access Token和可旋转Refresh Token；
- CW-002只建立认证数据结构，登录、令牌签发和Cookie处理属于CW-003；
- PostgreSQL使用单数据库、共享Schema；
- 用户可以属于多个Organization；
- P0使用应用层租户过滤和复合数据库约束；
- PostgreSQL RLS在第二家企业接入前实施。

## 2. 开工前阅读

- `docs/03-pilot-data-dictionary.md`
- `docs/04-system-architecture.md`
- `docs/05-database-schema.md`
- `docs/06-api-specification.md`
- `docs/10-security-compliance.md`
- `docs/11-mvp-acceptance-tests.md`
- `docs/12-development-roadmap.md`
- `docs/13-codex-work-instructions.md`
- `docs/14-architecture-decisions.md`
- `docs/16-open-decisions-and-pilot-inputs.md`
- `docs/specs/initial-schema.prisma`
- `prisma/schema.prisma`

## 3. 允许范围

- 扩展`user_account`身份安全字段；
- 建立外部身份和Refresh Token会话哈希表；
- 扩展`organization`和`organization_member`；
- 建立`role`、`permission`、`role_permission`和`member_role`；
- 建立共享`TenantContext`和租户范围Repository骨架；
- 使用新Prisma前向迁移增加约束和索引；
- 增加真实PostgreSQL集成测试；
- 更新CI、README、Schema文档、ADR和验收记录。

## 4. 禁止范围

- 不实现登录、密码哈希、JWT签发、Refresh Token轮换或Cookie；
- 不实现组织、成员和角色HTTP端点；
- 不实现Factory、Project、SKU、导入、食品合规、AI或Ozon业务；
- 不启用RLS，不引入额外数据库或外部服务；
- 不修改CW-001初始迁移；
- 不使用真实企业、用户或凭据数据。

## 5. 数据库约束

- Permission Key使用`resource:action`稳定格式；
- Role在Organization内唯一；
- 一个User可以加入多个Organization；
- Member和Role的绑定通过复合外键保证属于同一Organization；
- Refresh Token只保存Hash，禁止保存原始Token；
- `row_version`必须大于0；
- 数据保留天数为空或大于0；
- Repository查询必须显式接收`TenantContext`。

## 6. 验收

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
```

还必须验证：

1. CW-001和CW-002迁移可从空库依次执行；
2. 同一用户可以加入两个Organization；
3. Tenant Repository不能读取其他Organization的成员；
4. 数据库拒绝跨Organization的Member-Role绑定；
5. 数据库拒绝不符合格式的Permission Key；
6. Auth Session不存在原始Refresh Token字段；
7. CI在集成测试前应用迁移；
8. 无真实数据、密钥或业务范围扩张。

## 7. 前滚修复

迁移应用后不得修改。缺陷通过新的前向迁移修复；本地一次性测试环境可通过
`pnpm compose:reset`重建。

## 8. 完成记录

实现和验收已于2026-07-23完成。详细证据见
`docs/acceptance/CW-002-acceptance.md`。
