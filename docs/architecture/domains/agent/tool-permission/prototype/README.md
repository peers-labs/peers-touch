# 工具授权干预（Tool Permission Intervention）— 原型

> 元数据：`status: pending-review` · `owner: Peers-Touch Agent Team` · `updated: 2026-12-24`
> 对应设计：[`../../execution-plans/20261223-local-tool-default-access-and-permission-modes.md`](../../execution-plans/20261223-local-tool-default-access-and-permission-modes.md)

---

## 原型在哪

- 共享原型物料（与 Desktop / Frontend Eles 同一套 peers-ui 宿主）：
  `packages/prototypes/shared/ui-system/agent/intervention/`
  - `ToolPermissionScene.tsx`：审批托盘场景（对话上下文 + InterventionBar + 标本切换条）。
  - `intervention-model.ts`：纯判定/状态内核（黑名单 → 越根 → grant → 模式 → 默认 ask；批量兄弟覆盖；键盘模型；adapter 能力矩阵）。
  - `fixtures.ts`：DM / CLI、写/改/Shell/越界/黑名单、批量 2–4 的样例数据。
  - `intervention.css`：仅 `pa-iv-*` 领域组合类；通用控件使用 `@peers-touch/ui`。
  - `intervention.test.ts`：Vitest 用例（取最严格判定、grant 不扩大根、批量覆盖、键盘、adapter 矩阵）。
- 挂载方式：**不新增 Portal 可见卡片**（遵守原型 skill §6.5「Desktop 只有一张 Shell 入口」），
  作为 North Star Desktop Shell 内的 review surface 接入
  `packages/prototypes/shared/ui-system/DesignDirections.tsx`，深链：

  ```text
  make run-prototype
  # 打开 Portal 后访问：
  http://127.0.0.1:3200/?site=desktop&surface=tool-permission&theme=light
  ```

  支持参数：`scenario=write|edit|shell|outofroot|blacklist|batch`、`runtime=dm|cli`、
  `batch=2|3|4`、`theme=light|dark`、`lang=zh|en`、`sel=reject`、`chrome=off`。

> 说明：早期曾在 `packages/prototypes/desktop/features/tool-permission/` 建过独立 Vite
> 工程并在私有 :3317 端口截图。该形态不符合原型标准（新增可见 desktop 卡片、自造基础件、
> 未走总账/标准 Portal），已在 P0 修正中删除；其纯内核与测试迁入上述共享模块，旧提交保留在
> git 历史（分支 `feat/tool-permission-longterm`，rebase 前 `ef97da6a8`）。

## 落地目标

P4 晋升为 `@peers-touch/ui-composite` 的 `agent-intervention` / `agent-permission-mode`
（`ptc-iv-*` / `ptc-pm-*`），由 Desktop `ToolCallCard` / composer / WorkspaceSelector 接线；
P1 的 Station `DecideIntervention` + grant 内核与本原型判定语义对齐。原型本身不接真实后端。

## 怎么跑

```bash
make run-prototype                 # 标准入口（Portal :3200，自动注入本 worktree 身份）
# 或多 worktree 并行：VITE_PROTOTYPE_PORT=3320 make -w run-prototype
```

证据截图由 Playwright 驱动**标准 Portal 全屏 Shell** 实拍（非私有端口、非脱离框架的页面）。

## 对应设计

覆盖设计 §3.3（一键授权/scope 行）、§3.6（判定序、fail-closed、批量兄弟覆盖、remember 例外）、
§3.7（InterventionBar 托盘、编号行、键盘、批量 Tab、四模式下拉、写/改/Shell/越界/黑名单正文、
明暗与宽窄）、§3.8（DM 与 CLI 双运行时形态）。仅原型与样例数据，不含生产代码/proto 变更。

## 总账状态

`pending-review`（待 Owner 对标准 Portal 截图确认）。未 confirmed 前不作为 P1/P4 落地依据。

## 已知差异 / 待补

- **2026-12-26 决策竖排（Product decision，取代 12-25 横排尝试）**：Owner 反馈横排不像既有 agent harness，且七八个选项不适合横排。当前登记的 `agent-intervention` surface 使用竖排 radio 决策列表（Allow once / Remember / Reject），Remember 的 scope 分段控件置于同行右侧；选项区最大高度 232px，超出后内部滚动。选择“拒绝”后在列表下方展开单行理由输入。生产宿主未接线的模式选择与 Stop 不渲染，空的 Workspace root 占位也不显示。原型 adapter 直接复用该 composite；旧 `ToolPermissionScene.tsx` 仅保留为 P0 对照，不是当前 CAS surface。L2 证据：真实小派页 `assets/20261225-p6-native-harness/19-real-peer-vertical.png`；8 项注入压力验证 `21-vertical-eight-options-stress.png`（非新增协议选项）。横排阶段证据 `17/18` 与 Portal `14/15/16` 保留为历史对照。
- 标本切换条（`data-pt-harness`）是评审用原型 chrome，`chrome=off` 可隐藏；不进入生产。
- 模式下拉用 peers-ui `Select`（富 label + leading icon），与设计稿的图标盒 32px 描述行视觉等价；
  P4 如需完全定制的 mode menu，应作为 `@peers-touch/ui` 原语变体提升，不在页面层自造浮层。
- 证据为浏览器 L1/L2/L3（源码、实拍截图、真实点击/键盘/溢出断言）；尚未登记
  `evaluate-specimens.mjs` craft suite 与 Experience Case / 独立评审 receipt（属 P4 material 准入），
  该特定 gate 标记 `UNPROVEN`。
- DM/CLI 真机 Tauri/WebView（profile `one` + Xvfb :91 + `/tmp/peers-one.sock`）属 P6，P0 不声称 Native 证据。
