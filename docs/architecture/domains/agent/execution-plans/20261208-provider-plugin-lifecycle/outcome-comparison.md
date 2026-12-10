# Provider 插件受管生命周期：执行前后效果对比

> **Plan**: `PPL-20261208`
> **用途**: 实施前确认预期效果，实施后只按当前源码证据（聚焦检查 + 切片 FUNCTIONAL_CHECK + exact-source Journey）回填。
> **当前阶段**: 计划冻结待启动；PPL-O01–PPL-O10 全部 `UNPROVEN`。设计评审结论、命令退出码与模型自述均不得回填 PASS。

## Outcome Comparison Contract

```json
{
  "kind": "peers-touch-outcome-comparison-contract",
  "schemaVersion": 1,
  "planId": "PPL-20261208",
  "plannedSectionDigest": "sha256:32f2ce436f54647f90df18ad336a797373cf79505d3b7abd0cb2c210447f3f33",
  "criteria": [
    { "id": "PPL-O01", "dimension": "user-experience", "title": "管理员在 Dashboard 上传包即可安装/换版/停用/卸载插件，不编辑 env、不重启 Station，作业有进度与可读错误", "taskIds": ["PPL-T4", "PPL-T5"], "gateIds": [] },
    { "id": "PPL-O02", "dimension": "user-experience", "title": "插件崩溃自动退避恢复，重启窗口快速失败且类别明确，单插件故障不影响其它插件与 Agent", "taskIds": ["PPL-T3", "PPL-T4"], "gateIds": [] },
    { "id": "PPL-O03", "dimension": "product-capability", "title": "LLMBox 经新机制安装后可发现授权模型并完成真实对话/流式/工具续跑；卸载后连接保留且 fail-closed", "taskIds": ["PPL-T4", "PPL-T6", "PPL-T7"], "gateIds": [] },
    { "id": "PPL-O04", "dimension": "architecture", "title": "注册真源唯一为台账+不可变包存储+Manager，env 路径与 compose 透传删除，启动对账重建，无双轨", "taskIds": ["PPL-T2", "PPL-T3", "PPL-T7"], "gateIds": [] },
    { "id": "PPL-O05", "dimension": "architecture", "title": "热换版以 plugin:<id> 稳定协议原子切换，索引/事务顺序/回滚正确，Provider 身份与 Grant 不变", "taskIds": ["PPL-T3", "PPL-T4"], "gateIds": [] },
    { "id": "PPL-O06", "dimension": "technology", "title": "proto-first 管理合同、provider-plugin.json v1 与 GORM/部分索引迁移按仓库真实机制落地，复用 SDK 与共享监督且 SDK 不 import Station", "taskIds": ["PPL-T1", "PPL-T2"], "gateIds": [] },
    { "id": "PPL-O07", "dimension": "technology", "title": "安装权仅限 Dashboard admin/super（raw 上传内显式校验），归档安全配额与链接拒绝、清洗环境、诊断无凭据", "taskIds": ["PPL-T1", "PPL-T4", "PPL-T5"], "gateIds": [] },
    { "id": "PPL-O08", "dimension": "quality-operations", "title": "每个切片有聚焦检查，Manager 关键不变量有 race 测试，planctl 与三道架构治理门通过", "taskIds": ["PPL-T1", "PPL-T2", "PPL-T3", "PPL-T4", "PPL-T5", "PPL-T7"], "gateIds": [] },
    { "id": "PPL-O09", "dimension": "quality-operations", "title": "LLMBox rebase+打包后的 exact-source Journey（安装→10 模型→真实生成/工具→重启对账）达到 FUNCTIONAL_PASS", "taskIds": ["PPL-T6"], "gateIds": [] },
    { "id": "PPL-O10", "dimension": "quality-operations", "title": "旧实现与旧文档在同一硬切变更删除/改写，治理索引更新，回滚路径为 VCS revert cut commit", "taskIds": ["PPL-T7"], "gateIds": [] }
  ]
}
```

## Planned Outcome Comparison

### PPL-O01：管理员获得不重启的插件安装体验

- Before：新增 LLMBox 类插件必须编辑 `PT_PROVIDER_PLUGINS` JSON（含容器内绝对路径）写入 compose env 文件并重建/重启 Station；没有安装作业、进度、版本台账或管理界面；配错（如契约漂移）会让 Agent 子系统启动失败。
- Target：Dashboard AI 设置新增 Provider 插件区；管理员上传符合 `provider-plugin.json` v1 的 zip，看到 `received→validating→extracting→probing→activating→active/failed` 单调阶段；可激活指定版本（换版）、停用、重启、卸载；错误以宿主侧类别与可读文案呈现。
- Expected effect：安装一个新 Provider 适配器从"部署变更+重启"变为"管理员分钟级操作"；安装失败不触碰当前活跃版本；前端轮询与既有 CLI 安装作业体验一致。
- Non-claim：v1 不做插件市场、远程包、签名验证与安装作业取消；Desktop 不提供管理入口。

### PPL-O02：插件故障被限制在单插件域内并可自恢复

- Before：共享 supervisor 不重启；插件进程退出即被 Exit 监听注销适配器与 catalog；env 数组任一插件失败会关闭全部已加载插件并使 Agent Start 失败。
- Target：Manager 唯一订阅 Exited；崩溃进入 degraded 并按预算退避重启，窗口内保留注册、调用快速失败 `unavailable`；预算耗尽转 failed 并注销，管理员可重试；启动逐行对账，坏行不阻断其它插件与 Agent 启动。
- Expected effect：单个第三方插件崩溃/契约不兼容不再拖垮 Agent 子系统或其它 Provider；运行期抖动对用户表现为可恢复的短暂不可用而非目录消失。
- Non-claim：不提供 OS 级恶意代码沙箱；重启预算与退避参数为 v1 固定策略，不做动态配置。

### PPL-O03：LLMBox 成为首个端到端可用的受管插件

- Before：`peers-provider-llmbox` 12-02 二进制按旧 SDK 契约构建，被当前 Station Describe 校验拒绝（未知字段 `backendProtocols`、未知 capability `prepare_backend`），`make build` 失败；但其网关链路（JWT 交换、10 模型发现、OpenAI/Responses/Anthropic、流式、工具）经实测可用。
- Target：LLMBox rebase 当前 SDK、按新 manifest 打包，经 Dashboard 安装为 `plugin:llmbox`；管理员配置 `https://llmbox.bytedance.net` 与 `bytecloud_jwt` 连接后，模型发现、真实对话、流式、工具续跑与取消通过；卸载后既有连接保留且分派返回 `adapter_uninstalled`。
- Expected effect：用户在 Agent 执行选择器中看到并使用 LLMBox 授权模型，全程不设置环境变量、不重启；这是新机制的参考证据而非仅编译通过。
- Non-claim：不证明所有 LLMBox 模型/协议组合或长期 SK 生命周期；正式 Acceptance Suite 与发布验证不在本计划内。

### PPL-O04：注册真源唯一且可对账

- Before：注册事实是部署环境里的静态 JSON；运行态注册表与 catalog 是启动期派生且无持久台账；文档把 startup loader 描述为唯一外部注册路径。
- Target：`agent_provider_plugin_installations` 台账 + 不可变版本包目录是唯一安装真源；内存适配器/catalog 投影由 Reconcile 重建；env 解析、compose 透传与旧文档配方在 PPL-T7 删除。
- Expected effect：Station 重启/卷恢复后插件自动回到 active 态；"装了什么、什么版本、什么状态"有唯一可查询投影；不存在两套注册权威。
- Non-claim：v1 不解决多副本共享包分发（PPL-D10）；台账不存储凭据或用户连接配置。

### PPL-O05：版本切换稳定且可回滚

- Before：配置中的 version 与 Describe 强一致但更换版本需要改 env + 重启；没有运行时换版或回滚。
- Target：`plugin:<id>` 协议标识不随版本变化；换版经候选句柄提升、固定顺序事务（旧活代际先 disabled、新行后 active）、注册表原子替换、有界 drain；失败反向回滚台账并重注册旧句柄、清理候选进程；部分唯一索引与 per-id 锁保证至多一个活代际。
- Expected effect：管理员升级插件时 Provider 记录、Grant、会话绑定与历史不变；在途 Turn 尽量走完旧句柄；切换失败自动回到旧版本。
- Non-claim：不保证跨版本的会话 handle 兼容（HTTP 插件无原生会话）；drain 超时后旧请求按取消/失败语义处理。

### PPL-O06：合同与持久化按仓库真实机制落地

- Before：设计初稿曾假设编号 SQL 由 migrations.go 注册；核实仓库运行时以 GORM `AutoMigrate(AllModels())` 建表、部分索引由 AutoMigrate 后幂等 Go 迁移创建，编号 SQL 无 embed/runner。
- Target：管理面消息 proto-first 入 `model/domain/agent/provider.proto` 并生成；台账走 GORM 模型 + `AllModels()` + 幂等索引 Go 迁移；`018_*.sql` 为带 Up/Down 标记的 DDL 快照；包 manifest 校验与 SDK `ValidateDescriptor` 白名单同源；插件仍只 import 公共 SDK。
- Expected effect：新表/索引在现有启动迁移路径可靠创建；合同漂移在安装期被同一套校验拒绝；架构治理与生成检查可重复。
- Non-claim：不引入新的迁移框架；不改动 stdio wire 合同。

### PPL-O07：安全边界不降级

- Before：env 路径由能改部署配置的操作员控制；新管理面若误用 Actor JWT 或泛型 JSON 上传会形成越权/大 body 风险。
- Target：所有插件管理端点要求 Dashboard super/admin 会话（raw 上传在 handler 内显式校验角色）；上传经 `MaxBytesReader` 与 multipart 边界；归档有配额、zip-slip/链接/设备拒绝；插件进程使用清洗环境与每安装私有 HOME，不继承 KEK/DSN/凭据；日志只含身份与类别。
- Expected effect：安装代码执行的权力保持在 Dashboard 管理员边界内；不可信包不能逃逸存储根或耗尽磁盘；凭据不经插件环境泄漏。
- Non-claim：管理员失陷仍是代码执行信任根（PPL-D07 已记录残余风险）；v1 无签名验证。

### PPL-O08：每个切片可检查、关键不变量有测试

- Before：现有 `provider_plugin_test.go` 覆盖启动加载，但新生命周期（索引竞争、换版回滚、重启预算、对账隔离、上传鉴权）无实现与测试。
- Target：七个切片各自带聚焦检查；Manager 包以 `go test -race` 覆盖 B1/B2 类回归（部分索引事务顺序、候选句柄唯一、崩溃预算、坏行隔离、卸载悬空）、Dashboard 鉴权矩阵（admin 允许/Actor JWT 403/撤销会话 401）、包安全用例；planctl、diagram/document-index/module-governance 三门通过。
- Expected effect：架构核心主张有可重复的源码级证伪手段；切片完成口径不依赖主观判断。
- Non-claim：单元/集成测试不替代真实厂商 Journey 与正式 Acceptance。

### PPL-O09：LLMBox exact-source Journey 功能通过

- Before：真实网关链路已用临时脚本与插件 stdio 发现分别验证，但未经新受管安装面与当前源码产品路径。
- Target：在评审 Profile 的当前源码 Station 上，经 Dashboard 管理 API/UI 安装 rebase 后的 LLMBox 包，完成连接配置、模型发现（10 模型）、responses/anthropic 至少各一次真实生成、流式重建、工具调用续跑、取消、Station 重启后台账对账恢复；证据绑定当前 commit 与工作树摘要。
- Expected effect：证明整条目标架构在真实产品运行时成立，而非仅编译/单测。
- Non-claim：若执行时无可用 CN 凭据或网关变更，Journey 保持 UNPROVEN/BLOCKED 并记录，不伪造。

### PPL-O10：旧路径与旧文档同切删除

- Before：env 注册在 compose、SDK README、LLMBox README 与控制面文档中被描述为现行方式；知识不变量约束仍指向旧加载器文件。
- Target：PPL-T7 原子删除 env 聚合与 compose 透传，改写/删除 integration/control-plane/SDK README/LLMBox README 的旧安装配方，增补 knowledge invariant 的生命周期规则与 owns，重生成 architecture references；硬切提交后在当前源码重跑关键 Journey。
- Expected effect：仓库只描述一套受管生命周期；未来工程师无法按旧文档配置出已删除的 env 路径；回滚路径清晰（revert cut commit）。
- Non-claim：Git 历史中的旧方案保留可查；不清理用户运行时本地 station.env（若曾追加，执行时人工移除并在报告记录）。

## Actual Outcome Results

所有结果初始保持 `UNPROVEN`，直到对应切片在实施 worktree 的当前源码上完成聚焦检查与 exact-source Journey，并按 Evidence Store 证据回填；禁止用计划、评审结论、命令退出码或模型自述回填 PASS。

```json outcome-comparison-results
{
  "kind": "peers-touch-outcome-comparison-results",
  "schemaVersion": 1,
  "planId": "PPL-20261208",
  "sourceIdentity": null,
  "items": [
    { "id": "PPL-O01", "status": "UNPROVEN", "actualEffect": "计划冻结，尚未实现", "evidenceRefs": [], "deviation": "计划冻结，尚未进入执行，暂无偏差记录" },
    { "id": "PPL-O02", "status": "UNPROVEN", "actualEffect": "计划冻结，尚未实现", "evidenceRefs": [], "deviation": "计划冻结，尚未进入执行，暂无偏差记录" },
    { "id": "PPL-O03", "status": "UNPROVEN", "actualEffect": "计划冻结，尚未实现", "evidenceRefs": [], "deviation": "计划冻结，尚未进入执行，暂无偏差记录" },
    { "id": "PPL-O04", "status": "UNPROVEN", "actualEffect": "计划冻结，尚未实现", "evidenceRefs": [], "deviation": "计划冻结，尚未进入执行，暂无偏差记录" },
    { "id": "PPL-O05", "status": "UNPROVEN", "actualEffect": "计划冻结，尚未实现", "evidenceRefs": [], "deviation": "计划冻结，尚未进入执行，暂无偏差记录" },
    { "id": "PPL-O06", "status": "UNPROVEN", "actualEffect": "计划冻结，尚未实现", "evidenceRefs": [], "deviation": "计划冻结，尚未进入执行，暂无偏差记录" },
    { "id": "PPL-O07", "status": "UNPROVEN", "actualEffect": "计划冻结，尚未实现", "evidenceRefs": [], "deviation": "计划冻结，尚未进入执行，暂无偏差记录" },
    { "id": "PPL-O08", "status": "UNPROVEN", "actualEffect": "计划冻结，尚未实现", "evidenceRefs": [], "deviation": "计划冻结，尚未进入执行，暂无偏差记录" },
    { "id": "PPL-O09", "status": "UNPROVEN", "actualEffect": "计划冻结，尚未执行真实 Journey", "evidenceRefs": [], "deviation": "计划冻结，尚未进入执行，暂无偏差记录" },
    { "id": "PPL-O10", "status": "UNPROVEN", "actualEffect": "计划冻结，旧路径尚未删除", "evidenceRefs": [], "deviation": "计划冻结，尚未进入执行，暂无偏差记录" }
  ]
}
```
