# Agent 集成

> **Status**: active
> **Version**: v1.1
> **Created**: 2026-10-02 | **Updated**: 2026-10-03
> **Owner**: Peers-Touch Agent Team

---

## 1. 跨层映射

内建工具注册、Schema 和 capability 映射共同消费静态工具合同；实际
ToolCall、执行回执和 continuation 仍归下表 Owner。后台退出的新 Turn 准入
合同见[统一工具合同](modern-chat-agent/unified-tool-contracts.md)。

| Concern | Model | Station | Desktop | Evidence |
|---|---|---|---|---|
| Agent | Agent proto | Agent service/persistence | Agent store/pages | Native receiver + Station readback |
| Conversation | Conversation proto | Conversation authority | Topic/conversation runtime | Stable conversation recovery |
| Turn | Turn/event proto | Turn admission and lifecycle | Stream projection | Terminal state equality |
| Capability | Manifest/binding/MCP Server types | Config, binding and readiness authority | Station/Desktop executor projection | Config/binding/readiness evidence |
| ToolCall | ToolCall/receipt types | Governance, owner dispatch and continuation | Station or Desktop-local executor | Lineage, owner and side-effect count |
| Provider | Provider types | Credential and model execution | Configuration projection | Direct Model response |

## 2. 最小可用 Agent Chat

当前最小发布切面固定为：

```text
Agent 配置与选择
  -> Direct Model
  -> ready per-Server/Tool MCP binding
  -> user message
  -> Station-governed ToolCall
  -> Station-local or Desktop-local MCP execution
  -> final Assistant message
  -> Native restart recovery
```

正式 Gate 为 `agent-minimum-usable-chat-native-e2e`，必须同时产生：

- Native receiver DOM；
- Station readback；
- cleanup；
- exact-source runtime manifest 与 Station attestation。

该 Gate 不证明 Browser、Mobile、Marketplace、Evaluation、Multi-Agent、
external Agent runtime、TTS、image 或 video。

## 3. 身份与权限

Desktop 在建立能力会话前提供受信 Actor/device identity。Station 对 Agent、
Conversation、MCP Server、Binding 与 ToolCall 执行 actor 隔离。未受信 device
不得获得 capability session。raw MCP secret 不得进入配置投影、日志或
evidence；secret material 只进入 Server 声明的 execution owner。

## 4. Provider 与 MCP

- Direct Model provider 由 Station 调用并持有执行状态。
- Provider credential 由其正式 owner 管理，页面不保存替代凭证。
- MCP Server CRUD、不可变配置 revision、脱敏投影、tool discovery 版本、
  binding、readiness、ToolCall 和 audit 由 Station 管理。
- `CLIENT_CAPABILITY` MCP 由 Desktop capability manager 探测和调用，并通过
  device-authenticated capability lease 返回 fenced receipt；Desktop 只保留
  本机 secret 与进程投影。
- `STATION` MCP 由 Station MCP runtime 探测和调用，直接复用 Station
  claim/receipt/continuation，不创建 client lease。
- transport 与 owner 正交：stdio/http/sse 均可由对应 owner 执行；路径、
  loopback 与网络可达性相对该 owner 解释。

## 5. 恢复与清理

Native 重启后，客户端从 Station 恢复同一 Agent、Conversation、最终回复、
MCP Server 和能力绑定。Desktop-local Server 重新校验本机 secret/runtime；
Station-local Server 不受 Desktop 重启或离线影响。Acceptance 运行结束必须按
owner 释放 MCP process、port、fixture storage 和 capability session。

## 6. 变更规则

- 共享字段先改 `model/domain/agent/`，再更新生成代码和各层适配。
- 业务状态变化先改 Station owner，再更新 Desktop projection。
- 两种 executor 都必须保留 fencing、幂等与 cleanup；禁止 Station executor
  伪装成 client capability session。
- 旧 `local_mcp` 通用 manifest、Desktop 配置真源和由 transport 推断 owner
  的逻辑必须在同一 cutover 删除。
- 产品能力变化必须同步 Feature、Capability、Domain、Registry、Gate 和 Plan。
- 未运行的平台或能力保持 `UNPROVEN`，不得由相邻 Gate 推断。

## 7. 原客户端能力的共用边界

[MCA-D31](modern-chat-agent/decisions.md#mca-d31-clients-compose-the-original-fenced-capability-owner)
将原 native Agent 投影、dispatch 控制、fence、receipt/resource 算法和恢复签名
放入 `client-capability-core`。
两端 build 消费同一原 Agent proto package，其余业务投影继续归原生成 Owner。
Desktop 的 shell、file、Browser、MCP、插件和 worker 直接使用共用控制类型；
Mobile 的原 typed transport 使用相同 Agent 类型。设备业务仍由原宿主接线，
共用协议不表示 Mobile 已获得 Desktop 执行能力。

Desktop 的 `desktop_executor_worker/storage.rs` 提供原 L2 数据库连接，保留
原 schema、profile、actor/device 分区和密钥引用；共用层不导入桌面存储。
原 Desktop fence、ledger、registry 和 recovery 实现已删除，全部调用点直接
消费共用 Owner。实际设备工具沿原 session、
approval、claim 与 receipt 控制面进入共用 fence。Android/iOS 的 OS 权限、
签名密钥、加密连接、后台停止和回调身份仍由原平台 adapter 负责。
