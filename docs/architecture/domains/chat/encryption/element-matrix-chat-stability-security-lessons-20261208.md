# Chat 稳定与安全：我们要做什么、为什么

> 日期：2026-12-08
> 状态：行动建议，不是已批准的执行计划
> 对标对象：Element / Matrix（本机源码核对到 2026-12-07 的版本，未运行它们的客户端）
>
> 这份文档只回答两个问题：**我们要做什么、为什么**。
> 给开发和 Agent 查的源码锚点与 22 行模块对照，折叠在文末附录；权威技术细节在第 6 节列出的文档里。

## 一句话结论

Element/Matrix 做了十几年聊天，它们证明的事情很朴素：**聊天的稳定和安全不靠某一个加密算法，而靠一整套“认人认设备、群里人员变动时密钥不出错、消息不丢不重、发送状态对用户诚实、每件事都有真实测试”的工程体系。**

我们的技术选型和模块大多数已经和这套体系对齐，群加密的选择甚至比 Matrix 现网方案更新。真正的差距只有两个：

1. **这些能力还没有在真实产品链路上跑通过一遍**——目前证据是单元测试和算法测试，不是“两个真实客户端 + 真实服务器”的完整闭环；
2. **“身份核对”只在电脑端做了一半**：电脑上已有安全号码核对，手机端入口还是“暂不可用”。

## 一、Element/Matrix 给我们的五条大白话结论

1. **加密只是入场券，“信任”才是用户能感知的安全。**
   加密保证别人截获内容也看不懂；但用户真正需要的是确认“屏幕对面真的是那个人、那台设备”，以及对方换手机/密钥时能收到警告并重新核对。Matrix/Element 花在这上面的模块（交叉签名、扫码、安全数字、信任徽章、变更警告）比加密算法本身还多。

2. **群聊安全最容易出事的是“人进出群、设备增减”的时刻。**
   我们选用的 MLS 是新一代群加密标准，成员变动时密钥交接的语义比 Matrix 现在用的老方案更干净；但“密钥包库存耗尽、欢迎消息迟到、离线很久后跨多个纪元追赶、踢人后旧消息必须解不开”这些运营场景，必须逐个实测，不能因为用了标准协议就默认安全。

3. **稳定是设计出来的，重试只是兜底。**
   可靠聊天的共同骨架是：每条状态变化都是带签名的事件；每次发送有唯一编号，重复点击/超时重试不会产生两条消息；同步游标只有在数据真正落库后才前进；客户端在任意环节崩溃后能从持久化状态恢复，不丢消息、不重复推进密钥。

4. **多端共用一套加密核心，我们站位是对的，但要按“产品级 SDK”治理。**
   我们已经把加密放在共享 Rust crate 里供 Desktop 和 Mobile 共用，这比 Element Web 当年被旧 JS SDK 绑住、花两年多迁移的处境好得多。接下来要保证同一套测试在所有端目标上跑、第三方加密库锁版本并跟踪升级、将来做一次独立密码学审计。

5. **服务器要能自证“我看不到明文”，发送状态要诚实。**
   我们的 Station 架构上只转发密文，那就必须有自动化检查证明数据库和日志里确实没有明文/密钥；同时用户看到的状态必须严格区分“已交给服务器”“对方设备已收到”“还在重试、结果未确认”“彻底失败”，不能把“不确定”显示成“失败”或“已送达”。

## 二、我们现在的家底

### 已经有代码、且有自动化测试撑腰的部分

- **私聊加密**：X3DH 握手 + Double Ratchet（可以理解为每条消息换一次密钥的机制，一条密钥泄露不会拖垮历史消息）。篡改消息头、伪造公钥、计数器溢出、乱序/重复消息等 6 个对抗用例通过。
- **群聊加密（MLS）**：建群、加人、踢人、单设备移除、离线补齐两个周期、恢复后双向通信都有真实算法用例；被移除的设备无法解密新消息、也无法发送。
- **恢复与配对**：24 个助记词的加密恢复档案（错词、错账号、错版本都拒绝）；两台在场设备的 Device Link 配对（HPKE + 签名 transcript，12 个测试通过）。
- **本轮联邦安全修复**：治理管理员角色改为只从“已验签的账本”推导（修掉了 bootstrap 把账本授予的管理员覆盖成普通成员的 bug）；冲突包必须先验签认证再判分叉（修掉了坏包冻结整个联邦的风险）；账本重放加了事务后发布的已验证缓存。
- **发送幂等**：本地消息表已有 `(发送设备, 发送意图 ID)` 唯一约束，Desktop 已按“一次用户点击一个意图”接线。
- 本轮聚焦测试计数：Station/Conversation 相关 Go 测试 **642 通过、4 跳过、0 失败**（4 个跳过都需要真实 PostgreSQL）；Messaging Core Rust 测试 **234 通过、0 失败**；结构审查 0 阻断项。

### 代码写了，但没经过真实产品闭环的部分

项目自己的 [Chat 能力现状审计](../lifecycle/current-capability-audit.md)（2026-10-12）记录：12 项 Chat 能力中 **0 项有当前源码的端到端产品证据**，绝大多数状态是“已实现、未验证”。2026-12 的加固又改动了联邦账本、同步和 MLS 路径，按项目证据规则，以前的历史验收通过不能自动升级为当前结论。编译通过和单测通过只能证明代码契约，不能证明“两个真实用户聊天”这件事成立。

### 这次逐模块清点发现的三个具体短板

1. **身份核对只有 Desktop 闭环，Mobile 是空占位。**
   Desktop 已有 Signal 式 12 组安全号码（双方指纹经 5200 次迭代派生）、二维码载荷、本地信任账本（未核对/已核对/指纹变更三态）和变更告警，面板已挂在聊天详情里；但 Mobile 设置里的 `safety-number` 入口直接渲染“暂不可用”。信任记录存在 Desktop 的浏览器存储域，不在双端共享的 Rust 核心里，手机既不能参与核对，也不共享电脑上的信任结论。
2. **“解密失败之后”的回路没闭环。**
   核心层有隔离区、跳过机制和错误重试，但“为什么解不开”的结构化原因没有一路投影到界面，用户看不到“对方设备密钥变了，请重新核对”这种可行动提示。Matrix/Element 有专门的 UTD（无法解密）原因码、重试任务和盾牌状态。
3. **运行时证据缺口。**
   跨站联邦交接、断网追赶、真实 PostgreSQL 路径、双击/服务器宕机只落一条消息、MLS 对抗场景、七个崩溃点恢复、Mobile 完整构建、正式安装包都还没验证；Station 治理签名密钥的静态保护（存储/轮换/备份）还没有方案（见第 5 件）；Station 全量测试被一个既有的 dashboard 测试编译失败挡住（`stubFileService` 缺 `OpenOwnedFile`，与 Chat 无关的独立基线问题）。

## 三、我们要做的六件主线（按顺序）

这六件是安全与稳定的主干。第四节是对照项目验收矩阵做完整性 review 后补充的四组不能漏的工作；两节合起来才是“一整套 Chat”的完整范围。

### 第 1 件：把“身份核对”做成双端一致的能力（最高优先）

- **做什么**：把 Desktop 已有的安全号码算法和信任账本下沉到双端共享的 Rust 核心（或定义明确的共享信任契约）；Mobile 实现同一套“数字比对 + 扫码核对”界面；统一“未核对 / 已核对 / 指纹变更”三态在聊天详情和消息上的展示；指纹变更时给出明确警告并要求重新核对，而不是只在控制台/存储里留记录。
- **为什么**：这是用户唯一能直接感知的安全动作，也是 E2EE 产品防止中间人攻击的最后一道人工闸门。我们的主要使用场景在手机上，而手机端现在是空的；电脑端的信任结论手机也用不上。Matrix/Element 十年里把这套状态机和信任徽章做成了跨端统一契约，这是对标中最该补的一块。
- **怎样算做完**：Desktop 与 Mobile 在当前源码上跑通原生 Journey——双方核对安全号码/扫码 → 信任建立 → 模拟一方密钥变更 → 双端出现变更警告 → 重新核对后恢复；信任状态双端一致；信任 UI 有状态快照/组件测试。对应验收项 MP-C05/C06、MP-G05/G06。

### 第 2 件：把换机、恢复、配对做成可演练的闭环

- **做什么**：在产品契约里分清三件事的分工——24 词恢复解决“备份/换新手机后找回历史与密钥”，Device Link 解决“两台在场设备之间的配对担保”，安全号码解决“面对面确认聊天对象身份”；然后跑真实的 fresh install 恢复 Journey，包括错助记词、错账号、恢复后立即收发消息、Desktop/Mobile 双端恢复。
- **为什么**：加密 IM 最常见的真实事故不是算法被破，而是用户丢了恢复词或换设备后聊天历史和通信断了。算法层的往返测试已经过了，但“用户拿着 24 个词在真实界面里完成恢复”这条链路没有证据。
- **怎样算做完**：当前源码的原生恢复 Journey 达到 FUNCTIONAL_PASS（MP-G08），Mobile 扫码/恢复在真实构建上实测通过；失败路径有用户可理解的提示。

### 第 3 件：对群聊加密做“折腾场景”对抗验证

- **做什么**：用真实三设备（Alice + Bob1 + Bob2）覆盖：key package 库存耗尽与补充、Welcome 消息乱序/丢失、离线设备跨多个 epoch 后补齐、成员被移除后收到旧周期密文必须拒绝、MLS 在“准备变更 / 权威提交 / 本地应用”三个边界点崩溃后恢复。
- **为什么**：MLS 协议本身是标准且现代的，但群聊是高频变动场景，密钥运营的任何一个边界出错，表现就是“群聊突然不能发/不能读”或“被踢的人还能看”。这正是本轮源码审查指出的补丁风险区，也是 Matrix 当年用大量运营机器（密钥转发、拒绝码、脱水设备）补的课。
- **怎样算做完**：MP-G09 与验收矩阵 crash matrix 第 7 点有当前源码证据；被移除设备零未来投递、原会话不受篡改影响有 receiver 视角断言。

### 第 4 件：证明消息不丢、不重、状态诚实，并自动化崩溃恢复

- **做什么**：注入乱序/缺口/重复消息验证排序契约；在验收矩阵列出的七个崩溃点强制杀进程后恢复；做“双击发送 + Station 不可达”的原生 Journey，断言本地只有一条持久消息、恢复后只收敛一个结果；落地 60 秒命令收敛与 24 小时未确认的状态文案和回执翻转（群聊显示 x/N）；把 Rust 测试矩阵扩展到 Mobile 编译目标并进 CI。
- **为什么**：“消息丢了、重复了、状态骗人”是 IM 产品信任的底线。幂等约束和裁决状态机的代码已经写好（MP-D33/D34），缺的是证明它在真实故障下成立；单测无法覆盖崩溃边界。
- **怎样算做完**：MP-G02/G03/G07/G10/G12 与发送裁决计划 Phase 5 的原生 Journey 通过；七个崩溃点全部证明 zero loss、zero duplicate ratchet、zero duplicate visible item。

### 第 5 件：让 Station 的“只存密文”承诺可自动证明，并补上真实数据库

- **做什么**：用真实 PostgreSQL 跑通当前 4 个跳过的测试（配额锁、canonical schema 迁移、唯一索引）；新增/执行“Station 数据库与日志扫描无明文、无私钥、无文件名/密钥/哈希”的自动化 Gate；把 dashboard 缺方法的既有编译失败作为独立小修清掉，让 Station 全量 `go test ./...` 恢复绿色；产出 Station 治理签名密钥的静态保护方案（存储、轮换、备份）并评审。
- **为什么**：用户自部署 Station 是我们去中心化架构的核心承诺，“服务器被拖库也不泄露聊天”必须靠检查证明而不是靠声明；生产用 PostgreSQL，只跑 SQLite 等于没验持久化路径；治理密钥保护是本轮账本修复之后剩下的最后一块服务端安全缺口（注意它管的是联邦治理，不是聊天消息密钥——消息密钥只在客户端）。
- **怎样算做完**：PG DSN 测试在选定 Profile 环境全绿（或如实记录环境限制）；MP-G04 明文扫描 Gate 在当前源码 PASS；dashboard 基线红清除且不扩大范围；治理密钥方案有正式文档与评审结论。

### 第 6 件：跨站、负载、双端构建与安装包收口

- **做什么**：在专用 Profile 用当前工作树源码部署 Station，按“同站 → 跨站”顺序跑 Chat 闭环（跨站联邦交接、断网 signed-log 追赶、跨站回执聚合）；跑正常混合流量负载（文本为主、少量附件、Direct + MLS 群）记录延迟与资源；完成 Mobile `pnpm mobile:check` 与原生构建、Desktop 全量 check/test/build；验证正式安装包（含签名与更新链，见 C 组）。
- **为什么**：跨站联邦是 Peers-Touch 区别于普通 IM 的立身之本，一次都没在当前源码上跑过就不能宣称联邦 Chat 稳定；负载、双端构建和安装包是用户真正拿到手的前提。
- **怎样算做完**：MP-G11、chat 负载 Gate、Mobile/Desktop 构建、安装包 Journey 各有当前源码证据。未跑的项继续标 UNPROVEN，不自动补证据。

## 四、Review 补充：六件主线之外不能漏的四组

2026-12-08 对照项目自己的 [MP-G01~G17 验收矩阵](../messaging/acceptance-matrix.md)、crash matrix 和 [Chat 能力现状审计](../lifecycle/current-capability-audit.md) 复核：六件主线覆盖了加密、信任、投递、联邦和交付，但“一整套 Chat”里还有四组能力没有显式落点。它们大多已有生产代码和注册的验收特性，缺的是当前源码证据或专项安全复核，不是从零新建。

### A. 聊天业务闭环本身——用户每天用的动作

- **联系人入口**：找人、好友请求、接受/拒绝、建直聊、跨站联系人落地（能力审计前 3 行，均为“已实现、未验证”）。没有这条入口，后面的加密 Journey 只能靠预置账号，证明不了真实用户路径。
- **消息互动（MP-G15）**：回复/线程、作者编辑/撤回、表情反应、置顶、已读在 Direct/Group 双端收敛；重复提交、离线、重启、无权操作后状态不回退。
- **输入中状态（MP-G16）**：typing 开始/停止/切换会话/断连/TTL 清除；非成员和被移除者的脉冲必须被拒绝；typing 不进持久历史。
- **群管理权威（MP-G17）**：角色、禁言、截止时间、群主转移通过一个 authority event 原子收敛，任意时点不能出现双 owner 或无 owner；离开/解散/目标非成员/并发 stale head 都有确定结果。
- **附件全链路（MP-G13）**：分块在任意边界中断后从 durable checkpoint 续传、重复/冲突 part、ETag/range、密文与明文哈希校验、AEAD 失败 fail closed、Desktop/Station 重启与恢复后可用、被移除成员只能读其已获授权的历史 object。第 5 件只覆盖了“服务器无明文扫描”，没有覆盖这条收发 Journey。
- **本地搜索（MP-G14）**：SQLCipher FTS 对文本/文件名精确命中，离线/重启/恢复后结果一致，分页有界；Station 请求和日志中不出现 query 或明文语料（核心已有 [search.rs](../../../../../packages/messaging-core/src/search.rs)）。
- **存储治理与删除（CSG 系列）**：保留策略、缓存清理、红action恢复、清空会话、批量清除、账号/会话删除的真实 Journey；六个 `chat-storage-*` 验收特性已注册但未跑。

**为什么**：用户说的“chat 稳定”主要由这些日常动作构成。加密再强，撤回、群管、附件、搜索、联系人坏了，产品仍然不可用；而且这些路径同样是越权和状态分裂的高发区。

### B. 故障与资源韧性——happy path 之外

- **MP-G12 故障面**：存储满/文件锁、坏密文、lease 过期、poison item 都必须 fail closed 且不静默丢消息；复用已有的附件/在场故障代理（`tooling/acceptance/gates/chat/chat_attachment_fault_proxy_test.py`、`chat_presence_fault_proxy_test.py`）做网络分区、慢网、chunk 中断注入。
- **实时通道鉴权与长跑泄漏**：SSE 与设备 wake 必须校验身份和订阅范围（不能订阅他人会话事件）；验证长连接、goroutine/内存、SSE 重连和 Station 重启后的恢复；检查 wake 失败不影响已准入消息（MP-D33 已要求，需 Journey 证明）。
- **配额与滥用**：Conversation 已有设备 inbox 配额、互动配额和发布侧 `RateLimitPerMinute`（HTTP 429 映射与测试在），需要验证配额在真实链路生效且不可绕过；联邦 public buffer 的 event/byte 配额、过期清理、event/grant 共留存、terminal tombstone 和源丢失处理（MP-G11）也要有证据。

**为什么**：稳定性是长期运行和故障注入下的性质，不是正常顺序发消息能证明的；配额和订阅鉴权是自部署服务被刷、被越权监听的主要入口。

### C. 客户端与供应链安全——E2EE 的终点是设备

- **本地密钥保护**：Desktop 已用 OS keyring（`keyring` crate + Windows/macOS/Secret Service 后端）保存恢复主密钥（见 [domain/crypto/error.rs](../../../../../apps/desktop/src-tauri/src/domain/crypto/error.rs) 与 `messaging_recovery.rs`）；还需核实 SQLCipher 库密钥的生成/存储/轮换路径、Mobile iOS Keychain/Android Keystore 使用、Android 自动备份是否排除聊天库、内存清零以及剪贴板/最近任务/截图泄漏面。
- **IPC 与 WebView 攻击面**：审查 [capabilities/default.json](../../../../../apps/desktop/src-tauri/capabilities/default.json) 的 Tauri 命令白名单与最小权限、CSP；核实 Office 预览的空 sandbox + 禁网 CSP 在当前源码仍成立；审查 [LazyMarkdown.tsx](../../../../../apps/desktop/src/components/LazyMarkdown.tsx) 等富文本/链接渲染对不可信消息内容的消毒，防消息内容注入。
- **自定义深链校验**：安全号码 QR 使用 `peers-touch:safety/v1` 自定义 scheme，必须校验载荷来源与字段，防止恶意二维码/链接把用户引向错误的信任记录。
- **交付链安全**：第 6 件的“安装包验证”要包含签名/公证与自动更新链完整性；增加 cargo/npm 依赖漏洞扫描与 lockfile 最小同步治理（OpenMLS 0.x 锁版本与跟踪升级已在第一节结论 4 中要求）。

**为什么**：端到端加密只保护传输和存储内容；设备端密钥管理、IPC 权限、渲染注入和更新链任何一个被突破，攻击者都能在解密后拿到明文。这一层在六件主线里基本没有落点。

### D. 一个必须由你拍板的范围项：通话算不算本轮

**通话算不算本轮“chat 一整套”？** 现状是：一对一音视频为 PARTIAL（Desktop/Mobile 有密封信令、WebRTC/TURN 和表面，但 Mobile 生产样式/i18n/设备选择未完，原生媒体、TURN、跨站和混合客户端证据缺失）；群通话 Mobile 连运行时产品面都没有（Station GroupCall + LiveKit 适配器和 Desktop 表面已存在）。如果包含通话，需要单列一条工作流（密封信令、TURN/SFU 准入、媒体、清理与验收 `chat-live-voice-video`/`chat-group-live`）；如果本轮只做消息、附件、群和身份，应在执行计划里显式写明通话排除，避免交付时被当成遗漏。

> 开发过程中的知识沉淀、代码评审、CI 检查、证据绑定，以及安全披露、依赖扫描、密码学审计等，是全系统每次迭代都适用的常态治理，由 `AGENTS.md` 与 `tooling/skills/` 统一约束，不属于这份 Chat 行动清单的内容，此处不展开。

## 五、我们明确不做的事

- **不做 Matrix 协议兼容，不照搬它的事件 DAG / state resolution 多主合并。** 我们用单活动排序节点 + 线性签名账本 + 认证冲突 fail-closed + 原子交接，用排序权威换可验证性和简单性；排序节点的单点风险靠交接/fence/head CAS 和未来 Station HA 补偿。
- **不把 APNs/FCM 厂商密钥放进 Station 或 App 包。** 系统推送走官方运营的 Push Gateway（持 `.p8`、只转发密文/唤醒信号），当前优先级排在应用内通知、本地通知和消息中心之后，不进本轮主线。
- **不在 Station 做明文内容扫描/审核。** 那会破坏 E2EE 边界；未来内容扫描只能位于能获得明文的客户端或官方边界。
- **不做旧协议兼容层和双版本迁移。** 既定决策是协议/数据结构直接切新设计，旧数据可删除、可重建。
- **不引入 element-hq 的 AGPLv3 代码**，只借鉴设计；`matrix-org` 的 Apache-2.0 仓库也只作机制参考。
- **不把企业 IAM/审计/白标（ESS Pro/Element Pro 那套）当作 Chat 稳定安全的前置**；账本派生角色是其治理底座，企业产品化是以后的商业选项。

## 六、证据、边界与执行方式

- 本文是行动优先级建议，不授权任何代码或运行时动作。正式立项按项目 Stage Dispatch 走产品契约 → 架构/执行计划 → 验证；所有操作只在用户选定的非主 worktree（`peers-touch-cua`）和经确认的 Profile 内进行，不碰 80 机器上的自有业务。
- 项目规则：编译、单测、结构审查、截图、manifest 校验都不能代替 receiver 视角的真实 Journey；在对应 Gate 于当前源码跑通前，不得对外宣称 Chat“稳定/安全/就绪”。
- 权威细节文档：
  - [消息密码学与恢复加固验证](../messaging/crypto-hardening-verification.md)
  - [Messaging 验收矩阵 MP-G01~G17 与崩溃矩阵](../messaging/acceptance-matrix.md)
  - [Chat 能力现状审计（0/12 当前源码 PROVEN）](../lifecycle/current-capability-audit.md)
  - [2026-12 联邦安全修复审查](../../federation/execution-plans/20261207-security-hardening/repair-review-20261208.md)
  - [Element 双端截图来源映射报告](../../../../research/element-screenshot-source-mapping-20261208.md)
- 本轮结构与测试证据根：`$HOME/.local/state/peers-touch/acceptance/fh-20261208-structure-review/`。
- 本文没有构建或运行 Element/Matrix，也没有运行 Peers 的完整端到端链路；文中所有“未验证”判断均以此为界。

<details>
<summary>附录：22 行模块对照技术矩阵（供开发/Agent 查源码锚点，决策者可忽略）</summary>

清点时间 2026-12-08；参考侧 pinned：matrix-rust-sdk `190527d7`、vodozemac `ea383214`、element-web `ecdd24f9`、element-x-ios `332282ed`；Peers 侧为 `peers-touch-cua` HEAD `59c186ead` 加本轮定稿改动。判定：对齐＝模块与机制同构且有源码；部分＝有模块但只在单端/只到算法级/缺运行证据；缺口＝无生产模块或占位；分歧＝有意不做。

| # | 分层 | Matrix/Element 的模块（源码锚点） | Peers 对应的解决方案（源码锚点） | 对照判定 |
|---|---|---|---|---|
| 1 | 长期身份与设备密钥 | Vodozemac `types/ed25519.rs`、`types/curve25519.rs`；`matrix-sdk-crypto/src/identities/device.rs`、`olm/account/` | [crypto/identity.rs](../../../../../packages/messaging-core/src/crypto/identity.rs) `IdentityKeyPair`、`DeviceSigningKey`；[identity/enrollment.rs](../../../../../packages/messaging-core/src/identity/enrollment.rs)；Station [key_exchange/domain/canonical.go](../../../../../apps/station/app/subserver/key_exchange/domain/canonical.go) | 同构且收紧：SPK 严格 Ed25519 验证、拒绝低阶 DH 公钥 |
| 2 | 设备证书与交叉签名 | `types/cross_signing/` 三级；`identities/manager.rs`、`room_identity_state.rs`、`impersonation.rs` | Actor IK 对 `ActorDeviceCertificate` 的单级 `cross_signature` + `verify_cross_signature`；[mls/actor_device_identity.rs](../../../../../packages/messaging-core/src/mls/actor_device_identity.rs) | 部分对齐：无跨用户三级信任网与冒充检测状态机 |
| 3 | 人工验证 | `verification/sas/`、`verification/qrcode.rs`、`types/qr_login/msc_4108.rs`、`msc_4388.rs`、`matrix-sdk-qrcode` | Desktop [safetyNumber.ts](../../../../../apps/desktop/src/modules/identity/safetyNumber.ts)、[peerTrust.ts](../../../../../apps/desktop/src/modules/identity/peerTrust.ts)、[SafetyVerificationPanel.tsx](../../../../../apps/desktop/src/components/chat/SafetyVerificationPanel.tsx)（挂于 [ChatDetailPanel.tsx](../../../../../apps/desktop/src/components/chat/ChatDetailPanel.tsx) L1508）；[device-link-core](../../../../../packages/device-link-core/src/lib.rs)；Mobile [SettingsPage.tsx](../../../../../apps/mobile/src/pages/SettingsPage.tsx) L508-512 为 unavailable 占位 | Desktop 闭环、Mobile 占位；信任账本在 TS 层不进共享核心 |
| 4 | 信任 UI 契约与强制策略 | `matrix-sdk-common/src/snapshots/shield_codes*`、`verification_level*`；`matrix-sdk-ui/src/timeline/tests/shields.rs`、`unable_to_decrypt_hook.rs`；2026-06 设备验证默认强制 | [store/cryptoStore.ts](../../../../../apps/desktop/src/store/cryptoStore.ts) `safetyNumberAlerts`；[ChatActorIdentityRow.tsx](../../../../../apps/desktop/src/components/chat/ChatActorIdentityRow.tsx)；i18n `chat.social.verify.*` | 缺口：无快照契约、无变更阻断策略、无双端一致 |
| 5 | 直连握手 X3DH | Vodozemac `olm/messages/pre_key.rs`、`olm/session/shared_secret.rs` | [crypto/x3dh.rs](../../../../../packages/messaging-core/src/crypto/x3dh.rs)、[prekeys.rs](../../../../../packages/messaging-core/src/crypto/prekeys.rs)、[dh.rs](../../../../../packages/messaging-core/src/crypto/dh.rs)、[signaling_envelope.rs](../../../../../packages/messaging-core/src/crypto/signaling_envelope.rs) | 对齐：只接纳 DR wire v2，低阶公钥拒绝 |
| 6 | Double Ratchet | `olm/session/{double_ratchet,chain_key,message_key,ratchet,receiver_chain,root_key}.rs` | [crypto/double_ratchet.rs](../../../../../packages/messaging-core/src/crypto/double_ratchet.rs)、[session.rs](../../../../../packages/messaging-core/src/crypto/session.rs)：候选状态提交、AAD 域绑定、skipped-key 合同 | 对齐且失败边界更显式；6 对抗用例 + 234 Rust 测试 |
| 7 | 群组加密协议 | Megolm `megolm/*`；SDK `olm/group_sessions/*` | MLS/OpenMLS 0.8.3：[mls/group.rs](../../../../../packages/messaging-core/src/mls/group.rs)、[group_genesis.rs](../../../../../packages/messaging-core/src/mls/group_genesis.rs)、[inbound.rs](../../../../../packages/messaging-core/src/mls/inbound.rs)、[outbound.rs](../../../../../packages/messaging-core/src/mls/outbound.rs)、[membership_transition.rs](../../../../../packages/messaging-core/src/mls/membership_transition.rs)、[key_packages.rs](../../../../../packages/messaging-core/src/mls/key_packages.rs)、[leave_intent.rs](../../../../../packages/messaging-core/src/mls/leave_intent.rs)、[startup.rs](../../../../../packages/messaging-core/src/mls/startup.rs)、[provider.rs](../../../../../packages/messaging-core/src/mls/provider.rs) | 架构代差优势：标准 MLS 原子成员变更；运营对抗 Journey 未跑 |
| 8 | 群组密钥运营 | `gossiping/machine.rs`、`room_key_request/withheld/bundle`、`utd_cause.rs`、`share_strategy.rs`、`dehydrated_devices.rs` | Welcome + key package 库存；[inbox/quarantine.rs](../../../../../packages/messaging-core/src/inbox/quarantine.rs)；[recovery/reconcile.rs](../../../../../packages/messaging-core/src/recovery/reconcile.rs) | 部分：缺结构化 UTD 原因到 UI、key package 耗尽演练、脱水设备 |
| 9 | 同步引擎 | `base/src/sync.rs`、`sliding_sync.rs`、`response_processors/`；`matrix-sdk-ui/src/sync_service.rs` | Station [conversation/application/query/service.go](../../../../../apps/station/app/subserver/conversation/application/query/service.go)、[canonical_event_reader.go](../../../../../apps/station/app/subserver/conversation/infrastructure/persistence/canonical_event_reader.go)；联邦 [sync_manager.go](../../../../../apps/station/app/subserver/federation/sync_manager.go)、[sse_publisher.go](../../../../../apps/station/app/subserver/federation/sse_publisher.go)；核心 [engine/reconciliation.rs](../../../../../packages/messaging-core/src/engine/reconciliation.rs)、[inbox/drain.rs](../../../../../packages/messaging-core/src/inbox/drain.rs) | 同构分层；自有游标+签名 replay+SSE，无 Sliding Sync |
| 10 | 时间线排序分页 | `linked_chunk/{order_tracker,lazy_loader,relational,updates}.rs`；`timeline/controller/{pagination,observable_items,state_transaction,decryption_retry_task}.rs` | [ChatMessageArea.tsx](../../../../../apps/desktop/src/components/chat/ChatMessageArea.tsx)、[store/socialChat.ts](../../../../../apps/desktop/src/store/socialChat.ts)；[inbox/conversation_state.rs](../../../../../packages/messaging-core/src/inbox/conversation_state.rs) | 有模块、缺乱序/缺口对抗证据（MP-G03 UNPROVEN） |
| 11 | 发送队列与幂等 | `base/src/store/send_queue.rs`；transaction ID | [outbox/send.rs](../../../../../packages/messaging-core/src/outbox/send.rs)、[dispatch.rs](../../../../../packages/messaging-core/src/outbox/dispatch.rs)、[bootstrap.rs](../../../../../packages/messaging-core/src/outbox/bootstrap.rs)；[store/schema.rs](../../../../../packages/messaging-core/src/store/schema.rs) `send_intent_id` 唯一约束；[optimisticOutbound.ts](../../../../../apps/desktop/src/messaging/optimisticOutbound.ts)、[deliveryVerdict.ts](../../../../../apps/desktop/src/messaging/deliveryVerdict.ts)、[im-service.ts](../../../../../apps/desktop/src/services/im-service.ts) | 对齐；双击/Station 宕机 Native Journey 未跑 |
| 12 | 回执已读 | `base/src/read_receipts.rs`；timeline `controller/read_receipts.rs` | Station [application/delivery/service.go](../../../../../apps/station/app/subserver/conversation/application/delivery/service.go)、[receipt_recorder.go](../../../../../apps/station/app/subserver/conversation/infrastructure/delivery/receipt_recorder.go)、`authority_ledger.go`；[outbox/receipt.rs](../../../../../packages/messaging-core/src/outbox/receipt.rs) | 模块齐全；MP-G10/G11 当前证据缺 |
| 13 | 加密存储与迁移 | `crypto/src/store/`、`matrix-sdk-sqlite`、`matrix-sdk-store-encryption`、IndexedDB 迁移 v0→v107、`cross_process_lock.rs` | [store/{mod,schema,repository}.rs](../../../../../packages/messaging-core/src/store/mod.rs)（SQLCipher）；[recovery/sqlite.rs](../../../../../packages/messaging-core/src/recovery/sqlite.rs)；[cryptoStore.ts](../../../../../apps/desktop/src/store/cryptoStore.ts) | 对齐；有意不做历史兼容；无跨进程锁（Tauri 单进程模型） |
| 14 | 附件加密与媒体 | `file_encryption/{attachments,key_export}.rs`；`base/src/media/`；`matrix-sdk-contentscanner` | [attachment/{transfer,access,mapping}.rs](../../../../../packages/messaging-core/src/attachment/transfer.rs)、[ports/attachment_blob.rs](../../../../../packages/messaging-core/src/ports/attachment_blob.rs)；Station [attachment/service.go](../../../../../apps/station/app/subserver/conversation/application/attachment/service.go)、[blob_store.go](../../../../../apps/station/app/subserver/conversation/infrastructure/attachment/blob_store.go)；[AttachmentDetailHost.tsx](../../../../../apps/desktop/src/components/chat/AttachmentDetailHost.tsx) | 对齐且更细（分块断点、grant 撤销、14 类预览）；无服务端扫描（刻意） |
| 15 | 存储治理保留 | `media_retention_policy.rs`；event cache store | [storage_governance/{retention,cache,redaction,conversation_clear}.rs](../../../../../packages/messaging-core/src/storage_governance/mod.rs)；`tooling/acceptance/features/chat-storage-*.yaml` | Peers 独有细粒度治理域；运行证据仍缺 |
| 16 | 服务端事件权威 | Synapse/Dendrite event auth、state resolution、联邦签名 | Conversation DDD（[aggregate/conversation.go](../../../../../apps/station/app/subserver/conversation/domain/aggregate/conversation.go)、`event/event.go`、`persistence/unit_of_work.go`）；联邦 [ledger_verifier.go](../../../../../apps/station/app/subserver/federation/domain/ledger_verifier.go)、[repos.go](../../../../../apps/station/app/subserver/federation/infrastructure/repos.go)、[federation_service.go](../../../../../apps/station/app/subserver/federation/application/federation_service.go)；[cross_station_authorizer.go](../../../../../apps/station/app/subserver/conversation/cross_station_authorizer.go) | 架构分歧（线性账本替代 DAG 合并）；本轮认证/角色修复对齐原则；两站运行未证 |
| 17 | 设备/密钥目录 | `/keys/upload|query|claim`、设备管理 | key_exchange [handler.go](../../../../../apps/station/app/subserver/key_exchange/handler.go)、`application/content_prekey_service.go`、[device_directory.go](../../../../../apps/station/app/subserver/key_exchange/infrastructure/device_directory.go)、[federation_queries.go](../../../../../apps/station/app/subserver/key_exchange/federation_queries.go) | 对应齐全；PG 路径测试 skip |
| 18 | 实时投递与推送 | sync 长轮询/Sliding Sync；sygnal 类 Push Gateway | Station SSE；Mobile `notificationGateway.ts`；[services/deviceLink.ts](../../../../../apps/mobile/src/services/deviceLink.ts)；官方 Push Gateway 排期在后 | 应用内实时已实现；系统必达推送是已知路线图缺口 |
| 19 | 运维与企业合规 | ESS Pro：审计、IAM/SCIM、MDM、CRA、安全公告 | Profile 体系、healthz/metrics、typed 错误码、Acceptance 证据链；无 IAM/审计产品化 | 方向性缺口，非 Chat 稳定安全前置 |
| 20 | 跨端核心绑定 | 11 crate、uniffi、WASM、changelog.d | 单一 [messaging-core](../../../../../packages/messaging-core/src/lib.rs) + ports trait 供 Desktop/Mobile Rust 共用；[device-link-core](../../../../../packages/device-link-core/Cargo.toml) | 站位对齐；Mobile target 测试矩阵未入证据 |
| 21 | UI 状态层与设计系统 | `matrix-sdk-ui`；Compound；shared-components MVVM + Storybook 截图 | Desktop `components/chat/` 35 组件 + [messaging/runtime.ts](../../../../../apps/desktop/src/messaging/runtime.ts)；Mobile 聊天面与通知中心；`packages/ui`、`packages/locales` | 模块齐全；缺组件状态截图契约，视觉 Gate 多绑定旧源码 |
| 22 | 测试 CI 与安全治理 | element-web 5,639 跟踪文件/46 workflow/约 1,184 测试文件；element-x-ios 1,513 Swift/230 测试/18 workflow/SECURITY.md | Go 642 pass/4 skip/0 fail、Rust 234 pass/0 fail、结构审查 0 blocking；`tooling/acceptance/features/chat-*.yaml` 30+；`docs/knowledge/` | 聚焦测试强、端到端证据薄；无 SECURITY.md/独立审计；dashboard 基线编译红 |

</details>
