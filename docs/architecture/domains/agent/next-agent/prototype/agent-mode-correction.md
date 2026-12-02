# Agent 模式交互修正

> 2026-11-16 · 候选原型，保持 drafting

用户明确要求：“我们的agent+task模式，创建agent，然后执行task”；“整体要达到trae agent 模式的体验级别，不是trae ide模式！是agent 模式。内核要达到opencode能力！”

此次修正恢复原 Agent 与 Task 列表、Settings 模型行，降低主界面复杂度。内核差距继续按 AC01–AC15 跟踪，没有把原型能力当成生产实现。

## 参考观察

实际打开 <https://work.trae.cn/> 并检查渲染。未登录入口可见 New task、Your Task List、一个输入框、Auto 模型、附件/语音及按需能力。它是独立 Agent 网页，未观察本机 IDE。未登录限制使任务执行、Agent 定制和结果恢复无法实测，不作体验等价结论。

原始截图 `/tmp/peers-next-agent-review-20261115/trae-agent-reference.png` 已打开检查；不进入仓库。该观察只支持首屏层次判断。Peers 的具体布局以原 AgentRoster / TopicRail 和 UI Identity 为准。

## 连续计划的本次调整

| 项 | 修正 | 当前界面证据 | 生产边界 |
|---|---|---|---|
| AC01 模型 | 原 Settings 默认模型行；选择即保存，参数按需展开，删除重复模型目录 | 浏览器切换默认、返回原任务、按需打开参数 | 授权目录、模型和工具 conformance 未实测 |
| AC02 Agent | 原 AgentRoster；创建后直接进任务，Profile 保留名册；能力只显示绑定项，添加时搜索 | 创建、反复选择、Profile 草稿保存与绑定 | 生产 Actor / 版本 / 创建执行未接线 |
| AC03 Task | 原 TopicRail 当前 Agent 的任务；恢复最后选中任务；内容搜索与原位返回；归档可找回 | 两任务切换、跨 Agent 返回、草稿、焦点、归档恢复 | 真实持久化与跨端恢复未实测 |
| AC04–08 个人能力 | Settings 保留原分流；主界面不铺完整目录，Profile 的知识/高级配置折叠 | Skill 搜索绑定和草稿保留 | 真实 Skill/MCP/Plugin/Hooks/索引/记忆仍未证明 |
| AC09–13 执行与成果 | 问答、许可、进展与恢复留在对话；对象按需展开；工具入口收进“更多” | 代码任务提问、拒绝/允许、成果、宽窄返回 | 真实 shell / Browser / 文件 / 生成 UI 未运行 |
| AC14–15 持续与日常 | 目标、参数、调度的配置不占任务顶栏；模型、附件、语音保留在输入区 | 目标按需入口、模型参数与原草稿返回 | 后台调度、真实音频、语义达成仍未接线 |

## 本次验证

- `verify-list-recovery.mjs`：32 条浏览器断言，覆盖创建 Agent → 执行 Task、原列表、最后任务、Profile、Skill 绑定、搜索焦点、Settings 模型行与按需入口。
- `verify-list-layout.mjs`：36 条浏览器断言，覆盖代码提问/许可、拒绝保留草稿、成果回流、1920/1280/860/390 px 亮暗阅读、窄窗列表、归档恢复与横向溢出。
- 原型、宿主 TypeScript 检查通过；Portal 构建通过；primitive-layer-guard 通过，零新增组件覆盖。

截图已实际打开检查：`list-recovery-default.png`、`list-recovery-task.png`、`list-recovery-models.png`、`list-recovery-goal.png`、`list-layout-{1920-light,1280-dark,860-light,390-dark}.png`、`list-layout-profile.png`。结果确认原列表、单一对话顶栏、模型行、折叠高级配置与窄窗可读。图片及动态记录均在 `/tmp/peers-next-agent-review-20261115/`。

当前证据属于 `UX_REVIEW` / 原型 `FUNCTIONAL_CHECK`。真实任务质量、正式 Acceptance、Native、辅助技术、性能、登录后 TRAE 同题比较以及 OpenCode 内核等价为 `UNPROVEN`。用户尚未确认当前候选；没有伪造独立 accepted receipt。
