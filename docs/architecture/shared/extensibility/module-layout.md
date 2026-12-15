# UEA 目标模块布局（Module Layout）

> Status: Draft · 描述目标态结构与单一事实源，不含迁移批次/排期。路径为目标归属；既有实现按 [integration.md](./integration.md) 收敛。

## 1. 契约真源（Model）

```text
model/domain/
├── extensibility/
│   ├── extension_point.proto      # EP 描述符/注册/查询（新增，提案）
│   ├── plugin_package.proto       # Plugin/Contribution/Installation/Composition 规范对象（统一投影）
│   ├── plugin_errors.proto        # 统一错误 kind / 错误映射
│   └── schema/
│       └── plugin.schema.json      # 【标准真源】peers.plugin/v1 描述符 JSON Schema（由 proto 导出/评审）
├── channel/channel.proto          # B2 channel 方法契约（已有，导出 JSON Schema）
├── runtime_plugin/                # B2 Agent 执行（已有）
├── provider_plugin/              # B2 Provider/enroll（已有）
├── agent/{skill,capability,agent}.proto
└── applet/                        # B1 Applet 契约
```

原则：跨端语义只在 `model/domain` 定义；生成码不手改；JSON Schema/TS 类型由契约导出，第三方 SDK 据此生成。**`plugin.schema.json` 的唯一标准源在本根项目**；`peers-plugins` 仓根的同名文件只是按版本钉住的消费副本（其包校验引用 root 发布的 schema），不在该仓演进枚举。

## 2. 共享 SDK（控制面内核 + 绑定）

```text
packages/sdk/
├── go/
│   ├── pluginrpc/                 # B2 NDJSON JSON-RPC 帧/握手（已有，扩展通知帧/error.data）
│   ├── extensibility/             # 【新】内核：manifest 校验、身份映射、consent、状态机客户端
│   ├── channel/v1、provider/v1、runtime/v1
├── ts/  (或既有前端 sdk)
│   └── extensibility/             # 【新】EP/Contribution 类型、注册表客户端、B0/B1 装载
└── ...
```

## 3. Station（控制面 + 服务端数据面）

```text
apps/station/app/subserver/
├── extensibility/                 # 【新】Plugin Registry / Catalog / Installation / Policy 权威
│   ├── registry/                  # EP 目录、贡献索引
│   ├── catalog/                   # 源/签名/吊销/key ring（收编 skills_market 模式）
│   ├── install/                   # 验签/完整性/lint/状态机/回滚
│   └── policy/                    # consent/授权/审计
├── channel/                       # 既有 B2 channel（收编为 ep.channel.adapter）
└── agent/service/{providerplugin,runtime_plugin}  # 既有 B2
```

`apps/station/frame/core/plugin` 保留为 **B3 内核 SPI**，不并入开放注册表。

## 4. Desktop / Mobile（本地数据面 + UI EP）

```text
apps/desktop/src-tauri/src/application/
├── extensibility/                 # 【新】本地 EP Registry、Loader、Supervisor、Policy 客户端
│   ├── registry.rs                # 进程内 EP/Contribution 注册表
│   ├── loaders/{content,applet,rpc,spi}.rs
│   └── consent.rs
├── plugins/                       # 旧 HTTP tool 残留 → 清理/删除（不演进）
├── channels/ skills/ mcp/ provider/ skills_market/ applets/  # 既有，改为向 Registry 注册
```

```text
packages/prototypes/shared/ui-system/
├── extensibility/                 # 【新】前端 EP 注册表与贡献渲染原语
│   ├── extension-registry.ts      # 取代硬编码 rail/settings 贡献数组
│   └── contributions/             # rail.item / settings.section / ui.action 的宿主渲染
└── registry.ts                    # 既有 capability registry，并入统一 EP 模型
```

## 5. 治理与物料

```text
tooling/design-registry/packs/
├── material/                      # 既有物料分片/身份证
└── plugin/                        # 【新】UEA 联邦分片：ep/plugin/contribution/contract
tooling/material-atlas/             # 扫描器把 EP/proto/methods 投影为物料
tooling/scripts/
└── plugin-conformance/            # 【新】UEA Conformance Kit（lint/RPC/身份/物料门禁）
```

## 6. 单一事实源与去重

- EP 契约：`model/domain` proto；代码内不得再硬编码方法词表的第二份权威（`pluginrpc/methods.go` 改为 proto 生成/一致性校验）。
- 目录/签名/跨端分发：源 + Station 目录服务为权威。
- **安装态：各 Host 本地为 SoT**。Desktop 收编在途 `application/plugin_sources/`（M1 的 `records.json` 安装内核）作为 UEA install kernel 的 Desktop 切片，不另起第二套安装树；Station 维护服务端插件（channel/provider）自己的安装记录并聚合跨端视图。
- UI 贡献清单：前端 EP Registry；rail/settings 不再各自维护私有数组。
- 物料身份：design-registry；运行态不写入物料图谱。

## 7. 依赖方向（允许）

`model/domain` ← `packages/sdk` ← `station extensibility` / `client extensibility` ← 各绑定实现 ← 插件。
禁止插件/绑定反向依赖宿主内部模块；禁止 `applet-runtime` 成为所有扩展的唯一归属（UEA 在 `shared/extensibility`，applet 是 B1 的一个 EP 域）。
