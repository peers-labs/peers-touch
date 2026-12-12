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
  "sourceIdentity": "master b100817e7 (PR#32 df2d0fb7c, PR#33 b100817e7)",
  "items": [
    {
      "id": "MAT-O01",
      "status": "UNPROVEN",
      "actualEffect": "MAT-T4 已在对齐 Station 67ee6af11 后真实执行 v40(冷)/v41(暖) 两次双客户端 Gate：两端均完成认证并取得 route，焦点非干扰采样稳定（frontmost/keyboard hash before==after，排除操作者焦点竞争）；但两端互相 federation_resolve 均返回 UNAVAILABLE（catalog_search 却 OK），open_conversation→enter_chat_page 20s 超时，规范化分类为 TimeoutException at conversation.open。真实接收端回读未取得 FUNCTIONAL_PASS。阻塞点是联邦直接句柄解析/Relay 客户端叶子发现，属 Chat/Federation + disposable Station 部署状态业务域，非验收 Infra、非本次重构引入（更早 091326 run 同一环节已超时）。",
      "evidenceRefs": [
        ".local/reports/efficiency/desktop-build-reuse-bench.json",
        "~/.peers-touch/dev/workspaces/229a428205d85205/workflow/chat-pilot/material-reports/material-chat-pilot-v40.json",
        "~/.peers-touch/dev/workspaces/229a428205d85205/workflow/chat-pilot/material-reports/material-chat-pilot-v41.json"
      ],
      "deviation": "未取得产品 PASS；不以构建/合成证据顶替。需 Chat/Federation 业务域修复 disposable Station 的 federation_resolve（疑似全量 make station 后 relay 缓存叶子未就绪，需查 Station/relay 日志与配对/播种），再在安静窗口重跑。"
    },
    {
      "id": "MAT-O02",
      "status": "PARTIAL",
      "actualEffect": "material-id-gate 棘轮在 PR#30 落地（116 需求 0 blocker）；MAT-T5 已把 computer_use_journey/mobile_agent_journey/mobile_turns_native 三个 journey 从 gates.yaml 权威 runner 派生投影为 journey 节点（authoritative，11 条 verifiedBy 边），gate 全量 findings 归零（原 3 warning 清零），node:test 4/4、astro check 0 错误、官网生产构建通过。数据/类型/构建层已证；图谱中 journey 节点的肉眼下钻未单独截图确认。",
      "evidenceRefs": [
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/30",
        "tooling/material-atlas/build-atlas-graph.mjs",
        "tooling/material-atlas/build-atlas-graph.test.mjs",
        "apps/official-site/src/data/product-atlas-graph.zh.json",
        "tooling/acceptance/tests/test_material_id_gate.py"
      ],
      "deviation": "gate warning 已清零；journey 节点的可视化下钻留待 UI 走查/T4，不宣称已肉眼验收"
    },
    {
      "id": "MAT-O03",
      "status": "PARTIAL",
      "actualEffect": "MAT-T1 建立双层身份（全量 sourceBinding 留证 / 收窄 buildInputKey 决定 REUSE，PR#32）；MAT-T2 在 material_gate_runner 增加嵌套失败恢复与 UnclassifiedGateFailure 哨兵（PR#33）；自进化信号器 + 并行哈希（PR#37）；acceptance-run-test 宿主 Profile 泄漏隔离与 readiness 接线回归（PR#38，116/116 双解释器）。Infra 与 Chat 业务注入边界保持分离。MAT-T3 Suite 复用契约尚未实施。",
      "evidenceRefs": [
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/32",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/33",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/37",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/38",
        "tooling/acceptance/core/material_gate_runner.py",
        "tooling/acceptance/core/efficiency_signals.py",
        "tooling/scripts/acceptance-run-test.py"
      ],
      "deviation": "T1/T2/自进化/测试隔离已合并并验证；MAT-T3 未完成。先前记录的 acceptance-run-test 7F+8E 经对照实验更正：11 个是本 worktree 绑定 chat-native-disposable 的宿主 Profile 泄漏（非 master/CI 回归），4 个是 machine-dev 接入后的 mock 契约漂移；PR#38 已全部修复并加接线回归。残留可选加固：readiness 真阻塞时不落 acceptance-run 终态指针，另开切片。"
    },
    {
      "id": "MAT-O04",
      "status": "PARTIAL",
      "actualEffect": "PR#31 costLedger + PR#32 闭包身份/探针/ISO 计时。真实 DesktopAcceptanceBuild 基准（无 mock，HEAD f8a65b3be，报告 .local/reports/efficiency/desktop-build-reuse-bench.json）：A 旧 schema 首跑 COLD 199.221s（frontend 72.1s + rust 30.7s + bundle 等）；B 立即暖跑 VERIFIED_BUILD 21.651s（9.2×）；C 新增无关未跟踪 docs 标记后仍 VERIFIED_BUILD 21.362s，而 workspaceDigest 已变为 sha256:a33b9c84…、closureDigest=clean——旧整仓 digest 逻辑此场景会误判 COLD≈199s。暖地板 ~21s 主要是多次 installed-input/toolchain 观察，是 MAT-T3/后续优化点。真实 Gate 成本台账（v40 冷 / v41 暖，同一 commit 67ee6af11）：buildSeconds 151.1→32.9、preparation 151.5→33.7、wallSeconds 230.0→108.0（构建段约 4.6×）；两次均在产品动作前因 federation 超时失败，故 productSeconds=0，端到端产品 wall-time 仍未取证。Suite 级登录/部署复用未做。",
      "evidenceRefs": [
        ".local/reports/efficiency/desktop-build-reuse-bench.json",
        "tooling/scripts/desktop-acceptance-build-probe.py",
        "tooling/acceptance/provisioners/desktop_build_stages.py",
        "tooling/acceptance/core/execution_cost_ledger.py",
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/32"
      ],
      "deviation": "构建准备层提效已用真实计时证明（9.2×、无关改动不再冷构建）；端到端验收流程提效仍需 MAT-T3 Suite 复用 + MAT-T4 安静窗口冷/暖成对证据，不把构建提速等同于 Chat 全流程 PASS"
    },
    {
      "id": "MAT-O05",
      "status": "PARTIAL",
      "actualEffect": "MAT-T2 修复了超时类失败被压成 null 的问题：真实 20261211T091326 run 现恢复为 TimeoutException at conversation.open，焦点竞争 run 仍稳定归类 blocked；无法识别类型时有显式哨兵与 failureEvidence。每次 attempt 的真实 Chat 全流程证据链尚未在安静窗口重跑。",
      "evidenceRefs": [
        "http://10.37.246.80:3000/shuxian/peers-touch/pulls/33",
        "tooling/acceptance/tests/test_material_gate_runner.py",
        "tooling/acceptance/core/material_gate_runner.py"
      ],
      "deviation": "分类恢复已用真实历史产物验证；acceptance-run-test.py 的 latest 指针红灯属另一收尾缺口，未在本切片修复"
    }
  ]
}
```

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
