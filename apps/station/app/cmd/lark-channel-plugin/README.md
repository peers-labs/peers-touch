# 飞书插件后端

`pluginlark/entry` 是两种构建共用的入口，`pluginlark/auth` 负责应用策略、
官方 API/WS 认证与身份引用检查。Station 通过协议 4 调用同一个进程校验应用、
打开和关闭扫码配置期间的临时连接；绑定凭据 RPC 只提供 Secret 或身份引用。
临时连接限时两分钟，关闭会等待 SDK 工作结束。消息连接沿用绑定启停与恢复。

普通构建使用 `tooling/plugins/build-lark-plugin.sh`，只依赖公开 SDK；
Secret 用户无需 PSM 或 TSP 配置。需要 TSP 时按 Station 的 Linux 架构构建，
例如 `GOOS=linux GOARCH=arm64 make lark-plugin-tsp OUT=<绝对目录>`。
该构建把官方私有 SDK 编进同一插件包的 `bin/lark-channel-plugin-tsp`，
入口 `bin/lark-channel-plugin` 在启动 Go 前把日志输出转到 stderr，并把
RPC 输出管道保留为文件描述符 3，避免 SDK 初始化日志破坏协议。
由既有插件导入/启用流程部署，不另外安装取证命令或启动认证服务。
构建主机需要访问私有 Go 仓库，Station 本身不依赖这个 module。
容器构建通过 Profile 的 `PT_CHANNEL_LARK_TSP_BUILD=1` 选择同一 TSP 插件，
默认 `0` 保持公开构建。构建机的 Go 代理必须能取得该私有 module。

TSP 插件从进程环境读取 `PT_CHANNEL_LARK_PSM`、`PT_CHANNEL_LARK_TSP_ENV`
和 `PT_CHANNEL_LARK_TSP_RUNTIME`。区域使用官方 SDK 的 `CN`、`BOE`、
`US-BOE`、`I18N-BD`、`I18N-TT`、`EU-TTP`、`US-TTP`；
运行环境为 `ByteDance` 或 `VolcanoEngine`，组合是否合法由官方 SDK 检查。
管理员还须提供官方 SDK 所需的真实运行身份和 App ID/PSM 绑定。
容器部署沿用 Profile 的 `make station`。环境变量传到插件进程；文件或 socket
身份可通过 `PT_CHANNEL_LARK_IDENTITY_DIR_MOUNT` 只读挂载至
`/app/lark-runtime-identity`，`SEC_TOKEN_PATH` 或 `ZTI_AGENT_SOCKET_PATH`
填写相应容器内路径。未配置目录时只挂载空设备，不加载身份内容。
身份引用包含 PSM、区域与运行环境，变更后须重新检查连接。

官方 Provider 在插件中复用并负责 token 缓存和刷新；API 与 WS 共用它，
`TargetInfo` 保持完整。SDK 日志走 stderr，stdout 仅作 RPC，停止插件时关闭
Provider。TSP 包入口同时覆盖 SDK 包初始化阶段的日志；不能直接启动包内的
Go 二进制替代该入口。配置检查不代表 TSP 取证成功，取证失败不会降级为 Secret。
当前个人 OAuth 的 managed lark-cli 仍要求 App Secret。

Profile 的应用登记信息 `PT_CHANNEL_LARK_APP_ID`、`PT_CHANNEL_LARK_TEST_APP_ID`
经现有部署对账写入 compose 实际读取的 env，再由 Station 传给插件进程。
这些登记信息用于核对部署和测试应用，不覆盖用户连接的 App ID 与加密凭据。
直接注入身份 token 时使用官方 SDK 的 `SEC_TOKEN_STRING`；token 的有效期与
续期仍由官方身份工具负责，不能将一次换票成功视为持续运行身份已配置。
