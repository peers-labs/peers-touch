# PPL-D11-T1：Enrollment 合同与 manifest 声明

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-D11-20261209",
  "taskId": "PPL-D11-T1",
  "workstreamId": "PPLD11-CONTRACT",
  "title": "proto-first 定义 enroll 线消息/四管理 RPC/VersionInfo 13-16/错误码 12，并为 provider-plugin.json 增加 enrollment.mode off|required 与 lint",
  "workClass": "infrastructure",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "ppl-d11-j01-contract",
  "closureId": "ppl-d11-t1-contract-manifest",
  "runtimeClass": "source-only",
  "writeSet": [
    "model/domain/provider_plugin/provider_plugin.proto",
    "model/domain/agent/provider.proto",
    "packages/sdk/go/provider/v1/provider_plugin.pb.go",
    "apps/station/app/subserver/agent/model/provider.pb.go",
    "apps/desktop/src/gen/proto/domain/agent/provider_pb.ts",
    "apps/desktop/src/gen/proto/domain/provider_plugin/provider_plugin_pb.ts",
    "apps/station/app/subserver/agent/service/providerplugin/package_manifest.go",
    "apps/station/app/subserver/agent/service/providerplugin/package_manifest_test.go"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/enrollment-token.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle/data-model.md",
    "packages/sdk/go/provider/v1/contract.go",
    "apps/station/app/subserver/agent/service/providerplugin/package_manifest.go"
  ],
  "budgets": { "focusedCheckSeconds": 1800, "functionalRunSeconds": 1800, "cleanupSeconds": 600 },
  "checks": [
    { "id": "ppl-d11-t1-proto-gen", "command": "./model/build.sh", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-d11-t1-manifest-tests", "command": "cd apps/station/app && go test ./subserver/agent/service/providerplugin/ -run 'TestManifest|TestLint' -race", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-d11-t1-gofmt", "command": "cd apps/station/app && out=$(gofmt -l subserver/agent/service/providerplugin subserver/agent/model); test -z \"$out\"", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "provider_plugin.proto 新增 PluginEnrollRequest/Response（token/plugin_id/version/instance_nonce/sdk_protocol；enrollment_id=token_id），重新生成 packages/sdk/go/provider/v1/provider_plugin.pb.go，无手写生成代码",
    "agent/provider.proto 追加 ProviderPluginEnrollmentState 枚举、ProviderPluginVersionInfo 字段 13 enrollment_required/14 enrolled_at_unix/15 enrollment_state/16 last_error_reason，以及 Issue/Rotate/List/Revoke 四 RPC 与 TokenInfo/Request/Response（字段号严格按 enrollment-token.md §5.4）；ProviderPluginErrorCategory 追加 PROVIDER_PLUGIN_ERROR_ENROLLMENT=12；重新生成 provider.pb.go",
    "./model/build.sh 同时回写已跟踪的 apps/desktop/src/gen/proto/domain/agent/provider_pb.ts 与 .../provider_plugin/provider_plugin_pb.ts，二者随本切片一并提交（仅生成产物）；不手改任何 _pb.ts/_pb.go",
    "Manifest 增加可选 Enrollment *EnrollmentManifest{Mode string}，取值仅 off|required（缺省 off）；Lint 拒绝未知 mode；enroll 不进入封闭 capabilities 白名单，既有白名单漂移一致性测试不被破坏",
    "manifest 声明 required 但运行时不支持 plugin.enroll 的一致性判定有明确错误类别 ENROLLMENT_UNSUPPORTED 的合同常量/注释（本切片不接运行时探测）",
    "测试覆盖：off/缺省通过、required 通过、未知 mode 拒绝、enroll 不得作为 capability；proto 生成后 Go 构建通过；gofmt 干净"
  ],
  "failureBehavior": [
    "本切片不实现 SDK 调用、Station handler、持久化或 HTTP 路由",
    "不新增 enrollment 影子态 enroll 或服务端策略字段",
    "不修改既有字段号或重排 proto；只做向后兼容追加",
    "不编辑生成文件以外的 .pb.go 逻辑"
  ],
  "updatedAt": "2026-12-09T14:40:00.000Z"
}
```

## 完整闭环

合同与包声明作为后续所有切片的唯一上游：SDK、持久化、Manager、API、UI 都消费本切片冻结的字段号与 mode 语义。切片结束时 proto 可生成、manifest lint 可独立拒绝非法声明，无需运行时即可证伪合同漂移。
