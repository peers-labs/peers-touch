# PPL-D11-T3：token 持久化、KEK 密封与 EnrollmentVerifier

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-D11-20261209",
  "taskId": "PPL-D11-T3",
  "workstreamId": "PPLD11-CONTRACT",
  "title": "enrollment token GORM 模型/仓储/019 迁移与部分唯一索引，hash+KEK Envelope 密文双列，固定 AAD 的 EnrollmentVerifier 与 Issue/Rotate/Revoke 事务语义、typed 错误与类别映射",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "ppl-d11-j03-token-persistence",
  "closureId": "ppl-d11-t3-token-persistence",
  "runtimeClass": "source-only",
  "writeSet": [
    "apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_enrollment_token.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_enrollment_token_repository.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_enrollment_index_migration.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_installation.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/models.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/migrations/019_provider_plugin_enrollment_tokens.sql",
    "apps/station/app/subserver/agent/service/providerplugin/enrollment.go",
    "apps/station/app/subserver/agent/service/providerplugin/enrollment_test.go",
    "apps/station/app/subserver/agent/service/providerplugin/projection.go",
    "apps/station/app/subserver/channel/secret/envelope.go"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/data-model.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle/enrollment-token.md",
    "apps/station/app/subserver/agent/service/provider_secret.go",
    "apps/station/app/subserver/channel/secret/envelope.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_index_migration.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/migrations/018_provider_plugin_installations.sql"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 1800, "cleanupSeconds": 600 },
  "checks": [
    { "id": "ppl-d11-t3-persistence-tests", "command": "cd apps/station/app && go test ./subserver/agent/infrastructure/persistence/ -run 'Enrollment|ProviderPlugin' -race", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-d11-t3-verifier-tests", "command": "cd apps/station/app && go test ./subserver/agent/service/providerplugin/ -run 'Enrollment|Token|Rotate|Revoke' -race", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-d11-t3-gofmt", "command": "cd apps/station/app && gofmt -l subserver/agent/infrastructure/persistence subserver/agent/service/providerplugin subserver/channel/secret 2>/dev/null | grep . && exit 1 || true", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "新增 agent_provider_plugin_enrollment_tokens GORM 模型并登记 AllModels()：token_id PK、token_hash UNIQUE、token_ciphertext NOT NULL、key_version、plugin_id/version/installation_id、scopes、status 三态、created_by、时间戳与 grace_until/expires_at/revoke_reason；installation_id 类型与安装表 uuid/varchar(36) 兼容",
    "幂等 Go 迁移创建 uq_enrollment_token_active_per_installation ON (installation_id) WHERE status='active'、token_hash 唯一及其余索引；019 SQL 含 Up/Down 标记且与 GORM/Go 迁移三方一致；SQLite 测试与 PG 语法语义均覆盖",
    "secret 新增 PurposePluginEnrollment=\"plugin_enrollment\"；密封固定五元组 Seal(kek,\"\",purpose,\"enrollment-token:<installationID>:<tokenID>\",plaintext)，token_ciphertext 存 Envelope JSON，key_version 取 Envelope.KEKVersion；Open 用相同四元组，mismatch/缺 KEK/解密失败返回 EnrollmentUnavailable(fail-closed)",
    "EnrollmentVerifier.Verify：定长解析 ppet1（t_+24hex，禁止 Split('_')）→ sha256(secret) 按 hash 取行 + subtle.ConstantTimeCompare；校验 status/grace 懒过期、(plugin,version,installation) 绑定，并 join installation 存在且状态∈probing/active/degraded；成功更新 last_used_at 并返回 claim（enrollment_id=token_id）",
    "Issue 仅在无 active 时插入否则 typed FailedPrecondition；Rotate 单事务+per-installation 锁「旧 active→rotated(grace_until=now+10m)→插新」；Revoke 支持 token_id 单吊与 installation 级（同时终结 active+grace rotated）；卸载删除该 installation 全部 token 的仓储原语",
    "类型化 EnrollmentError{Kind invalid|revoked|timeout|unsupported|unavailable} 与 enrollment_* 持久化类别常量；categoryFromError 最前 errors.As 映射且普通 error 不误分类；-race 测试覆盖索引冲突、事务顺序、grace、跨世代/卸载拒绝、KEK 往返"
  ],
  "failureBehavior": [
    "本切片不接 Manager 启动闸门、HTTP handler、UI 或 agent.go 装配",
    "不实现 KEK 自动生成/轮换重封；不把明文写入任何持久列或日志",
    "不新增逐次 enroll 事件表；sweeper 不得把过期 rotated 改写为 revoked",
    "不修改上游凭据 Seal 的既有 Purpose/AAD 行为"
  ],
  "updatedAt": "2026-12-09T14:40:00.000Z"
}
```

## 完整闭环

凭据材料与裁决端口在数据层闭合：任何上层（Manager/API）都能以纯函数式仓储与 verifier 完成签发、轮换、吊销与校验，且双列托管保证重启可还原。所有安全关键分支在本切片即有 -race 证伪测试。
