# OpenCode 配置与使用对比：0.7 候选复核

> **日期**：2026-11-16  
> **对象**：`peers-agent` 的 next-agent 候选原型，NA-20261115 / 0.7，drafting  
> **依据**：[同一份 15 项连续计划](./comparison-plan.md)  
> **结论范围**：配置、绑定、模拟轮次消费、成果与恢复的可操作体验；不构成生产执行等价证明。

15 项已按 AC01 → AC15 逐项完成比较、调整和再次走查。页面的实际配置能进入下一轮，工具 / 回答 / 协作 / 页面反馈能回原任务，成果、条件、采用和达成均能区分版本。普通用户从默认助手开始，常用设置直接可见；Skills、MCP、Plugins、Hooks 与定时任务保留在默认折叠的高级能力中。

当前可以交付完整候选原型。还不能说生产 AI Agent 已达到 OpenCode 的执行水平：原型使用有界场景规则，未运行真实模型、扩展、文件系统、音频或跨设备后台任务，也没有同题成功率、性能、权限或故障恢复的产品对照实验。

## 再次逐项判定

| 项目 | 本轮补齐并观察到的配置与使用 | 原型结果 | 生产仍需证明 |
|---|---|---|---|
| AC01 模型 | Provider 分组、完整模型对、就绪原因、参数、账户默认 / Topic 覆盖、本轮快照 | PROTOTYPE_OBSERVED | 真实授权目录、请求参数、原生协议 conformance |
| AC02 角色规则 | 身份 / SOUL / AGENTS、计划 / 执行、步骤预算、复制 / 版本 / 启停、配置包 | PROTOTYPE_OBSERVED | 引擎实际采用、跨账户迁移与执行预算 |
| AC03 会话上下文 | 草稿、搜索、附件状态、摘要 / 有效窗口、旧轮回读、分叉、导出与归档 | PROTOTYPE_OBSERVED | Token / 语义压缩、durable restart 与副作用核对 |
| AC04 Skill | 包 / 资源 / 来源 / 范围 / 版本、显式调用、加载回执、升级与撤销 | PROTOTYPE_OBSERVED | 扫描 / 语义发现、脚本沙箱与真实权限 |
| AC05 MCP | Transport / 执行位置 / 引用凭据、授权 / 发现、工具 / 资源 / 提示、失败恢复 | PROTOTYPE_OBSERVED | 双位置 client、OAuth、真实协议与通知 |
| AC06 Plugin | 来源锁定、Manifest、安装 / 激活 / 卸载、贡献项、授予权限与结果回流 | PROTOTYPE_OBSERVED | 包安装隔离、真实模块执行与 cleanup |
| AC07 Hooks | 用户定义事件 / matcher / 顺序 / 超时 / 失败策略、试运行、追踪与跳过 | PROTOTYPE_OBSERVED | 真实事件投递、shell、并发与超时清理 |
| AC08 知识记忆 | 多资料 / 索引状态 / 版本、候选确认 / 纠正 / 忘记 / 范围 / 排除、第二任务采用 | PROTOTYPE_OBSERVED | 解析 / 向量索引、Actor 隔离与召回精度 |
| AC09 Ask / UI / Todo | 多题与自由回答、字段校验、取消 / 恢复、Todo 编辑与委派回填 | PROTOTYPE_OBSERVED | 模型生成动态 UI、真实子执行与可靠回流 |
| AC10 输入恢复 | FIFO 编辑 / 排序 / 取消、steer 回执、分类失败、原轮重试、未知不重放 | PROTOTYPE_OBSERVED | Durable FIFO、真实错误分类 / 计费与后台重附 |
| AC11 工作根权限 | 位置 / 根 / read-write-shell-browser 策略、单次 / 本任务 / FullAccess、deny 与即时收紧 | PROTOTYPE_OBSERVED | 系统沙箱、symlink、可信设备与并发 fence |
| AC12 Browser / Terminal | 多 session / tab、cwd / 命令 / 退出码 / 服务、观察代、接管 / 再观察 / 反馈 / 重附 | PROTOTYPE_OBSERVED | PTY / CDP、真实网络 / 页面 / 截图、进程证明 |
| AC13 成果版本 | 多文件 / 字节 Diff、选段反馈 / 人工冲突、检查 / 采用、导出、分叉和恢复副本 | PROTOTYPE_OBSERVED | 真实文件 / digest / Git / 编译 / 文件级回滚 |
| AC14 持续目标 | 完成条件 / 总轮数、同上下文续轮、预算 / 无变化暂停、未知 / 达成与历史 | PROTOTYPE_OBSERVED | Idle driver / lease、语义 judge、费用与 durable Goal |
| AC15 日常能力 | 发现安装到目录后绑定、转写到可编辑草稿、时区 / Cron / 自动触发 / 去重 / FIFO / 运行历史 | PROTOTYPE_OBSERVED | Marketplace / 音频 / realtime、持久 scheduler / 条件触发 |

## 完整用户路径与验证

AC01–AC15 共 325 条逐项浏览器检查通过，包含错误、拒绝、编辑、刷新、版本更新与下一轮消费。输出位于 `/tmp/peers-next-agent-review-20261115/ac*-checks.json`。

U01 资料工作完成模型 → 角色 → Skill / 知识 → 问答 / Todo → 选段修改 → 检查 / 采用 → 记忆纠正 → 第二任务回读。U02 代码工作完成 MCP / Plugin / Hook → 工作根与逐项批准 → 多文件 → Terminal 失败与恢复 → Browser 人工接管 / 再观察 → 新版检查与采用。U03 完成排序 / 摘要 / 刷新 / 原轮核对 / 持续目标预算暂停。前三条的 13 个完成断言保留在 `journeys-checks.json`。

综合脚本在 U04 的 860 px 阶段误等待已隐藏的头部按钮而停止；这是检查定位错误，原失败记录保留。改为观察实际阅读面后，仅续查 U04，`journeys-visual-checks.json` 的 13 条全部通过，覆盖 1920 / 1280 / 860 / 480 / 390 px 亮暗布局与返回草稿。390 px 浅色与 1280 px 深色截图已人工视觉检查，无阅读面横向溢出或操作截断。截图只在仓库外 `/tmp`。

模块与宿主 `tsc --noEmit`、Portal 完整构建、`primitive-layer-guard` 和 `git diff --check` 通过。Portal 构建保留已有的大 chunk 提示；未宣称性能达标。结构审查覆盖 46 个源码文件，6 个深度 / 行数提示经实际职责检查，无阻塞结构问题；CSS 另以 primitive guard 和视觉路径检查。

## 源码基线和所有权

Peers 固定基线 `78f349a8955e40be5b8e4fd2e4cdbb7a1cbcb44a`；OpenCode 固定基线 `024a1462f55aa64243b859729b2d0816b42b17e3` / 2.3.0。此前 111 条源码索引已逐一匹配 Git blob SHA-256；本轮续查同一版本 `voice.ts` 与 `job.ts`，补充哈希分别为 `55631911b517d8268938d22a395a127192fca5474a7a819fcbe4743cc8fec70d`、`dd656c330ec8300caa2c474d3b2d5cdb7a02a8f1e0d4d45de65b15ef4171aded`。它们是 SOURCE_OBSERVED，未实际运行 OpenCode。

Dashboard 只管理 Provider / Model。Desktop Settings → AI 管个人目录与偏好；Profile 管身份和绑定；Topic 管模型覆盖；Turn 保留采用快照；真实后端所有权没有迁移到原型。这里的会话分叉不是 Git 分支，恢复成果副本不回滚进程或网络副作用，权限 / 音频演练不等于系统授权。

没有新增生产跨层合同或执行路径。`no_growth_needed`：本轮只在候选原型模拟既有所有权与明确提案，没有应进入生产知识层的新规则；原型限制与恢复语义写在连续计划及本报告。

## 证据缺口与交付边界

正式 Acceptance 未运行；gap detector 在指定外部证据根后报告 `latest pointer is unavailable for acceptance-plan`。没有制造 Plan / Gate / actor / Runtime Manifest 来替代真实产品证据，正式生产证明保持 NOT RUN / UNPROVEN。浏览器检查仅支持本报告的候选原型声明。

原型、计划、总地图、入口文档和版本总账均已同步到 0.7。方向继续 drafting / proposed，尚无用户确认，也没有提交、推送或生产发布。运行中的 `make run-prototype` 服务为用户预览明确保留；没有关闭用户进程。

访问 <http://10.37.246.80:3274/?site=frontend-eles&eles=desktop&state=next-agent>，点“全屏预览”；配置从左下齿轮 → AI 进入，工作使用从 Agent 原任务继续。
