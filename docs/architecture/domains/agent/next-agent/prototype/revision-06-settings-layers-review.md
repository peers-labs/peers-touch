# 0.6：普通设置与高级能力

> Status：drafting · 模拟原型增量修订  
> 范围：`peers-agent` 的 next-agent Settings → AI 与 Profile，未涉及生产 Runtime。

用户要求产品分层，避免把 Hooks 等高级概念直接暴露给普通用户。当前沿既有管理归属调整展示与入口，不以功能地图的完整范围铺满首屏。

| 入口 | 默认展示 | 主动展开后 |
|---|---|---|
| Settings → AI | 模型、知识、记忆、发现、语音输入 | “高级能力”：Skills、MCP、Plugins、Hooks、定时任务 |
| Agent Profile | 名称、用途、工作方式、角色与原则、工作要求、知识与记忆范围 | “高级能力”：扩展绑定与管理跳转 |

普通用户可以直接保存并使用助手。角色与工作要求继承 SOUL/AGENTS 字段，用普通文字表达。技术扩展的管理和绑定都经过高级入口；显式从 Profile 跳到 Hooks 时，Settings 自动展开高级目录并定位 Hooks。返回仍是原 Profile 草稿与绑定区。

折叠只改变展示：保留能力、绑定和未保存的编辑。收起正在查看的高级目录回到模型页；切组后重新进入 AI 先显示常用设置。已绑定的高级规则在下一轮仍按原执行语义消费，不因界面折叠而取消。

23 项真实 Chromium 定向检查通过：默认隐藏、常用入口、键盘展开、收起返回、草稿保留、Profile 常用文案与直接保存、高级跳转、返回与绑定、原任务草稿、隐藏绑定的模拟消费、账户默认和窄窗口。驱动与结果在 `/tmp/peers-next-agent-review-20261115/verify-ai-layers.mjs`、`ai-layers-checks.json`。

宽窄截图已实际打开查看，作为临时检查证据移至仓库外 `/tmp/peers-next-agent-review-20261115/screenshots/`，不纳入 Git：

- `ai-layers-common.png`、`ai-layers-common-narrow.png`：常用目录，1440×1000 / 420×850；高级能力折叠，Hooks 不直接展示。
- `ai-layers-advanced.png`、`ai-layers-advanced-narrow.png`：主动展开的高级目录与 Hooks；配置、启停及返回保留。
- `ai-layers-profile.png`：普通角色配置，不出现技术文件名或四类扩展绑定。

检查在窗口适配完成后断言设置容器、内容与列表无横向溢出；窗口尺寸刚切换时 Segmented 仍在调整，不能把瞬时测量当作稳定布局结论。未据此提出性能或原生触摸证明。

两个原型 TypeScript 与 primitive-layer-guard 通过；Portal build 通过，保留既有 CSS/chunk 警告。折叠目录与内容共同宿主仍保留挂载，未增加配置 Owner 或兼容路径；无本次范围未解决缺陷。

旧 `global-ai-*.png` 和上一轮 31 项检查保留为平铺目录历史，不证明当前分层。真实扩展运行、权限、Actor 隔离、Native Journey 与正式 Acceptance 仍 UNPROVEN。原型保持 drafting，未作为生产确认基准。

`no_growth_needed`：本次新增产品展示原则记录在 surface-boundary.md，继承的管理 Owner 与模型/绑定语义不变；没有新增生产合同。临时浏览器已关闭，3200 预览保留供审阅。未提交或推送。
