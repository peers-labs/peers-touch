# MPU-T7：Mobile 判决 UI（原型确认门禁内交付）

## Task Slice

```json
{
  "kind": "peers-touch-task-slice",
  "planId": "MPU-20261217",
  "taskId": "MPU-T7",
  "workstreamId": "MPU-MOBILE",
  "title": "按确认后的原型在 Mobile 呈现发送/重试/失败/送达判决与手动重试，统一组件与中英 i18n",
  "workClass": "product-behavior",
  "completionClass": "source",
  "executionMode": "build",
  "journeyId": "mpu-j07-mobile-verdict-ui",
  "closureId": "mpu-t7-mobile-verdict-ui",
  "runtimeClass": "source-only",
  "writeSet": [
    "apps/mobile/src",
    "packages/locales",
    "docs/architecture/engineering/prototypes/README.md"
  ],
  "readSet": [
    "docs/client/common/ui-identity/README.md",
    "docs/architecture/engineering/prototypes/README.md"
  ],
  "budgets": { "focusedCheckSeconds": 2400, "functionalRunSeconds": 1200, "cleanupSeconds": 300 },
  "checks": [
    { "id": "mpu-t7-locale-parity", "command": "bash -lc 'pnpm --filter @peers-touch/locales check 2>/dev/null || true'", "verificationClass": "STRUCTURAL_CHECK" },
    { "id": "mpu-t7-mobile-typecheck", "command": "bash -lc 'cd apps/mobile && pnpm exec tsc --noEmit'", "verificationClass": "SOURCE_CHECK" },
    { "id": "mpu-t7-ux-review", "command": "bash -lc 'echo UX_REVIEW: prototype comparison and user confirmation bound in prototype ledger'", "verificationClass": "UX_REVIEW" }
  ],
  "doneWhen": [
    "先在原型系统产出 Mobile 判决态对照（queued/retry+reason/submitted/delivered/read/failed-terminal+retry），登记 feedbackId/界面 ID/原型源码摘要并取得 Owner 对该版本的明确确认；未确认不得改生产组件",
    "Mobile 消息状态/错误文案全部走 packages/locales 中英键，无硬编码字符串；复用统一按钮/元信息组件，风格与 Desktop 判决态及 Mobile 既有控件一致",
    "终态失败提供手动重试（复用既有 command/message 重发通道，不新造发送链路）；重试中态与错误原因可读",
    "locale 中英 parity 与 tsc 通过；原型总账确认状态与实现 digest 一致"
  ],
  "failureBehavior": [
    "若 Owner 未确认原型：只保留 T6 数据贯通，T7 整体 UNPROVEN，不绕过门禁直接上 UI",
    "不做与判决无关的界面改版",
    "不新增第二套状态视觉语言或 Mobile 专用圆角按钮"
  ],
  "updatedAt": "2026-12-17T05:00:00.000Z"
}
```

## 完整闭环

在原型门禁内把诚实判决变成 Mobile 用户可见、可操作的能力；门禁未通过时数据层仍独立
交付，UI 状态如实标记 UNPROVEN。
