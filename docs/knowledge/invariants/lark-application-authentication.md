---
kind: invariant
title: Lark application authentication follows one binding and credential lifecycle
status: active
owns:
  - model/domain/channel/channel.proto
  - apps/station/app/subserver/channel/larkauth/
  - apps/station/app/subserver/channel/service/binding.go
  - apps/station/app/subserver/channel/service/provisioning.go
  - apps/station/app/subserver/channel/service/runtime.go
  - apps/station/app/subserver/channel/pluginlark/
  - apps/station/app/subserver/channel/provisioning/
  - apps/station/lark-tsp-provider/
  - apps/desktop/src/components/settings/channels/useLarkBinding.ts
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
扫码确认只建立开发者会话并读取账号，停在 `account_ready`。明确继续后才创建应用；
已有 App ID 必须属于该账号可管理的应用，检查不改其配置或发布版本。
企业的新建应用需要无密钥认证时，先检查 Station 部署配置，再创建应用并检查具体绑定。
首次认证选择持久化后，重试不能静默切换方式。
确认连接失败后，客户端须读取同一任务的当前状态，展示服务端给出的恢复入口。
这次读取失败时保留原错误与应用；不能因客户端停在 `ready` 而让已失败任务失去重试入口。
开发者后台跳转后的页面、CSRF header token、服务端签发的 CSRF Cookie 和后续
API 必须使用同一实际来源。Cookie 与 header 的值可以不同，不能用 header token
伪造 Cookie，也不能取到跳转页面的 token 后继续请求原域名。
账号读取失败保留该步骤；尚未选择或创建的应用不能显示为完成。

## How to verify / 核验

- `service/binding_authentication_test.go` 覆盖失败替换、认证切换、服务身份变化、
  服务重启和旧凭据清理。失败替换后读回原 App ID、Secret 和业务配置。
- `provisioning/provisioning_test.go` 的 `TestManagerRetryRetainsCreatedApplication`
  核对重复检查只创建一次应用；取消场景核对不再继续配置。
- `provisioning/account_test.go` 覆盖登录无写入、跨账号选择拒绝、无密钥不获取
  Secret、部署配置缺失不创建，以及已有应用不改配置。
- `provisioning/developer_test.go` 使用不同主机名验证后台跳转后 Cookie 与 API
  的来源一致，缺少服务端 Cookie 时不继续；控制台测试同时检查 Cookie 和 header。
- `service/provisioning_test.go` 核对账号读取失败后的连续轮询仍将后续应用步骤保留为未执行。
- `handler/provisioning_handler_test.go` 核对两个轮询交错、封存时取消、取消读取后凭据挂接和确认期间的迟到轮询，
  成功引用的凭据仍可解密，失败尝试无残留，已取消或确认的任务不会被回滚。
- `larkauth/authentication_test.go` 检查官方 SDK 的 API 与 WebSocket 认证，
  包含代理目标信息、短期断言重新获取和 Secret 不随 Assertion 请求发送。
- `useLarkBinding.test.tsx` 检查修改后的 App ID 真正提交、旧校验失效、
  审批后重试同一任务、确认失败后的状态读回与保留应用，以及重复保存只提交一次。

这些测试不构成真实飞书证据。外部应用、运行身份和消息接收端仍按
[验收合同](../../architecture/domains/agent/lark/acceptance-matrix.md)独立取证。
