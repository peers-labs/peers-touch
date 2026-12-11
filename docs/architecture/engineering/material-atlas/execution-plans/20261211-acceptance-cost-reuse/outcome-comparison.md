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
  "sourceIdentity": null,
  "items": [
    {
      "id": "MAT-O01",
      "status": "UNPROVEN",
      "actualEffect": "尚未在安静 GUI 会话执行 MAT-T4；历史运行因共享焦点竞争失败，真实 Chat 闭环未通过。",
      "evidenceRefs": [],
      "deviation": "尚未进入执行，暂无偏差可记录"
    },
    {
      "id": "MAT-O02",
      "status": "UNPROVEN",
      "actualEffect": "MAT-T5 尚未实施；当前 material-id-gate 仍有 3 个 journey 投影警告。",
      "evidenceRefs": [],
      "deviation": "尚未进入执行，暂无偏差可记录"
    },
    {
      "id": "MAT-O03",
      "status": "UNPROVEN",
      "actualEffect": "MAT-T1/MAT-T2/MAT-T3 尚未在本 Plan 下实施；身份收窄与分类修复待落地。",
      "evidenceRefs": [],
      "deviation": "尚未进入执行，暂无偏差可记录"
    },
    {
      "id": "MAT-O04",
      "status": "UNPROVEN",
      "actualEffect": "PR#31 已提供 costLedger 基础段，但构建阶段入账与身份收窄、Suite 复用尚未完成。",
      "evidenceRefs": [],
      "deviation": "尚未进入执行，暂无偏差可记录"
    },
    {
      "id": "MAT-O05",
      "status": "UNPROVEN",
      "actualEffect": "失败分类空字段问题已在历史运行观察到，修复与回归测试待 MAT-T2；无新证据前不下结论。",
      "evidenceRefs": [],
      "deviation": "尚未进入执行，暂无偏差可记录"
    }
  ]
}
```
