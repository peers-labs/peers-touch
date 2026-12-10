# PPL-D11-T7：LLMBox required 包与 Profile two exact-source Journey

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-D11-20261209",
  "taskId": "PPL-D11-T7",
  "workstreamId": "PPLD11-ADAPTER",
  "title": "跨仓 peers-plugins/llmbox 升级 enroll SDK、manifest required 与 0.2.0 重打包，扩展外部 Journey 并在 Profile two 取得 enrollment 全链路 FUNCTIONAL_PASS（含 KEK 重启硬门）",
  "workClass": "infrastructure",
  "completionClass": "functional",
  "executionMode": "build",
  "journeyId": "ppl-d11-j07-llmbox-enrollment-live",
  "closureId": "ppl-d11-t7-llmbox-profile-two-journey",
  "runtimeClass": "service",
  "writeSet": [
    "tooling/acceptance/gates/agent/external_plugin_journey.py",
    "tooling/acceptance/gates/agent/external_plugin_journey_test.py",
    "tooling/acceptance/external_journeys.yaml",
    "tooling/acceptance/gates.yaml"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/enrollment-token.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle/integration.md",
    "tooling/acceptance/external_journeys.yaml",
    "tooling/acceptance/gates/agent/external_plugin_journey.py"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 7200, "cleanupSeconds": 1200 },
  "checks": [
    { "id": "ppl-d11-t7-adapter-list", "command": "env -u CI python3.10 tooling/acceptance/gates/agent/external_plugin_journey.py --plugin llmbox --list", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-d11-t7-adapter-unit", "command": "env -u CI python3.10 -m unittest tooling.acceptance.gates.agent.external_plugin_journey_test", "verificationClass": "SOURCE_CHECK" },
    { "id": "ppl-d11-t7-enrollment-journey", "command": "cd \"${PEERS_PLUGINS_HOME:-../peers-plugins}/llmbox\" && PT_STATION_URL=\"$PT_TWO_URL\" PT_ADMIN_USERNAME=\"$PT_TWO_ADMIN\" PT_ADMIN_PASSWORD=\"$PT_TWO_PASSWORD\" DASHBOARD_USERNAME=\"$PT_TWO_ADMIN\" DASHBOARD_PASSWORD=\"$PT_TWO_PASSWORD\" node acceptance/run-enrollment-journey.mjs", "verificationClass": "FUNCTIONAL_CHECK" },
    { "id": "ppl-d11-t7-formal-gate", "command": "PT_STATION_URL=\"$PT_TWO_URL\" DASHBOARD_USERNAME=\"$PT_TWO_ADMIN\" DASHBOARD_PASSWORD=\"$PT_TWO_PASSWORD\" env -u CI python3.10 tooling/acceptance/gates/agent/external_plugin_journey.py --plugin llmbox --scenario enrollment-lifecycle", "verificationClass": "ACCEPTANCE_PROOF" }
  ],
  "doneWhen": [
    "配套跨仓变更（独立仓 peers-plugins 的 llmbox/ 子 module，路径以执行时核实的同级仓为准，按该仓流程交付，不属于本 Plan 写集）：go.mod replace 指向本仓 packages/sdk/go 并重生成；实现启动读 PEERS_PLUGIN_ENROLLMENT_TOKEN → plugin.enroll → 业务前等待；provider-plugin.json 声明 enrollment.mode=required；版本升到 0.2.0 并重新打包（新哈希，不复用 0.1.0），GOWORK=off go test -race ./... 通过",
    "扩展 peers-plugins/llmbox/acceptance Journey（manifest/runner）覆盖：Dashboard/Rotate 同步取得一次明文 → 安装 0.2.0 后状态 ENROLLED → 发现模型数与实时 discover 一致且不低于基线 12（动态目录以实时为准），glm-5.3-flash 真实生成 PASS → 吊销后显式重启进程被拒（enrollment_revoked/code12）→ Rotate 取新明文 → 显式 Restart 恢复生成 → 卸载后旧 token enroll 被拒",
    "grace 端到端断言：Rotate 后旧 rotated token 在 grace_until 窗口内仍可 enroll（契约允许），而按 installation 的 Revoke 后该旧 grace token 立即被拒；若 Runner 不实现该断言，则在证据中注明 grace 由 T3 -race 单测承载，不得在 Journey 结果中宣称已端到端验证",
    "KEK 硬门：在 Profile two（shuxian@10.37.118.48，compose pt-station-two，http://10.37.118.48:18080）确认 PT_SECRET_KEK 跨重启稳定；执行 mint→重启 Station→Reconcile unseal→enroll 成功的独立 readback；缺 KEK 路径有 fail-closed 证据（本地或测试）",
    "主仓 external_journeys.yaml 的 llmbox 条目 commit/ref 更新到含 enrollment Journey 的 peers-plugins 提交；适配器 --list 能发现新 scenario；gates.yaml 外部 Gate 仍指向同一适配器；适配器单测保持通过",
    "证据绑定当前主仓 commit 与 workspace digest，脱敏 ppet1_/JWT/sk-；临时管理员用完即删；不批量安装其它 Profile；无可用上游凭据或资源冲突时记 BLOCKED/UNPROVEN，禁止伪造 PASS"
  ],
  "failureBehavior": [
    "不 mock 上游网关或 enrollment 响应；真实 CDP/API + 真实 Profile + 真实凭据",
    "跨仓 peers-plugins 的提交/推送/PR 不在本 Plan 授权内自动执行，按其自有流程与用户授权",
    "不重置 Profile two 数据库（除非另行显式授权且满足 non-stable/租约）；不触碰 home/win-home 及其余公司 Profile",
    "若 Profile two 资源被占用，停车等待或由 Local Dev Runtime 协调，不规避 OS 租约",
    "本 Journey 是 CLOSURE 功能证据，不等同 FULL_RELEASE/正式 Acceptance Suite"
  ],
  "updatedAt": "2026-12-09T14:40:00.000Z"
}
```

## 完整闭环

这是 D11 的真实性闭包：required 包在真实 Station/Profile/上游凭据下证明“签发→自注册准入→数据面→吊销阻断→轮换恢复→卸载终结→重启 unseal”全链成立，且 Journey 所有权留在插件仓、主仓只提供注入入口。
