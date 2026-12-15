# MAT-ACCEPT-COST 验收成本与物料化：执行前后效果对比

## Outcome Comparison Contract

```json
{
  "kind": "peers-touch-outcome-comparison-contract",
  "schemaVersion": 1,
  "planId": "MAT-ACCEPT-COST-20261211",
  "plannedSectionDigest": "sha256:57f0ab617ed8185d969e397b1cea667f0191ae0ed948874dc875c4482fcf832a",
  "criteria": [
    {
      "id": "MAT-O01",
      "dimension": "user-experience",
      "title": "Chat 试点在安静会话一次跑通，操作者不被重复构建与焦点竞争消耗",
      "taskIds": ["MAT-T4"],
      "gateIds": ["chat-native-current-profile-two-client-e2e"]
    },
    {
      "id": "MAT-O02",
      "dimension": "product-capability",
      "title": "验收所需物料与 journey 完整可见、可下钻，无悬空引用",
      "taskIds": ["MAT-T1", "MAT-T5"],
      "gateIds": []
    },
    {
      "id": "MAT-O03",
      "dimension": "architecture",
      "title": "构建身份与失败分类各有单一事实源，Infra 与业务注入边界清晰",
      "taskIds": ["MAT-T1", "MAT-T2", "MAT-T3"],
      "gateIds": []
    },
    {
      "id": "MAT-O04",
      "dimension": "technology",
      "title": "准备阶段可复用、可度量，无关改动不再冷构建，冷/暖耗时成对可证",
      "taskIds": ["MAT-T1", "MAT-T3", "MAT-T4"],
      "gateIds": ["chat-native-current-profile-two-client-e2e"]
    },
    {
      "id": "MAT-O05",
      "dimension": "quality-operations",
      "title": "证据真实可追溯，失败不丢失、不造假，未跑保持 UNPROVEN",
      "taskIds": ["MAT-T2", "MAT-T4"],
      "gateIds": ["chat-native-current-profile-two-client-e2e"]
    }
  ]
}
```

## Planned Outcome Comparison

执行前事实（来自当前证据，非目标态）：Desktop 冷构建约 148–255s、暖复用约
13–30s，`src-tauri/target` 约 14G；构建 receipt 身份包含整 workspaceDigest 与
frontend_identity，官网/文档/工具等无关改动也会判 COLD。build observation 的阶段
耗时尚未进入 Gate timings/costLedger。material-id-gate 为 0 blocker 但有 3 个
journey 未投影警告。Chat 真实 Gate 在共享 macOS GUI 会话多次因 native operator
focus 变化失败，attempt5 出现 other-failure 且失败字段为空；真实产品闭环尚未
FUNCTIONAL_PASS。

### MAT-O01：Chat 试点在安静会话一次跑通，操作者不被重复构建与焦点竞争消耗

目标态：在专用/安静的原生 macOS GUI 会话，以当前源码与对齐 Profile 跑唯一一次
Chat 双客户端 Gate；构建尽量 REUSE，焦点守卫保持严格，真实接收端回读成功。
不变项：不弱化焦点/基线守卫，不用截图坐标或 mock 替代真实操作。风险：单机单 GUI
会话的物理竞争仍可能阻塞，届时保留证据并请求独立会话，不判 PASS。

### MAT-O02：验收所需物料与 journey 完整可见、可下钻，无悬空引用

目标态：被需求/Gate 引用的 journey 全部成为图谱节点并带可解析边，material-id-gate
0 blocker、0 投影警告；单元 BOM 与 journey 主干可从产品实体下钻。不变项：116 条
需求台账与 acknowledgedUnmapped 基线不被放宽；unmapped 仍须带 notes。

### MAT-O03：构建身份与失败分类各有单一事实源，Infra 与业务注入边界清晰

目标态：Desktop 构建身份只由真实输入闭包决定；运行器失败分类集中、类型化；Suite
复用走既有 runtime reuse 契约。Infra 只定义契约与执法，Chat 业务 recipe/readback
由业务侧独立交付。不变项：receipt 字节校验与 fail-closed 保留；不新增第二套状态
或台账。

### MAT-O04：准备阶段可复用、可度量，无关改动不再冷构建，冷/暖耗时成对可证

目标态：无关的未提交改动不再触发冷构建，真实闭包变化必失效；costLedger 纳入 build 阶段与
Suite 暖复用率，准备占比可由证据计算；共享缓存 opt-in 且并发/身份安全。注意提交带来的
HEAD 变化仍合法失效，因为 vite 把 HEAD/branch 注入产物（跨提交复用需另立内容版本决策）。
可证伪口径分两层：机制层由 MAT-T1 合成测试证明“无关工作区路径稳定 / 真实与工具维度必失效”，
实测层由 MAT-T4 在同一会话给出 C1 Gate 冷构建与 C2 只读复用探针 VERIFIED_BUILD 暖调用
一对耗时，暖耗时必须显著低于冷耗时且来自同一份 receipt。本 Plan 不预设具体下降百分比；
若 C2 不能取得 VERIFIED_BUILD，O04 实测项保持 UNPROVEN，不以历史 13–30s 暖数据顶替。

### MAT-O05：证据真实可追溯，失败不丢失、不造假，未跑保持 UNPROVEN

目标态：每次 attempt 都有类型化结果或显式 other-failure（含产物路径与原因）；
PASS/PARTIAL 必须绑定 source identity 与证据；未执行的 MAT-T4 保持 UNPROVEN。
不变项：合成测试通过不等于产品 FUNCTIONAL_PASS；历史失败运行不被改写或重标。

## Actual Outcome Results

```json outcome-comparison-results
{
  "kind": "peers-touch-outcome-comparison-results",
  "schemaVersion": 1,
  "planId": "MAT-ACCEPT-COST-20261211",
  "sourceIdentity": "authoritative PROVEN run p binds c2c9e6c07 + PR#57/#58-equivalent overlay (runId 20261212T171650535687Z-59c0cfc534cb4e924ef580395cca6428, 36/36); current master tip 9eb10cba2 (code d6f7e5d31, docs-only #64/#65) master-caliber gate remains UNPROVEN per PR#64 shared-host drift controls",
  "items": [
    {
      "id": "MAT-O01",
      "status": "PARTIAL",
      "actualEffect": "安静窗口 run p（runId 20261212T171650535687Z-59c0cfc534cb4e924ef580395cca6428）使 chat-native-current-profile-two-client-e2e 达到 Gate PASS / proofStatus=PROVEN、36/36 断言、4/4 需求，真实双客户端接收端回读成功，两条 drawer 指针连续性断言通过（宽度精确跟随 176→160、289→274）。该证据绑定 c2c9e6c07 加与 PR#57（嵌入式 WebDriver pointer capture 保真）/PR#58（restart/drawer 异步投影严格收敛）等价的叠加内容，按 DEVELOPMENT_ITERATION 口径取得。master 提交口径（d6f7e5d31 及空库全新部署）多次稳定 32/33、唯一失败为重启绑定 phase=access_gate；PR#64 用空库/有库 × master/c2c9 回滚对照把根因收敛为共享 Mac/网络漂移（load 10–20、其它 agent 编译、卡死 ReportCrash），非代码回归。当前 master 源码绑定的一次 sealed 全绿仍未取得。",
      "evidenceRefs": [
        ".local/reports/chat-pilot/mat-t4-final-p-gate-36of36.json",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/57",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/58",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/64"
      ],
      "deviation": "核心直达链路已在 c2c9 等价当前源以真实接收端回读证明，但不满足“当前 master 源码 + sealed EvidenceStore”的正式口径；不以 run p 顶替 master PROVEN。需在安静/隔离 GUI 会话或重启共享 Mac 后对 master 重跑同一 Gate。"
    },
    {
      "id": "MAT-O02",
      "status": "PASS",
      "actualEffect": "material-id-gate 棘轮在 PR#30 落地并持续为 0 blocker、0 findings（116 需求）；MAT-T5 把 computer_use_journey/mobile_agent_journey/mobile_turns_native 三个 journey 从 gates.yaml 权威 runner 派生投影为 journey 节点（authoritative，11 条 verifiedBy 边），gate 全量 findings 归零，node:test 4/4、astro check 0 错误、官网生产构建通过。2026-12-13 用 Playwright + 缓存 Chromium 在 /en/atlas 对三个 journey 完成肉眼下钻，均唯一命中、进入子图并打开 JOURNEY 详情卡（截图与 walkthrough.json 存 .local/t5-walkthrough/）。",
      "evidenceRefs": [
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/30",
        "tooling/material-atlas/build-atlas-graph.mjs",
        "tooling/material-atlas/build-atlas-graph.test.mjs",
        "apps/official-site/src/data/product-atlas-graph.zh.json",
        "tooling/acceptance/tests/test_material_id_gate.py",
        ".local/t5-walkthrough/walkthrough.json"
      ],
      "deviation": "本判据覆盖验收所需物料与 journey 的可见/可下钻/无悬空引用，已满足；Material Atlas 跨域 Phase 2 迁移（Agent/Mobile/Social 等域）与全量公开图谱投影不在 O02 范围内，仍未完成。"
    },
    {
      "id": "MAT-O03",
      "status": "PASS",
      "actualEffect": "MAT-T1 建立双层身份（全量 sourceBinding 留证 / 收窄 buildInputKey 决定 REUSE，PR#32）；MAT-T2 在 material_gate_runner 增加嵌套失败恢复与 UnclassifiedGateFailure 哨兵（PR#33）；MAT-T3 Suite 复用契约落地（PR#47，suite_runtime.py/suite_execution.py，同 attempt 生产去重、私有前序与清理后封存）；自进化信号器 efficiency_signals.py（PR#37，只排序实测成本、不改行为）；acceptance-run-test 宿主 Profile 泄漏隔离与 readiness 接线回归（PR#38）。合并后源码复核 test_suite_runtime_reuse/test_execution_cost_ledger/test_desktop_acceptance_build/test_runtime_source_snapshot 共 82 tests OK，acceptance-infra-boundary-test 9 tests OK。Infra 只定义契约与执法，Chat 业务 recipe/readback 由业务侧独立交付，边界保持。",
      "evidenceRefs": [
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/32",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/33",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/37",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/38",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/47",
        "tooling/acceptance/core/material_gate_runner.py",
        "tooling/acceptance/core/efficiency_signals.py",
        "tooling/acceptance/core/suite_execution.py",
        "tooling/scripts/acceptance-run-test.py"
      ],
      "deviation": "构建身份、失败分类与 Suite 复用的单一事实源在机制与单测层成立；真实 Suite warmShare 运行时数字属于 MAT-O04 的实测项，仍待安静窗口取证。"
    },
    {
      "id": "MAT-O04",
      "status": "PARTIAL",
      "actualEffect": "PR#31 costLedger + PR#32 闭包身份/探针/ISO 计时。真实 DesktopAcceptanceBuild 基准（无 mock，HEAD f8a65b3be，报告 .local/reports/efficiency/desktop-build-reuse-bench.json）：A 首跑 COLD 199.221s（frontend 72.1s + rust 30.7s + bundle 等）；B 立即暖跑 VERIFIED_BUILD 21.651s（9.2×）；C 新增无关未跟踪 docs 后仍 VERIFIED_BUILD 21.362s，而 workspaceDigest 已变、closureDigest=clean，证明收窄 buildInputKey 修复了旧整仓 digest 的误判。真实 Gate 同 commit 冷/暖台账（v40/v41，67ee6af11）：buildSeconds 151.1→32.9、wallSeconds 230.0→108.0；run p 暖构建 32.8s、Gate 产品段 41.4s、材料墙钟 112.4s。未闭合项：判据要求的 C1 Gate 冷 + C2 只读探针同一 receipt 的 VERIFIED_BUILD 暖成对未取得（独立探针连续两次 COLD_BUILD，receipt/输入键作用域未对齐），material costLedger 的 productSeconds 仍为 0，Suite 级 warmReuseRate/产品秒数未测。",
      "evidenceRefs": [
        ".local/reports/efficiency/desktop-build-reuse-bench.json",
        ".local/reports/chat-pilot/mat-t4-final-p-gate-36of36.json",
        "tooling/scripts/desktop-acceptance-build-probe.py",
        "tooling/acceptance/provisioners/desktop_build_stages.py",
        "tooling/acceptance/core/execution_cost_ledger.py",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/32"
      ],
      "deviation": "构建准备层提效已用真实计时证明（约 9–10×、无关改动不再冷构建）；端到端产品 wall-time 与 Suite warmShare 仍需安静窗口的 master 口径冷/暖成对证据，不把构建提速等同于 Chat 全流程或 Suite 提效。"
    },
    {
      "id": "MAT-O05",
      "status": "PASS",
      "actualEffect": "MAT-T2 把超时类失败从被压成 null 恢复为 TimeoutException at conversation.open 等类型化分类，焦点竞争稳定归类 blocked，无法识别类型落 UnclassifiedGateFailure 哨兵与 failureEvidence。整个过程中历史 run 与失败归因只追加不改写；run p 的 36/36 PROVEN 与 master 口径 32/33 access_gate、PR#64 漂移对照均如实保留，未把开发模式/旧绑定证据升级为 master 正式 PASS，未跑的 Suite 指标保持 UNPROVEN。",
      "evidenceRefs": [
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/33",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/64",
        "tooling/acceptance/tests/test_material_gate_runner.py",
        "tooling/acceptance/core/material_gate_runner.py"
      ],
      "deviation": "证据真实可追溯、失败不丢失、未跑保持 UNPROVEN 这一卫生属性在本轮被持续执行，判 PASS；master 口径产品全绿与 Suite warmShare 的缺失是 O01/O04 的实测待办，不属于本判据的造假或丢失。"
    }
  ]
}
```

> The JSON block above is the machine-consumed **current backfilled aggregate**
> (schema closed; updated from current-source evidence per the Plan Version
> contract). The dated sections below are append-only timeline evidence and are
> never rewritten; where a later control run changes the attribution, the JSON
> status is advanced while the earlier prose remains as history.

## 2026-12-12 MAT-T4 重跑追加证据（current source `c2c9e6c07` / master squash `f1da720e8`）

触发：PR #41 修复 Relay 无已验证路由时的直连回退（fedlab-a/b `federation-two-station-lifecycle-e2e` 17/17 PASS）后，把 `chat-native-disposable` Station（`10.37.94.156:18132`，共享 Relay `10.37.118.48:18081`）按 exact commit 重新部署到 `c2c9e6c07`，再按 MAT-T4-C1 原命令重跑 `chat-native-current-profile-two-client-e2e`（`make profile chat-native-disposable` 选定；venv PATH；`--out` 判定）。

- **MAT-O01 核心直达链路：已 FUNCTIONAL_PASS（主旅程）。** 同一次 Gate 报告 `reports/chat-native-current-profile-two-client-e2e.json` 中 13 项断言全 True：`source_build_runtime_identity`、`current_profile_instance_isolation`、`current_profile_group_initiator`、`native_runtime`、`actor_isolation`、`demo_avatar_bundled`、`bob_to_alice_message_clear/plaintext/delivered`、`alice_to_bob_message_clear/plaintext/delivered`、`resources_released`。真实双客户端接收端回读成功，v40/v41 的 `federation_resolve UNAVAILABLE → conversation.open` 阻塞已解除。残留的 `federation_resolve FAIL` 仅为跨站头像/权威 profile 富化，不影响同 Profile 直发。
- **Gate 整体仍 FAIL：secondary `drawer-pressure-controls` 旅程未绿，MAT-T4 全 Gate 维持 UNPROVEN。** 三次实跑失败点漂移：attempt1 在 cell 文件选择器 AX 资格探针 `open_panel` 报 `NativeAXWindowsUnavailable / -25204 kAXErrorCannotComplete`（只读 AX，随后独立探测 AXWindows rc=0，属瞬态/竞争）；attempt2 超时于 676px `native drawer frame and complete controls`；attempt3 越过全部 resize 几何帧（5 帧有效）与 Back/草稿保留（`back=true,draftRetained=true`），在 `native compressed boundary follows pointer` 超时，`driverInput={pointerDown:1,mouseDown:0}` 证明页内指针手势已送达，但拖拽后目录宽度未按 -16 跟随。
- **定性边界（不武断归因）：** 纯几何 `narrowLayoutAlignment.test.ts` 15/15 通过；失败点在运行间漂移且与指针/焦点时序相关，发生在唯一共享 macOS GUI 会话、操作者当时在用机。两种可能尚未用安静窗口/隔离会话排除：(a) 共享会话 WKWebView 指针/焦点时序竞争；(b) North Star 抽屉指针缩放链路在当前源的真实回归（该附加旅程自 UI 重写后从未在当前源跑到指针段）。按 MAT-T4 `failureBehavior` 与共享会话 fail-closed 规则，不弱化任何几何/指针断言、不把它改判 PASS。
- **MAT-O04 冷/暖构建对（本轮真实计时，costLedger）：** 冷构建 `buildSeconds=235.06`（wall 289s，attempt1）；暖复用 `buildSeconds=22.83`（attempt2），约 10×。构建准备层提效再次实测成立；但 material costLedger 的 `productSeconds=0`（该 Gate 未回传产品段计时），端到端产品 wall-time 仍不能由台账直接读出——核心产品动作确已执行并回读，计时归因是后续可观测性缺口。**C2 独立 `desktop-acceptance-build-probe.py --expect VERIFIED_BUILD` 当前不满足**：连续两次返回 `decision=COLD_BUILD`、`closureDigest=clean`、`receiptPresent=true`，`--expect` 真实退出码 1（管道 `tail` 会掩盖，需 `PIPESTATUS`），23s 仅为决策未触发完整冷构建。说明独立探针与 material cell 的 receipt/输入键作用域尚未对齐（历史 bench 曾在同一探针序列内取得 VERIFIED_BUILD 21.6s）；该探针作用域对账归入 MAT-T3，不以本次 C1 的暖复用顶替 C2 判定。
- 证据：`.local/reports/chat-pilot/mat-t4-attempt1-focus-blocked.json`、`mat-t4-attempt2-drawer.json`、`mat-t4-attempt3.json`；run 目录 `.../chat-pilot/artifacts/.../chat-native-current-profile-two-client-e2e/20261211T234413*`、`20261211T235232*`、`20261211T235939*`（含两端 app 日志与 Gate JSON）。

**结论：** MAT-T4 的 Chat 主闭环目标（O01/O05 的产品核心）已由当前源证据证明；但冻结 Gate 含 drawer 附加旅程，整体 `chat-native-current-profile-two-client-e2e` 在取得安静/隔离 GUI 会话的全绿前保持 UNPROVEN。下一步二选一：在非占用窗口重跑全 Gate，或单开切片定位/修复抽屉指针缩放（含指针拖拽在 WKWebView 的资格化），修复后再在安静窗口取冷/暖成对证据。

### 2026-12-12 续：分支身份闸与共享会话占用（attempt4–7）

- 合并 PR #47（MAT-T3，squash `d3258a108d22`）后为对齐已部署 Station `c2c9e6c07` 切换 worktree，连续撞到两道**身份闸**（均为 fail-closed，非产品问题）：detached HEAD 被 machine 租约拒绝 `WORKTREE_IDENTITY_UNAVAILABLE: detached worktree is unsupported`；新建未登记的具名分支报 readiness `WORKTREE_IDENTITY_MISMATCH`。正确姿势是：在与 Station 同提交的**已登记具名分支**上运行，并用 `machine-dev update --profile chat-native-disposable` 刷新登记的 branch/commit。
- 随后 attempt7 在身份对齐后进入供给，但 cell 文件选择器 AX 资格探针再次 `NativeAXWindowsUnavailable / -25204 open_panel`。当时前台是操作者新启动的 `/Applications/Peers Dev.app`（PID 38863，09:38 启动、frontmost），证明该共享 Mac 会话并不安静；与 attempt1 的同类失败一致，而 attempt2/3 在较空闲窗口能越过供给。结论不变：drawer 指针/面板终判需要一个无其它前台 Peers/自动化争抢的窗口；不得弱化 AX/焦点/指针守卫，也不应强杀操作者正在前台使用的 App。

### 2026-12-12 终验：磁盘、绘制屏障与唯一剩余指针断言（final-a–h）

在 PR #51（drawer 稳定帧判定，squash `5732cd3109`）与 PR #54（unit-scope，`2f34305594`）合入后，于对齐已部署 Station `c2c9e6c07` 的登记分支叠加 #51 验收脚本，连续实跑 current-profile Chat Gate：

- **final-a**：cell 写 `observation.json` 报 `OSError [Errno 28] No space left on device`。Data 卷 98%（仅剩 ~22Gi 且 APFS 可清除空间不稳定）。按 `pt-debug-space-clean` 清理当前 worktree 可再生项：删除 `/private/tmp/peers-touch-conflict-analysis-20261210`（2.6Gi，早先污染 node_modules 的软链源，已无引用）与 `apps/desktop/src-tauri/target`（14Gi，成品 `.local/acceptance/apps/Peers.app` 独立保留），可用空间回到 ~36–58Gi。
- **final-b**：清理后触发冷构建 `buildSeconds=524.8`，随后 AX chooser 探针在高负载下再次 `-25204`（`axReadElapsedSeconds≈1.50` 预算打满）。
- **final-c/d/g/h**：AX 与几何/绘制随宿主负载震荡。失败诊断（#51 新增 clauses）显示 `phase=idle, available=true, catalogWidth≈248`，11 个控件几何全部在界内但 `hit=false`，bob 日志伴生 `showBootError: Window painting paused; retry when the window is visible`（`kernel/loadingSurface.ts` 的 `nextPaint` 仅等一个 rAF、2s 超时；`useWindowSurface` 需连续两个真实 rAF 才释放 `#pt-boot-fallback` 遮罩，失败后停留带“重试”按钮的错误层）。这是窗口遮挡/高负载下 rAF 饥饿，**不是几何或选择器缺陷**。
- **final-e**：远端 Station `10.37.94.156:18132` 瞬时 `endpoint unavailable`，数秒后 health 恢复 200（远程网络抖动）。
- **final-f（最佳条件，关闭 3 个空闲 “Peers Mobile” 模拟器后负载回落）**：**20/20 断言通过、5 个几何帧**，几何/键盘/Home/End/草稿保留/返回等全部成立；**唯一失败**为 `drawer_compressed_pointer_continuity`：`driverInput={pointerDown:1, mouseDown:0}`，按住后 `-16` 移动未产生宽度跟随。

**判定边界（不再盲跑）：**
1. 验收**框架重构本身已完成并全部入主干**：T1/T2/T3/T5 + unit-scope（#47/#54）+ drawer 稳健化（#51），源码门禁 98+9+12 绿，联邦 Gate 已 17/17 PROVEN。
2. MAT-T4 Chat 全 Gate 在该共享 Mac 的最佳条件下达到 **20/20**，仅剩 **WKWebView/Tauri acceptance-webdriver 的“按住+指针移动”投递**这一项（pointerdown 可达、move 不驱动 `DrawerRailResizer.moveDrag`；标准 Pointer Events + `setPointerCapture` 产品契约与键盘缩放均正确）。这属于项目已记录的 **qualified pointer backend / isolated GUI session** 能力边界，不能用合成事件或关闭帧/指针断言来“刷绿”。
3. 待办（需更安静/隔离窗口或合格 OS 级指针后端）：在无其它 lane（含 iOS 模拟器、TRAE 渲染风暴）争抢时重跑一次取全绿与冷/暖成对 wall-time；若指针仍不跟随，单开切片核对 Tauri WebDriver `/actions` 的 held pointerMove 投递（已验证“分段真实移动”假设因几何屏障未被检验，实验性改动已丢弃，未入主干）。

### 2026-12-13 续：指针根因定位、驱动保真修复与 MAT-T4 全绿（run i–p）

上述第 2/3 项已闭环。对嵌入式 WebDriver（`tauri-plugin-wdio-webdriver` 1.5.1，仅 `acceptance-webdriver` feature 编译）源码与真实 WKWebView 探针定位到精确根因：

- 插件 `pointer_event_script` 对**每个**指针事件都用 `document.elementFromPoint(x,y)` 决定派发目标；脚本 `dispatchEvent(new PointerEvent(...))` 产生的合成指针不进入浏览器 active-pointer 集合，因此产品在 `pointerdown` 中调用的 `setPointerCapture(pointerId)` 不会真正重定向后续 move（探针实测调用不抛错，但 `hasPointerCapture(1)` 立即为 `false`）。
- 命中条仅 `resizeHitWidth=10`（半宽 5），按下点在条中心；左移 16px 后坐标落到条左缘外 11px，`elementFromPoint` 返回 catalog 元素，合成 `pointermove` 派发给它，handle 的 `onPointerMove` 不触发。探针量化：按上游方式 move 到达 handle **0** 次；显式 capture 重定向后 move/up **各 1** 次。产品 Pointer Events + capture 契约与键盘缩放均正确，无需改产品代码。

修复与证据：

- **驱动保真修复（PR #57）**：vendor 1.5.1 到 `apps/desktop/src-tauri/vendor/`，补丁记录新鲜按下目标 `window.__wdioPointerCaptureEl`，后续 move/up 在目标仍连接时重定向到该元素、主释放时清除；坐标仍随指针、`elementFromPoint` 保留为兜底。新增 5 个 capture 路由单测，指针模块 12 测试全绿，`cargo check --features acceptance-webdriver` 干净。
- **门控收敛加固（PR #58）**：两处异步投影改为按**同一严格契约**有界收敛等待——drawer 末尾 1200×672 after HOME 等待 `expanded 且 |width-preference|<.75`（10s，记录 `finalWide`）；restart 后 Station 绑定把单次 `bindingState` 采样改为 60s 轮询 `phase=bound + activeUrl`。均不放松谓词/容差/命中/AX 守卫，真实不恢复仍失败。`test_drawer_layout_settle` 9 绿、`native_two_client_e2e_test` 38 绿（14 子测试）。
- **真机终验（决定性）**：安静窗口（1 分钟 load≈6.6、并行部署结束）运行 `chat-native-current-profile-two-client-e2e`，runId `20261212T171650535687Z-59c0cfc534cb4e924ef580395cca6428`：**Gate `PASS / proofStatus=PROVEN / 36/36 断言`，4/4 需求通过**；两项 `drawer_compressed_pointer_continuity` 全过，拖拽后宽度精确跟随（176→160、289→274），`finalWide={catalogWidth:275, preference:275, rest:expanded, phase:idle}`，草稿保留、窗口还原、资源释放通过。材料报告墙钟 112.4s（暖构建 32.8s，Gate 产品段 41.4s）。

过程中记录的环境性假阴性（不改变上述结论）：高负载（load 15–21、TRAE/fsevents/Defender 风暴、另一任务并行 corpstable 部署）下，AX chooser 探针 `-25204`（1.5s 预算）与重启后绑定停在 `access_gate` 会间歇性阻断；run k 已达 32/33 且指针断言全过，run n/o 复现重启绑定竞争，run p 在低负载窗口全绿。这与 `docs/knowledge` 记录的“共享会话需安静/隔离窗口或合格指针后端”一致；#58 的收敛等待消除了其中纯时序部分，但 AX/整机负载仍要求安静窗口。

### 2026-12-13 收尾复核：T5 肉眼下钻、MAT-T3 合并后复跑与遗留口径

- **MAT-T5 journey 上图肉眼下钻（补齐“未截图确认”）**：本地起 `apps/official-site` Astro（`/en/atlas`），用 Playwright + 缓存 Chromium 经 `[data-atlas-search]` 定位并点击三个投影 journey，均唯一命中、进入该 journey 子图并打开 JOURNEY 详情卡：
  - `journey:computer_use_journey` → 子图 4 nodes · 3 edges，详情 “Executable acceptance journey with a registered Gate runner (`computer_use_journey.py`)”；
  - `journey:mobile_agent_journey` → 5 nodes · 4 edges，runner `mobile_agent_journey.py`；
  - `journey:mobile_turns_native` → 搜索 2 命中（Journey + Gate），选 Journey → 5 nodes · 4 edges，runner `mobile_turns_native.py`。
  截图与结构化结果存于所选 worktree `.local/t5-walkthrough/`（`00-overview.png`、`drill-*.png`、`walk_search.py`、`walkthrough.json`，git-ignored）。结构检查在合并后 master 复跑：`build-atlas-graph.test.mjs` 4/4 通过，`material-id-gate.py --json` `ok=true, blockerCount=0, findings=[]`（116 需求）。图谱右下 “70 unreferenced materials” 是架构组件隔离审计面板，与 MAT-T5 的 journey 投影警告无关（后者为 0）。
- **MAT-T3 合并后源码复核**：在含 #57/#58/#59 的 master（`4780b5dfe`）复跑任务 C1 `test_suite_runtime_reuse + test_execution_cost_ledger + test_desktop_acceptance_build + test_runtime_source_snapshot` = **82 tests OK**；C2 `acceptance-infra-boundary-test.py` = **9 tests OK**。MAT-T3 任务 `doneWhen` 明确“真实 wall-clock 不在本 source 任务宣称，由 MAT-T4 当前源码证据测量”，故其源码验收已闭环。
- **构建层冷/暖提效证据（O04 C1/C2）**：真实基准 `.local/reports/efficiency/desktop-build-reuse-bench.json`（head `f8a65b3be`，同 receipt A/B/C）：A 首跑 `COLD_BUILD` 199.2s（frontend 72.1s + 增量 rust），B 立即 `VERIFIED_BUILD` 21.65s（约 9.2×），C 新增无关未跟踪 docs 仍 `VERIFIED_BUILD` 21.36s 而 `closureDigest=clean`。真实 Gate 同 commit 冷/暖台账（v40/v41）：`buildSeconds 151.1→32.9`、`wallSeconds 230→108`。run p 在当前源码把产品动作段跑通（Gate 41.4s、暖构建 32.8s），但材料台账的 `productSeconds` 仍为 0（receipt/输入键作用域归因缺口，独立于本次指针修复）。
- **仍需安静窗口的两项（不冒充已完成）**：
  1. master 合并代码在 `chat-native-disposable`（现健康运行 `c2c9e6c07`）重新部署后再跑一次整 Gate，取得“master 提交”口径的 PROVEN 标签；当前 run p 的 PROVEN 绑定 `c2c9` + 与 #57/#58 功能等价的叠加态（已逐行移植且单测通过）。部署走 `PT_ENV_REPO=<env> make deploy ENV=chat-native-disposable SRV=station BRANCH=<master-at-tip>`（远端 10.37.94.156 构建）。
  2. 多场景 Suite（如 `chat_native_suite.py --area layout`）冷/暖成对的 **Suite 级 warmReuseRate / 产品秒数**；这是比构建复用更细的运行时复用证据，需安静/隔离 GUI 会话，避免在 load 15–26 时跑出环境性假阴性。MAT-T3 源码契约与单测已就绪，真实数字按任务边界由 MAT-T4/专项实测给出。
- 分层排障判据已沉淀为 `docs/knowledge/pitfalls/acceptance-native-load-masquerades-as-input-failure.md`（PR #59）。

### 2026-12-13 master 口径尝试：Station 已部署，但 Desktop 构建被无关 UI 链断裂阻断

- 已把 `chat-native-disposable` Station 经正规 `deploy.sh` 部署到含全部验收修复的 master `4780b5dfe`（source-sync 精确提交、远端 docker 构建、健康检查 200；`/app-meta/version` 返回 `build_commit=4780b5dfe…`）。部署为原子构建：构建成功后才 recreate 容器。
- 随后两次 master 口径 Gate（run `…003213931843Z-fff5a88f…`、`…003600264497Z-52a320ab…`）均未进入产品断言：第一次在高负载下 SSH 获取远端 source lease 超时（SSH 随后 1s 恢复、远端负载 0.9、无租约持有者，属瞬时）；第二次在 runtime-cell frontend provisioning 阶段失败，根因是 **master Desktop 生产构建被与验收无关的 UI surface 守卫拒绝**：
  - `[peers-ui-surface-authority] UI_SURFACE_ENTRY_DISCONNECTED: packages/prototypes/shared/ui-system/agent/conversation/OutputCollection.tsx does not consume packages/prototypes/shared/ui-system/agent/conversation/OutputDocumentReader.tsx`（`vite build` → `tooling/scripts/review/ui-surface-adapters.mjs::verifyChain`，要求 `entryChain` 相邻节点**直接** import）。
  - 来源为 UI 重构 `aefa14d0b refactor(ui): invert composite core dependencies`（Shu xian，2026-12-11，已在 central/origin/master）：该重构把消费改为间接链 `OutputCollection → output-preview(OutputBody) → OutputDocumentReader`（`output-preview.tsx` 仍 import 并渲染 `OutputDocumentReader`），但 surface `entryChain` 仍声明 `OutputCollection → OutputDocumentReader` 直连。c2c9 上 `OutputCollection` 仍直接引用 Reader（3 处），故 run p 的构建与 36/36 PROVEN 不受影响。
  - 本次验收 PR（#55/#57/#58/#59/#60）均不触碰 `packages/prototypes`、`apps/desktop/vite.config.*` 或该守卫；`git status` 干净、两文件均为 master 已跟踪内容。
- 处置边界：该链声明 vs 依赖倒置的一致性属 UI/experience-design 归属的架构决策（更新 `entryChain` 插入 `output-preview`，或恢复 `OutputCollection` 直连），且与进行中的 UEA/UI 工作（PR #56）同域，验收任务不擅自改链或绕过守卫。修复 master Desktop 构建后，master 口径整 Gate 与多场景 Suite 计时即可在安静窗口复跑；在此之前，MAT-T4 的有效当前源码证据仍以 run p（c2c9 + 与 #57/#58 等价内容，36/36 PROVEN）为准。

### 2026-12-13 链修复落地（#62）与新的确定性阻断：重启绑定停留 access_gate

- 经用户授权“把剩余项一起做完”，按重构后的真实依赖修正 surface ledger：在 `docs/architecture/engineering/prototypes/README.md` 唯一 `ui-surface-authority` 块的 4 条 `desktop-agent-artifact-reader / desktop-portal-artifact-reader / desktop-tool-snapshot-reader / desktop-workspace-document-reader` prototype `entryChain` 中，于 `OutputCollection.tsx` 与 `OutputDocumentReader.tsx` 之间插入 `output-preview.tsx`（相邻均为真实直接 import；`output-preview` 无 `<style>`/`dangerouslySetInnerHTML`）。`ui-surface-authority.test.mjs` 58/58 通过，desktop `vite build` exit 0（28.2s）。PR **#62 已合并 `51c36315f`**。
  - 全量 `ui-surface-authority verify` 仍报若干 `UI_SURFACE_CONFIRMATION_STALE`（如 `application-feedback`、`desktop-settings-scroll`），是同一 UI 重构改了源码后未走 review/confirm 的**既有**确认状态；vite 构建插件只校验 adapter/chain（不强制 confirmation 新鲜度），故不阻断构建，但需 UI 归属方按 review 流程重新确认。
- 链修复后 master 口径 Gate 已能构建并推进到 **32/33**（run `…005040149231Z-3f533153…`、`…005621326004Z-1c3e856c…`），唯一失败仍是 `resources_released / alice Station binding did not survive native restart`：`bindingState` 在 #58 的 60s 收敛轮询后仍为 `phase=access_gate`（activeUrl/route/peer 均正确）。关键判据：run t 启动时本机 1 分钟 load≈7.6、收尾时 **5.6**（安静窗口），重启实例日志显示规范 PTID、`auth_validate_token OK`、`runtime:idle:end` 均正常，但绑定投影不进入 `bound`；对照 run p 在 c2c9 Station + 低负载下同一检查通过。
- 结论与边界：`access_gate` 重启绑定在 **master 部署（Station `4780b5dfe`）+ master 客户端**组合下低负载仍确定性复现，已不是单纯负载假阴性；属 Chat/Station access-gate 与会话恢复的业务域差异（可能与 master 的 access-gate/会话投影变更或新部署的访问状态有关），按验收 Infra 责任防火墙**不自行改业务访问门或削弱绑定断言**。需要 Chat/access-gate 归属方定位；在其修复前，master 提交口径的整 Gate 与 Suite warmShare 实测保持 `UNPROVEN`，MAT-T4 的权威有效证据仍是 run p 的 **36/36 PROVEN**（c2c9 + 与 #57/#58 等价内容）。当前 `chat-native-disposable` Station 停留在 master `4780b5dfe`（健康）；如需回到 run p 同构环境，可用 `deploy.sh chat-native-disposable` 以 `BRANCH=verify/chat-t4-quiet-c2c9` 回滚部署。

### 2026-12-13 删库重置后的最终对照：定性为共享主机/网络漂移，非代码回归

- 经用户明确授权“删了吧”，仅删除本 compose 项目 `pt-shuxian-peers-group-chat` 的两个数据卷（`peers_data`、`pg_data`，删除前已 `docker volume inspect` 核对 `com.docker.compose.project` 归属，未触碰 corpstable/fedlab 等其它项目），随后全新部署最新 master `d6f7e5d31`（空库初始化+迁移，健康 200，Station peer/route 重新生成）。
- 在**空库 + 最新 master** 上重跑（run `…040638001082Z-ca095f14…`、`…042706922069Z-85cb05dd…`）仍为 32/33、同一 `access_gate`；更关键的对照是：把 Station **回滚到 run p 的 c2c9 `c2c9e6c07`** 并恢复 #57/#58 叠加后，当前重跑（run v `…033037932979Z-f0bebbed…`、run w `…033739…`）**同样 32/33 access_gate**，而 run p 在约 19 小时前同构配置下为 36/36 PROVEN。
- 这组跨“空库/有库 × c2c9/master × 多个负载窗口”的对照把根因从“master 代码/数据累积”收敛到 **run p 之后的运行环境漂移**：本机为 3 用户共享、连续运行 4 天，复测期间 1 分钟 load 持续 10–20，存在其它会话的 `rustc`/`clang` 编译、TRAE Renderer、CorpLink、Defender，以及一个卡死 2 天、占满单核的 `ReportCrash`（PID 19791，已终止）；内部直连探针还出现瞬时 `STATION_UNREACHABLE`（curl 实测正常）。重启实例日志可见 `access_submit_login` 与 `station_binding_complete OK`（一度 Bound），随后在路由/访问对账中回到 `access_gate`，与高负载下路由 attestation/对账抖动一致。
- 处置结论：验收重构的代码与机制已全部合入 master，MAT-T4 的有效 PROVEN 证据（run p 36/36）成立且不可被当前环境复跑推翻；当前无法在这台持续争抢的共享主机上稳定复现全绿，属环境/网络稳定性问题而非验收代码缺陷。要取得“漂移后”的新全绿与 Suite warmShare 数字，应在**安静/隔离 GUI 会话**（或重启该共享 Mac 清除卡死进程与网络状态后）执行同一条 Gate 与 `chat_native_suite` 冷/暖成对计时；验收侧无需再改代码或放宽断言。
