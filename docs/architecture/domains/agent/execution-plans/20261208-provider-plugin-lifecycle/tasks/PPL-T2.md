# PPL-T2：安装台账持久化

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-20261208",
  "taskId": "PPL-T2",
  "workstreamId": "PPL-CONTRACT",
  "title": "ProviderPluginInstallation GORM 模型、AllModels 登记、两个部分唯一索引的幂等 Go 迁移、018 SQL 快照与 CAS 仓储",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "ppl-j02-install-ledger",
  "closureId": "ppl-t2-install-ledger",
  "runtimeClass": "source-only",
  "writeSet": [
    "apps/station/app/subserver/agent/infrastructure/persistence/models.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_installation.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_installation_test.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_index_migration.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/migrations/018_provider_plugin_installations.sql"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/data-model.md",
    "apps/station/app/subserver/agent/infrastructure/persistence/provider_owner_migration.go",
    "apps/station/app/subserver/agent/infrastructure/persistence/migrations/017_provider_station_ownership.sql",
    "apps/station/app/subserver/agent/agent.go"
  ],
  "budgets": { "focusedCheckSeconds": 1800, "functionalRunSeconds": 1800, "cleanupSeconds": 600 },
  "checks": [
    { "id": "ppl-t2-persistence-tests", "command": "cd apps/station/app && go test ./subserver/agent/infrastructure/persistence/ -run 'ProviderPlugin|ProviderPluginIndex' -race", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-t2-all-models-test", "command": "cd apps/station/app && go test ./subserver/agent/infrastructure/persistence/ -run TestAllModelsIncludes -race", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-t2-gofmt", "command": "cd apps/station/app && gofmt -l subserver/agent/infrastructure/persistence | grep . && exit 1 || true", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "ProviderPluginInstallation GORM 模型字段与 data-model §4 表一致（含 manifest_json/capabilities/protocols JSONB、status、last_error、restart_count、时间戳、唯一 (plugin_id,version)），并登记进 AllModels()；既有 TestAllModelsIncludes 模式补充本模型断言",
    "幂等 Go 后迁移创建 uq_provider_plugin_active_one（WHERE status IN ('active','degraded')）与 uq_provider_plugin_probing_one（WHERE status='probing'），已存在时跳过，风格对齐 MigrateProviderOwnerIndexes；调用点接线在 PPL-T4 随 agent.go 组合根完成",
    "018_provider_plugin_installations.sql 带 -- +migrate Up/Down 标记与完整 DDL（含两个部分索引与 status 普通索引），作为规范快照；不在 migrations.go 注册 SQL（仓库无 SQL embed/runner）",
    "仓储提供：按 (id,version) upsert/读取、按 plugin_id 分组列表、带旧状态条件的 CAS 状态推进、切换事务所需的旧行 disabled+新行 active 原子方法、删除行；状态枚举与 proto 一致",
    "测试覆盖：同 id 两版本 probing+active 可共存；两个 active/degraded 被部分索引拒绝；同 id 两个 probing 被拒绝；CAS 旧状态不匹配时不推进；卸载删除"
  ],
  "failureBehavior": [
    "本切片不启动进程、不实现 Manager 编排与 HTTP 端点",
    "不为多副本做 fencing；拓扑准入在 PPL-T3",
    "不修改 agent_providers 表或凭据表；Provider 继续以 protocol 字符串引用插件",
    "Postgres 专属部分索引的测试若使用 sqlite 需显式跳过或用 Postgres 测试单元，不得伪造索引行为"
  ],
  "updatedAt": "2026-12-08T09:10:00.000Z"
}
```

## 完整闭环

台账层独立闭合：安装事实有了唯一持久真源与可并发安全的状态推进原语，索引设计经测试证明蓝绿换版的事务顺序可行。PPL-T3 的 Manager 只编排这些仓储方法与进程句柄，不再自行发明状态存储。
