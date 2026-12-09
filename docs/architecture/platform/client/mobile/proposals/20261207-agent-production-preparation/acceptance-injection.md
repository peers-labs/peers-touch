# Mobile Agent 原生验收接线

本次模式为 COMPLETE，沿用户已确认的 V01～V15 执行，当前仍在实施。
没有生成 frozen Plan，也没有取得原生产品通过证据。

## 所有权与阶段

`apps/mobile/src/acceptance/agentActions.ts` 是 Mobile 的业务观察接口。
它读取原 session runtime 和原 Station gateway，不写投影、不提交工具或业务
mutation。contracts/actions/registry 只把这两个 typed action 接入原 harness。

`mobile_agent_journey.py` 是共用业务生命周期的单一实现，
`mobile_directory_native.py` 和 `mobile_turns_native.py` 是独立 Gate 入口；
对应 Feature/Capability 与路径/Gate 注册是
Mobile Agent 业务 injection。它们不修改通用 Runner、Driver、证据、预算、
proof 或资源资格语义。现有 `MobileDeviceSearchGate` 提供两端 Appium session、
原 Actor login 与原终态 cleanup/publication；这里只添加具体 Agent 操作。
`chat-mobile-search-simulator` 已有一个 iOS、一个 Android、两个账号以及
原 Station service binding，可供这一具体目录闭环复用。环境名称不是通过证明。

已确认的产品/架构给出了入口、原对象、账号隔离、草稿返回与失败约束，
因此这些缺口进入 EXECUTE。其余行仍由原产品合同约束，继续补具体操作；
目录 Gate 不替代完整 MA-A01～A11。

## 覆盖差距

| 合同 | 实际 native 接收结果 | 当前接线 | 产品证明 |
|---|---|---|---|
| MA-A01 V01/V02 子集 | 两端四入口、Task 取消、Peer 空话题、独立 Agent 创建与原 ID/version | `mobile-agent-directory-native-e2e`，真实 click/native text、Station readback | UNPROVEN |
| MA-A02 | 真模型、完整队列、停止/重试与正确 promotion | `mobile-agent-turns-native-e2e` 补模型/历史、队列编辑、stop-all/resume 与 run-now；竞争/重试仍缺 | UNPROVEN |
| MA-A03 | 两 OS picker/上传/模型读取、拒权与取消 | Turn Gate 已补两端原 OS 照片取消，以及选取/确切上传/真模型读图；其它格式、相机与拒权仍缺 | UNPROVEN |
| MA-A04 | 同 Turn clarification/decision、双端竞争 | `mobile-agent-turns-native-e2e` 补同 Turn 澄清、普通 Agent 创建允许/拒绝；其它写审批与竞争仍缺 | UNPROVEN |
| MA-A05 | 成果确切版本/真实字节/下载分享 | 新增 `mobile_artifacts_native.py` 双平台 Artifact Journey：v1/v2 精确字节 Fixture、原版本 Segmented、原生 Save 精确字节读回、系统分享面板呈现/取消、provider 路径边界与 scoped cleanup；16 个 gate-local 边界测试与三文件 canonical 结构审查 PASS；真机 selector/字节校准与本机软件探针可行性待收尾 | UNPROVEN |
| MA-A06 | 管理/绑定/提醒版本与冲突、活动工作保留 | 原服务已接线；各具体操作 Gate 待补 | UNPROVEN |
| MA-A07 | 页面返回、锁屏、断网、杀进程与旧 scope 隔离 | 目录 Gate 仅补 unsent draft 返回；其它仍缺 | UNPROVEN |
| MA-A08 | 原电脑与沙盒继续、电脑离线不回落 | 原执行/readiness 已接线；跨端真 runtime 待补 | UNPROVEN |
| MA-A09 | 宽度/键盘/横屏/主题/字号/辅助技术 | 现原型 UX 已复核；native 质量 Gate 待补 | UNPROVEN |
| MA-A10 | 首次登录与两账号 builtin 原 ID/私有读取拒绝 | 目录 Gate；撤权/切 Station 待补 | UNPROVEN |
| MA-A11 | 模型提出管理操作、原审批、两端原对象 | Turn Gate 补普通 Agent 创建的原模型提议/参数预览/允许/拒绝/目录回读；调整与其它平台操作待补 | UNPROVEN |

两个观察 action 使用 protobuf JSON 保留 bigint identity；队列项与诊断
同时校验原 Agent/Conversation/Turn 归属，拒绝不同原对象晚回包。单份结果上限
8 MiB，原读取有 15 秒期限。原账号与 runtime generation 变化后拒绝晚回包；
原 HTTP 拒权只返回 status，不返回 transport credential/detail。
观察不能自行刷新或确认 runtime，也不能代替 UI 操作。

## 运行资源与检查

目录 Suite 声明四个 attach-only 场景，Turn Suite 当前声明二十个
（`mobile_turns_native.py` 的 10 个操作
`directory/model/queue/run-now/clarification/approval-create/approval-reject/material-cancel/material-model/artifact-versions`
各乘 Android/iOS）；
目录套件共用两次 native client launch；Turn 套件复用相同两端并在 Suite
开始时增加一次原 Dashboard launch/login，预算为三次。每套 provisioning 为一次。
Turn Suite 使用原 Profile 的 Provider/model ID，不读取模型 Key、不修改全局配置；
原 Dashboard Fixture 在 Suite reset 后、首个 Scenario 前为两个确切 Actor
准备一个模型 grant revision，结束恢复原 grant。Provider 必须已经配置，
HTTPS endpoint 必须等于受审查 Profile 的原 vendor endpoint；
未配置或无授权即失败，不切到样例 Provider、不写空 Key。
每个原 attempt 的 RuntimeSnapshot 核对请求 Provider/model；
trace 的 vendor 响应模型名单独记录，不要求它等于 Ark endpoint ID。
原生输入清除复用 `SimulatorAppiumSession.clear_element` 的 W3C Appium UI 操作，
没有向 DOM 或 Store 写入目标文本。
原 native build identity、Actor fixture、service manifest、resource lease 和
cleanup 仍由既有 owner 产生。真实设备为空、Mac 未核实、远端 source sync
尚无获准 checkpoint，因此当前没有 build/install/reset/deploy。

当前 TypeScript 及 action/registry 57 项通过，记录为 SOURCE_CHECK：
`/tmp/mobile-agent-acceptance-actions-final.log`、
`/tmp/mobile-agent-acceptance-typecheck-final2.log`。
首轮新 fixture 缺 device/generation，修正 fixture 后通过；没有放宽原 scope。
首次 Catalog 准备拒绝 private Python implementation ref；已改为公开的
`run_suite` 并保留原 dispatch override。当前 module import 与准备通过：
`/tmp/mobile-agent-directory-import.log`、
`/tmp/mobile-agent-directory-preparation-current.log`。
Mobile 域 12 个 Capability 结构校验通过，
`/tmp/mobile-agent-directory-structure-final.log` 保留原 ArtifactRef；
这仍是 STRUCTURAL_CHECK。覆盖投影已生成于原 external Evidence Store。

本轮新增读回归属检查后 action/registry 61 项通过，
`/tmp/mobile-agent-turns-actions.log`。初次 Turn 结构校验拒绝 Gate 互相导入，
共用生命周期已提取到上述业务工具模块，原可执行目录入口不保留旧实现。
原模型 picker 的 Provider 标题是分组标签，直接点击原模型项；
保留真实原控件选择、原命令回读与失败，不做虚构成功。

继续审查发现生产 `restore-models` 尚未分发。已在原 `agentViewStore`
接 `mobileAgentRuntime.recover`；目录仍无可用模型时保持不可用，
失败保留原 AI 抽屉/草稿，晚回包不能关闭之后打开的浮层或污染新 scope。
原完整界面总账补该生产 source 路径，以原 dev Intake/review/admit
核对“无模型 → AI 设置 → 同步 → 保留草稿”后放行生产接线。
实际点击结果与已打开的 before/after/390px 截图：
`/tmp/mobile-agent-model-sync-review/report.json`，仍仅为原型 UX_REVIEW。
当前摘要为 `b590a422876ec8bc3ee4b2cc2bc93ae70ad6c31d7a2cf0f66c7ebd2cb46a70e0`。

本轮最终 source 检查：Mobile 78 项与 TypeScript 通过，
`/tmp/mobile-agent-model-sync-source-tests-current.log`、
`/tmp/mobile-agent-model-sync-typecheck.log`；原 Appium 与 Dashboard
fixture 41 项通过，`/tmp/mobile-agent-native-input-fixture-tests.log`。
首次测试与准入同时启动，Vite 正确拒绝旧摘要；已按先完成准入再测试的顺序通过。
最初 Python 缺 Selenium，原 interpreter 为 externally managed；
已在 `/tmp/mobile-agent-acceptance-venv` 按原 requirements 安装依赖，
没有修改系统 Python。内置浏览器两次连接超时后，原型通过独立
agent-browser 验证；独立会话必须从清除宿主 LD_LIBRARY_PATH 的新 daemon
启动，以免加载宿主旧 GLib。两套本轮浏览器会话已经关闭。
最新 13 个 Mobile Capability 结构校验和两个选定 Gate 的 E2E 准备通过：
`/tmp/mobile-agent-turns-structure-current.log`、
`/tmp/mobile-agent-turns-preparation-current.log`。这些不是 native/model 通过。

当前原资源检查返回 `PROFILE_RESOURCE_REQUIREMENT_MISSING`，Profile one
没有受审查的 iOS requirement；`resource-inspect` 的 devices 仍为空。
当前 Linux 无已确认 Mac 原生构建主机，远端 source sync 也无获准 checkpoint。
这些是待解除的运行条件，不是产品通过或 Gate 不需要运行的理由。

原 acceptance path projection 命中新目录 Gate，unmapped 为空；它同时匹配
既有 broad Mobile harness rules，产生 64 个候选 Gate。该投影不是执行队列。
本轮只预览目录和 Turn 两个明确 Gate，没有据此执行其它 Native、Social 或 Infra Gate。
后续每个业务闭环继续选择其真实依赖，不以环境同名或候选列表扩展本轮范围。

本页是实施检查与缺口记录；不是证据生产者，也不生成 PASS/PROVEN。

## 照片选取、上传与原模型读取

`mobile_materials_native.py` 是原 Mobile Turn Suite 内的具体材料 Journey，
不另建 Gate 或生命周期。Suite setup 在两个已租用 Simulator 各准备一次
不可变 PNG；图中八位随机数字不出现在文件名或文本请求。原模型必须已声明
`image-input`，缺能力直接失败，不修改其能力元数据。照片源通过原 Evidence
Store 解析；iOS 用 simctl、Android 用当前 serial 的 adb 导入原系统图库。
Android 只登记并清理本 Suite 的路径，iOS 导入资产仍归原 disposable
Simulator 生命周期。材料准备不能移动到 Scenario 内。

两个 `material-model` Scenario 实际点原“添加附件 → 照片”，确认外部
系统 picker 后捕获 AX/截图，再使用原 OS thumbnail/confirmation。
iOS 复用原 `SimulatorSocialGate` 的照片选择实现，Android 只接受系统
媒体/文档 picker 的 thumbnail 和确认控件。回到原 WebView 后，必须看到
同一附件“就绪”，其 size、SHA-256、PNG MIME、OSS ref 与 Conversation
授权范围吻合原照片，才通过原输入/发送发起模型读取。原持久化 User message
保留该完整附件，原 Turn 与 Provider/model snapshot 一致，原 Assistant ID、
文件名与图中数字同时在真实对话可见。没有模型回答注入或 picker callback 注入。
系统 selector 尚未在实际设备校准；不匹配即失败，不能拿源码检查代替运行。

Python compile、原照片选择检查通过：
`/tmp/mobile-agent-photo-original-selection-test.log`、
`/tmp/mobile-agent-photo-import.log`。
13 个 Mobile Capability 结构校验与原 Turn Gate 执行准备通过：
`/tmp/mobile-agent-photo-structure.log`、
`/tmp/mobile-agent-photo-preparation-current.log`。
首次准备拒绝未登记的 helper dependency；已按原 public `SimulatorSocialGate`
声明继承实现，保留原 helper 不增加 wrapper。当前 `e2eReady=true`、
resources 为 `QUALIFY_AT_OWNER`、proof 为 `UNPROVEN`。
当前 `resource-inspect` 仍返回 Profile `one`、`devices: []`。没有 build、
install、reset、部署或原生/model 运行。

## 成果目录与缓存的同一版本校验

live catalog、runtime restore、encrypted cache decode 共用
`assertAgentArtifactCatalog`。重复 version ID/seq、重复或碰撞的 logical/file ID、
错误 Conversation/Actor、未请求的 Turn 文件、current ID/seq 不一致与超限
catalog 均拒绝。空 Turn 过滤沿原 API 表示整个 Conversation；逻辑成果的历史
版本可以来自当前消息分页之外的原 Turn。版本号与原 version ID 的映射不能
依赖同名文件或消息正文。原 native port 保留独立访问及字节摘要校验。

14 项 source regression 与 TypeScript 通过：
`/tmp/mobile-agent-artifact-catalog-tests-current.log`、
`/tmp/mobile-agent-artifact-catalog-types.log`。
最初测试启动要求更新 surface 摘要，已实际核对原型 v2→v1→v2 的内容和下载
标签，关闭后保留原草稿；v1/v2/returned 截图均已打开检查。Agent 准入和
UX_REVIEW 在 `/tmp/mobile-agent-artifact-review/report.json`，当前摘要为
`443238cfa37fece5544f093d268315e1abe2ec68624fb909b393d0a99766d20c`。
此记录不证明安装版、原生字节、下载或分享。

## 立即执行与原 Agent 写审批

Turn Suite 在每个平台增加 `run-now`、`approval-create`、
`approval-reject`。原共用 setup、两 native client 与一个 Dashboard
仍在首个 Scenario 前完成，没有新增 provisioning、launch 或 login。

`run-now` 在原模型等待回答时自然排入两条请求，先通过原控件暂停队列，
点击第二条的“插队”。必须读到原 Turn 的 cancelled terminal，选中 Turn
的实际 startedAt 不能早于该终态；原选中请求只产生一条用户消息和真实模型
回答，未选请求的 ID/绑定 Turn/request snapshot、先前 paused 状态与独立
草稿不变。最终界面必须显示暂停的剩余请求；读回本身不能代替该可见断言。

创建审批使用真实模型的 `agent_create`。原 proposal 必须包含精确的名称、
用途与指令，实际展开原审批中的参数后才点“允许一次”或“拒绝”。
原 ToolCall/approval identity 不变，唯一 decision revision 前进，继续同
Turn、不新增 user Turn。允许后原工具结果与 Agent owner 读回完全一致，
新增恰好一个私人普通 Agent，并在真实 Agents 目录看到它。拒绝后原
ToolCall 为 DENIED，零 execution attempt、零 Station effect、零 result，
目录没有新增对象；两种决定都保留独立草稿。

当前 Python syntax、局部 diff 检查通过。13 个 Mobile Capability 结构校验：
`/tmp/mobile-agent-run-now-approval-structure.log`；
原 Turn Gate 的 E2E 实现准备：
`/tmp/mobile-agent-run-now-approval-preparation.log`。
准备结果是 `REUSE_IMPLEMENTATION`，resources 仍为 `QUALIFY_AT_OWNER`、
proof 为 `UNPROVEN`。尚无这些场景的原生操作、截图、模型运行或 Runtime
report。2026-12-08 的原资源检查仍为 `one`、`devices: []`；本次没有部署、
reset 或安装。

## 材料取消、成果来源与 Suite 审查

Turn Suite 新增 `ios-material-cancel`、`android-material-cancel`。
原生点击“添加附件 → 照片”，切到原 Appium native context，必须找到系统
picker 的 Cancel/Close 控件。iOS 复用原取消查找；Android 仅接受媒体
picker 包名或资源 ID 下的控件，不接受本应用 WebView 的关闭按钮。
捕获实际系统 AX 与截图后重新取得控件并取消，再回原 WebView 核对
同一输入、完整加密草稿、Conversation、零原消息与零排队请求。
开始前等原模型变更完成，避免把异步模型确认误判为 picker 改写。
实际系统控件尚未校准运行；找不到或未返回即失败，不注入 picker callback。

`agent.snapshot` 只增加当前 Conversation 原 runtime 的 catalog 元数据。
`agent.station.readback` 可选择一个原 `artifactId`，必须先属于已核对的
Conversation，再读原版本；所有版本保留原 ID/seq/size，并校验 Actor、
Artifact、重复版本 ID 与重复 seq。指定原 Turn 时同时读原 TurnArtifact，
校验 Conversation/Turn/Artifact 身份。旧 scope、不同原对象、重复文件、
超限结果均拒绝；仍是只读支持观察，不执行 preview、下载或分享。

当前 action/registry 75 项和 TypeScript 通过：
`/tmp/mobile-agent-material-artifact-actions-final.log`、
`/tmp/mobile-agent-material-artifact-typecheck-final.log`。
13 个 Mobile Capability 结构校验通过：
`/tmp/mobile-agent-material-structure-final.log`。
首次校验因 CI 缺 `PT_ACCEPTANCE_ARTIFACT_ROOT` 拒绝；已显式使用原外部
Evidence Store `/data00/home/shuxian/.local/state/peers-touch/acceptance`，
没有关闭 CI 校验或变更证据资格。
两个选定 Gate 的原 E2E 准备通过，新增 `material_cancel` 为公开原实现；
`/tmp/mobile-agent-material-preparation-current.log` 仅证明实现可用。

本次 source 生命周期审查：十个操作（二十个双平台场景）仍 attach-only；两 native launch 与
一次 Dashboard launch/login 在首个 Scenario 前完成，provisioning 一次。
场景仅创建 namespaced 业务对象、操作原 UI 和读回；终态 cleanup 与发布
仍由原 Suite owner 完成。没有 frozen Plan，因此不构造 Plan 运行 CLI 审计；
没有真实 Suite Runtime report，实际复用率和资源释放仍 UNPROVEN。
当前 `resource-inspect` 仍返回 Profile `one`、`devices: []`。
原生构建 host、两端实际安装、材料上传/模型消费、成果真实输出仍是待完成项。

## 成果版本字节 Journey、边界回归与结构审查（V08）

`tooling/acceptance/gates/agent/mobile_artifacts_native.py`（347 行）是 Turn
Suite 内的具体 Artifact Journey，由 `mobile_turns_native.py` 的
`artifact-versions` 双平台场景委托执行；不新增 Gate 入口，不修改通用 Runner、
Driver、证据、预算或资源资格语义。

Suite 准备只使用 `chat_native_actors` 白名单内的原 Actor（alice@p.t、
bob@p.t），经原 Access client 取得凭据并校验 `ptid` 与 Actor 一致，
finally 调用原 `/actor/logout`。随后经原 Station
`/agent/conversation/create` 与 logical artifact 的 claim-version /
body-get 准备两个不可变版本：v1 为精确 UTF-8 小正文，v2 带
`parentVersionId=v1`、独立 seq 与 size 字符串。Station serializer 使用
`protojson` + `UseProtoNames`，Journey 以 `proto_names=True` 的
`version_identity()` 同时规范化 claim 响应与 body-get 响应，要求
versionId/artifactId/parentVersionId/seq/sha256/contentType 全部一致；
空身份、seq=0、非法或大写 SHA-256、非 dict 一律 fail-closed。
落盘 fixture JSON 只含业务身份与字节元数据，不含 fixture token。

场景在原安装版 WebView 内打开成果浮层，切换 `v1`/`v2` Segmented
（option value 为数字 seq），读取原 preview 正文并与导入字节 `rstrip()`
后精确等值；再点原 `agent.artifact.download` / `agent.artifact.share`，
经原 Rust `agent_artifact` 命令进入 Android DocumentsUI
`ACTION_CREATE_DOCUMENT` 或 iOS `UIDocumentPickerViewController(forExporting:)`
真实系统保存面板。Journey 只接受精确文件名正则
`^agent-[0-9a-f]{16}\.txt$`，Android 只读 `/sdcard/Download` 下本 Suite
登记文件并比对字节与 SHA-256；iOS 只通过 `xcrun simctl getenv` 取得
`SIMULATOR_SHARED_RESOURCES_DIRECTORY`，在两个允许的 provider root
（`Containers/Shared/AppGroup`、`Library/Mobile Documents`）内读取，
保留传给 simctl 的路径拼写、不解析 `/var` symlink，排除
`peers-touch-file-handoff` 副本与 symlink，单文件超过 1 MiB 失败关闭。
分享路径只呈现并取消真实系统分享面板、记录 redacted 层级证据，
不证明外部分享接收者；Fixture 导入字节永不标注为模型生成。
cleanup 按 artifact → material → Suite sessions → Dashboard 的顺序，
`remove_output()` 只删除允许 root 内文件名合规且非 symlink 的本 Journey
输出，并能发现未登记输出后补登记再删除。

新增 gate-local 回归 `mobile_artifacts_native_test.py`（405 行，16 用例）：
版本 wire 映射 4 项、输出 scope guard 9 项、PrepareSuite fixture fence 3 项，
全部通过，日志 `/tmp/mobile-agent-artifacts-native-test-current.log`。
组合 `agent_contract_test`、`test_mobile_recovery_native_policy`、
`test_mobile_simulator_provisioner` 与本测试共 200 项。首轮唯一失败是
`AgentDiagnosticsTest.test_turn_attribution_in_assistant_message`
（日志 `/tmp/mobile-agent-artifacts-related-tests-current.log`）。
独立定性确认这是继承的 Desktop Turn 有序阅读重构导致的**合同字面量
漂移，不是漏挂载**：`AssistantMessage.tsx` 对非 Turn 尾消息在
`if (useOrderedReading && !isTurnTail) return null;` 短路，并仅在
`isTurnTail || !useOrderedReading ? <TurnOrderedReading` 时挂载有序阅读
owner；`TurnOrderedReading.tsx` 在过程区末尾消费同一个
`<TurnAttribution projection={message.turnAttribution} />`；
`TurnAttribution.tsx` 的四个稳定 selector（`data-turn-attribution`、
`data-turn-attribution-turn-id={projection.turnId}`、
`data-turn-attribution-attempt-id={projection.attemptId}`、
`data-attribution-kind={meta.localeKey}`）全部保留。据此在同一 Agent
合同 owner 内做最小测试合同同步：只改 `agent_contract_test.py` 的断言
目标（AssistantMessage 的 Turn 尾门控 + TurnOrderedReading 的挂载 +
TurnAttribution 的 selector），不改产品代码，测试方法名保持不变。
定向用例 OK（`/tmp/mobile-agent-turn-attribution-contract-sync.log`），
四模块组合回归 **200 项全部 OK**
（`/tmp/mobile-agent-artifacts-related-tests-after-contract-sync.log`）。
尝试运行 `AssistantMessage.resources.test.tsx` 与
`desktop_api.turnAttribution.test.ts` 时，被本 worktree 的 UI Surface
权威门以 `UI_SURFACE_CONFIRMATION_STALE`（`desktop-auth` 当前摘要
`712bea46…` 与台账确认摘要不一致，源于继承的未提交 Desktop 重构）
在 vite `buildStart` 拦截；合法解除需走 Surface 台账
feedback/review/用户确认或带 philosophy review 的 Agent admission，
属于独立 Desktop UI Surface 治理流程，本切片不自行追认。因此两个 React
运行时测试在本 worktree 记为未执行；上述合同同步证据等级为
SOURCE_CHECK（源码结构合同），不是组件运行证明。

机械与合同检查：两个 Python 文件与新测试 `py_compile` 通过；
`git diff --check` 覆盖 `capabilities/mobile.yaml` 与 `gates.yaml` 通过；
`PT_ACCEPTANCE_ARTIFACT_ROOT` 指向原外部 Evidence Store 后运行
`tooling/scripts/acceptance-validate.py --domain mobile` 退出 0，
`mobile-agent-turns` 与 `mobile-agent-directory` 均
`[STRUCTURALLY_VALID]`，日志
`/tmp/mobile-agent-native-artifacts-validate-current.log`。
`gates.yaml` 中 `mobile-agent-turns-native-e2e` 现声明 12 个 journey uses、
26 条 implementations（含 artifact Journey 的 prepare/run/cleanup），
Feature JSON 的 visible/negative 断言已含双平台两个不同导入版本、
原生 Files 精确字节保存、真实分享面板呈现与取消、独立加密草稿保留、
不提交 Turn。

三个新/改 Python 目标已通过 canonical `code_structure_decision`
记录并立即校验为 PASS：`mobile_artifacts_native.py`（1 个 INDENT-DEPTH
咨询信号）、`mobile_turns_native.py`（FILE-LINES 659 与 INDENT-DEPTH
共 2 个）、`mobile_artifacts_native_test.py`（1 个），4 个信号均处置为
`accepted-advisory` 并附基于全文阅读的 rationale，`findings=[]`。
汇总日志 sha256
`e9a8a949857b36a2742d91a6b6db29eeef2f5dccce92ee4df90a0728e8a486fe`
（`/tmp/mobile-agent-native-artifacts-structure-current2.log`），
逐目标决策 JSON 在
`/tmp/mobile-agent-native-artifacts-{artifacts-journey,turns-gate,artifacts-journey-test}-structure-current.json`；
决策绑定 HEAD `5b8ec5e5ec8a6251f2007068daa6c86ccbc6d50c`、
workspaceDigest `sha256:a940e502e9f6685b12026c36ca444b97d564bb5973f33c0252dafe27bde2b02c`、
canonicalWorktreeHash `87ccfd45e75377ea`。这些是 SOURCE_CHECK 与
STRUCTURAL_CHECK，不是原生运行证明。

### 本机 Android 软件模拟探针（用户授权的一次性环境探测）

执行机是无 KVM、`/proc/cpuinfo` 无 `vmx/svm` 标志的 OpenStack Nova
云虚拟机，官方硬件加速 Android 模拟器无法使用。用户在四条路径中明确选择
“先做软件模拟探针”，授权范围仅限安装探针所需 SDK 组件、创建独立一次性
探针 AVD、尝试无 KVM 纯软件翻译启动并记录可行性；不得把探针写成正式
Gate PASS，不得弱化双平台合同，不得注册 canonical 资源或运行正式验收。

探针使用用户本地 Android SDK（`$HOME/Android/Sdk`，与 canonical
合同 AVD 资源隔离），已安装 cmdline-tools 19.0、platform-tools、
emulator 与 `system-images;android-34;google_apis;arm64-v8a` r14
（官方清单大小 1,610,393,229 字节、checksum
`2fe8b46d419a3400e30f31b0152b241b50c8b99f`，ARM DBT license 已接受）。
探针 AVD 全部独立命名（`probe_sw_api34_arm64` 端口 5560、
`probe_sw_api34_x86_64` 端口 5562），绝不使用合同 AVD 名
`peers_touch_applet_l3_e2e`，也不进入 Machine Dev/Profile 租约，
既有 `Pixel_7_API_34` 未被触碰。两条架构路径均已实测，完整证据与表格见
`/tmp/android-software-probe/PROBE-RESULT.md`（等级
`SOFTWARE_EMULATOR_PROBE`）：

1. **arm64 路径被 QEMU2 跨架构检查决定性拒绝**：设置
   `ANDROID_I_WANT_MY_TCG=yes -accel off` 后，emulator 37.3.10 仍报
   `FATAL | Avd's CPU Architecture 'arm64' is not supported by the QEMU2
   emulator on x86_64 host. System image must match the host architecture.`
   启动器约 18 秒退出（`emulator-probe-arm64.log`）；这不是 KVM 开关或
   TCG 性能问题，不再重试 arm64 参数。
2. **x86_64 同架构 TCG 金丝雀系统级开机成功但不可用于校准**：x86_64
   API34 r14 镜像（1,563,721,130 字节，checksum
   `e0f6c9a0…`）安装 exit 0；编排脚本 `run-x86-canary.sh`
   （后台 `bdndyvmdet`）以 `-accel off` + TCG 解锁启动，
   `sys.boot_completed=1` 耗时 **1203 秒（约 20 分钟，第 94 次轮询）**，
   属性 `x86_64 / SDK 34 / Android 14 / sdk_gphone64_x86_64`，
   WebView `com.google.android.webview 113.0.5672.136` 可读；日志有
   `x86_64 emulation may not work without hardware acceleration!` 与
   TCG 不支持 AVX/f16c 告警。但 `screencap` 所得 1080×2400 PNG 整帧纯黑，
   `uiautomator dump` 未写出文件（pull Permission denied），**未取得可见
   画面或 UI hierarchy，selector 校准可行性未证明**；`adb emu kill` 后
   启动器 Segmentation fault（取证完成之后的 TCG 关闭路径不稳定）。
   原始事实 `canary-run-result.json`、`probe-x86-boot.png`、
   `probe-x86-log-key-lines.txt`、`emulator-probe-x86_64.log`、
   `canary-orchestrator.log`。

处置结论：本机软件探针路径不足以做 Mobile Agent selector 校准，且合同
APK 固定 `aarch64` 无法装入 x86_64 探针；正式 Android 安装版验收回到
OPPO PEEM00 无线 ADB（安装需用户手机确认）或可 SSH 的 Mac/ARM 主机
（iOS 双平台只能走 macOS）/ nested KVM 主机。探针不改变任何 Gate 的
`UNPROVEN`，不构成安装版 Native、真实模型或双平台证明。

综上，探针的实际结论比“即使开机成功”更弱：x86_64 TCG 仅达到系统级
开机且未取得 UI 取证，arm64 路径被直接拒绝，因此连有限 selector 校准
都未在本机完成。探针**不是** `mobile-agent-turns-native-e2e` PASS，
不是安装版 Peers-Touch、真实模型或 Android/iOS 双平台证明，
`initial_proof_status` 保持 `UNPROVEN`。正式 V08 闭环仍需 OPPO PEEM00
等 arm64 真机经无线 ADB（走 `mobile-android-physical` /
`oppo-peem00` 合同，安装需用户在手机确认）、可 SSH 的 Mac/ARM 构建
主机（iOS 必需），或平台开通 nested KVM / ARM 主机。
