---
kind: invariant
title: Lark application authentication follows one binding and credential lifecycle
status: active
owns:
  - model/domain/channel/channel.proto
  - apps/station/app/subserver/channel/service/binding.go
  - apps/station/app/subserver/channel/service/provisioning.go
  - apps/station/app/subserver/channel/service/runtime.go
  - apps/station/app/subserver/channel/pluginlark/
  - apps/station/app/subserver/channel/provisioning/
  - apps/station/app/cmd/lark-channel-plugin/
  - apps/station/app/subserver/channel/service/plugin_authentication.go
  - apps/station/app/subserver/channel/service/catalog.go
  - tooling/plugins/build-lark-plugin.sh
  - apps/desktop/src/components/settings/channels/useLarkBinding.ts
  - apps/desktop/src/services/appRuntime.ts
  - apps/desktop/src/runtimes/channelRuntime.ts
related:
  - docs/architecture/domains/agent/lark/experience-contract.md
  - docs/architecture/domains/agent/lark/product-state-model.md
  - docs/architecture/domains/agent/lark/acceptance-matrix.md
detected: 2026-12-03
owner: Agent / Channel
---

# Lark 应用认证

认证方式、运行身份引用、开通重试和替换语义由
[交互合同](../../architecture/domains/agent/lark/experience-contract.md#双认证运行合同)
与[产品状态](../../architecture/domains/agent/lark/product-state-model.md)定义。
改动任何凭据使用方时，必须沿同一绑定核对校验、持久化、API、长连接和恢复；
只改表单或校验接口不能完成认证接入。

本次修复发现两个容易丢失的边界：更新凭据后数据库写入失败，会破坏原连接；
应用创建成功后的配置失败，若未保存 App ID，重试会再创建应用。
替换须先写独立的新凭据，再更新绑定引用，失败删除新凭据并保留旧引用。
开通轮询同样按每次尝试写独立凭据，并以旧状态、旧凭据引用和确认预约作条件更新。
失败轮询只删除自己的新记录；不能删除按任务名共享写入的凭据。
取消须以当前状态和凭据引用作条件更新，竞争失败后读回同一会话再尝试；
只删除实际解除引用的记录，不能按取消前的旧快照清空新凭据后跳过清理。
创建取得 App ID 后即交给持久任务；后续重试使用该身份。
Bot 头像沿同一开通任务和绑定身份传递，具体规则见交互合同和产品状态。
账号头像与平台品牌不属于 Bot 身份。任务取得 App ID 后清除上传字节并保留头像
URL；已有应用只读取头像，替换失败保留原绑定头像，成功采用新应用的校验结果。
启动时重新导入插件包只更新包信息，保留原启用状态及运行记录；否则恢复流程
找不到已启用插件，连接会停止且旧连接头像无法回填。
扫码确认只建立开发者会话并读取账号，停在 `account_ready`。明确继续后才创建应用；
已有 App ID 必须属于该账号可管理的应用，检查不改其配置或发布版本。
企业的新建应用需要无密钥认证时，先由插件检查部署配置，再创建应用并检查具体绑定。
首次认证选择持久化后，重试不能静默切换方式。
Client Assertion 的运行身份可用，不代表每个新 App ID 已获得该身份的绑定。
发布应用也不能替代此绑定；检查具体应用时保留平台的失败事实。等待绑定或审批时，
当前进度是等待状态，不能继续显示执行中的旋转图标。
自建应用恢复配置后，旧在线版本不能作为新配置已发布的依据。创建新版本时读取并
保留旧版本的可见范围及排除名单；信息缺失时不发布，不能静默扩大或缩小范围。
新版本创建后、提交之前，开通任务保存该版本 ID。审批后的重试只读取这一个
版本的发布状态，不重复修改配置或创建版本；其他在线版本不能代替本次审批。
版本仍为草稿或已不可读取时保留该身份并要求在后台处理，不另建版本。

确认连接失败后，客户端须读取同一任务的当前状态，展示服务端给出的恢复入口。
这次读取失败时保留原错误与应用；不能因客户端停在 `ready` 而让已失败任务失去重试入口。
开发者后台跳转后的页面、CSRF header token、服务端签发的 CSRF Cookie 和后续
API 必须使用同一实际来源。Cookie 与 header 的值可以不同，不能用 header token
伪造 Cookie，也不能取到跳转页面的 token 后继续请求原域名。
管理后台来源与消息 API 平台不是同一事实。共享 `larkoffice.com` 后台可管理飞书企业；
消息 API 使用账号 bootstrap 的 `suiteFullDomain`，不使用后台跳转地址、个人 `geo`
或品牌编号。重读保存的登录时同步修正任务平台与默认消息 API，保持管理 Cookie 的来源。
官方 SDK 根据 API 域名选择 `accounts.feishu.cn` 或 `accounts.larksuite.com`
作为 OAuth 地址与 Assertion audience；不能用消息 API 域名覆盖这个选择。
账号读取失败保留该步骤；尚未选择或创建的应用不能显示为完成。
开发者登录由现有凭据服务按用户加密保存，关闭应用任务不清除此登录。
重新打开与服务重启先验证保存的会话；切换账号明确删除该用户的保存值。
登录 Cookie、CSRF Cookie 和短期运行断言均不能进入客户端存储或诊断输出。
连接确认后的名单与详情由 Desktop 的 Channel runtime/store 读回，不能由 Dialog
独立填充。其启动注册、延后安装与退出清理由既有
[Runtime 合同](../../../docs/client/desktop/runtime-projections.md)约束；
只保留 descriptor 文件而未注册安装，会让确认成功后的刷新静默不执行。
显式变更后的刷新等待旧读结束，再读取变更后的事实，不能只加入变更前的后台读取。
公开与 TSP 插件共用入口，初始化任何官方 SDK 客户端前必须把其控制台日志
转到 stderr。stdout 只承载 RPC；降低日志等级不能保证错误日志不污染协议。

## How to verify / 核验

- `service/binding_authentication_test.go` 覆盖失败替换、认证切换、身份引用保存、
  服务重启和旧凭据清理。失败替换后读回原 App ID、Secret 和业务配置。
- `service/catalog_test.go` 的 `TestReimportPreservesStartupRecoveryIntent` 在
  重新导入后核对启用和停用选择，并以实际插件进程检查只有启用项被恢复。
- `provisioning/provisioning_test.go` 的 `TestManagerRetryRetainsCreatedApplication`
  核对重复检查只创建一次应用；取消场景核对不再继续配置。
- `TestManagerApprovedReleaseRetryRetainsTheSubmittedVersion` 核对获批后的同任务
  重试不重复配置或提交；`TestSubmittedReleaseIdentitySurvivesCoordinatorRestart`
  核对版本身份随持久任务恢复。`publish_test.go` 同时保留旧版本在线时的新配置
  发布、错误版本拒绝及持久化失败时禁止提交。
- `provisioning/account_test.go` 覆盖登录无写入、跨账号选择拒绝、无密钥不获取
  Secret、部署配置缺失不创建，以及已有应用不改配置。
- `provisioning/developer_test.go` 使用不同主机名验证后台跳转后 Cookie 与 API
  的来源一致，缺少服务端 Cookie 时不继续；控制台测试同时检查 Cookie 和 header。
- `service/provisioning_test.go` 核对账号读取失败后的连续轮询仍将后续应用步骤保留为未执行。
- `handler/provisioning_handler_test.go` 核对两个轮询交错、封存时取消、取消读取后凭据挂接和确认期间的迟到轮询，
  成功引用的凭据仍可解密，失败尝试无残留，已取消或确认的任务不会被回滚。
- `pluginlark/auth/authentication_test.go` 检查官方 SDK 的 API 与 WebSocket 认证，
  包含代理目标信息、短期断言重新获取和 Secret 不随 Assertion 请求发送。
  官方平台用 accounts 域名换票，消息与 WebSocket 仍使用 API 域名。
- `pluginlark/auth/resolver_test.go` 检查策略选择先于取证失败持久化，以及运行地域变化
  拒绝旧身份引用；`authentication_binary_test.go` 通过真实插件进程检查 Secret 无
  PSM、API 和 WS 校验、无 TSP 的拒绝与临时连接关闭后重开。
- `handler/plugin_authentication_test.go` 把确认保存的测试迁到真实插件进程；
  Catalog 串行化启停，避免并发校验重复启动同一个插件。
- `TestSDKErrorLogsStayOffProtocolPipe` 通过真实 WebSocket 的非法帧触发官方
  SDK 错误日志，检查日志出现在 stderr，全部 stdout 帧仍是合法 JSON。
- `TestTSPLauncherKeepsInitializationLogsOffProtocolPipe` 检查 TSP 包在 Go
  初始化前写出的日志也进入 stderr，继承的 RPC 管道仍返回合法 JSON；
  不能只在 `main` 中替换 `os.Stdout`，Metrics SDK 会更早写日志。
- `useLarkBinding.test.tsx` 检查修改后的 App ID 真正提交、旧校验失效、
  审批后重试同一任务、确认失败后的状态读回与保留应用，以及重复保存只提交一次。

这些测试不构成真实飞书证据。外部应用、运行身份和消息接收端仍按
[验收合同](../../architecture/domains/agent/lark/acceptance-matrix.md)独立取证。
