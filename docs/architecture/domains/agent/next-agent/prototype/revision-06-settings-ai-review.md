# 0.6：全局 Settings → AI 入口修复

> 历史记录：随后用户要求区分普通设置与高级能力。当前 AI 首屏与 Profile 默认折叠扩展能力，见[分层复核](./revision-06-settings-layers-review.md)。本文 31 项及 `global-ai-*.png` 记录分层前的平铺目录，不证明当前层次。

> Status：drafting · 模拟原型修复  
> 范围：`/home/shuxian/peers-some/peers-agent`，`feat/peers-agent`；仅 next-agent 候选及其全局原型宿主。

用户指出“设置要在 settings-AI 里”。原型此前在 Agent 内渲染能力管理，只有标题声称是 Settings，实际没有激活全局设置导航。当前页面接入现有 Settings 五组分区与 AI 目录，Agent 内移除设置页及其独立入口。

## 当前结构与可操作结果

| 要求 | 当前观察 | 证据 |
|---|---|---|
| 模型、Skills、MCP、Plugins、Hooks、知识、记忆在全局 Settings → AI | 外层左下齿轮进入；AI 目录可逐项选择 | 全局设置与七个目录断言；临时图 `global-ai-hooks.png` |
| Agent 只管理 Profile 身份、规则与绑定 | 原设置组件拆为 `AgentProfileView` 和 `CapabilitySettings`；原 `LibraryView` 删除 | 类型检查与源码引用复核；临时图 `global-ai-profile.png` |
| Profile 管理链接跳到真正设置页 | 激活外层 Settings 图标、AI 分组、具体目录；返回原 Profile | Profile → Hooks/Knowledge → 返回断言 |
| 导航不丢配置及原任务 | Profile 与任务输入保留；四类能力草稿独立，切组/切模块后保留；知识和记忆草稿各自保留 | 草稿、绑定、原任务往返断言 |
| 配置能够进入下一轮 | 新建 Hook 预算 180、Skill 时长 60、知识人数 6，绑定后进入模拟表单 | 本轮输入与配置快照断言 |
| 保留已有模型继承语义 | 当前轮不变，下一轮读新默认；Topic 覆盖优先，清空恢复账户默认 | Provider/Model pair、快照、覆盖与恢复断言 |
| Dashboard 仅 Provider/Model | 本次沿既定边界；候选 Desktop AI 不渲染 Provider 管理项 | AI 目录断言；既有边界文档 |

共同预览宿主只创建一份 `useWorkspace`，同时提供给 Agent 与 Settings。全局 panes 保持挂载；自定义 AI 内容也保持挂载，各种编辑草稿按类型保存。这只是原型状态共享，没有增加生产 Runtime 或持久化 Owner。

## 验证与视觉证据

驱动：`/tmp/peers-next-agent-review-20261115/verify-global-settings-ai.mjs`。结果：同目录 `global-settings-ai-checks.json`，31 项定向 Chromium 检查通过，无页面运行错误。执行动作均通过真实 UI；状态快照读取只用于核对模拟器的 Provider/Model、绑定与轮次消费。

TypeScript：`prototype-next-agent` 和 `prototype-ui-system` 通过。`primitive-layer-guard` 通过，零新增原语覆盖。Portal build 通过，保留既有共享 CSS 及大 chunk 警告。未跑生产构建、Native Journey 或正式 Acceptance，本次也不提出这些证明。

截图经实际打开查看，现已移至仓库外 `/tmp/peers-next-agent-review-20261115/screenshots/`，不纳入 Git：

- `global-ai-hooks.png`：1440×1000，外层齿轮和 AI/Hooks 选中；配置、启停与返回 Profile 可见。
- `global-ai-hooks-narrow.png`：420×850，目录与内容仍可操作，内容按窄列排布并可滚动。
- `global-ai-profile.png`：原角色草稿与绑定，管理链接指向全局 Settings → AI。

旧 `inheritance-models.png`、`inheritance-hooks.png`、`inheritance-narrow-settings.png`、`desktop-personal-hooks*.png` 是内嵌设置历史截图，不能作为当前设置入口证据。旧 38/11 项脚本保留历史；本次没有用旧选择器外推当前结果。

## 完成边界

本次可交付范围为“全局 Settings → AI 的模拟原型入口、状态与往返修复”。真实模型、MCP/Plugin/Hook Runtime、权限、Actor 隔离与正式 Acceptance 仍为 UNPROVEN。原型保持 drafting，未获产品方向确认，不成为生产 parity 基准。

`no_growth_needed`：复用了现有全局 Settings 和宿主状态，没有新增生产合同；本次付出的入口缺陷和回归检查在本复核记录，未复制正式所有权知识。后续原型管理入口检查须同时观察外层 Settings、AI 分组及具体目录选中。

3200 预览服务保留供审阅。未提交、推送或部署生产。
