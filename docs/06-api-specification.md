# 06 — 内部API规范

**版本：** v0.2.0  
**风格：** REST + JSON  
**根路径：** `/api/v1`  
**契约源：** `specs/openapi-v1.yaml`

## 1. 设计原则

- API只暴露业务能力，不暴露数据库表；
- 客户端不得自行推进状态机；
- 写操作支持幂等和乐观锁；
- 异步操作返回`202 Accepted`及Job资源；
- 错误使用RFC 7807风格Problem Details；
- 所有资源都在组织上下文中授权；
- 外部连接器错误转换为稳定内部错误码。

## 2. 认证与上下文

### 2.1 登录

MVP支持邮箱/密码和刷新令牌；后续支持OIDC。

- Access Token短时有效；
- Refresh Token使用HttpOnly、Secure、SameSite Cookie；
- 高风险操作要求重新认证或MFA；
- 组织上下文通过URL和Token成员关系共同验证。

### 2.2 请求头

```http
Authorization: Bearer <token>
X-Correlation-Id: <uuid optional>
Idempotency-Key: <uuid required for selected POSTs>
If-Match: "<row-version>"
```

## 3. 通用响应

### 3.1 单资源

```json
{
  "data": {},
  "meta": {"correlationId": "..."}
}
```

### 3.2 集合

```json
{
  "data": [],
  "page": {"nextCursor": null, "limit": 50},
  "meta": {"correlationId": "..."}
}
```

### 3.3 错误

```json
{
  "type": "https://errors.omnicommerce.local/compliance-blocked",
  "title": "Compliance gate blocked the operation",
  "status": 409,
  "code": "COMPLIANCE_BLOCKED",
  "detail": "The SKU lacks an approved registration document.",
  "correlationId": "...",
  "violations": [{"field": "registration", "reason": "required"}]
}
```

## 4. 资源端点

### 4.1 组织和成员

```text
GET    /organizations
POST   /organizations
GET    /organizations/{orgId}
PATCH  /organizations/{orgId}
GET    /organizations/{orgId}/members
POST   /organizations/{orgId}/members
PATCH  /organizations/{orgId}/members/{memberId}
DELETE /organizations/{orgId}/members/{memberId}
```

### 4.2 项目

```text
GET    /organizations/{orgId}/projects
POST   /organizations/{orgId}/projects
GET    /organizations/{orgId}/projects/{projectId}
PATCH  /organizations/{orgId}/projects/{projectId}
POST   /organizations/{orgId}/projects/{projectId}/transition
```

状态变更使用`transition`命令：

```json
{"action":"START_COMPLIANCE_REVIEW","reason":"Initial data complete"}
```

### 4.3 SKU和导入

```text
POST   /organizations/{orgId}/projects/{projectId}/imports
GET    /organizations/{orgId}/projects/{projectId}/imports/{importId}
GET    /organizations/{orgId}/projects/{projectId}/imports/{importId}/errors
POST   /organizations/{orgId}/projects/{projectId}/imports/{importId}/apply
GET    /organizations/{orgId}/projects/{projectId}/skus
POST   /organizations/{orgId}/projects/{projectId}/skus
GET    /organizations/{orgId}/projects/{projectId}/skus/{skuId}
PATCH  /organizations/{orgId}/projects/{projectId}/skus/{skuId}
```

上传流程：先申请上传URL，再提交导入任务；文件不经过Web服务器内存转发。

### 4.4 配方、营养、包装和保质期

```text
POST /.../skus/{skuId}/formula-versions
GET  /.../skus/{skuId}/formula-versions
POST /.../skus/{skuId}/nutrition-profiles
POST /.../skus/{skuId}/packaging-versions
POST /.../skus/{skuId}/shelf-life-profiles
POST /.../skus/{skuId}/activate-version
```

已被批准或发布引用的版本不得PATCH，只能创建新版本。

### 4.5 文件、证据和事实

```text
POST /organizations/{orgId}/uploads/presign
POST /organizations/{orgId}/evidence
GET  /organizations/{orgId}/evidence/{evidenceId}
POST /organizations/{orgId}/evidence/{evidenceId}/verify
POST /.../skus/{skuId}/facts
POST /.../facts/{factId}/evidence-links
POST /.../claims
POST /.../claims/{claimId}/submit
```

### 4.6 合规

```text
POST /.../skus/{skuId}/compliance-assessments
GET  /.../skus/{skuId}/compliance-assessments/latest
POST /.../compliance-assessments/{assessmentId}/review
GET  /.../compliance/rules
POST /.../compliance/reassess
```

AI建议和最终人工决定分开保存。人工覆盖规则结论需要权限和理由；硬禁止规则不可覆盖，只能更新规则或证据后重算。

### 4.7 市场和竞品

```text
POST /.../market-snapshots
GET  /.../market-snapshots
POST /.../competitors
POST /.../competitors/import
```

数据必须带`sourceType`和`confidence`。

### 4.8 评分和经济模型

```text
POST /.../skus/{skuId}/scorecards/calculate
GET  /.../skus/{skuId}/scorecards/latest
POST /.../skus/{skuId}/cost-scenarios/calculate
GET  /.../skus/{skuId}/cost-scenarios
```

计算接口返回Job；结果引用固定输入快照。

### 4.9 内容工作室

```text
POST /.../skus/{skuId}/listing-packages/generate
GET  /.../listing-packages/{listingPackageId}
POST /.../listing-packages/{listingPackageId}/regenerate-section
PATCH /.../listing-packages/{listingPackageId}/draft
POST /.../listing-packages/{listingPackageId}/submit-review
```

`regenerate-section`必须说明目标字段和原因，不允许无痕覆盖。

### 4.10 审核与批准

```text
GET  /organizations/{orgId}/review-tasks
POST /organizations/{orgId}/review-tasks/{taskId}/decision
GET  /organizations/{orgId}/approvals
```

所有决定需要当前对象版本；若版本已变化返回`409 VERSION_CONFLICT`。

### 4.11 导出和发布

```text
POST /.../listing-packages/{id}/exports/ozon
GET  /.../exports/{exportId}
POST /.../listing-packages/{id}/publish-requests
POST /.../publish-requests/{id}/approve
POST /.../publish-requests/{id}/execute
POST /.../publish-requests/{id}/cancel
```

`execute`只有Publisher权限可调用，且系统再次验证审批和合规状态。

### 4.12 Ozon连接

```text
POST   /organizations/{orgId}/connections/ozon
GET    /organizations/{orgId}/connections/ozon
POST   /organizations/{orgId}/connections/ozon/{id}/test
POST   /organizations/{orgId}/connections/ozon/{id}/rotate
DELETE /organizations/{orgId}/connections/ozon/{id}
POST   /organizations/{orgId}/connections/ozon/{id}/sync
```

API不返回密钥和令牌，只返回Secret状态、权限、到期时间和最近测试结果。

### 4.13 实验、指标和报告

```text
POST /.../experiments
POST /.../experiments/{id}/start
POST /.../experiments/{id}/stop
POST /.../experiments/{id}/observations/import
GET  /.../experiments/{id}/metrics
POST /.../experiments/{id}/decision-report
GET  /.../decision-reports/{id}
```

### 4.14 任务和审计

```text
GET  /organizations/{orgId}/jobs/{jobId}
POST /organizations/{orgId}/jobs/{jobId}/retry
GET  /organizations/{orgId}/audit-events
```

## 5. 幂等规则

必须使用`Idempotency-Key`：

- 应用导入批次；
- 生成内容；
- 构建导出包；
- Ozon写操作；
- 指标批量导入。

服务器保存请求哈希和结果。相同Key不同请求体返回`409 IDEMPOTENCY_CONFLICT`。

## 6. 分页、过滤和排序

- 默认cursor pagination；
- `limit`最大100；
- 允许白名单过滤；
- 不直接暴露任意SQL排序字段；
- 大型导出异步生成文件。

## 7. 版本和兼容性

- URL大版本`/v1`；
- 小改动保持向后兼容；
- 删除字段先标记deprecated；
- 外部Ozon API版本与内部API版本分开；
- OpenAPI变更由CI执行breaking-change检查。

## 8. 审计要求

以下操作必须生成审计事件：

- 登录和权限变化；
- 查看/下载受限证据；
- 修改配方、标签、成本；
- 合规决定；
- 声明批准；
- 外部密钥管理；
- 发布批准与执行；
- 数据导出；
- 人工覆盖AI或规则建议。
