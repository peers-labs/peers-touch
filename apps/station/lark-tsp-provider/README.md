# Lark TSP Provider

这个可选命令把官方 `tsp-creds-provider-go` 接到 Station 的应用认证流程。
仅选择 Client Assertion 的部署需要它。依赖位于独立 Go module，普通
Station 和 App Secret 用户无需访问私有 SDK 仓库。

在能读取 `code.byted.org` Go 仓库的构建环境运行 `make lark-assertion-provider`。
产物为 `.local/bin/lark-tsp-provider`；部署时把它安装到 Station 可执行的绝对路径。
这一步只编译认证适配器，Station 仍通过原有 Profile 的 `make station` 启动。

Station 需要以下部署配置：

| 配置 | 含义 |
| --- | --- |
| `PT_CHANNEL_LARK_ASSERTION_PROVIDER` | 已安装适配器的绝对路径 |
| `PT_CHANNEL_LARK_PSM` | 在 TSP 绑定 App ID 的服务 PSM |
| `PT_CHANNEL_LARK_TSP_ENV` | 与部署地域一致的 `CN`、`BOE`、`US-BOE`、`I18N-BD`、`I18N-TT`、`EU-TTP` 或 `US-TTP` |
| `PT_CHANNEL_LARK_TSP_RUNTIME` | `ByteDance` 或 `VolcanoEngine` |

管理员先完成 App ID / PSM 的 TSP 绑定，再配置官方 Provider 所需的部署运行
身份。飞书与 Lark 的平台选择不能代替 TSP 地域选择；SDK 会检查地域与运行环境
组合。配置缺失或取证失败只影响选择 Client Assertion 的连接，不会降级为 Secret。

Station 每次 SDK 需要认证时调用此命令，并通过 stdin 提供受众和部署配置。
命令使用官方 Provider 取证，将完整 `Token`（含区域代理的 `TargetInfo`）写到
stdout，随后关闭 Provider。Station 限制调用时间；密钥、运行 token 和断言
不会作为命令行参数、客户端字段或持久化凭据保存。

默认验证范围是机器人 API 与消息长连接。当前 managed lark-cli 的
`config init` 必须提供 App Secret，所以 Client Assertion 连接暂不能发起
个人飞书 OAuth；这个限制由个人授权入口明确返回，不影响机器人连接。
