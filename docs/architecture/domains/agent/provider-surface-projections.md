# Provider 管理能力的多表面投影（Web / OpenAPI / Bot / CLI）

> **Status**: accepted（2026-12-25 owner 批准整体投影设计；首个 CLI 投影已实施）
> **Created**: 2026-12-25
> **Owner**: Peers-Touch Agent Team
> **上游边界**: [provider-control-plane.md](./provider-control-plane.md)、[provider-cli-authentication/README.md](./provider-cli-authentication/README.md)
> **模块**: `apps/station/app/subserver/agent/`、`apps/station/app/subserver/extensibility/gateway/`

## 1. 问题陈述

用户要求：CLI Provider（如本机 `traecli`）的绑定不应只能在 Dashboard 完成；同一 Provider 管理能力应能被 Web、OpenAPI、Bot、CLI **可选投影**，CLI 是给最终用户使用的正式入口，并询问 Station 二进制是否可复用。

当前事实（2026-12-25 本机验证，`verified_fact`）：

- Station 已具备完整的 Provider/模型/凭据/访问授权/CLI 安装管理服务：
  `ProviderManagementService`（`apps/station/app/subserver/agent/service/provider_management_service.go`）、
  `ProviderConfigService`（同目录 `provider_config_service.go`）。
- 管理面只有 Dashboard：
  - 遗留 Dashboard JSON 面 `/dashboard/api/ai/*`（`apps/station/app/subserver/dashboard/handler_ai.go`），
    鉴权为 Station actor JWT + owner 名册（`platform_auth.go`）；
  - D15 插件网关 `/api/v1/extensibility/dashboard/ai/*`
    （`apps/station/app/subserver/extensibility/gateway/hertzadapter/`），鉴权为委派 gateway token。
- Desktop（Tauri）只暴露 HTTP Provider 的 CRUD（`provider_create` 仅处理 base_url/protocol），
  CLI adapter 绑定没有 Desktop/CLI 入口（`apps/desktop/src-tauri/src/.../application/provider/mod.rs`）。
- 不存在 `peers` 管理 CLI；`~/.local/bin/peers-dev` 只是桌面启动脚本。
  Station 二进制 `apps/station/app/main.go` 只按 `PEERS_NODE_ROLE` 启动服务，没有管理子命令。
- Bot 子服务（`apps/station/app/subserver/bot/`）只有 Bot↔Agent 绑定（`BotAgentBinding`），
  不投影 Provider 管理；OpenAPI 没有独立 spec 文件，程序化契约即 proto + D15/typed HTTP 路由。
- CLI catalog 内置 `trae-cli/codex-cli/cursor-cli/claude-cli/opencode-cli`
  （`apps/station/app/subserver/agent/catalog/providers.default.yaml`）。

### 本机实测的环境漂移（本次操作证据）

`provider-cli-linux` dev profile 的 `.local/dev/profiles/provider-cli-linux.env` 中
`PEERS_PLUGIN_GATEWAY_ADMIN_PTIDS` 钉的是旧 alice PTID
（`…alice:12203186…`），而 Station DB 重置后当前 alice PTID 为
`…alice:12203d5a…`，导致 Dashboard/Host 注册返回
`actor is not an approved dashboard operator` / `role_forbidden`；
actor 平面 `/agent/provider/create` 被
`personal provider management is disabled by Station policy` 拒绝。
已通过把本地 profile env 的 admin PTID 更新为当前值并重启 Station 修复（仅本地 `.local`，不入库）。
该漂移本身说明：owner 身份引导需要一个不依赖手工 env 复制的正式入口（见决策 D4）。

## 2. 目标架构（提案）

```
                         ┌────────────────────────────────────────────┐
                         │  Canonical capability (single source)      │
                         │  ProviderManagementPort + proto contracts │
                         │  agent subserver (service/persistence)    │
                         └────────────────────────────────────────────┘
   ▲ Web projection        ▲ OpenAPI projection      ▲ CLI projection     ▲ Bot projection (optional, later)
   │ Dashboard SPA         │ gateway / typed HTTP    │ station subcommand │ channel/bot admin (future)
   └───────────────────────┴─────────────────────────┴───────────────────┘
```

原则：

1. **一个能力，多个薄投影**。Web、OpenAPI、CLI、Bot 都不得持有第二份 Provider 业务逻辑；
   每个表面只做参数校验、鉴权装配、结果呈现，全部落到同一 `ProviderManagementPort`。
2. **契约 proto-first**。CLI 不发明新 JSON 协议；复用
   `model/domain/agent/provider.proto` 的 `CreateProviderRequest`、`SetCredentialRequest`、
   `SetProviderAccessRequest` 等，经 typed HTTP 路由传输。
3. **投影可选、能力可裁剪**。每个表面只暴露它被批准的子集；CLI 首版覆盖
   `list / bind / credential / models / enable-disable / unbind`，不要求一次覆盖全部管理项。
4. **鉴权不绕开**。CLI 是 actor 平面的客户端，与 Dashboard 使用同一套 actor JWT；
   本地"直接读 DB / 进程内调用"不得成为普通用户路径（会绕过 owner 名册与审计）。

## 3. Station 二进制复用评估

| 方案 | 结论 | 代价/风险 |
|---|---|---|
| A. Station 二进制新增管理子命令（`station provider …`），**HTTP 客户端模式** | **推荐** | 复用发布物与配置解析；本地/远端 Station 行为一致；需要产品化现有 `tests/access_client` 的 access-gate 登录为共享客户端包 |
| B. Station 子命令，**进程内直连 service**（本地模式） | 可作为离线兜底，不推荐作为主路径 | 绕过 HTTP 鉴权/owner 校验与审计；SQLite 被运行中进程占用；与远端行为分叉 |
| C. 独立 `peers` CLI 新二进制 | 可行，长期品牌更清晰 | 新增构建/分发/签名/安装链路；与"复用 station 二进制"的用户诉求不一致，可在 A 稳定后演进 |
| D. 仅 Node 脚本（`tooling/scripts`） | 只适合开发/验收 | 不是用户交付物，不能作为产品能力；本次临时操作可用，不进入正式架构 |

推荐 **A**：`apps/station/app/main.go` 在 `role.FromEnvironment()` 之前增加子命令分支
（如 `station provider list|bind|...`），子命令不启动 node 运行时，只加载配置、
建立 HTTP client（或在明确的本地管理员场景下使用受控的本地 service 入口）。

## 4. CLI 投影合同（首版提案）

命令草案：

```text
station provider list [--station-url URL] [--email E] [--password P]
station provider bind <adapter-id> [--name NAME] [--model MODEL]
station provider account set <provider-id> --file <path> [--path <adapter-relative>]
station provider models discover <provider-id>
station provider enable|disable <provider-id>
station provider unbind <provider-id> --version N
```

- 认证：产品化 `apps/station/app/tests/access_client` 的
  `/actor/access/start` + `/actor/access/submit` 密码门流程为共享 Go 包；
  token 缓存到用户私有目录（0600），支持 `--token` 与 `PEERS_STATION_TOKEN`；
  密码支持 `--password` / `PEERS_ACCESS_CLIENT_PASSWORD` / 交互隐藏输入。
- 本地默认：`--station-url` 默认从 profile/本地发现（dev）或 Station 配置推导；
  生产由用户显式指定或 `peers` 配置文件。
- `bind` 语义 = Dashboard "添加 Profile"：catalog adapter → 创建 provider profile →
  （可选）上传 native account 文件 → discover models → 按最小权限设置访问授权。
- 错误必须回传 Station 的稳定错误码（如 `AGENT_4003`），不吞错、不降级为直改数据库。
- 审计与 owner 边界沿用 Dashboard：CLI 只代表已认证 actor；跨 actor 管理仍需 owner 角色。

## 5. Web / OpenAPI / Bot 投影现状与缺口

- **Web**：已覆盖完整管理生命周期（Dashboard SPA + 两套 HTTP 平面）。
- **OpenAPI**：D15 gateway 与 typed handler 已是程序化契约；当前没有独立 OpenAPI 文档产物。
  提案：从 proto 生成 OpenAPI（沿用 `docs/architecture/platform/contracts/handler-model.md`），
  使 CLI 与外部集成共享同一 schema；不新增第二套契约。
- **Bot**：现状仅 Bot↔Agent 绑定，不管理 Provider。列为**后续可选投影**：
  当 Bot 需要代表用户绑定/切换模型时，再以同一 `ProviderManagementPort` 增加 bot 命令面，
  本期不实现、不预留空壳。

## 6. 本机已完成的绑定（2026-12-25）

通过既有 gateway/dashboard HTTP 合同完成（未改任何受跟踪代码）：

1. 备份 Station DB 至 runtime `backups/station-before-cli-bind-*.db`；
2. 修正本地 profile 的 admin PTID 并重启 Station（devctl）；
3. gateway host 注册 + 签发 delegated token；
4. 创建 provider profile `trae-cli`（id=`trae-cli`，adapter=`trae-cli`，enabled）；
5. 上传 native account：`trae/cli/auth.json`、`trae/traecli.toml`（credential active）；
6. 模型发现 10 个（`Seed-Code-UltraFast`、`GPT-6-Astra` 等），默认模型 `GPT-6-Astra`；
7. 设置 `all_actors/all_models` 访问授权；actor 平面
   `/sub-agent/agent/model/available` 已返回 11 条 trae-cli 模型（含默认项）。

## 7. Owner 决策（2026-12-25 已确认）

- D1：CLI 宿主采用**独立可执行文件** `apps/station/app/cmd/provider-cli`（与
  `cmd/station_api_ownership` 等既有运维 CLI 同构），复用 Station Go module 与全部服务/合同包；
  后续可在 `station` 二进制中增加 `provider` 子命令作为同一 client 的另一发布投影。
  不做独立 `peers` 新二进制品牌（方案 C）。
- D2：严格 **HTTP 单一模式**。CLI 只通过 actor/Dashboard typed HTTP 合同调用，
  不提供进程内直连 service/DB 的本地模式（方案 B 拒绝），保证远端 Station 与本地一致、
  鉴权与审计不被绕过。
- D3：账号文件**仅在显式 `--account rel=/abs/path` 时上传**；不做隐式本机扫描。
- D4：owner 身份引导沿用既有 owner 名册/`PEERS_PLUGIN_GATEWAY_ADMIN_PTIDS` 与
  gateway first-owner bootstrap；CLI 不提供绕过入口。本次仅修复本机 `.local` profile 漂移。
- D5：OpenAPI 文档产物与 Bot 投影**延后**，整体投影设计保留，按表面逐个补齐。

## 7a. 首个实施切片（provider）

- 登录：`subserver/agent/providercli/login.go` 产品化 access-gate 密码流
  （原 `tests/access_client` 的同构实现）；token 缓存于 `~/.peers-touch/provider-cli-token.json`（0600）。
- HTTP client：`subserver/agent/providercli/client.go`，复用 Dashboard typed 路由
  （provider list/get/create/update/delete、credential set、model discover、access set）。
- 命令：`cmd/provider-cli`：`list|bind|account|models|enable|disable|unbind`。
- `bind` 默认在创建 profile、（可选）上传账号、发现模型后设置 all-actors/all-models 授权；
  可用 `--no-grant` 关闭。
- 测试：`providercli/client_test.go`（protojson 字符串版本、native account 编码、参数解析）。
- 实测（2026-12-25，provider-cli-linux）：`provider-cli list` 显示
  `trae-cli cli ready true GPT-6-Astra`；`models trae-cli` 返回账号目录 10 个模型。

## 8. 非目标

- 不新增 Provider 存储、不复制 Dashboard 业务逻辑。
- 不改变既有 Dashboard 管理边界（[provider-control-plane.md](./provider-control-plane.md)）。
- 不实现 Bot Provider 管理命令。
- 不修改/提交 `.local/dev/` 本地 profile（本机漂移修复仅为环境操作）。
