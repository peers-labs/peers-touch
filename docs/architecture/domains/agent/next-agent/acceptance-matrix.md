# 产品验收矩阵

> **Status**: proposed · NA-20261115 / 0.6  
> 本表定义未来生产证明。当前所有生产 cell 都是 **UNPROVEN**，原型证据只判交互。

| ID / Journey / 能力 | 接收方断言 | 原基础 → 缺口 | 生产证据 |
|---|---|---|---|
| A01 J01/NA01,02,07 | 输入修复目标后真实读/改代码、运行检查、打开指定结果 | Turn/tools/artifact → 协议/可达性/reader 闭合 | Desktop+Station 真模型，输入/文件 digest/exit/readback |
| A02 J02/NA03 | 纠偏被一处安全边界消费；未准入 queue 可修改/取消 | queue/amend → steer inbox/revision | spam-submit/结束竞争；服务端 consumption position |
| A03 J01,02/NA04 | 回答/批准只释放对应有效 request；拒绝不执行 | clarification/HumanDecision → typed form+stale | 过期/重复回答/撤权/批准消费竞争 |
| A04 J03/NA05 | 同一 PTY 能持续收 stdin，输出和退出状态回同任务 | terminal/runtime → model PTY contract | 真实交互 shell，read cursor/stdin ack/停止/再挂接 |
| A05 J03/NA05 | 模型收到截图图像，根据真实页面继续；接管期不发动作 | browser CDP → image blocks/owner handoff | 受控测试站点，截图 digest，人工接管/交还后的新观察 |
| A06 J04/NA04,05,07 | 资料内容进入模型，具体文档可读；选段反馈绑定对象/版本并产生可比较的新版本 | attachment/Portal → reader+typed UI | 文件实际字节、选段回 composer、不暗发、来源/旧新版本读回 |
| A07 J05/NA10 | 经确认记忆在新独立任务被相关召回；纠错/删除停止旧消费 | Memory review → retrieval epoch/quality | 两任务改写问题，注入版本；撤销前后对照 |
| A08 J06/NA08 | 压缩/重启后以有效窗口继续，未重复处理整段旧历史 | Compression/ChatTask/outbox → boundary | 超上下文任务、重启、window digest、未决 tool/result 完整性 |
| A09 J06/NA08,11 | 失联先核对副作用；已写不重复、未知不自动 retry | receipt ledger/recovery → loop 接线 | 故障点 before/after side effect、账本/真实资源读回 |
| A10 J07/NA09 | Desktop 用户添加/配置/绑定 Skill/MCP/Plugin 后真实消费；个人修复后原任务继续 | Skill资源/MCP目录 → pool/dynamic invalidation | 初始化/重连/schema/cancel、凭据轮换；用户 A/B 私有对象隔离 |
| A11 J08/NA06 | 两个只读子 Agent 并行，结果回父；写资源互斥 | Delegation/Todo → 默认注册/child session | 深度/预算/停止、交叉任务副作用无串扰 |
| A12 J09/NA12 | 外部引擎单独执行；不支持控制明确降级 | ExternalRuntime → 支持矩阵 | 实引擎 session/control/readback；原生无第二执行 claim |
| A13 J10/NA11 | 另一端只能读/介入授权任务，原本机离线不伪装可执行 | Actor/设备/投影 → Companion UX | 双设备、多 Actor、迟到输出/撤权与 opener |
| A14 J01,04/NA07 | 当前版本检查与采用绑定；改字节/目标/来源后 stale | artifact/eval → readback+失效 | 修改后禁用采用原因、复测当前版本、不删除旧证明 |
| A15 全 Journey/NA01,03 | 切任务/用途助手/具体对象/刷新保留草稿、引用、资料、阅读位置与结果编辑；准入不清当前草稿 | task-workbench/runtime → 任务持久投影 | 宽窗并读/窄窗单面返回、亮暗、键盘选段/touch、队列竞争、单窗及多窗冲突 |
| A16 NA09/NA13 | Hook/Code Mode/Goal 不绕 deny、不无限执行、不抢 Owner | 窄 Hook/Job → typed lifecycle/有界策略 | 故障Hook、VM超限、Goal Stop/预算/重启 |
| A17 J01,04,07/NA01,02,09,10,12 | 原名册→Profile 文档→Settings 配置→绑定→任务消费；账户默认→Topic 完整 pair 覆盖→恢复继承 | 各原 Owner/Actor → 目录/绑定/模型/版本/消费/返回 | Profile 不持普通 Chat 默认模型；当前轮快照不变；下一轮解析当前配置；Actor 隔离/撤权/修复返回；公共能力预留 |

配置/工具存在、源码检查、单元测试、原型动画都不能替代这些事实。Optional-advertised 的终端、浏览器、外部引擎、长期目标只在相应行成立后显示支持；未广告的功能不影响基础路径但必须明确排除范围。

可执行 Gate 由项目既有 Acceptance runner 解析 Agent domain 的原模块 injection，选择当前模型/设备环境并驱动 J01 等；脚本命令和 fixture 必须在正式 Plan 中固定，不把本文未创建的路径当成可立即运行的验收命令。

原型当前检查和限制见 [prototype/README.md](./prototype/README.md)。首轮设计就绪与产品生产就绪分开判定。
