# PPL-T3：Manager 生命周期内核

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-20261208",
  "taskId": "PPL-T3",
  "workstreamId": "PPL-RUNTIME",
  "title": "实现 ProviderPluginManager：包存储/作业/对账/热切换/崩溃监督/拓扑准入，并把 LoadProviderPlugin 重构为无 env、无自注销的激活原语",
  "workClass": "infrastructure",
  "completionClass": "functional",
  "executionMode": "build",
  "journeyId": "ppl-j03-manager-lifecycle",
  "closureId": "ppl-t3-plugin-manager",
  "runtimeClass": "service",
  "writeSet": [
    "apps/station/app/subserver/agent/service/provider_plugin.go",
    "apps/station/app/subserver/agent/service/provider_plugin_test.go",
    "apps/station/app/subserver/agent/service/runtime_plugin_test.go",
    "apps/station/app/subserver/agent/service/runtime_plugin_tools_test.go",
    "apps/station/app/subserver/agent/service/runtime_plugin_artifact_test.go",
    "apps/station/app/subserver/agent/service/review_cli_test.go",
    "apps/station/app/subserver/agent/service/provider_http_live_test.go",
    "apps/station/app/subserver/agent/service/providerplugin/manager.go",
    "apps/station/app/subserver/agent/service/providerplugin/install_job.go",
    "apps/station/app/subserver/agent/service/providerplugin/store.go",
    "apps/station/app/subserver/agent/service/providerplugin/supervisor_policy.go",
    "apps/station/app/subserver/agent/service/providerplugin/activation.go",
    "apps/station/app/subserver/agent/service/providerplugin/topology.go",
    "apps/station/app/subserver/agent/service/providerplugin/projection.go",
    "apps/station/app/subserver/agent/service/providerplugin/manager_test.go"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/design.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle/data-model.md",
    "apps/station/app/subserver/agent/service/provider_adapter_registry.go",
    "apps/station/app/subserver/agent/service/runtime_plugin.go",
    "apps/station/app/subserver/agent/catalog/catalog.go",
    "apps/station/app/infrastructure/pluginruntime/supervisor.go"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 3600, "cleanupSeconds": 900 },
  "checks": [
    { "id": "ppl-t3-build", "command": "cd apps/station/app && go build ./...", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-t3-manager-race-tests", "command": "cd apps/station/app && go test -race ./subserver/agent/service/providerplugin/...", "verificationClass": "FUNCTIONAL_CHECK" },
    { "id": "ppl-t3-existing-plugin-tests", "command": "cd apps/station/app && go test -race ./subserver/agent/service -run 'TestProviderPlugin|TestRuntimePlugin'", "verificationClass": "FUNCTIONAL_CHECK" }
  ],
  "doneWhen": [
    "ProviderPluginManager 实现 Reconcile/List/StartInstallJob/InstallJob/Activate/Deactivate/Restart/Uninstall/Close；per-plugin_id 锁串行所有变更；作业注册表有阶段、TTL、容量与 (id,version,jobKind) 去重",
    "包存储按 data-model §5 布局：staging 解压校验后原子 rename 到 <id>/<version>，每安装私有 runtime 目录 0700；卸载先取消定时器、停进程 join、注销，再删行与目录，失败不谎报",
    "热切换严格按 design §4.4 六步：候选句柄探测（不注册、Exited 归 Manager）→锁内提升→单事务旧 disabled/新 active→注册表/catalog 替换（旧进程存活至注册成功）→有界 drain→失败回滚台账+重注册旧句柄+清理候选",
    "Manager 是句柄 Exited 唯一订阅者；degraded 退避 1/2/4/8/16s 上限 30s、10 分钟窗口 5 次；窗口内保留注册且调用映射 typed unavailable；耗尽 failed 并注销；Reconcile 对 active/degraded 重建、staged/probing 置 interrupted/failed，单行失败不阻断",
    "topology.go 读取 PEERS_STATION_CLUSTER_MODE：非 single 时管理变更 fail-closed（409/501 类别）且 Reconcile 不按本地包改写共享活代际",
    "LoadProviderPlugin 主体保留握手/身份比对/模型校验/错误分类与既有函数签名/注册语义（六个既有测试文件直接调用该原语并自行 defer Close，必须保持绿色），仅移除内部 Exited→Close 自注销监听并把 Exited 所有权交给 Manager；若必须改签名，本切片同步迁移 writeSet 内全部既有调用方测试；删除 os.Getenv(PT_PROVIDER_PLUGINS) 聚合的调用接线，env 聚合函数在 PPL-T7 删除前可暂留为无调用死代码",
    "race 测试用独立 fixture 插件覆盖：蓝绿切换事务顺序与回滚、候选句柄唯一、崩溃预算与重启、对账坏行隔离、卸载后解析不到适配器、幂等安装、单副本准入；既有 TestProviderPlugin/TestRuntimePlugin* 全绿"
  ],
  "failureBehavior": [
    "本切片不新增 HTTP 路由与 Dashboard UI（PPL-T4/T5）",
    "不删除 env 聚合与 compose（PPL-T7 硬切）",
    "不实现包上传 HTTP 边界；Manager 接收已落盘归档或作业输入端口",
    "崩溃重启不修改共享 pluginruntime 的一次性语义；Channel 路径不受影响",
    "所有远程诊断仍不进入错误文本/日志"
  ],
  "updatedAt": "2026-12-08T09:10:00.000Z"
}
```

## 完整闭环

Manager 让"安装一个插件"成为 Station 进程内可编排、可恢复、可隔离的生命周期行为：不依赖 HTTP 层即可用测试驱动验证全部状态机与切换算法。PPL-T4 只做鉴权端点与组合根接线，PPL-T6 用真实 LLMBox 验证端到端。
