# PPL-T1：包合同与安装内核

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-20261208",
  "taskId": "PPL-T1",
  "workstreamId": "PPL-CONTRACT",
  "title": "新增 Provider 插件管理面 proto 消息与 provider-plugin.json v1 manifest/安全 zip 安装内核及回归测试",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "ppl-j01-package-contract",
  "closureId": "ppl-t1-package-contract",
  "runtimeClass": "source-only",
  "writeSet": [
    "model/domain/agent/provider.proto",
    "apps/station/app/subserver/agent/model/provider.pb.go",
    "apps/station/app/subserver/agent/service/providerplugin/package_manifest.go",
    "apps/station/app/subserver/agent/service/providerplugin/package_archive.go",
    "apps/station/app/subserver/agent/service/providerplugin/package_manifest_test.go",
    "apps/station/app/subserver/agent/service/providerplugin/package_archive_test.go",
    "apps/station/app/subserver/agent/service/providerplugin/testdata"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/design.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle/data-model.md",
    "apps/station/app/subserver/agent/service/provider_plugin.go",
    "packages/sdk/go/provider/v1/validation.go",
    "apps/station/app/subserver/channel/pluginpkg/manifest.go",
    "apps/station/app/subserver/channel/pluginpkg/install.go"
  ],
  "budgets": { "focusedCheckSeconds": 1800, "functionalRunSeconds": 1800, "cleanupSeconds": 600 },
  "checks": [
    { "id": "ppl-t1-proto-gen", "command": "./model/build.sh", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-t1-manifest-archive-tests", "command": "cd apps/station/app && go test ./subserver/agent/service/providerplugin/ -run 'TestManifest|TestArchive|TestLint' -race", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-t1-gofmt", "command": "cd apps/station/app && gofmt -l subserver/agent/service/providerplugin model 2>/dev/null | grep . && exit 1 || true", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "data-model §3 的 ProviderPlugin* 管理消息（含 ProviderPluginStatus/ErrorCategory 枚举与 INTERRUPTED=11、Restart/Uninstall 版本解析注释）落入 model/domain/agent/provider.proto 并经 ./model/build.sh 生成；无手写生成代码",
    "provider-plugin.json v1 结构与 Lint 实现：schemaVersion=1、id 正则且与 Describe plugin_id 一致、version 非空且与 Describe version 一致、kind=model|runtime、宿主平台 entry 必填且路径为包内相对路径、protocol 区间合法、model capabilities 白名单与 providerv1.ValidateDescriptor 同源且必含 generate/cancel；一次性返回全部 lint 问题",
    "zip 安装内核强制：条目数 ≤2048、归档 ≤200MiB、解压 ≤512MiB、单文件 ≤128MiB；拒绝绝对路径/盘符/.. 逃逸/符号链接/硬链接/设备条目；入口常规文件补 0755，目录 0700；staging 与版本目录原子 rename 原语可用",
    "回归 fixture 覆盖 2026-12-08 LLMBox 旧描述符（capabilities 含 prepare_backend、JSON 含 backendProtocols）被 manifest/合同校验拒绝；另覆盖 zip-slip、超限、未知 capability、身份不一致",
    "新包只依赖标准库、公共 SDK 生成包与既有 infrastructure，不 import dashboard 或 Station 业务子系统；gofmt 干净"
  ],
  "failureBehavior": [
    "本切片不接 Manager、不接 HTTP 路由、不改 agent.go 启动路径",
    "不实现签名验证、市场、远程拉取或多平台打包策略",
    "不修改 channel/pluginpkg 行为；共享 helper 抽取如非必要不在本切片进行",
    "校验结论只含宿主侧类别与字段问题，不读取或回传插件远程诊断"
  ],
  "updatedAt": "2026-12-08T09:10:00.000Z"
}
```

## 完整闭环

安装内核作为独立可测能力闭合：任何上层 Manager 在解压包之前就能用同一套 manifest/归档规则拒绝坏包，且校验口径与当前 SDK Describe 白名单一致。切片结束时 `providerplugin` 包的合同与安全原语有 race 测试和漂移回归，proto 管理合同已生成；后续 T2/T3 直接消费，不返工合同。
