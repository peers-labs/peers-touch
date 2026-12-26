---
kind: playbook
title: Dev Test Accounts
status: active
owns:
  - apps/station/app/conf/actor.yml
  - apps/station/frame/touch/actor/seed.go
  - apps/station/frame/touch/actor/seed_dev_friends.go
  - apps/station/frame/touch/setup.go
detected: 2026-07-06
---

# Dev Test Accounts

> **Status**: active
> **Version**: v2.4
> **Created**: 2026-07-06 | **Updated**: 2026-12-26
> **Owner**: Peers-Touch Engineering

---

## 1. Scope

本文档记录本地开发、验收、E2E 性能排查可复用的测试资源物料。

本文档不定义生产账号、权限策略、认证架构或安全边界。

---

## 2. Dev 测试账号矩阵

### 2.1 账号配置

定义文件：`apps/station/app/conf/actor.yml`

所有账号密码均为 `1`，PIN 均为 `111111`。

| Account | Email | Display Name | Avatar | 角色定位 | 好友关系 |
|---------|-------|--------------|--------|---------|---------|
| **alice** | `alice@p.t` | Alice ${LABEL} | Coral | 主测试用户 / 发起方 | bob、carol |
| **bob** | `bob@p.t` | Bob ${LABEL} | Teal | 对端用户 / 接收方 / mixed 群 owner | alice、carol、dave |
| **carol** | `carol@p.t` | Carol ${LABEL} | Violet | 第三方 / 跨站联邦用户 | alice、bob、dave |
| **dave** | `dave@p.t` | Dave ${LABEL} | Blue | 陌生人场景：bob/carol 的好友，但**不是 alice 的好友** | bob、carol |

> `${LABEL}` 展开为 `PEERS_NODE_LABEL` 环境变量（如 "One"、"Two"），方便区分多站同名用户。
>
> Station 为每个 demo account 提供不同的内联默认头像。preset 图像必须是满幅方形素材，不得在素材内部烘焙圆形 mask；各客户端统一由 `UserSquareAvatar` 控制圆角。启动时只迁移本 Station 本地 demo Actor 的空头像、已退役外部 URL 或旧版圆形 preset；`remote_cached` Actor 必须通过签名 Home-Station profile 刷新，不能按用户名改写。开发者已自定义的其他头像保持不变。

### 2.2 命名来源

采用密码学经典命名（Alice & Bob convention）：

- **Alice** — 通讯发起方
- **Bob** — 通讯接收方、含陌生人的 mixed 群 owner
- **Carol** — 第三方参与者
- **Dave** — 部分连接者：与 bob/carol 是好友，与 alice 互为陌生人，用于“群里有陌生人”场景

### 2.3 自动好友关系

Station 启动时幂等建立两批双向好友（`follows` 表）：

- alice ↔ bob、alice ↔ carol、bob ↔ carol（三人全连接）
- bob ↔ dave、carol ↔ dave（dave 只接入 bob/carol，**不与 alice 建立好友关系**）

实现：`frame/touch/actor/seed_dev_friends.go` → 在 `follows` 表中幂等插入双向
social graph 边，使 unified Conversation 的 relationship gate 认可该好友关系。
若旧版 `friend_chat_sessions` 表存在，同时写入兼容会话行；该表不是好友关系权威。

陌生人、权限隔离、压力与安全测试必须使用 disposable Station 数据，
不得向共享开发 Station 持续注册临时 actor。

### 2.4 dev 群拓扑（计划中，尚未自动 seed）

预设的两个 dev 群场景如下，统一通过当前 Conversation 权威子服务器
（`apps/station/app/subserver/conversation`）的建群命令创建，不允许直接写库：

| 名称 | Owner | 成员 | 拓扑含义 |
|---|---|---|---|
| Friends | alice | alice、bob、carol | 全员互为好友 |
| Mixed | bob | bob、alice、dave | dave 是 bob 的好友、对 alice 是陌生人；由 bob 拉入 |

建群命令要求每个成员 actor 已有活跃注册设备（endpoint），而 preset 用户在首次
登录前没有设备，因此群组不能在 Station 启动 seed 阶段创建。当前需要成员先登录、
再由 owner 走真实建群流程；自动化 seed（设备就绪后引导或独立 dev 命令）待定。

### 2.5 多站联邦测试矩阵

| Station | Profile | 账号 | 联邦身份示例 |
|---------|---------|------|-------------|
| Station One (TEST-NET) | `one` | alice, bob, carol, dave | `@alice@192.0.2.10:18080` |
| Station Two (TEST-NET) | `two` | alice, bob, carol, dave | `@alice@192.0.2.20:18080` |
| Station Three (local) | `three` | alice, bob, carol, dave | `@alice@localhost:18080` |

**跨站好友** 不自动 seed（需要完整的 Send Request → Accept 流程）。典型跨站测试对：

- `alice@station-one` ↔ `carol@station-two`（发起方↔第三方，跨站互搜/加好友/聊天）
- `bob@station-one` ↔ `bob@station-two`（同名不同站，验证联邦 handle 唯一性）

### 2.6 快速登录指南

登录前确认 Station 已就绪：`make desktop` 会把当前 Profile 的 Station 作为
`environment` 候选，并在登录页自动完成签名发现与激活（无需手动点选），激活后
重启走 `already-active` 短路径自动恢复。若自动激活失败（如 Station 不可达），
可在登录页 Station 选择器手动点候选触发同样的签名发现。三档来源
（Profile / 注入 / 云端）与排障见
`desktop-debug-runtime-with-qualified-chooser.md` 的 "Station Candidate Catalog"。

```
Email:    alice@p.t  (或 bob@p.t / carol@p.t / dave@p.t)
Password: 1
PIN:      111111
```

#### Profile 驱动的恢复词注入（自动）

profile 定义中可用 `PT_TEST_ACTOR=<username>` 选择实例账号，并为每个 actor
保存恢复词 `PT_TEST_RECOVERY_PHRASE_<USERNAME>`（git-crypt 加密的
`profile.env.example`，多词必须加引号）。`make desktop` 在 gateway 就绪后
自动调用 `tooling/scripts/local-dev/provision-desktop-account.mjs`：

- 已有匹配的 gateway 会话 → 复用且不重复登录（避免轮转 webview 会话）；
- 无会话 → 经 `access_start/submit_login` 登录，再调 dev-only gateway
  `recovery_status` / `recovery_restore_latest` 恢复归档与身份；
- **自动 ensure（默认，`--ensure` / `PT_TEST_RECOVERY_ENSURE=1`）**：该 actor
  在 Station 上没有备份时，在已登录 webview 的 Secure Content runtime 上自动
  调用 `recovery_generate_phrase` / `recovery_create_revision`（窗口未就绪时
  按 2s 间隔重试约 120s），短语自动写回 `$PT_ENV_REPO/peers-touch/<profile>/
  profile.env.example` 的 `PT_TEST_RECOVERY_PHRASE_<USERNAME>`（git-crypt
  工作树，**工具不 commit/push**，由 env 同步 agent 提交），同时在
  `<runtime>/recovery-phrase-<actor>.secret` 写 0600 本地缓存；Station 清库后
  备份为空但短语已存在时，直接用该短语 `recovery_create_revision` 重建，不再
  生成新短语；
- 不带 `--ensure`/`--bootstrap` 的纯查询模式在无备份时退出码 3（`NO_BACKUP`），
  有备份但短语缺失时退出码 2（`MISSING_PHRASE`）；显式 `--bootstrap` 等价
  首次生成路径；
- `recovery_status` / `recovery_restore_latest` 可基于 gateway 会话 headless
  执行；`recovery_generate_phrase` / `recovery_create_revision` 必须复用当前
  已登录 webview 的窗口会话（Secure Content lease 绑定窗口 label）；
- 成功后 devctl 在 `<runtime>/account-provision-<actor>.json` 写 marker，
  后续启动直接跳过；`make env-desktop-reset` 会把 marker 一并移走（**不移动
  短语缓存**），下次启动自动 ensure/恢复。手动强制注入：`make account-provision`
  （等价 `devctl desktop account-provision`，同样带 `--ensure`）。

机器控制面的 tracked-clean 守卫允许该 profile 目录存在**仅**
`PT_TEST_RECOVERY_PHRASE_*` 行的未提交差异（其它拓扑/deploy 改动仍直接
`PROFILE_UNAVAILABLE`），因此自动写回不会阻断下一次 `make desktop`。

恢复词只存在于客户端 dev/acceptance 构建（HTTP gateway 本身仅在
`debug_assertions` / `acceptance-webdriver` 构建编译启动），不下发 Station。
Station 清库（`env-data-apply`）后恢复表为空，用同一短语自动重建备份；
短语本身不随 PTID 变化而轮换。

### 2.7 部署数据模式：clean / seeded

部署/置备测试环境时用 `PT_ENV_DATA_MODE`（或 `MODE`）选择数据态，契约实现在
`tooling/scripts/local-dev/env-data-mode.sh`：

- `seeded`（默认）：播种上述 actor 与好友图，等价于 `peers.actor.dev_seed_enabled=true`。
- `clean`：空业务数据且关闭播种（`dev_seed_enabled=false`），用于隔离 E2E/压力/安全测试。

配置注入：Docker 入口 `tooling/docker/entrypoint.sh` 读取
`PEERS_ACTOR_DEV_SEED_ENABLED` 并重写 `/app/conf/actor.yml` 的开关；
`station-dev.sh` 本地 compose 部署会按模式透传该变量。Go 配置默认仍为 false，
生产镜像不会被播种。

常用命令（默认 dry-run，破坏性重置需显式确认）：

```sh
make test-accounts                 # list the canonical accounts parsed from actor.yml
make env-data-plan MODE=seeded PROFILE=four HOST=shuxian@10.37.245.247
I_UNDERSTAND_RESET=1 make env-data-apply MODE=seeded PROFILE=four HOST=shuxian@10.37.245.247
make provision-desktop ACCOUNT=bob@p.t PASSWORD=1
make ios-physical-check IOS_UDID=00008150-0012404C36C0401C
make env-data-mode-test
```

`env-provision-data.sh --apply` 会先 `pg_dump -Fc` 备份再清空 public 业务表、
重启 Station、健康检查并回读 `touch_actor/actor_devices` 计数；拒绝 `*prod*/*stable*`
profile。常规 `make station` **不会**自动清库，重置必须走显式 apply。

**设备身份边界与「双端登录」**：Station 只能注入 actor 与关系；每台客户端的消息
设备密钥在本机首次登录时生成，无法由服务端脚本代注入。干净站上，每个账号在任一
端的**首次登录**都会成为该账号的一台设备并正常工作（桌面由
`provision-desktop-identity.mjs` 经本地 gateway 自动登录；iOS 模拟器复用
acceptance provisioner；物理 iPhone 走 Appium/WDA `mobile_physical_identity.py`，
需先安装并信任 WebDriverAgentRunner，未就绪时 fail-closed 回退手动首登）。

同一账号要在**第二台设备同时在线**（如桌面和手机都登 bob）时，属于 peer device
enrollment，纯密码不够：必须经 device-link（`device_link_offers/claims`，一端出
offer、另一端 claim）或恢复短语转移 actor 身份；验收的
`native_multi_device_runner.py` 用克隆身份密钥模拟该路径。因此两台设备做通信
验收的默认拓扑是**两端各用不同账号**（桌面 bob、手机 alice；carol/dave 用于
群与陌生人场景，可退出切换）。需要「同账号双端」时再做 device-link 自动化。

**本机身份/路由漂移清理**：`env-data-apply` 只重置远端库；当 Station 被整卷重建或
节点 peer 身份变化后，旧桌面会因本机 `desktop/data/secure-store` 钥匙指纹与 Station
连续性记录不一致（`identity continuity conflict`）或 `*-app/config/stations.json`
固定路由失效（`pinned Station route`）而无法创建消息引擎。此时先 `make desktop-stop`，
再把本机漂移状态备份移走（默认 dry-run，多 workspace 根时必须显式指定）：

```sh
make env-desktop-reset PROFILE=fedlab-a WORKSPACE=<workspace-id>          # 预览
I_UNDERSTAND_RESET=1 make env-desktop-reset PROFILE=fedlab-a WORKSPACE=<id> APPLY=1
make desktop                                                              # 重启后首登一次
make provision-desktop ACCOUNT=bob@p.t PASSWORD=1                         # 或 gateway 预置登录
```

该步骤只移动（不删除）`secure-store`、`auth/sessions`、`auth/event_cursors`、
`$PT_PROFILE-app/data/auth/device_id` 与 `stations.json` 到时间戳备份目录；
本地消息库默认保留，需要时加 `INCLUDE_DB=1`。

用恢复词做**全新设备恢复**时必须带 `INCLUDE_DB=1`：本地 SQLCipher 库按旧设备
密钥加密，仅移走 `secure-store` 会在恢复时 `database key verification failed`；
而 `device_id` 是设备身份的一部分，必须一并移走（恢复在新设备地址上重建，
产品侧 `rotate_device_id` 同样不复用旧地址），否则 Station 会以
`device authorization is required` 拒绝恢复。恢复归档本身携带 actor 身份、
消息与关系，`make desktop` 的自动注入会在登录后调用 `recovery_restore_latest`
一次性重建。Provider/模型凭据不在此列，由 profile 的 `PT_AGENT_PROVIDER_*` 经
`make station` 注入，运行时默认模型仍需每个 actor 显式选择一次。

注意：移走 `secure-store` 但 Station 仍保留连续性记录时，重启后消息引擎会报
`identity continuity conflict: no local identity seed matches the Station
continuity record`，此时 Secure Content runtime 未激活，`recovery_*` 与
`--bootstrap` 都无法执行。必须先让身份连续（在客户端完成身份恢复/连续性处理，
或使用与 Station 记录匹配的旧身份种子），引擎 Active 后再做首次备份；
有备份且短语已注入时，`recovery_restore_latest` 本身即负责重建身份种子。

---

## 3. 使用约束

- 不用于生产环境。
- Native Acceptance 直接使用本文档与 `actor.yml` 声明的 disposable 账号密码；
  不要求额外的 secret-style password 环境变量。Acceptance Harness 和测试数据不进入
  production Desktop package。
- 共享开发 Station 上的普通验收复用 alice、bob、carol，不得每次运行注册新 actor。
- 必须创建临时 actor 的 E2E（压力、安全、隔离）只能运行在 disposable Station 数据库中。
- 性能排查报告引用这些账号时，只记录账号标识和测试环境，不扩散到生产文档。
- 多站测试时注意：每个 Station 独立 seed，同一 email 在不同 Station 上是**不同用户**。
