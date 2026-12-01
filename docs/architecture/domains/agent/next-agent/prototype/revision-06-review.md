# 0.6：继承既有设计的原型复核

> 历史记录：这次复核之后，用户指出设置仍嵌在 Agent 内。当前已接入真正全局 Settings → AI，见[入口修复复核](./revision-06-settings-ai-review.md)。本文 38 项及后续 11 项检查使用旧导航，不证明当前设置入口；`inheritance-models.png`、`inheritance-hooks.png`、`inheritance-narrow-settings.png`、`desktop-personal-hooks*.png` 均为旧内嵌设置截图。

> **Status**: drafting · 可操作设计候选  
> 范围：`peers-agent` 中 next-agent 设计与模拟原型；生产实现及正式 EDX admission 不在本次证明范围。

本次首先核对根 Agent、Provider 控制面、已接受 task-workbench、现有 AgentProfilePage、AgentWorkbench 和 Settings modules。基线与原始九能力域承接见 [inheritance-baseline.md](../inheritance-baseline.md)。0.5 的 Profile 模型与平行“我的能力”导航不再作为当前设计。

## 已修正的具体问题

| 发现 | 处置 | 可观察结果 |
|---|---|---|
| 既有个人能力被重新分配 | 沿 Settings 目录 / Profile 文档与绑定 / Topic 模型 | 入口、模型默认、规则与能力各自仍有原 owner |
| 普通 Chat 模型被放入 Profile | 删除原型 AgentConfig.modelId；保存完整 Topic pair 与账户默认 | 旧轮模型不变，下一轮覆盖或恢复继承 |
| 搜索 Esc 连带退出 Portal 全屏 | 当前搜索消费 Esc，关闭搜索并恢复按钮焦点 | 列表不下移，全屏与当前任务保留 |
| 名册主按钮挤掉 Profile 操作 | 分开角色正文与操作布局轨道 | 宽窄无新增横向溢出 |
| 打开工作对象后标题挤成极窄列 | 阅读时给对话/对象让出空间，头部操作精简，任务导航按需打开 | 标题保持可读，任务与角色仍可寻找 |
| 知识来源 ID 含冒号时快照无法打开 | 来源定位保留完整 opaque identity | 打开的是本轮消费的同一正文 |
| 后续模型不支持工具时队列会被消耗 | 模型可用校验由同一原型 helper 提供，准入前检查 | 输入保持排队，修复 Topic 模型后才进入下一轮 |
| 身份文档被模拟改稿解析器当修改指令 | SOUL 保留类型化快照；有界修改解析只消费工作规则/要求 | 不把身份原则误报成无法执行的改稿 |

## 当前功能观察

驱动：`/tmp/peers-next-agent-review-20261115/verify-v06.mjs`。  
结果：同目录 `v06-checks.json`；构建输出 `v06-build.log`。

38 项真实 Chromium 断言通过。覆盖名册创建、独立 SOUL/AGENTS、Settings 添加→Profile 绑定、配置与任务草稿返回、模型默认/覆盖/恢复继承、本轮快照、更新后的知识/记忆消费、停用与本次排除、来源正文、标签寻找、拒绝→原请求恢复、父任务接收有界子结果、模型失效后的队列保留与修复、地图逐功能处置和后继跳转。

全部模型、工具、检查和子协作仍由有界模拟器驱动。这些观察不能证明真实 LLM、MCP、Plugin、Hook Runtime、设备权限或用户资源隔离。地图包含 19 个功能模块、111 个功能点，每项都有上游基础、处置与当前未演示部分；可见范围不等于实现全部功能。

源码检查：TypeScript、primitive-layer guard、Portal build。构建保留既有 shared CSS 选择器及 chunk 大小警告；本次未修改共享原语。设计链接与格式检查在复核文档完成后执行。

## 已查看的视觉证据

截图通过实际渲染打开检查，现已移至仓库外 `/tmp/peers-next-agent-review-20261115/screenshots/`，不纳入 Git：

| 文件 | 状态 / 视口 / 主题 | 核查 |
|---|---|---|
| `inheritance-map-overview.png`、`inheritance-map.png` | 范围概览/模块展开，1440×1000，light | 继承基础、增量、功能与后继可区分；地图不是生产导航 |
| `inheritance-profile.png` | 未保存 Profile，1440×1000，light | 独立文档、绑定、保存、返回；无默认模型字段 |
| `inheritance-context.png` | 本轮依据，1440×1000，light | 模型来源、规则与知识快照；对话标题与工作对象并读 |
| `inheritance-narrow-settings.png` | Settings Models，420×850，dark | 默认模型与完整控件可读；无横向溢出 |
| `inheritance-rejected.png` | 拒绝后暂停，1440×1000，light | 原任务保留，恢复回原请求 |

主题截图由 `capture-v06-stable.mjs` 在有限动画完成后补采；实际暗色 palette 回读 text `#eceeed`、primary `#f2f4f2`，页面 background `rgb(27,29,28)`。瞬时转场图不证明最终配色。完整主题对比度、AT、触摸、长期列表性能与现场性能仍未证明。

## 完成边界

### 个人能力归属补核

用户再次指出 Skill/MCP/Plugin/Hooks 应在 Desktop。本次发现旧模块 SVG/JSON 未同步，Dashboard 仍写通用“configure / check / publish”；范围地图又将未来公共能力说明放在 Dashboard 面板内。已从原图源修正并重新渲染，Dashboard 明确标 `Provider / Model only`；公共预留移到独立折叠说明。

Desktop 设置四类入口明确为个人配置；“我的 Hooks”说明每个用户自定义触发时机、规则、启停与 Agent 绑定。定向浏览器检查 11 项通过，实际创建个人 Hook→绑定→模拟任务预算消费为 180，且窄窗口头部无横向溢出。证据：`/tmp/peers-next-agent-review-20261115/personal-capability-boundary-checks.json`。已打开查看临时检查图 `desktop-personal-hooks.png`、`dashboard-provider-model-only.png`、`scope-boundary-diagram.png`；这是原型观察，不是生产隔离或 Runtime Hook 证明。

本次交付的是继承检查、全范围地图及有界可操作原型。Plugins/Hooks CRUD、有界委派和 Goal 重开旧 deferred 范围时仍是提案；电脑控制保持 deferred，公共能力仅预留。现有正式合同没有被候选替换。

原型保持 drafting：独立 EDX receipt/admission、完整高保真、Native Journey、真实模型/工具/索引、多端和生产 Acceptance 都是 UNPROVEN。旧报告与截图只作历史，不能升级为当前生产完成证据。

预览服务由本次工作在确认旧 3274 已退出后恢复，实际入口为 `http://localhost:3200/?site=frontend-eles&eles=desktop&state=next-agent`；保留供用户审阅。无提交、推送或生产部署。`no_growth_needed`：本次没有新增稳定运行合同，基线纠偏在候选设计文档记录，现有知识层和正式 owner 继续有效。
