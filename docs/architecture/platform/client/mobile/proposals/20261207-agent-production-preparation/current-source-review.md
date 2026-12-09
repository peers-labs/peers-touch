# 当前源码与原生证据审查

本次只审查已确认的 Mobile Agent V01～V15；工作区为 linked worktree
`peers-agent`，分支 `feat/peers-agent`，HEAD
`5b8ec5e5ec8a6251f2007068daa6c86ccbc6d50c`。未提交源码和原型的当前摘要
由原 review owner 计算；HEAD 不能标识这些未提交改动。
这是实施中的 findings-first 审查，不是交付或关闭结论。

## 已发现的问题

1. **P1，原能力默认审批缺失，源码已修正。**
   Note create/update/delete/restore 与 OSS rename/visibility/delete/restore
   的 `capabilityToolManifestSeed` 默认 AUTO，原 adapter 要求人工批准，
   造成小派正常使用无法形成合格 ToolCall。修正在该原 manifest owner；
   读操作保留原政策，已有 disabled 与 tombstones 不被 Ensure 改写。
   新独立默认政策检查和完整 Peer binding source regression 通过。
   实际 Native 审批与真模型 continuation 尚未验证。
2. **P1，Mobile Agent 原生业务验收 injection 不完整，目录与 Turn 子集已补。**
   Mobile 原 contracts/actions/registry 已接 `agent.snapshot` 与
   `agent.station.readback`，保留原 protobuf identity 与 scope fence。
   新目录 Gate 复用双 mobile Station Suite，覆盖实际目录、创建/取消、
   空话题、草稿返回和两账号私有 Peer 拒权。结构校验和 E2E 准备通过，
   Turn Gate 已补真实模型/历史、队列编辑/stop-all/resume 和同 Turn 澄清；
   使用原 Dashboard 的两个确切 Actor grant 与原 cleanup，原生运行仍
   UNPROVEN。完整 queue 竞争、写审批、Artifact 等具体
   Journey 尚未闭环，见 [验收接线与差距](./acceptance-injection.md)。
   现有 `agent-minimum-usable-chat` 明确仅证明 Desktop，并明确 Mobile
   UNPROVEN；其 Native runner 不能替代 Android/iOS 的用户流程。
   应在原 Mobile 与 Agent owner 补具体 Journey、回读和所需 Gate 映射，
   不修改通用 Infra 的 proof/readiness 语义。
3. **P1，实际设备与源码部署条件尚未具备。**
   当前 canonical Profile 为 `one`，slot 2，Station
   `http://10.37.246.80:18080`，connect/deploy/reset 能力存在，
   remote definitions tracked-clean，当前无 active lease。
   同 Profile 另有其他 workspace 注册，因此部署前仍须按 canonical owner
   核对最新 lease 与实际服务影响。该 Profile 的 resourceRequirements 为空，
   当前 devices 清单为空；不能据此选择或虚构原生设备、Mac 或 Simulator。
   先前 `four` 的实际 deploy host 为 Linux，不是已核实的 Mac 构建主机。
   远端 exact-source sync 要求 checkpoint commit；用户尚未授权 commit，
   所以当前没有生成或部署 checkpoint。
4. **P1，强度足够的产品证据仍未取得。**
   真模型、原生安装版、PostgreSQL 竞争、物理设备后台/相机/分享/
   辅助技术及跨端原对象回读均 UNPROVEN。
   缺当前 Acceptance plan/run，原 gap detector fail closed；
   没有 current-source evidence refs 的 completion material
   `reviewable=false`。不生成假的证明或借用旧截图。
5. **P2，旧 source fixtures 与检查范围，已修正。**
   Web 的工具行、会话 scope、运行时方法和 CSS selector fixture
   按当前原合同修正；Station 测试库的 Agent/Conversation 由原
   persistence model 建表，队列测试补原 RevisionCommand。
   原编排服务没有改产品逻辑。
   iOS 的 Node 资源测试通过原 Node runner 执行。
6. **P1，生产模型同步按钮未分发，源码已修正。**
   原 `restore-models` action 曾落入未接通默认分支。
   已沿原 runtime `recover` 重读，失败/空目录保留原状态，
   scope 和当前 overlay 校验阻止晚回包干扰之后的操作。
   原总账补 `agentViewStore` 的生产 source 映射，实际原型按钮和草稿
   保留已核对并重新准入。相关 Mobile source 78 项、TypeScript、
   Appium/Dashboard 41 项通过；实际 native 模型恢复仍 UNPROVEN。
7. **P1，读回 provenance 校验不完整，源码已修正。**
   观察 action 现在校验每个 queue entry 和 diagnostic replay 的
   原 Agent/Conversation/Turn；错误原对象不被输出为本次证明。
   原生模型验收同时核对持久化 assistant 身份和内容，不能用带
   标识的 user request 冒充持久化 answer。原模型 request snapshot
   与 vendor response model 名分别核验。
   当前继续补成果 catalog、确切版本与原 Turn 文件来源观察，拒绝外部
   Artifact/Actor、重复版本 ID/seq、不同 Turn 文件及晚 scope；
   action/registry 75 项、TypeScript 和 13 个 Mobile 结构合同通过。
   Turn Suite 增加两端系统照片选取取消，但原生控件运行、选取上传、
   模型读取以及成果下载分享仍 UNPROVEN。
8. **P1，立即执行与普通 Agent 写审批缺具体原生操作，已补接线。**
   原 Turn Suite 增至两平台共 16 个 attach-only 场景。立即执行同时核对
   原 cancelled terminal、选中 Turn 开始时间、唯一用户消息、暂停剩余请求
   与草稿；Agent 创建的原模型提议必须先在实际参数预览核对，
   允许/拒绝继续同 Turn 并保留原审批与唯一决定，结果回原 Agent 目录。
   允许结果需等于原 ToolCall JSON；拒绝要求无执行、无结果及无新增对象。
   当前 13 个 Mobile 结构合同和原 E2E 实现准备通过；未运行原生场景，
   其它管理/写审批、竞争、真实成果和生命周期证明仍缺。
9. **P1，成果版本目录存在歧义映射，源码已修正。**
   live 和 cached catalog 原来允许同一个 version ID 出现于两个 seq，
   可导致界面选择 v2 而 native 读取 v1。原生的访问/字节校验不能识别
   这种目录映射错误。当前 runtime 与加密缓存共用同一 metadata 校验，
   同时拒绝重复 resource ID、错误 current 指针与未请求的 Turn 文件。
   14 项 source regression、TypeScript 通过；原型版本切换与草稿返回
   已实际核对并按当前源码重新记录 Agent 准入。安装版成果仍 UNPROVEN。
10. **P1，照片选取/上传/模型读取缺具体接收操作，已补接线。**
    两平台原 Turn Suite 增至 18 个 attach-only 场景。Fixture 只在 Suite
    前准备原图片，图中随机数字不泄露到请求；实际原 OS 选取、
    确切上传回执、完整持久化附件与真模型答案均保留原 Owner。
    原 helper source 检查、Mobile 结构合同与原 E2E 实现准备通过。
    当前设备仍未登记，照片 selector 校准、原生运行与产品证明仍缺。
11. **P1，V08 成果确切版本/原生字节的业务接收 Journey 已补接线并通过边界与结构检查，原生运行仍 UNPROVEN。**
    新增 `tooling/acceptance/gates/agent/mobile_artifacts_native.py`
    作为 Turn Suite 内 Artifact Journey（`artifact-versions` 双平台场景）：
    Suite 前用白名单 Actor 经原 Access client 准备 v1/v2 两个不可变版本
    （parentVersion、精确 UTF-8 字节），claim/body-get 两路 snake_case
    身份规范化并 fail-closed；场景操作原 WebView 版本 Segmented 与下载/
    分享 action，经原 Rust/OS 保存面板在精确文件名正则与白名单 provider
    root 内做字节/SHA-256 读回，分享只呈现并取消真实系统面板。
    路径穿越、大写 hex、错误后缀、iOS root/symlink/1 MiB 边界、
    非白名单 Actor、token 落盘与 cleanup 越界均有测试或实现 fence。
    新增 16 个 gate-local 测试全部通过；组合 200 项首轮唯一失败是 HEAD 即红的
    Desktop `test_turn_attribution_in_assistant_message`。经独立定性，
    这是 Turn 有序阅读重构后的合同字面量漂移而非漏挂载：Turn 尾门控仍在
    `AssistantMessage.tsx`（非 tail 短路、tail 挂载 `TurnOrderedReading`），
    归因挂载迁至 `TurnOrderedReading.tsx` 并消费同一
    `message.turnAttribution`，`TurnAttribution.tsx` 四个稳定 selector 完好。
    已在同一 Agent 合同 owner 内最小同步 `agent_contract_test.py`
    （仅测试断言目标、方法名不变、不动产品代码），定向用例与组合 200 项
    随后全部 OK（`/tmp/mobile-agent-turn-attribution-contract-sync.log`、
    `/tmp/mobile-agent-artifacts-related-tests-after-contract-sync.log`）。
    两个 Desktop 归因 TS 测试被 `desktop-auth` Surface 确认陈旧权威门拦截，
    未自行追认台账，React 运行时证据仍缺，列为独立 Desktop Surface 收口。
    Mobile 域结构校验 exit 0；三个目标的 canonical 结构决策均 PASS，
    4 个咨询信号全部 accepted-advisory，绑定 HEAD `5b8ec5e5` 与
    workspaceDigest `sha256:a940e502…`；证据为 `/tmp/mobile-agent-native-artifacts-*`
    日志与决策 JSON，等级仅 SOURCE_CHECK/STRUCTURAL_CHECK。
    本机为无 KVM、无 vmx/svm 的云虚拟机；经用户授权的一次性纯软件探针已
    穷尽两条架构路径，结论只记为 `SOFTWARE_EMULATOR_PROBE`
    （`/tmp/android-software-probe/PROBE-RESULT.md`）：arm64 镜像被
    emulator 37 QEMU2 跨架构 FATAL 拒绝（TCG 解锁无效）；x86_64 同架构
    TCG 约 20 分钟到达 `boot_completed=1`（Android 14、WebView 113 可读），
    但截图纯黑、uiautomator dump 失败、关闭时段错误，未取得 UI 校准能力，
    且无法安装 aarch64 合同 APK。探针不构成安装版 Native、真实模型或双平台
    证明；V08 与 V01～V15 的安装版证据仍全部 UNPROVEN，正式路径为
    OPPO PEEM00 无线 ADB 或 Mac/ARM 主机。

## V01～V15 的当前状态

所有行的安装版产品证据目前为 **UNPROVEN**。
源码接线及逐项历史 source 检查见 [实施记录](./implementation.md)；
下表不将历史 source 检查升级为当前 Native 验收。

| 范围 | 原实现 Owner | 必须继续取得的证据 |
|---|---|---|
| V01 小派身份 | Agent Ensure / 原 binding | 两端首次登录、第二账号、禁用/撤权 |
| V02 目录与空话题 | navigation / Agent runtime / Conversation | 实际四入口、新增取消与返回 |
| V03 真模型与历史 | SubmitTurn / Provider / ordered reader | 流式输出、原 Turn/message 回读、重开 |
| V04 队列 | 原 TurnAdmission / queue worker | 完整捕获、编辑与 promotion 竞争 |
| V05 停止与立即执行 | 原 cancel terminal / queue barrier | 双端竞争、晚工具回包、未知结果 |
| V06 澄清和审批 | 原 decision / ToolCall receipt | 同 Turn continuation、有效决定唯一 |
| V07 材料 | 原 picker / staging / OSS | 两 OS 真实选取上传与模型读取 |
| V08 成果 | 原 Artifact/version / byte owner | 版本、真实字节、原生下载与分享 |
| V09 恢复 | 原 lifecycle / command ledger / encrypted draft | 断网、后台、杀进程、scope 隔离 |
| V10 管理 | 原 Agent/Conversation mutation | 原对象 ID/版本、冲突保留、双端回读 |
| V11 搜索与偏好 | 原 search / preference | 原 message locator、Pin/完整分区顺序 |
| V12 扩展管理 | 原 binding / Skill/MCP/Knowledge/Memory | 具体操作、版本 pin、撤权与原对象 |
| V13 提醒 | 原 ScheduledJob / task | 生命周期、下一执行时间与执行历史 |
| V14 原工具查看 | 原 ToolCall / Browser/Terminal session | 真实设备输出、离线无回落、权限 |
| V15 平台和手机能力 | 原 Message/Social/OSS/Note/settings/native | 每项人工审批、原对象、OS 权限与回执 |

## 当前 source 与 UX 检查

此前完整 Mobile Web 169 个文件、1490 项通过；原 Mobile Rust library
459 项通过；shared Mobile Agent 6 项通过；原 Station Agent 全部
source packages 通过。Web 生产构建和边界检查通过。
原 Swift 资源 Node source 检查 6 项通过。
日志前缀为 `/tmp/mobile-agent-current-`，完整命令及修复前失败均保留。
这些结果分别为 SOURCE_CHECK；不是 Android/iOS 构建或运行。

本轮新增修正的针对性 Mobile 78 项与 TypeScript、原 Appium/Dashboard
41 项通过，见 [验收接线检查](./acceptance-injection.md)。
之前全量结果不替代本轮新增 native/model 证据。

当前 Mobile Agent 原型与新增生产 source 映射摘要
`443238cfa37fece5544f093d268315e1abe2ec68624fb909b393d0a99766d20c`
经原 ledger Agent admission 放行。实际目录/话题/草稿/过程返回和
三个工具抽屉、320/390/430 画面已复核。原型报告
`/tmp/mobile-agent-current-ui/report.json` 是原展示范围的 UX_REVIEW；
当前模型同步与草稿返回记录为
`/tmp/mobile-agent-model-sync-review/report.json`。
当前成果版本切换、下载标签与关闭保留草稿记录为
`/tmp/mobile-agent-artifact-review/report.json`；14 项成果/缓存 source
检查、原照片选择检查及 Mobile 结构/E2E 准备见 [验收接线](./acceptance-injection.md)。
本次没有调整共享呈现源码，也没有声称用户最终验收。

## 下一步

继续原 Mobile/Agent 的其余具体验收 injection 与完整源码结构审查；
先准备可复用的实际 native Journey 和 source-bound receiver assertions，
再落实受审查的 Android/iOS host、设备与当前源码部署。
依赖条件明确后才提出最小必要的 checkpoint/外部资源问题。
Desktop Turn Attribution 红灯已独立定性并收口到源码合同层：挂载随
TurnOrderedReading 迁移、Turn 尾语义与四个稳定 selector 完好，
`agent_contract_test.py` 已同步到新 owner，定向用例与 200 项组合回归
全绿。遗留动作是在 Desktop UI Surface 台账完成 `desktop-auth` 当前修订
的 feedback/review/用户确认或带 philosophy review 的 Agent admission
后，补跑 `AssistantMessage.resources.test.tsx` 与
`desktop_api.turnAttribution.test.ts` 取得 React 运行时证据；该追认属
独立 Desktop UI 治理，不混入 Mobile Artifact 切片，也不改变 Mobile
安装版证据 UNPROVEN。
Android 软件探针已收尾并判定本机路径不足（arm64 被 QEMU2 拒绝；x86_64 TCG
仅系统级慢开机、无 UI 取证且装不了 arm64 合同包，详见 `PROBE-RESULT.md`）；
不再默认投入多轮 20 分钟级 TCG 重试，除非用户明确要求一次唤醒/`/data/local/tmp`
的有限 UI 复测。正式路径仍是 OPPO PEEM00 真机无线 ADB（需用户提供配对信息并
在手机确认安装）或可 SSH 的 Mac/ARM 主机（iOS 必须 macOS）。
保留 Portal 3200 与 one-slave 用户 trial；不停止继承的后台命令，
不覆盖其它 workspace 安装，不创建 Goal、frozen Plan 或新 worktree，
未经明确授权不执行 commit/push。
