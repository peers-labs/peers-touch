# PPL-T5：Dashboard 插件管理 UI

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-20261208",
  "taskId": "PPL-T5",
  "workstreamId": "PPL-UI",
  "title": "在 Dashboard AI 设置复合层新增 Provider 插件管理区：列表、zip 上传与作业进度、激活换版、停用、重启、卸载、错误类别与单副本提示，全部 i18n 化并测试",
  "workClass": "product-behavior",
  "completionClass": "functional",
  "executionMode": "build",
  "journeyId": "ppl-j05-dashboard-ui",
  "closureId": "ppl-t5-dashboard-ui",
  "runtimeClass": "service",
  "writeSet": [
    "apps/station/app/subserver/dashboard/web/src/api/client.ts",
    "packages/ui/composite/src/ai-provider-settings",
    "packages/locales"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/design.md",
    "docs/architecture/domains/agent/provider-control-plane.md",
    "docs/architecture/platform/client/ui-system/design.md"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 3600, "cleanupSeconds": 900 },
  "checks": [
    { "id": "ppl-t5-web-check", "command": "pnpm --dir apps/station/app/subserver/dashboard/web run check", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "ppl-t5-web-tests", "command": "pnpm --dir apps/station/app/subserver/dashboard/web run test -- --run provider-plugin", "verificationClass": "FUNCTIONAL_CHECK" },
    { "id": "ppl-t5-locales-parity", "command": "node tooling/scripts/check-desktop-locales.mjs", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "api/client.ts 增加 providerPlugin 七个调用（list、upload multipart、installStatus、activate、deactivate、restart、uninstall）与类型；上传使用 multipart 而非 JSON base64，带大小前置校验与进度回调",
    "ai-provider-settings 复合层新增 Provider 插件区：分组列表展示 plugin_id/版本/状态/能力/协议/重启计数/最近错误类别/active 版本；上传控件接受 zip 并轮询作业阶段与百分比；激活（含换版确认与失败回滚提示）、停用、重启、卸载（明示连接与历史保留）动作齐备且有确认与结果反馈",
    "degraded/failed/interrupted 与单副本不支持（409/501）有可读状态与重试入口；错误文案来自 locale key 与宿主错误类别映射，不展示插件原始 stderr/远程体",
    "所有用户可见字符串进入 packages/locales（zh/en 齐全，遵循 i18n 命名空间约定）；组件使用 @lobehub/ui 公共原语与既有 AI 设置布局，不新造基础控件、不内嵌硬编码中英文",
    "vitest 覆盖：列表渲染、上传-轮询状态机、动作确认与失败类别、权限/401 处理；pnpm check 与相关测试通过；不改动 Desktop 导航或普通 Actor 设置"
  ],
  "failureBehavior": [
    "不新增 Desktop/Mobile 插件管理入口",
    "不实现插件市场/签名 UI 或远程包浏览",
    "不以 mock API 代替 PPL-T4 真实端点；组件测试可使用夹具但生产接线走真实 client",
    "若 dashboard/web 脚本名与计划命令不同，以 package.json 实际脚本为准并在任务证据中记录，不降低检查类别"
  ],
  "updatedAt": "2026-12-08T09:10:00.000Z"
}
```

## 完整闭环

管理员获得完整产品路径：从 Dashboard AI 设置完成 LLMBox 包的安装到卸载，无需接触环境变量或主机。UI 只消费 PPL-T4 合同与既有 UI 体系；PPL-T6 的真实 Journey 可经同一 UI 或等价 API 执行。
