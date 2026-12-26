# ContentReel — 内容放映组件（原型）

> 状态：drafting · 跨端（Desktop / Mobile）· 纯展示原语

## 是什么

一个与具体业务过程解耦的**流式内容放映组件**：把有序的通用内容块
（叙述/思考 `narration`、执行步骤 `step`、状态 `status`、产物 `artifact`）
放进**同一个区块**连续呈现；进行中自动跟随最新内容，用户上滑即暂停跟随，
出现「回到最新」胶囊，点击恢复跟随。参考 DeepSeek mobile / 豆包的思考过程
放映，但视觉遵循 Peers UI Identity（矿灰纸白、Pine 单点强调、Quiet Protocol）。

它**不是** agent/thinking 专用过程组件：host 负责把各自领域事件映射成
`ReelBlock[]` 并拥有文案/i18n/数据。Mobile 与 Desktop 复用同一组件，仅外层
框与高度不同。

## 文件

- `ContentReel.tsx` / `content-reel.css` / `types.ts` / `index.ts`：原型原语
- `ContentReelScene.tsx` / `content-reel-scene.css`：Desktop Shell 内 review 场景
- 生产原语：`packages/ui/web/src/content-reel/`（`@peers-touch/ui` 导出）

## 运行（统一原型入口，不要起独立工程）

```bash
VITE_PROTOTYPE_HOST=0.0.0.0 make run-prototype   # Portal 默认 3200
# 打开 Desktop Shell 的 content-reel 场景：
# http://<host>:3200/?site=desktop&surface=content-reel
```

场景挂在 `DesignDirections` 的 Agent 页 surface 分支（与 computer-use /
event-bus 同先例），不是 Portal 里的独立卡片。

## 已验证（L2/L3，2026-12-24）

- 1440×1020 与 430×932：横向溢出断言 `scrollWidth <= clientWidth+1` 通过，无 pageerror。
- 流式期间跟随采样距底恒为 0；上滑后出现「回到最新」；点击后距底回到 0。
- light/dark 双主题、步骤详情展开、流式光标、reduced-motion 降级。

## 正常交互流接入（2026-12-24）

不再只是独立评审页：Desktop Shell 的小派/Agent **正常会话**里，新发送的 turn
直接在消息流中渲染 ContentReel：

- `agent/conversation/MessageProcessReel.tsx` 把消息的 `thinking` + `tools`
  映射成 `ReelBlock[]`；`MessageBubble.tsx` 对 legacy 新 turn 用 ContentReel
  直出（标题行移除模型名），parts 富 turn 用 `ReelViewport` 包裹 TurnTimeline。
- `turn-stream.ts` / `useConversations.ts` 的确定性导演新增穿插的工具步骤
  （workspace.scan / todo.prioritize，running→completed + 详情），因此正常发送
  即可看到「思考 + 执行」同区块流式放映、自动吸底、完成折叠一行摘要。
- 已用 Playwright 在 Portal 全屏 Shell 内真实输入发送验证（含完成折叠截图）。

## 生产落地进度（2026-12-24 Owner 确认方向）

- 原语已提升到 `@peers-touch/ui`：`packages/ui/web/src/content-reel/`
  （`ContentReel` 卡片 + `ReelViewport` 裸滚动壳 + `useReelFollow`），
  已从包入口导出；`test/content-reel.test.tsx` 4 项通过，`@peers-touch/ui` tsc 通过。
- Desktop 真实 turn 已接线：`apps/desktop/src/components/messages/TurnOrderedReading.tsx`
  用 `ReelViewport`（maxHeight 460、流式跟随）包裹 process，保留富工具卡/审批/文件动作，
  外层仍由 `TurnTranscript` 承担「完成折叠成一行」；`apps/desktop` 全量 `tsc --noEmit` 0 错误。
- Mobile composite 的过程层接线待做（其 `mobile-agent-message.ts` 当前以 markdown 投影为主）。

## 与现有 ThinkingView 的关系

`agent/conversation/ThinkingView.tsx`（及 `@peers-touch/ui` 的 `thinking-view`）
是「两行静默 + 完成折叠」的旧方向；ContentReel 是新的「单区块全程放映」方向。
Owner 确认形态后，再把 ContentReel 提升为 `@peers-touch/ui` 跨端原语，
并替换 Desktop / Mobile 的过程呈现；在此之前不接生产、不改旧组件。

## 标题模型名结论

turn 标题行不展示模型 id（原型 `TurnTimeline`/`TurnAttributionView` 本就未渲染）；
模型仅出现在 composer 选择器与设置。生产 `apps/desktop/.../ThreadView.tsx:23`
仍映射 `model_name`，落地时应从标题行移除原始 endpoint id。
