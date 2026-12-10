# PPL-D11 Enrollment Token：执行前后效果对比

> **Plan**: `PPL-D11-20261209`
> **用途**: 实施前确认预期效果，实施后只按当前源码证据（聚焦检查 + 切片 FUNCTIONAL_CHECK + Profile two exact-source Journey）回填。
> **当前阶段**: 计划冻结待批准启动；PPL-D11-O01–O10 全部 `UNPROVEN`。设计评审结论、命令退出码与模型自述均不得回填 PASS。

## Outcome Comparison Contract

```json
{
  "kind": "peers-touch-outcome-comparison-contract",
  "schemaVersion": 1,
  "planId": "PPL-D11-20261209",
  "plannedSectionDigest": "sha256:b85e46a9b7ae212ecfc40d198d9f38378b28a0e60f1296ce000d33543502daad",
  "criteria": [
    { "id": "PPL-D11-O01", "dimension": "user-experience", "title": "管理员在 Dashboard 签发/轮换/吊销插件 token，明文一次可复制，并看到 enrollment_state 与 legacy 徽标计数", "taskIds": ["PPL-D11-T5", "PPL-D11-T6"], "gateIds": [] },
    { "id": "PPL-D11-O02", "dimension": "user-experience", "title": "enroll 失败按无效/吊销/超时/不支持/密钥不可用给出可操作本地化文案与恢复动作", "taskIds": ["PPL-D11-T4", "PPL-D11-T5", "PPL-D11-T6"], "gateIds": [] },
    { "id": "PPL-D11-O03", "dimension": "product-capability", "title": "required LLMBox 0.2.0 持 token enroll 后可发现模型并真实生成；旧 0.1.0 legacy 世代继续可用", "taskIds": ["PPL-D11-T2", "PPL-D11-T4", "PPL-D11-T7"], "gateIds": [] },
    { "id": "PPL-D11-O04", "dimension": "architecture", "title": "准入真源唯一为 manifest required→台账 bool→世代 gate，无双信任路径，SDK 不 import Station，契约 proto-first", "taskIds": ["PPL-D11-T1", "PPL-D11-T2", "PPL-D11-T4"], "gateIds": [] },
    { "id": "PPL-D11-O05", "dimension": "architecture", "title": "token 与卸载/停用/换版/回滚/吊销生命周期一致，无孤儿 active，部分唯一索引与 grace/世代隔离正确", "taskIds": ["PPL-D11-T3", "PPL-D11-T4"], "gateIds": [] },
    { "id": "PPL-D11-O06", "dimension": "technology", "title": "hash+KEK 密文双列、固定 AAD、019/GORM/幂等索引三方一致，重启可 unseal 还原注入", "taskIds": ["PPL-D11-T3", "PPL-D11-T4"], "gateIds": [] },
    { "id": "PPL-D11-O07", "dimension": "technology", "title": "类型化错误贯通 category→code12→reason16→前端枚举/i18n，proto 仅向后兼容追加", "taskIds": ["PPL-D11-T1", "PPL-D11-T4", "PPL-D11-T5", "PPL-D11-T6"], "gateIds": [] },
    { "id": "PPL-D11-O08", "dimension": "quality-operations", "title": "每个切片有聚焦检查，关键并发/事务/安全不变量有 -race 测试，planctl 与架构治理门通过", "taskIds": ["PPL-D11-T1", "PPL-D11-T2", "PPL-D11-T3", "PPL-D11-T4", "PPL-D11-T5", "PPL-D11-T6", "PPL-D11-T8"], "gateIds": [] },
    { "id": "PPL-D11-O09", "dimension": "quality-operations", "title": "Profile two exact-source Journey 覆盖签发/enrolled/生成/吊销重启拒绝/Rotate 重启恢复/卸载拒绝/KEK 重启硬门并 FUNCTIONAL_PASS", "taskIds": ["PPL-D11-T7"], "gateIds": [] },
    { "id": "PPL-D11-O10", "dimension": "quality-operations", "title": "知识/模块布局/导航与跨仓配套更新，legacy live 计数口径可观测，回滚路径为 VCS revert 或重装 legacy 包", "taskIds": ["PPL-D11-T8"], "gateIds": [] }
  ]
}
```

## Planned Outcome Comparison

### PPL-D11-O01：管理员获得 token 全生命周期的可视化控制

- Before：插件无运行时身份；验收/引导依赖 Dashboard 管理员密码脚本；Manager 重启后只能凭台账与 env 注入，没有可签发/吊销/轮换的插件凭据，Dashboard 无 token 入口。
- Target：Dashboard 插件区可对世代 Issue/Rotate/List/Revoke；明文仅在签发/轮换响应展示一次并可复制（no-store）；列表只显示 tokenId/前缀/状态/时间；版本行显示 `enrollment_state`（legacy/pending/enrolled/revoked）与 legacy 计数。
- Expected effect：管理员不接触服务器 env 即可为 standalone/引导取得一次性 token，并能按世代吊销；受管 stdio 路径甚至无需看到明文。
- Non-claim：v1 不做审计导出、轮换策略页与逐次 enroll 事件流；控制面安装四步仍需管理员会话（D12）。

### PPL-D11-O02：准入失败可诊断、可恢复

- Before：enroll 尚不存在；握手/Describe 失败被文本子串分类器归入 `spawn_failed`，前端只有泛化错误，管理员无法区分吊销/超时/密钥问题。
- Target：invalid/revoked/timeout/unsupported/unavailable 五类 kind 贯通持久化类别、code 12、`last_error_reason=16` 与中英 i18n；Dashboard 给出对应操作（重新签发/Rotate/Restart/配置 KEK/升级包）。
- Expected effect：吊销一个插件后重启会得到明确“已吊销”而非神秘 spawn 失败；KEK 缺失在安装期即 fail-closed 并提示配置。
- Non-claim：不新增插件运行状态枚举；enroll 仅是 PROBING 子阶段。

### PPL-D11-O03：required LLMBox 端到端可用且旧包兼容

- Before：Profile two 的 llmbox 0.1.0 旧包无 enroll，靠本地拉起+Describe 隐式信任运行；升级到含 enroll 的新 SDK 尚无包与准入链路。
- Target：llmbox 0.2.0 声明 `enrollment.mode=required`，持 Manager 注入 token 完成 enroll，随后发现模型（数量与实时 discover 一致且不低于既有基线 12，动态目录以实时为准）并真实生成；0.1.0（off）在升级前继续走 legacy 旁路。
- Expected effect：目标形态在真实产品运行时成立，且迁移期不破坏 two/one-slave 现存插件。
- Non-claim：不证明所有模型/协议组合或上游 JWT 长效；无可用 CN 凭据时 Journey 记 BLOCKED/UNPROVEN。

### PPL-D11-O04：准入信任源唯一且分层清晰

- Before：信任来自“能拉起子进程 + Describe 自报身份”，handler 在 Start 返回后才注册存在竞态；`enrollment_required` 无契约来源。
- Target：manifest 二态声明是唯一来源，安装落 bool，gate 在 Serve 前注册 handler、Start 后 Describe 前裁决；providerplugin 端口不反向依赖 service；公共 SDK 不 import Station。
- Expected effect：不存在第二套准入裁决；竞态在结构上不可达而非靠重试兜底；依赖方向可被治理门校验。
- Non-claim：stdio token 不防御同 UID/host 敌手（设计已如实降级）。

### PPL-D11-O05：token 生命周期与插件世代严格一致

- Before：token 尚不存在；若只加表不绑定卸载/换版，会产生孤儿 active 与 Issue 撞唯一索引的确定性错误。
- Target：Issue/Rotate/Revoke 与部分唯一索引、per-installation 锁自洽；卸载同操作终结 token 且 verifier join 台账；deactivate/换版保留 token 支持回滚；installation 级吊销连 grace token 一起终结。
- Expected effect：删除安装后旧 token 无法再 enroll；回滚到旧世代可复用原 token；轮换不产生双 active。
- Non-claim：不处理多副本共享 token/KEK 一致性（PPL-D10 另案）。

### PPL-D11-O06：持久化与 KEK 托管按仓库机制落地

- Before：设计曾面临“只存 hash 则 Manager 重启无法还原明文注入”的 BLOCKING；KEK API 为五参 Seal + AAD，尚无 enrollment Purpose。
- Target：token 行含 hash 与 `Envelope` JSON 密文及对齐的 key_version；新增 `PurposePluginEnrollment` 与固定 AAD 三元组；019 SQL/GORM AllModels/幂等 Go 索引迁移三方一致；Profile two 重启后 unseal 成功。
- Expected effect：Station/容器重启后 required 插件经 Reconcile 自动恢复准入；KEK 不匹配/缺失 fail-closed。
- Non-claim：不做 KEK 自动生成或轮换重封；多副本 KEK 一致不在 v1。

### PPL-D11-O07：合同向后兼容且错误可被前端消费

- Before：管理合同只有方法名，缺消息字段；错误码 12 未打通映射，前端枚举会漂移。
- Target：所有 proto 改动为追加字段/枚举；四 RPC 与 13–16 字段号冻结；toProtoErrorCategory 显式 case；前端镜像与 locale parity 测试同步。
- Expected effect：旧客户端忽略新字段不受影响；List/重启路径能拿到 kind 级原因。
- Non-claim：不改变既有 Provider/插件业务 wire 方法。

### PPL-D11-O08：每个闭包可证伪、治理可重复

- Before：新并发闸门、事务顺序、KEK/AAD、鉴权矩阵均无测试。
- Target：8 个切片各带聚焦检查；关键不变量以 `go test -race` 覆盖；planctl、module-governance、document-index、diagram-render 与 dashboard tsc/vitest/locale parity 通过。
- Expected effect：架构核心主张有源码级证伪手段，完成口径不依赖主观判断。
- Non-claim：单测不替代真实 Profile Journey 与正式 Acceptance。

### PPL-D11-O09：Profile two exact-source Journey 功能通过

- Before：PPL T1–T7 已在 two 验证旧生命周期，但 enrollment 全链路（含重启/吊销/轮换/KEK）未实现未验证。
- Target：在当前源码 Station（Profile two）跑扩展后的 peers-plugins 外部 Journey，绑定当前 commit 与工作树摘要，关键状态全部接收机可见断言；覆盖签发/enrolled/生成/吊销重启拒绝/Rotate 重启恢复/卸载拒绝/KEK 重启硬门；grace 旧 token 窗口与 installation 级吊销连坐优先在 Journey 断言，未断言则明确由 T3 -race 单测承载。
- Expected effect：证明 D11 在真实部署、真实 Chromium/CDP 或 API 路径与真实上游凭据下成立。
- Non-claim：不批量安装其余 Profile；不做 FULL_RELEASE；失败即 BLOCKED/FAIL，不伪造。

### PPL-D11-O10：知识收口与收敛可观测、回滚清晰

- Before：enrollment 规则只存在于设计文档，module-layout/knowledge 未登记，legacy 计数无口径。
- Target：新增/更新 knowledge invariant（owns 覆盖 token/manager/proto 路径）与 module-layout、导航；legacy live 计数口径写入快照/文档；回滚路径为 revert cut commit 或重装 off 包。
- Expected effect：新环境拉起即按同一规则运行；未来工程师无法绕过契约；收敛进度可度量。
- Non-claim：本计划不删除 legacy 旁路，也不把控制面密码自动化算作 D11 成果。

## Actual Outcome Results

所有结果初始保持 `UNPROVEN`，直到对应切片在实施 worktree 的当前源码上完成聚焦检查与 exact-source Journey，并按 Evidence Store 证据回填；禁止用计划、评审结论、命令退出码或模型自述回填 PASS。

```json outcome-comparison-results
{
  "kind": "peers-touch-outcome-comparison-results",
  "schemaVersion": 1,
  "planId": "PPL-D11-20261209",
  "sourceIdentity": "peers-lark@26d5722c1 (feat/plugin-enrollment-token); peers-plugins@f1c536f9",
  "items": [
    {
      "id": "PPL-D11-O01",
      "status": "PASS",
      "actualEffect": "Dashboard issue/rotate/list/revoke + one-time plaintext and state/legacy UI verified; vitest 30/30, tsc/parity/build green",
      "evidenceRefs": [
        "peers-plugins/llmbox/acceptance/evidence/formal-gate-20261209-profile-two-d11-enrollment/enrollment-journey-result.json",
        "apps/station/app/subserver/dashboard/web/src/components/ProviderPluginEnrollment.test.tsx"
      ],
      "deviation": "当前源码证据"
    },
    {
      "id": "PPL-D11-O02",
      "status": "PASS",
      "actualEffect": "revoke+restart rejected HTTP 503 enrollment_unavailable; typed kind -> category -> code12 -> i18n with unit coverage",
      "evidenceRefs": [
        "peers-plugins/llmbox/acceptance/evidence/formal-gate-20261209-profile-two-d11-enrollment/enrollment-journey-result.json"
      ],
      "deviation": "当前源码证据"
    },
    {
      "id": "PPL-D11-O03",
      "status": "PASS",
      "actualEffect": "llmbox 0.2.0 required enrolls; 12 models discovered and glm-5.3-flash real generation response_received=true",
      "evidenceRefs": [
        "peers-plugins/llmbox/acceptance/evidence/formal-gate-20261209-profile-two-d11-enrollment/data-plane-verify.json",
        "peers-plugins/llmbox/acceptance/evidence/formal-gate-20261209-profile-two-d11-enrollment/provision-report.json"
      ],
      "deviation": "当前源码证据"
    },
    {
      "id": "PPL-D11-O04",
      "status": "PASS",
      "actualEffect": "single manifest->bool->gate source; pre-Serve handler; gate before Describe; SDK does not import Station; proven by ENROLLED transition",
      "evidenceRefs": [
        "peers-plugins/llmbox/acceptance/evidence/formal-gate-20261209-profile-two-d11-enrollment/enrollment-journey-result.json"
      ],
      "deviation": "当前源码证据"
    },
    {
      "id": "PPL-D11-O05",
      "status": "PASS",
      "actualEffect": "revoke/issue-after-revoke/rotate single-active transaction/recovery all pass; uninstall token deletion + disabled/rollback rules unit tested",
      "evidenceRefs": [
        "peers-plugins/llmbox/acceptance/evidence/formal-gate-20261209-profile-two-d11-enrollment/enrollment-journey-result.json"
      ],
      "deviation": "当前源码证据"
    },
    {
      "id": "PPL-D11-O06",
      "status": "PASS",
      "actualEffect": "Station container restart reconciled ciphertext token and recovered ACTIVE+ENROLLED via stable KEK; dual-column + AAD + 019/index tests",
      "evidenceRefs": [
        "peers-plugins/llmbox/acceptance/evidence/formal-gate-20261209-profile-two-d11-enrollment/ACCEPTANCE.md"
      ],
      "deviation": "当前源码证据"
    },
    {
      "id": "PPL-D11-O07",
      "status": "PASS",
      "actualEffect": "proto append-only fields/enum/code12 generated; category mapping explicit; dashboard enum mirror + locale parity",
      "evidenceRefs": [
        "tooling/acceptance/external_journeys.yaml"
      ],
      "deviation": "当前源码证据"
    },
    {
      "id": "PPL-D11-O08",
      "status": "PASS",
      "actualEffect": "go -race providerplugin/persistence/sdk tests, dashboard vitest 30/30, plan-validate and architecture/acceptance gates pass",
      "evidenceRefs": [
        "apps/station/app/subserver/agent/service/providerplugin/enrollment_rotate_test.go",
        "apps/station/app/subserver/agent/service/enrollment_gate_test.go",
        "apps/station/app/subserver/agent/infrastructure/persistence/provider_plugin_enrollment_token_test.go",
        "apps/station/app/subserver/dashboard/web/src/components/ProviderPluginEnrollment.test.tsx"
      ],
      "deviation": "当前源码证据"
    },
    {
      "id": "PPL-D11-O09",
      "status": "PASS",
      "actualEffect": "Profile two exact-source enrollment-lifecycle FUNCTIONAL_PASS 14/14 incl KEK restart + real data plane",
      "evidenceRefs": [
        "peers-plugins/llmbox/acceptance/evidence/formal-gate-20261209-profile-two-d11-enrollment/ACCEPTANCE.md"
      ],
      "deviation": "当前源码证据"
    },
    {
      "id": "PPL-D11-O10",
      "status": "PASS",
      "actualEffect": "enrollment invariant + module/README/registry updated; legacy bypass removal intentionally deferred to convergence criteria; rollback via VCS revert/backup branch",
      "evidenceRefs": [
        "docs/knowledge/invariants/provider-plugin-enrollment-token.md"
      ],
      "deviation": "无偏差；legacy 旁路按设计保留，其移除是收敛判据达成后的后续大版本动作"
    }
  ]
}
```
