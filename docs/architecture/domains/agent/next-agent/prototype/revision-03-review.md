# 0.3 交互重做复核

> 历史记录：个人管理归属按 [0.6 继承基线](../inheritance-baseline.md) 继续既有合同，本页不作为当前设计或验证结论。

> **Status**: drafting · NA-20261115 / 0.3  
> 基线 `78f349a89`，本任务设计与原型未提交。SOURCE_CHECK / UX_REVIEW / FUNCTIONAL_CHECK，非生产 Acceptance。

用户否定 0.2，不能续用此前通过结论。本轮重做：一个最近任务导航、自然目标空态、对话驱动具体对象阅读/改稿、就地决定、明确补充/排队、单一场景面板。Dashboard 管理/Desktop 使用边界保持。

## Findings-first review

本轮由当前作者单独执行产品/工艺复核，依据源码、实际渲染与点击判断；没有独立 Agent 签署或 current accepted receipt。此前独立评审是历史，不能冒称对本次源码确认。

| 发现 | 修正 | 依据 |
|---|---|---|
| 输入框正文与工具缩在右侧 | 外框只提供原语边界，内部任务组合占满输入区 | 截图实看、full-width input 与发送 hit-test |
| 窄窗头部被次要文字挤占、外边距违背窗框语法 | 资料入口收为图标，原语 compact 密度，回收外边距 | 390×844 的标题/输入/框底部几何与截图 |
| 队列开始清掉正在写的新输入 | 准入保留当前草稿及引用 | fresh approval + live draft |
| 拒绝后明确继续仍保留暂停屏障 | 重新允许当前请求后释放，后续仍重新授权 | deny → resume → approve → fresh approval |
| 返回阅读丢修订稿 | 编辑视角与稿字节分开，任务绑定基础版本 | reading/close/task-switch 保留修订稿 |
| 重开同文档归零阅读位置 | 恢复同对象位置，不重建对话 | reopen reading-position |
| 失败修复覆盖原版本 | 保留失败版，新版重新检查 | failed revision + new-byte check |
| 队列编辑与准入竞争可能静默吞稿 | 已准入/取消时保留编辑文字并说明 | 源码复核；真实服务端竞争未证明 |

## 当前验证

- 原型类型检查、primitive-layer guard（zero new）、Portal build、`git diff --check` 通过。保留共享 Portal 大 chunk/已有 CSS 警告，不宣称生产构建优化。
- `verify-v03.mjs`：**33 条实际 headless Chromium 断言通过**，无页面运行错误。涵盖资料预览与不可用保留、精确选段/版本、反馈修订/比较/编辑稿保留、当前检查失效、指定版本下载字节一致、偏好快照、问答/拒绝/重新授权、调整/队列/Stop、浏览器接管/重新观察、终端回显、未知恢复、失败版保留、刷新、阅读位置、宽窄输入命中和 Escape 返回。
- 1440×1000 light/dark、390×844 light/dark/reduced-motion 的空态、文档、长文比较、停止、恢复与网页截图已实际查看。深色仅切 Agent scoped tokens，宿主 Shell 皮肤由宿主管理。
- 本轮预览另启于 **3275**，HTTP 200 与浏览器加载已核查；进程保留供用户查看。旧 3274 首次检查时无监听，没有停止/重启它，也没有重跑系统提示中的旧后台命令。

证据目录：`/tmp/peers-next-agent-review-20261115/`。

| 当前证据 | 内容 |
|---|---|
| `verify-v03.mjs` / `v03-checks.json` | 动作、输入、状态与保存的当前浏览器断言 |
| `v03-build-final.log` | 当前 Portal 构建 |
| `v03-empty.png` / `v03-document.png` / `v03-comparison.png` | 目标空态、并读、长文版本比较 |
| `v03-paused.png` / `v03-recovery.png` / `v03-browser.png` | Stop、未知核对、网页接管 |
| `v03-narrow-light.png` / `v03-narrow-dark.png` / `v03-narrow-document.png` / `v03-wide-dark.png` | 宽窄、亮暗、阅读与返回 |
| `v03-export.md` | 指定版下载字节读回 |

## 审计结论

交互候选已能具体评审，不等于用户认可或生产可用。文本资料预览为本地读取；模型回复、工具与修订内容仍是模拟。旧 SourceFence/Experience gate 不绑定当前源码。

基础版本冲突保留稿并阻止静默覆盖，没有自动合并；真实并发竞争、生成质量、工具/模型、Dashboard 发布、原生 AT/触摸/性能、可编程 UI 和双设备均 UNPROVEN。原型 drafting，架构 proposed；生产实现待产品方向确认。本轮没有提交、推送或发布生产代码。
