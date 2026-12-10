# PPL-D11-T6：Dashboard Enrollment 控件与 i18n

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "PPL-D11-20261209",
  "taskId": "PPL-D11-T6",
  "workstreamId": "PPLD11-CONTROL",
  "title": "ProviderPluginManager 增加 Enrollment tokens 列表/签发轮换一次明文/吊销、enrollment_state 与 legacy 徽标计数、kind 错误文案，全量 i18n 并重建 web/dist",
  "workClass": "product-behavior",
  "completionClass": "functional",
  "executionMode": "build",
  "journeyId": "ppl-d11-j06-dashboard-ui",
  "closureId": "ppl-d11-t6-dashboard-ui-i18n",
  "runtimeClass": "service",
  "writeSet": [
    "apps/station/app/subserver/dashboard/web/src/api/providerPlugins.ts",
    "apps/station/app/subserver/dashboard/web/src/components/ProviderPluginManager.tsx",
    "apps/station/app/subserver/dashboard/web/src/components/ProviderPluginEnrollment.tsx",
    "apps/station/app/subserver/dashboard/web/src/components/ProviderPluginEnrollment.test.tsx",
    "apps/station/app/subserver/dashboard/web/dist",
    "packages/locales/en/dashboard.json",
    "packages/locales/zh-CN/dashboard.json"
  ],
  "readSet": [
    "docs/architecture/domains/agent/provider-plugin-lifecycle/enrollment-token.md",
    "docs/architecture/domains/agent/provider-plugin-lifecycle/README.md",
    "apps/station/app/subserver/dashboard/web/src/api/providerPlugins.ts"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 2400, "cleanupSeconds": 900 },
  "checks": [
    { "id": "ppl-d11-t6-web-check", "command": "pnpm --dir apps/station/app/subserver/dashboard/web run check", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "ppl-d11-t6-web-tests", "command": "pnpm --dir apps/station/app/subserver/dashboard/web run test -- --run ProviderPluginEnrollment", "verificationClass": "FUNCTIONAL_CHECK" },
    { "id": "ppl-d11-t6-dashboard-locale-parity", "command": "node -e \"const fs=require('fs');const flat=(o,p='')=>Object.entries(o).flatMap(([k,v])=>v&&typeof v==='object'&&!Array.isArray(v)?flat(v,p+k+'.'):[p+k]);const a=flat(JSON.parse(fs.readFileSync('packages/locales/en/dashboard.json','utf8'))).sort();const b=flat(JSON.parse(fs.readFileSync('packages/locales/zh-CN/dashboard.json','utf8'))).sort();const miss=a.filter(x=>!b.includes(x));const extra=b.filter(x=>!a.includes(x));if(miss.length||extra.length){console.error('dashboard locale parity mismatch',{miss:miss.slice(0,10),extra:extra.slice(0,10)});process.exit(1)}console.log('dashboard locale parity OK',a.length)\"", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "ppl-d11-t6-dist-build", "command": "pnpm --dir apps/station/app/subserver/dashboard/web run build", "verificationClass": "STRUCTURAL_CHECK" }
  ],
  "doneWhen": [
    "providerPlugins.ts 增加 Issue/Rotate/List/Revoke 类型与调用；ProviderPluginErrorCategory 镜像加 ENROLLMENT=12 与 kind→locale key 映射；类型与 proto/UseProtoNames 实际 JSON 命名一致，避免数字/字符串枚举错配",
    "新增 Enrollment 区：token 列表（token_prefix/status/创建/最后使用/grace）、签发与轮换（成功后明文仅展示一次+复制按钮+“关闭后不可再查看”提示）、吊销（二次确认，说明会停止运行实例）；按 installation 或 plugin+version 定位",
    "版本行展示 enrollment_state（legacy/pending/enrolled/revoked）与 legacy 徽标；提供 live legacy 计数展示；enrollment 错误按 last_error_reason kind 显示可操作文案（无效/已吊销/超时/不支持/KEK 不可用），不显示 token/哈希/密文或插件原始 stderr",
    "所有用户可见字符串进入 packages/locales/en|zh-CN/dashboard.json 的 providerPlugin.enrollment.* 键，en/zh 键集 parity 通过；使用既有 @lobehub/ui 原语与 ProviderPluginManager 布局，不新造基础控件、不硬编码中英文",
    "vitest 覆盖：列表/一次明文/吊销确认/409 引导 Rotate/kind 文案映射/legacy 徽标；pnpm check 与相关测试通过；运行 build 后把 apps/station/app/subserver/dashboard/web/dist 的重建产物纳入本切片提交（提交前用 git status 确认 dist 无遗漏 diff；dist 是 embed.go 嵌入的已跟踪产物）"
  ],
  "failureBehavior": [
    "不新增 Desktop/Mobile 管理入口",
    "不以 mock API 替代 T5 真实端点；组件测试可用夹具，生产接线走真实 client",
    "不实现完整审计页/轮换策略表单",
    "check-desktop-locales.mjs 只覆盖 apps/desktop，不得作为 dashboard parity 证据；本切片用内联 dashboard.json 键集比对（或在 web vitest 内等价断言）"
  ],
  "updatedAt": "2026-12-09T14:40:00.000Z"
}
```

## 完整闭环

管理员获得完整可视化与可操作路径，且所有文案/产物合规。T7 的 CDP Journey 可直接操作该 UI 完成签发/吊销/轮换。
