# ADR-012 — Identity and Tenancy Database Foundation

**Status:** Accepted

**Date:** 2026-07-23

**Scope:** CW-002

## Context

CW-003需要邮箱密码认证和组织上下文，后续所有业务资源都必须阻止跨租户引用。
首个试点仍处于单企业准备阶段，但Schema不能依赖单租户假设。

## Decision

- 使用一个PostgreSQL数据库和共享Schema，以`organization_id`作为业务租户边界。
- 一个User可以通过Membership加入多个Organization。
- Role始终属于Organization，Permission使用全局稳定的`resource:action`Key。
- Member-Role通过包含`organization_id`的复合外键在数据库层阻止跨租户绑定。
- Repository方法显式接收`TenantContext`，应用层默认增加Organization过滤。
- 用户表预留Argon2id密码哈希、MFA和登录时间；外部身份单独建表。
- Refresh Token会话只保存Hash、Token Family、过期和撤销状态。
- P0暂不启用RLS；在第二家真实企业接入前以新ADR和迁移启用。

## Consequences

- CW-003可以实现认证而无需再次重构身份表。
- 角色名称不参与权限判断，业务代码只检查Permission Key。
- Prisma关系之外保留SQL Check和复合Foreign Key约束。
- 所有后续组织业务表必须采用相同租户约束模式并提供跨租户测试。

## Forward fix / rollback

已应用的迁移不可修改。约束或字段缺陷使用新的前向迁移修正。CW-002没有真实
业务数据；一次性本地环境可删除Compose卷后从空库重建。
