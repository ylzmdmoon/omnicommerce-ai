# CW-004E-D Experiment and Learning Foundation 验收记录

Status: ACCEPTED — HUMAN VALIDATED 2026-08-02
Branch: `codex/cw-004e-experiment-learning`
Base: `a90dbe5faa612d65d9a11b7518d05ac87daeb11c`
Date: 2026-08-02

## 1. 实施摘要

已实现Experiment、ExperimentRun、ExperimentMeasurement和ExperimentLearning四个
Tenant模型、一个前向Migration、强制RLS、数据库状态/历史Trigger、四个专用权限、
Kernel原子Command、八个事件白名单及23个严格HTTP操作。

## 2. 关键验收语义

- Ready冻结ACTIVE Hypothesis版本与当前有效SUPPORTS集合，规范快照Hash可确定重算；
- Ready先`FOR UPDATE`锁定Hypothesis再重读Hypothesis和SUPPORTS；Support追加采用同一
  父行锁顺序，并发测试只允许完整旧状态或完整新状态；
- Experiment状态转换先锁定Experiment；Create Run复用相同锁对象和顺序，Complete
  要求不存在非终态Run；
- 数据库跨表Trigger直接阻断非法Ready、Complete、Run、Measurement、Learning及
  Tenant/父对象错配，Runtime与Owner均不能绕过；
- DRAFT Experiment可通过强ETag与幂等PATCH更新，离开DRAFT后拒绝更新；
- Run、Measurement、Learning编号在父行锁下并发安全地严格递增；
- Measurement追加后不可UPDATE或DELETE；Experiment、Run、Learning禁止物理删除；
- 完成Experiment前必须同时存在终态Run和Measurement；
- Learning只从COMPLETED Experiment提出并冻结Experiment/Run/Measurement快照；
- Learning接受只改变Learning治理状态，不推动Hypothesis，也不创建Fact、Evidence、
  Observation或Commerce对象；
- Human Reason绑定EntityRevision Payload Hash但不进入摘要、Outbox或列表；
- Replay不重复领域数据、Audit、Revision或Outbox，冲突请求返回稳定409；
- HTTP测试使用拒绝实现替换`fetch`，不存在真实网络调用。

## 3. 数据库与安全

Migration为`20260802000200_cw004e_experiment_learning_foundation`，正式总数28。四表全部
使用复合Tenant外键、`ENABLE/FORCE RLS`和`omnicommerce_app` Policy。Permission Seed
只执行一次旧权限快照，不存在Trigger、后台同步或运行时隐式授权。

## 4. 当前自动验证记录

- Database Experiment Integration：19/19；
- Experiment HTTP Integration：9/9；
- Experiment Schema：3/3；
- Experiment OpenAPI Contract：6/6；
- 全仓Unit：152/152；
- 全仓Integration：306/306（Assets 1、Database 150、Worker 7、API 148）；
- RLS Manifest与Tenant隔离：9/9；
- `pnpm lint`、`pnpm typecheck`、`pnpm build`与`pnpm secrets:scan`：通过；
- `pnpm ci:check`：退出码0；
- `prisma generate`、`prisma validate`、`prisma migrate status`与
  `pnpm db:migrate:check`：退出码0，正式Migration从27升级为28；
- 长期开发库在仓库外生成可恢复备份后以正式Migration重建，28/28通过，四个新增跨表
  Trigger已核查存在，Schema为最新；
- 独立临时空库28/28重放：通过；
- Fresh数据库Prisma Drift：`No difference detected.`；
- Fresh临时数据库：成功删除；
- 原始本机日志、临时连接信息和凭据不写入仓库。

## 5. 最终人工验收

2026-08-02已人工复核唯一Migration、跨表Check/Trigger、RLS与权限映射、Snapshot
白名单、事件脱敏、Ready/Support与Complete/Create Run锁序、并发编号、23个HTTP
合同、Fresh Replay、长期库升级及完整CI证据，并接受CW-004E-D基线。

## 6. 明确排除

未实现统计显著性、流量Assignment/Exposure、自动停止或Winner、外部广告/渠道、电商
执行、真实AI、自动Hypothesis结论、CW-004E-E或CW-004F。

## 7. 相关文档

- [实施合同](../codex/CW-004E-D-experiment-task.md)
- [ADR-019](../adr/ADR-019-market-intelligence-ai-governance.md)
- [数据库Schema](../05-database-schema.md)
