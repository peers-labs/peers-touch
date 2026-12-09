# Mobile Agent 实施记录

用户已确认按本提案的 V01～V15 落地；最终完成标准仍为原产品合同与
[实施模型](./execution-model.md)。下面记录当前源码检查，不能替代原生交付证明。

当前源码整体检查与修正：

- 成果目录入口已统一核对唯一 Artifact/version/seq、current 指针与请求的
  Turn 文件来源；加密缓存重开复用同一校验。两个版本号指向同一个 version ID
  时拒绝读取，避免界面选 v2 却取得 v1。14 项成果/缓存回归与 TypeScript
  通过。原型 v2→v1→v2、下载版本标签及关闭保留草稿已实际核对，按当前
  源码摘要 `443238cfa37fece5544f093d268315e1abe2ec68624fb909b393d0a99766d20c`
  重新记录 Agent 准入；这仍不证明 native 字节或输出。
- Turn Suite 补原系统照片选取、确切上传回执与真实模型读图，两平台共
  18 个 attach-only 场景；照片 Fixture 在首个 Scenario 前只准备一次，
  随机数字只存在于图片。仍复用两 native 与一个 Dashboard，不添加模型
  能力、不注入 picker 结果。原照片选择 helper 检查、13 个 Mobile 结构
  合同与原 Turn E2E 实现准备通过。设备清单仍为空，未运行原生场景。
- 前一轮立即执行与普通 Agent 写审批验收已接入原 Turn Suite，两平台共 16 个
  attach-only 场景。选中请求必须晚于原取消终态开始，保留队列暂停/剩余请求/
  草稿；允许/拒绝须走实际原参数预览与审批，继续同 Turn，原创建结果回
  Agent owner 与 Agents 目录，拒绝无写入。Python syntax、局部 diff、
  13 个 Mobile Capability 结构合同及原 E2E 实现准备通过。原生场景未运行，
  产品证明仍 UNPROVEN；见 [验收接线](./acceptance-injection.md)。
- 材料/成果验收继续接线：Turn Suite 增加两端真实 OS 照片选取取消，
  待模型确认后核对完整加密草稿不变及零提交；原观察增加当前成果 catalog、
  确切版本与 Turn 文件来源，拒绝不同 Actor/Conversation/Turn、重复身份和
  晚回包。75 项 action/registry、TypeScript 和 13 个 Mobile 结构合同通过；
  两个选定 Gate 的 E2E 实现准备通过。Suite 仍复用两 native 和一个 Dashboard，
  没有原生运行或成果字节/output 证明；见 [验收接线](./acceptance-injection.md)。
- 原生 Turn 业务 Gate 已补真实模型/历史重开、队列编辑/停止全部/恢复、
  同 Turn 澄清；共用生命周期提取为 `mobile_agent_journey.py`，
  两个可执行 Gate 不互相 import。原 Dashboard 以一个 revision
  为两个确切 Actor 准备模型 grant 并恢复，原 Appium 增加 W3C field clear。
  没有修改通用 Infra 的 proof、授权或资源语义。
  Mobile 78 项、TypeScript、Appium/Dashboard 41 项通过，13 个
  Mobile Capability 结构校验和两个指定 Gate 的 E2E 准备通过。
  具体日志和未证明范围见 [验收接线](./acceptance-injection.md)。
- 原模型同步按钮遗漏 `restore-models` 分发，已接原 runtime 重读。
  原型实操、同步前后和 390px 画面确认草稿保留；生产失败、空目录、
  晚回包与新浮层保留有 source regression。
  原总账补生产动作 source 映射，当前准入摘要为
  `b590a422876ec8bc3ee4b2cc2bc93ae70ad6c31d7a2cf0f66c7ebd2cb46a70e0`。
  这仍不证明真模型和原生恢复。
- 原 Mobile harness 补 `agent.snapshot` 与 `agent.station.readback`；
  新目录 Feature/Capability/Gate 接入 Mobile 域，复用原双端 Appium /
  Actor login / cleanup。typed action 与 registry 57 项、TypeScript、
  native Python module import、Mobile 结构校验及原 E2E 准备通过。
  `mobile-agent-directory-native-e2e` 尚未实际运行；其余 MA-A01～A11
  缺口和原所有权见 [验收接线](./acceptance-injection.md)。
  此前完整源码审查 preparation 列出 462 个 authored 文件、303 个 advisory
  signals；尚未逐项完成，不能生成全范围结构 PASS。
- 恢复当前 Mobile Agent 原型摘要
  `cca06d412bbc7a2415f317fd6cd66145d9a4896427f62ca4d2ccd73f08b96e09`
  的原生产准入。实际操作目录/话题/草稿与过程返回、三个原工具抽屉，
  查看 320px 短屏和 390/430 截图。原型证据
  `/tmp/mobile-agent-current-ui/report.json`，不作为 Native 或真模型证明。
- 完整 Web 源码 suite 首轮暴露旧测试合同：过程仍重复计 ToolCall/result，
  Social 缺 device/generation，管理 fixture 缺 `closeToolView`，CSS fixture
  误取 scoped Dialog 的同名规则。已沿原合同修正，不降低生产权限校验。
  Vitest 不应选 iOS 的 `node:test`；显式排除 `src-tauri/**` 后 Web
  169 个文件、1490 项通过，原 Swift 资源脚本另用 Node runner 6 项通过。
  首次失败及 runner 选择失败保留于
  `/tmp/mobile-agent-current-mobile-tests{,-final}.log`。
- 原 Station 全量 Agent suite 暴露旧测试库 DDL 缺原 Agent builtin 字段、
  Conversation 队列屏障及 RevisionCommand。测试 fixture 改用原持久化模型；
  没有增加或调整编排产品逻辑。原小派 binding fixture 使用实际 capability ID。
- 上述独立 binding 检查进一步暴露真实缺陷：Note 与 OSS 共 8 个写操作的
  原 manifest 默认 AUTO，而实际 adapter 要求 exact manual approval。
  已在原 `capabilityToolManifestSeed` 添加这 8 项的 MANUAL 默认；原
  `TestBuiltinOriginalNoteAndFileMutationsRequireManualApproval` 与完整 Peer
  binding 检查覆盖读操作、写操作和既有 disabled/tombstone 保留。
  原工具知识同步覆盖 manifest/default binding。Native 审批及模型 continuation
  仍待证明，不能仅凭 adapter 拒权或此 source regression 宣称闭环。
- 当前 `check:web`、生产 Web build、原 Mobile Rust library 459 项、
  shared Mobile Agent 6 项、原 Station Agent 全部 source tests 通过。
  日志 `/tmp/mobile-agent-current-{web-check,web-build,native-tests,
  mobile-tests-scoped-final,shared-ui-tests,station-tests-final,
  swift-resource-tests}.log`。完整 impact 无 unclassified，仍要求
  current-source formal proof；`impact-after-fix.json` 不代表交付通过。
- 实际交付缺口见 [当前源码与原生证据审查](./current-source-review.md)。
  原 gap detector 因缺当前 `acceptance-plan` 指针 fail closed，没有输出 PASS；
  proof-free standalone completion material 为 `reviewable=false`。
  下一步补原 Mobile Agent 验收 injection，再通过原 runtime 准备、
  exact-source 部署和双 OS 实测闭环。当前仍未部署、安装或 reset。

V15 原 Message E2EE 接线：

- `local_message_conversations/read/send/status` 分别绑定并走原 manual
  approval。选择既有 Direct/Group 不授予正文读取，正文读取不授予发送；
  近期页上限 20 项，使用原 merged projection 与 redaction，不修改已读游标。
- 发送只接 exact Conversation/text/observed head。原 ToolCall 派生 key、
  higher-fence takeover 和原 Actor/device 仍是唯一执行身份。原 outbox 新增
  empty-or-32-byte `admission_context_sha256`；原 UI command 保留 empty，
  同一原事务提交批准摘要、pending projection、加密命令与 Direct/MLS 状态。
  没有 Agent Message 服务或第二份日志。原 singleton Saved Messages
  Direct 在单设备时保持 public-event-only，不引入新 conversation kind。
- Network plan/key preparation 不持 OAuth/foreground/active-engine/send
  锁；原 account publication guard 先于 send lock，避免与 suspend 等待
  Message worker 构成循环。原 shared preparer 的 commit callback 同时供 UI
  与 Agent 消费，原 membership/head CAS 先于 execution admission。
  拒绝不安装 MLS prepared state；原 ratchet CAS 和 rollback 保持。
- 原 worker 提交、重试同一 command bytes，并发出原 projection events。
  status 只读回同一 command/message；缺失、foreign sender、changed context、
  corrupt bytes、partial ledger 拒绝。COMMITTED 要求原 consumed authority
  event 和 message projection，recipient delivery 仍 unconfirmed。
  重开、Agent receipt loss、后来 UI edit 不重新加密或创建替代消息。
- SOURCE_CHECK：原 `messaging-core` 200 项、Mobile 原 adapter 65 项、
  engine exact-context 1 项、native capability 13 项通过。Station builtin、
  Peer、native platform proposals 与 ToolDispatch 检查通过；四种 Message
  proposal 分别验证 manual approval，send 使用原派生 replay key。
  Desktop catalog 2 项验证没有取得手机执行能力。
  日志 `/tmp/mobile-agent-v15-message-{core-all,adapter-final,engine-final,
  native-final,station,desktop-clean-env}.log`。
- 首次 fresh Store 未在 CREATE TABLE 定义新 additive column，真实原
  encrypted-store 测试失败；已在同一原 schema 补齐 fresh/retained 两条路径，
失败日志保留于 `message-initial.log`。Desktop 初次执行加载 IDE 的旧 libstdc++
  缺少 GLIBCXX；系统库环境复测通过，失败保留于 `message-desktop-catalog.log`。
  impact tests 首次误用不存在的 JS 路径，原 Python 30 项通过；最终 classifier
  已完成且无未分类路径。全源码审查与原生产品证明仍须继续，以上为 SOURCE_CHECK。
- 当前 canonical env-check 复核 one、slot 2、tracked-clean、connect/deploy/reset
  capability；`resource-inspect` 返回 devices=[]。one-slave 用户 trial 保留。
  Portal 3200 保留。没有新部署、reset、安装或 collaboration push。
  Android/iOS/Desktop V01～V15 Journeys、PostgreSQL 竞争、当前 production
  prototype admission、完整 completion audit 和精确源码部署仍待完成。

V15 原签名公开 Social 接线：

- `local_social_public_head/publish/status` 各有原 native binding 与 manual
  decision；公开纯文字 creation 复用原 Actor root、Messaging Device signer、
  固定 v1 writer grant 与原 `PublicFeedStore`，不扩展私密发布或其它 Social 操作。
- publish 使用原 ToolCall 派生 key、原 higher-fence takeover 与 shared fence。
  原 signed-event transaction 内检查 observed sequence/hash，并在 durable
  intent 前消费原 execution admission。已有 command/payload 返回不可变事件，
  后续普通 UI 发布不改旧回执；取消、版本冲突、foreign Actor/root、corrupt
  command/head 拒绝。无本地日志时先查原 Station，不重置已有远端链。
- 原 UI 与 Agent 共用 staged submission；断网保留同一 signed command，
  返回 PENDING_SUBMISSION。只有原 verified ACK 才返回 COMMITTED。
  status 只验证原日志，不改序号或提交。Native network wait 不持
  OAuth/visibility/Messaging 锁；原 Stop/lease/budget 可结束等待。
- 已认可的同 attempt/call result 只请求原 moments projection read/recovery，
  不把工具回包写进 Feed Store；原去重、scope fence 和草稿保持。源码回归
  覆盖 wrong call、foreign Actor、wrong post、未知 state 与过期回调。
- SOURCE_CHECK：原 signed journal 9 项、Mobile native fence 12 项、原
  public text adapter 1 项、shared higher-fence takeover 1 项通过。Station
  原 ToolDispatch（含三种 Social operation 的 manual/replay 检查）、builtin
  与小派 policy 测试通过；Desktop catalog 2 项验证未取得手机执行能力。
  44 项纯 Mobile runtime 测试及 TypeScript 检查通过。
  日志前缀 `/tmp/mobile-agent-v15-social-`，主要为 `journal-final.log`、
  `native-current.log`、`original-adapter-final.log`、`takeover-core.log`、
  `station-final.log`、`desktop-catalog.log`、
  `runtime-pure-current.log` 与 `typecheck-current.log`。
- 首轮 native 编译的 callback trait object 非 Send，改为原同步准入的泛型
  callback；空结构体接受数组的问题在 native 参数边界拒绝 object 之外的
  形态。失败日志 `native-initial.log`、`native-rechecked.log` 保留。
- 默认 Vitest 未执行：`UI_SURFACE_CONFIRMATION_STALE: mobile-agent`，
  当前原型摘要 `cca06d412bbc7a2415f317fd6cd66145d9a4896427f62ca4d2ccd73f08b96e09`。
  原 guard 保持；纯测试使用 `/tmp/mobile-agent-social-source-check.config.mts`，
  不构建或准入 renderer。全产品验证仍须刷新原型准入，不能拿这 44 项当
  Native UI 证明。
- 完整 impact 为 DECIDED / REPROVE_REQUIRED，没有未分类路径。三项
  file-scoped structure/verify 仅覆盖原 Social port、native adapter 和原
  signed journal；不是整体 V01～V15 review。
- 原 environment inventory 仍无 native device/lease，未部署、安装或 reset。
  原 signed HTTP/真实模型、双手机 target、Desktop 原产品 readback 与
  PostgreSQL 竞争继续 UNPROVEN。下一步原 Message E2EE 接线与真实产品证明。

V15 原平台文件 mutation 与默认具体业务绑定：

- 增加 `platform_file_rename/visibility/delete/restore`，分别要求 exact manual
  approval、原 key 和 `observed_revision`。原 OSS 增加 metadata revision 与
  `oss_file_commands` immutable readback；Agent 只保留自己的 execution
  receipt，不复制文件或接管 OSS 权限。文件、配额、blob references 和权限
  version 在原 OSS transaction 内提交，原 HTTP lifecycle 与 private-Social
  reset writer 仍沿同一 metadata version。
- 原 restore 配置由 OSS composition 传入，恢复必须通过原 grace/quota/
  generation 检查并读完原 verified stream。显式 `include_deleted` 只在原
  owner listing 中提供恢复所需原 ID/key/revision，不授权读取删除字节。
  visibility 当前支持 public/private，Chat audience 仍归原业务 coupling。
- 实库首轮发现重复使用结构体读取 NULL 后，恢复回读残留旧 DeletedAt。
  已改为 fresh snapshot，失败日志保留于
  `/tmp/mobile-agent-v15-file-command-integration.log`。
  原 Store/OSS/backend 的 lifecycle、effect-before-Agent-receipt、后续原 UI
  编辑后的 immutable replay、原资源回执失败的 quota/blob/policy rollback、
  拒权、过期版本、外账号与损坏回执检查通过：
  `/tmp/mobile-agent-v15-file-command-integration-final.log`。
- 原 OSS 全部 source tests 与 Agent composition 通过
  `/tmp/mobile-agent-v15-file-command-original-all.log`；原个人助手/builtin/
  Note/设置检查通过 `/tmp/mobile-agent-v15-file-command-binding.log`。
  小派通过原 binding owner 预置这七个具体文件工具与七个 Note 工具；
  原用户禁用策略及 tombstones 保留，未扩大到其它 Applets。
- 最后补齐恢复字节缺失 rollback 与 private-Social reset 同列 revision：
  前者在上述 integration-final 中通过，后者在
  `/tmp/mobile-agent-v15-file-command-reset-final.log` 中通过。Desktop 目录
  两项检查在清除 IDE 注入的旧 C++ library path 后通过
  `/tmp/mobile-agent-v15-file-command-desktop-clean-env.log`；初次 loader 失败
  保留于 `/tmp/mobile-agent-v15-file-command-desktop-final.log`。未据此认定
  Desktop 原生业务 Journey 通过。
- 原 command repo、原 command service、Agent file mutation adapter 三个
  单文件结构审查及 source-bound verify 通过，分别记录于
  `/tmp/mobile-agent-v15-file-command-{repo,owner,adapter}-structure.json`；
  范围不覆盖全部原 OSS/Agent 源码。完整影响检查为 DECIDED、没有
  unclassified，仍为 REPROVE_REQUIRED：
  `/tmp/mobile-agent-v15-file-command-impact-final.json`。
- 这些仍是 SOURCE_CHECK。真实模型、原生双端、Desktop 跨端竞争与完整
  V01～V15 Journey 尚未证明；继续原 Message/Social signed/E2EE Owner 接线，
  native host/resource 准备及当前源码产品验证。

V15 原平台 OSS 文件读取接线：

- 原 authored catalog 增加 `platform_file_list/get/read`，分别使用原 exact
  capability binding、manifest、model schema 与 Station dispatch。原挂载
  OSS FileService 仍是文件 Owner；模型不能提供账号、下载 URL 或本机路径。
  `GetOwnedFileMeta` 复用原 owner/expiry/blob-generation 检查。
- 列表每页至多 8 项，沿原账号、bucket、visibility 和 MIME-prefix 查询。
  正文绑定原 key 和 `observed_sha256`，完整 1 MiB 内文件通过原 EOF 完整性
  校验后才返回至多 16 KiB UTF-8 页面；中文/emoji 边界与 next byte offset
  保持一致。SHA-256 只标识内容，不被当作元信息 revision 或写入授权。
  后端路径和错误里的路径不返回模型。
- 使用原 native Store、真实 OSS repositories 与 filesystem backend 的
  `TestPlatformFile*` 通过，涵盖上传、分页、原字节读回、账号/expiry/deletion、
  corrupt/missing bytes、版本不符、非文本、超量、取消及非法偏移：
  `/tmp/mobile-agent-v15-file-integration-final.log`。
  原 Agent builtin/Note、OSS reader 与 composition 检查通过：
  `/tmp/mobile-agent-v15-file-final-tests.log`；原文件 HTTP lifecycle/range
  检查通过 `/tmp/mobile-agent-v15-file-original-http-final.log`。
  Desktop 原 catalog/platform 两项通过：
  `/tmp/mobile-agent-v15-file-desktop-catalog.log`。
- 首轮真实 Store fixture 缺少原 `WithRootCtx`，出现 `option ctx is nil`，
  已按原初始化合同补齐。随后编译发现原 OSS HTTP lifecycle fixture 未实现
  新窄读方法，已补显式 unused error；未用它证明文件读取。
  失败日志保留于 `/tmp/mobile-agent-v15-file-initial.log` 与
  `/tmp/mobile-agent-v15-file-composition.log`。catalog projection 检查通过，
  完整影响为 DECIDED、无 unclassified，仍要求 REPROVE_REQUIRED：
  `/tmp/mobile-agent-v15-file-impact-final.json`。
- 该读取检查点仅接入三个具体读操作。文件 rename/visibility/delete/restore 当时尚未
  获得 Agent 写入入口；后续必须保留原 metadata version 与 command recovery。
  消息/Social 加密及签名仍归原客户端 Owner，不能由 Station 伪造。
- 原生准备核对：`one` 仍有 connect/deploy/reset capability、无 active lease，
  purpose 明确保留 `one-slave` 用户试用，但没有 reviewed iOS requirement；
  原 `resource-discover` 返回 `PROFILE_RESOURCE_REQUIREMENT_MISSING`。
  `four` 有 iOS compatibility 声明，但其 canonical deploy host 实际是 Linux，
  PATH 未发现 xcodebuild/xcrun/adb/swift；这不是已核实的 Mac/native 执行主机。
  日志为 `/tmp/mobile-agent-native-env-current.log`、
  `/tmp/mobile-agent-native-status-current.log`、
  `/tmp/mobile-agent-native-discovery-current.log`、
  `/tmp/mobile-agent-native-four-config.log`、
  `/tmp/mobile-agent-native-four-host-probe.log`。
  没有部署、安装、reset 或 resource acquisition。真实模型、原生双端与
  PostgreSQL 竞争证明继续 UNPROVEN，继续补具体原业务操作和 native host 条件。

V15 Note Applet 原业务操作接线：

- 原 authored catalog 增加 `applet_note_get/list/search` 和
  `applet_note_create/update/delete/restore`。四个写入工具要求 exact manual
  approval，使用原 prepared dispatch、ToolCall-derived key 和原 Agent receipt；
  模型不能选账号或给幂等 key。目录、manifest、binding 与 model schema 仍由
  原 Owner 提供。其它 Applet 未因 Note 接线而取得执行能力。
- Station 只解析已挂载的 Note bundle。Note 的 DDD application/repository
  持有原笔记与账号权限，并在自己的事务内保存 immutable command result；
  Agent 不保存第二份笔记，也不跨数据库宣称原子性。Agent 回执丢失后，同一
  原请求取回原 Note ID/结果，后续编辑不改变旧回执。
- 原 Note proto 增加 monotonic revision、optional observed revision 与
  command key；Go、Desktop/Mobile TypeScript 从原 proto 生成。原 HTTP 与
  Agent port 使用同一事务和 CAS。旧版本、另一账号、空/超量参数与损坏回执
  被明确拒绝；delete 返回原 deleted object/version，restore 保留原 Note ID。
- 首轮发现 GORM 将无显式标签的 PTID 识别成另一列名，导致
  `no such column: owner_ptid`；已在原 receipt schema 显式绑定该列。
  失败日志保留于 `/tmp/mobile-agent-v15-note-original-regressions.log` 和
  `/tmp/mobile-agent-v15-note-agent-regressions.log`。
- 原 Note resource/HTTP、Agent approval/replay 与 mounted composition 检查
  通过：`/tmp/mobile-agent-v15-note-original-rechecked.log`、
  `/tmp/mobile-agent-v15-note-agent-rechecked.log`、
  `/tmp/mobile-agent-v15-note-composition.log`。这些是 SOURCE_CHECK；未宣称
  真实模型已调用、Native Applet Host 已刷新或原生 V15 已通过。
  继续消息/Social/文件具体操作和原 Local Dev native 准备。

V15 原成果系统分享接线：

- `local_artifact_share / share.file / 1` 进入原 authored catalog、版本绑定、
  manual approval 与 CLIENT_CAPABILITY dispatch。协议只增加原
  `CapabilityPermissionKind::Share`，Go、Desktop/Mobile TypeScript 和
  shared Rust 均从原 proto 生成。Desktop 目录可观察定义但不能本机执行。
- Mobile 只接受当前 Conversation 的确切 Artifact/version IDs；原
  TurnArtifact 明确使用空 version ID。原 `station_transport/artifact.rs`
  负责访问、ID、hash/length 与字节核验，原 filesystem 负责私有 staging；
  模型不能提供本机路径、下载 URL 或目标账号。Camera 与 share 共用
  `native_presentation.rs` 的原 Stop/lease/budget 等待，camera 旧副本已移除。
- 原 Android/iOS `NativeFileActions` 取得单次 native control claim，
  持续观察已 claim 的 live state；旧请求/controller 与超时不能结算新界面。
  用户等待不持有 OAuth、foreground 或 Messaging 锁。暂停的回调不阻止
  Rust 结束等待；撤权或未知 callback 继续由原 ledger 结算未知，不重新分享。
- OS 只确认系统交接，结果为 `handed_off / delivery_confirmed=false`。
  取消、不可用和失败分别返回真实状态，不把它们包装为外部送达。
  系统分享尝试的副本可能被外部应用在回调丢失后读取，因此由原容量/24h
  清理策略保留；未发布字节与保存副本使用同一个 Drop 清理 Owner。
  原 UI 成果分享也使用该副本 Owner，未留下另一份清理实现。
- 原 OS `share` observation 决定广告的 Granted / Prompt / Denied /
  Unavailable，未使用静态 Granted。11 项 Mobile Agent 源码回归、
  2 项原成果完整性/副本 lifetime 回归及 2 项 Desktop 目录/执行边界回归通过，
  Mobile production composition 编译通过。日志：
  `/tmp/mobile-agent-v15-share-native-final.log`、
  `/tmp/mobile-agent-v15-share-artifact-tests.log`、
  `/tmp/mobile-agent-v15-share-desktop-tests.log`、
  `/tmp/mobile-agent-v15-share-mobile-check.log`。Station 原 builtin/prompt
  checks 通过 `/tmp/mobile-agent-v15-share-station-tests.log`。
- 完整影响检查发现共享 file-action DTO 的原消息附件调用点尚未分类；
  已在原 Agent impact policy 中添加确切 `messaging/file_access.rs` 依赖，
  不接管 Chat Owner 或扩展到整个消息目录，并在原分类回归中覆盖该调用点。
- 以上是 SOURCE_CHECK。Kotlin/Swift 编译、C/JNI 实际链接、双 OS 原生
  chooser、Stop/账号切换、真实 Station 原版本读回与模型 continuation
  尚待 current-source Journey；系统动作不可由 Linux source tests 冒充。
  当前没有安装、部署或 reset。继续 V15 原消息/Social/文件/Applet 业务操作，
  然后由原 Local Dev/Acceptance 准备阶段核对 Profile、主机及完整产品证据。

V15 相机沿原 native / resource Owner 接线：

- `runtime/agent_capability/camera.rs` 接入原 shared fence；仅接受空 JSON
  object，复核原 native foreground sequence 后，短时准入包围原 effect
  latch 与单次随机 control claim。等待用户时不持有 OAuth、foreground 或
  Messaging 锁。Rust 每 100 ms 以内独立观察原 Stop、worker retirement、
  lease expiry 与 execution budget；即使原生界面暂停，也能结束等待。
  未确认的取消按原 ledger 的 RECONCILED_UNKNOWN 语义结算。
- 原 `pickMedia` 保留自己的 ULID request；Station request/ToolArtifact
  source 保留外层原 dispatch tuple。Android/iOS callbacks 分别匹配原
  request/controller；已 claim 的 control 只允许只读 live observation，
  不能再次启动。Android 原 presentation lifecycle 识别自身相机造成的
  onStop，期限/撤权后补发 pending background；原异步 picker 结果不会
  取走后续选择。Android 复制中撤权/超量也清理当前尚未完成的副本。
- 相机至多选一张 10 MiB 图片，复用原 `media_picker` staging、MIME/
  length/hash 校验；再交 shared registry 的 `retain_resource` 生成原
  immutable ToolArtifact。模型只取得 opaque ref、name、size、type 与
  SHA-256。`CapabilityCameraSelection` 的 Drop 在账号准入拒绝或报错时
  仍清理 native copy，已验证不会清理另一选择。
- 原 authored catalog 增加 `local_camera_capture / camera.capture / 1`。
  原 Station directory、manifest、manual approval、exact-version binding
  与 CLIENT_CAPABILITY dispatch 接线保留。`nativePlatforms` 静态限制
  Android/iOS；Desktop 本地 bridge 不会把手机相机当作自己的 executable。
  Camera advertisement 从原 OS permission Owner 读 Granted / Prompt /
  Denied / Unavailable，未授权不会被宣称 Granted。模型提示沿原 prompt
  assembler 解释真实选图、取消与原结果继续，不增加工具执行服务。
- 8 项 worker/camera 源码回归通过：
  `/tmp/mobile-agent-v15-camera-independent-stop-tests.log`；
  4 项原 media regression 通过：
  `/tmp/mobile-agent-v15-camera-original-media-tests.log`；
  Mobile native composition compile 通过：
  `/tmp/mobile-agent-v15-camera-independent-stop-check.log`；
  原 plugin control 8 项通过：
  `/tmp/mobile-agent-v15-presentation-control-plugin.log`；
  Station 原 builtin/binding/prompt checks 通过：
  `/tmp/mobile-agent-v15-camera-catalog-platform-final.log`。
- 首轮按错误枚举名 `GeneratedFile` 与 digest 类型组合未编译，已改用原
  `ToolArtifactRole::Output` 和 `[u8; 32]`。后续测试发现 serde empty
  struct 接受 `[]`，camera 与 clipboard read 改为显式 object 校验。
  Station fixture 的审批字段按实际 `DefaultApprovalPolicy` 修正。
  失败日志分别保留于 `/tmp/mobile-agent-v15-camera-worker-tests.log`、
  `/tmp/mobile-agent-v15-camera-worker-rechecked.log`、
  `/tmp/mobile-agent-v15-camera-binding-tests.log`。
- Desktop source 已编译；第一次测试启动被 TRAE server 的旧
  `libstdc++.so.6 / GLIBCXX_3.4.30` 环境拦住，日志为
  `/tmp/mobile-agent-v15-camera-desktop-non-execution.log`。未把启动失败
  当作测试通过。去掉测试进程的旧 `LD_LIBRARY_PATH` 后，两项原 Desktop
  directory/platform restriction checks 通过：
  `/tmp/mobile-agent-v15-camera-desktop-non-execution-rechecked.log`。
- 原 architecture registry 通过；当前完整 diff 的 impact 为 DECIDED，
  没有 unclassified path，仍要求 REPROVE_REQUIRED：
  `/tmp/mobile-agent-v15-camera-impact-final.json`。以上为 SOURCE_CHECK；
  Android/iOS Kotlin/Swift 编译、C/JNI linkage、真实权限/拍照/取消、
  Station readback/model continuation 与原资源撤权尚未验证。当前环境
  未设置 `ANDROID_HOME / ANDROID_SDK_ROOT / JAVA_HOME`，PATH 未发现
  Swift/Kotlin compiler；工具链与可用设备仍须由原 native 准备阶段核实。
  没有部署、安装或 reset。下一步继续原 share presentation、平台业务
  操作与 current-source native Journeys。

V15 原 native capability HTTP 接线检查：

- `station_transport/capability/tests.rs` 已实际发送 loopback HTTP 请求，
  使用原 OAuth identity/index/scope 校验取得 Session，并以原 Messaging
  device-key 类型签名。核对注册、续租、执行状态拉取、撤销和 active receipt
  的确切 protobuf 正文、domain、nonce、设备 ID 与认证头；正文改动无法通过
  同一签名。终态 recovery 沿原签名工具保留原 receipt digest，不带 bearer
  或 active command proof。
- 9 项检查通过，完整日志为
  `/tmp/mobile-agent-v15-signed-http-rechecked.log`。覆盖 foreign lease/device、
  旧 revoke revision、Station 拒绝、畸形/超量响应、跨 origin 重定向拒绝和
  提交前请求 bounds。首轮 fixture 使用了不存在的 `Logout` 枚举，已按原
  proto 修正为 `UserLogout`；失败日志保留于
  `/tmp/mobile-agent-v15-signed-http-tests.log`。
- 此处为 SOURCE_CHECK。loopback peer 只用于观察线协议，未冒充真实
  Station 的鉴权、设备 enrollment、model continuation 或双 OS 行为。
  相机/分享仍须组合原系统动作的等待、取消和迟到回调处理；它们会等待用户
  操作，不能沿用剪贴板的短时账号锁。平台业务与原生 Journey 继续实施。

V15 原生取消与最终回执提交边界：

- 原 Desktop `LiveReceiptReporter` 已迁入共用 `receipt_reporter.rs`，原副本
  删除，两端均在同一 lease gate 内复核退休状态、签原 recovery scope 并提交。
  测试验证签名后/提交前的退休、原结果 digest 不变及提交期间 gate 保持。
- 原平台插件新增有界、随机 opaque、单次消费的 native action control。
  Android/iOS 主线程通过应用 C/JNI 入口直接观察原 Stop、worker shutdown、
  live expiry 和 execution budget；foreground sequence 与绝对 deadline
  独立复核。超时/unwind 释放 handle，迟到或重复 callback 不执行 OS 操作。
  这不是新的权限库、设备 key 或另一份 ToolCall receipt。
- clipboard.read/write 组合原 native clipboard owner，读取仅接受空参数、
  至多 64 KiB plain text，不解引用 clipboard URI。原 App Exit 主动 drain
  并释放 retained AppHandle；Worker/Runtime Drop 覆盖异常路径。即使原
  retirement gate poison，仍先关闭准入和取消，再返回错误。
- 共用核心 41 项通过：`/tmp/mobile-agent-v15-live-reporter-core-tests.log`；
  Desktop production compile 通过：
  `/tmp/mobile-agent-v15-live-reporter-desktop-check.log`。原插件 7 项通过：
  `/tmp/mobile-agent-v15-native-cancel-plugin-standalone-tests.log`；
  当前 worker 5 项及 Mobile production compile 通过：
  `/tmp/mobile-agent-v15-native-cancel-poison-worker-tests.log`、
  `/tmp/mobile-agent-v15-native-cancel-poison-mobile-check.log`。
  它们均为 SOURCE_CHECK，未验证 Android/iOS linking、OS prompt 或实际效果。
- 初次 reporter fixture 将原 `scope_hash` 误写为 bytes，已按原 proto string
  修正；Mobile 首次组合发现 envelope 借用/移动冲突，已保留同一原值副本。
  失败日志保留于 `/tmp/mobile-agent-v15-live-reporter-tests.log` 与
  `/tmp/mobile-agent-v15-native-cancel-worker-tests.log`。依赖 package 不能由
  Mobile manifest 直接执行其 dev tests，改由该插件原 manifest 运行，未
  改构建 owner 或测试内容。
- 当前机器登记仍为 Profile `one`，purpose 明确保留 `one-slave` 用户试用。
  `PT_DEV_TARGET_PROFILE=one-slave make env-check/config` 可解析 tracked-clean
  18280 target，但这不等于该 Profile 的 native resource binding：
  `resource-inspect --profile one-slave` 返回 WORKSPACE_BINDING_MISSING；
  当前 `one` 的 native device 列表为空。没有部署、安装或 reset。
  后续先由原 Local Dev owner 复核可用测试目标，不能沿用旧摘要的“已分配”
  说法。源同步要求的 commit 仍未获得明确授权。
- camera/share、原消息/Social/文件/Applet 操作、真实 signed HTTP/Station
  readback 和 Android/iOS/Desktop V01～V15 Journey 继续实施。当前不是整体
  完成或可用交付声明。

V15 Mobile 原执行 fence 组合：

- `client-capability-core::command` 已承接原 Desktop capability command
  signer/response validator；Desktop 原副本删除。Mobile 原 Messaging
  enrolled device key 签名，原 native Session 与 verified Station route
  传输 register/renew/pull/revoke/receipt，使用同一原 Agent 协议。
- Mobile `runtime/agent_capability` 把原 OAuth revision、OS foreground
  generation、Session、Messaging Arc identity 与 reliability lifetime
  绑定。一个执行线程保留原 pull/Stop 观察；任何返回路径取消并 drain，
  原 scope close/reset 在 drain 后执行。原后台 callback 与 scope-exit
  独立于 renderer 封住准入。
- 已组合原 Android/iOS `copy_text` owner 的 clipboard.write，native
  main thread 再核对 foreground sequence 与 signed dispatch 内有界
  deadline。OS callback 未能确认且 effect 已 latch 时，由原 shared
  fence 记录 RECONCILED_UNKNOWN；redelivery 不重做 effect。实际手机
  clipboard read、camera/share 及其余 V15 原业务仍待继续接入和验证。
- `/tmp/mobile-agent-v15-native-indeterminate-core-tests.log` 39 项共用
  核心检查通过；`/tmp/mobile-agent-v15-native-lifecycle-regressions.log`
  156 项 Mobile Rust runtime 检查通过；原 Agent/runtime descriptor
  58 项 TS 回归通过，见
  `/tmp/mobile-agent-v15-worker-descriptor-regression.log`。Mobile
  TypeScript 编译通过，见 `/tmp/mobile-agent-v15-native-worker-types.log`。
  这些均是源码检查；当前 Linux 不宣传 Mobile OS readiness，实际
  Android/iOS、真实 Station/model/PostgreSQL 竞争证明尚未取得。

V15 Mobile 原加密存储组合：

- `runtime/reliability/capability_storage.rs` 已把原 shared ReceiptLedger 和
  ResourceRegistry 接到 Mobile 原可靠性密钥层。原 install KEK、app-data
  epoch、Station/PTID 包装密钥及 secure vault 未另建；新增 HKDF 用途将
  capability 密钥与 command/draft 密钥分开，再按 device、receipt/resource
  domain 和原 schema 派生。原 command-ledger SQLCipher 初始化共用，
  临时密钥字符串在释放时清零。
- 原 schema 2/1 与业务表保持。每次打开先核对 SQLCipher、完整 scope
  metadata 和 schema，拒绝明文、已有未绑定业务表、变更 metadata/schema
  以及 main/WAL/SHM 符号链接。文件位于原 canonical reliability scope；
  只有 capability 密文时丢失 scope key 也拒绝重建密钥。
- 原 scope-exit 保留结算写入，scope close/reset 关闭所有 retained
  factory；旧 ledger/resource 句柄不能重建已删文件，同 scope 新认证
  获得新 lifetime。后续设备 worker 必须先停止准入并 drain，再调用原
  close，才能保证 OS callback 与当前账号隔离。
- `/tmp/mobile-agent-v15-mobile-encrypted-lifecycle-tests.log` 的 40 项
  Rust 可靠性检查通过，其中 11 项覆盖新加密组合、旧回执与成果重开、
  设备/domain 隔离、篡改拒绝、并发打开及原退出/reset。原生 production
  组合编译通过，见 `/tmp/mobile-agent-v15-mobile-encrypted-native-check.log`。
  共用 SQLCipher 初始化的原 command-ledger 32 项回归也已运行通过，
  见 `/tmp/mobile-agent-v15-mobile-encrypted-command-ledger.log`。
  初次 artifact fixture 未满足原 64 位 SHA-256 校验，已修正 fixture
  后重跑；原校验未放宽，失败日志保留于
  `/tmp/mobile-agent-v15-mobile-encrypted-storage-rechecked.log`。
- 新 encrypted adapter 的单文件结构审查为 PASS，记录在
  `/tmp/mobile-agent-v15-mobile-encrypted-structure-current.json`；范围只
  覆盖该 adapter，不代替全部当前源码审查。此处仍为 SOURCE_CHECK。
  Mobile 设备签名、原 Station lease/reporter、OS 工具、Message/Social/
  Applet 操作和真实 Android/iOS/Desktop Journey 继续实施。

V15 原执行围栏与持久资源的完整抽取：

- 原 `FencedExecutor`、`ReceiptLedger`、`ResourceRegistry`、恢复签名和 media
  验证已迁入 `client-capability-core`；Desktop 原算法文件已删除，所有源码
  消费点直接导入共用 Owner。`desktop_executor_worker/storage.rs` 提供原
  SQLCipher/L2 连接，保留 schema、数据库 profile、actor/device 分区、
  密钥引用与 Browser 原始资源目录。
- 具体工具失败仍由原 `LocalCapabilityExecutor` 识别并交给 fence。共用层
  不导入 Tauri、Desktop 工具或启动代码。plaintext 构造与测试时钟仅在
  `test-support` 中，Desktop 仅由 dev-dependency 开启。
- `/tmp/mobile-agent-v15-shared-fence-final.log` 的 37 项共用检查通过，
  `/tmp/mobile-agent-v15-shared-desktop-verified.log` 的 36 项原 Desktop
  集成检查通过。两者保留原 73 项控制/执行器检查的范围，包括真实文件修改、
  插件、后台进程、Stop、回执丢失恢复和中断进程的完整输出。
  `/tmp/mobile-agent-v15-shared-mobile-final.log` 为 Mobile 原生组合编译通过。
- 全量 489 个当前变更路径已分类，结果为 `DECIDED/REPROVE_REQUIRED`，
  见 `/tmp/mobile-agent-v15-shared-whole-impact-final.json`。架构校验与
  `git diff --check` 通过。新增 package 的 target 已按 package-local
  `.gitignore` 排除；编译输出不属于产品变更。
- 初次检查发现 Browser 资源目录仍依赖原宿主、迁移后的 PNG fixture 路径
  不存在、Desktop 测试模块重名，已修正并重新验证；完整失败日志保留在
  `/tmp/mobile-agent-v15-shared-fence-tests.log`、
  `/tmp/mobile-agent-v15-shared-fence-rechecked.log` 和
  `/tmp/mobile-agent-v15-shared-desktop-rechecked.log`。
  Mobile 设备工具、原 Message/Social/Applet 写操作和真实模型/原生验收仍待完成。

V15 原客户端能力 Owner 的可移植接线，首项完整抽取：

- 新增 `packages/client-capability-core`，唯一生成 native Rust Agent package。
  Desktop/Mobile build 通过原 proto external mapping 消费同一类型；ActorRef
  使用原 Messaging Actor 投影。原客户端独立 Agent 生成列表已删除，
  没有改业务协议字段或另造模型。
- 原 `ExecutionControl / ToolOutputCapture` 从 shell 模块迁到共享 Owner，
  原 fence、worker、shell/file、Terminal、Browser、MCP 与插件消费处同步
  迁移，旧控制实现删除。仍只有单次 monotonic deadline、原取消信号、
  原不可变 APPLIED 回执核对和输出 capture；共用类型不授予手机 shell、
  Browser 或电脑控制能力。架构 MCA-D31、module registry 与具体 impact
  path rule 已同步，未改变一般 workflow。
- `/tmp/mobile-agent-v15-portable-control-tests.log` 的 4 项控制检查通过；
  `/tmp/mobile-agent-v15-portable-desktop-final.log` 的 10 项原进程检查通过；
  `/tmp/mobile-agent-v15-portable-fence-verified.log` 的 69 项原执行器、
  回执、资源、插件与广告回归通过。广告测试初次未使用原临时存储 helper，
  读取环境 MCP 库并出现 I/O/密钥错误；现复用原 sandbox 与全局测试环境锁，
  不改生产广告或数据库错误语义。失败完整日志保留于
  `/tmp/mobile-agent-v15-portable-fence-final.log` 和
  `/tmp/mobile-agent-v15-portable-advertisement-isolated.log`。
- `/tmp/mobile-agent-v15-portable-mobile-check.log` 为 Mobile 原生组合编译通过。
  原 proto coverage 检查跟随唯一生成 Owner，完整核对 14 个输入、descriptor、
  两端 dependency/mapping 和重复生成拒绝，self-test 与实际检查均通过；
  原 architecture registry 和 29 项 impact policy 检查通过。完整 diff
  `/tmp/mobile-agent-v15-portable-whole-impact.json` 分类为
  `DECIDED / REPROVE_REQUIRED`，没有未分类路径。共享包四个 authored source
  的 structure review 为 PASS，只覆盖这次抽取，不代表整体 source 审查。
- 原 fence、ReceiptLedger、ResourceRegistry 的完整算法目前仍在 Desktop，
  下一项按 MCA-D31 迁入共享 Owner并保留原加密连接 adapter、schema 和
  actor/device 分区；未创建第二份回执/资源库。手机 Agent 设备工具和
  消息/Social/Applet 操作仍未接齐；本段只为 SOURCE_CHECK，不表示 V15
  或 V01～V15 整体交付。one-slave 原真实 model、Android/iOS/Desktop
  Journey 与 PostgreSQL 竞争继续执行。

V15 第二项平台操作：原个人资料。

- 小派沿原目录和原 Agent capability binding 取得
  `personal_profile_get/update`。只面向当前 local person，按原
  `profile_revision` 修改名称、简介、地区和 IANA 时区；空简介/地区/时区
  可清除，null、空名称、过长字段、未知或依赖宿主的 Local 时区拒绝。
  名称/地区上限 100 字，简介 4096 字，时区 50 字，输入 8 KiB，
  与原资源存储边界一致。模型不能选择 actor、提供幂等 key、改身份/密钥、
  头像文件或隐私策略。
- Actor 原 CAS writer 在原库同事务保存七天不可变资源回执，
  APPLIED/UNCHANGED/CONFLICT 都返回第一次确切 profile；改参、过期、
  损坏、remote/bot 及另一 actor 拒绝。回执写失败回滚资料变化。原 HTTP
  写入仍沿同一 CAS，不增加工具命令身份；原变化 hook 与 federation
  通知仍为提交后 best-effort，replay 不重复发布。
- Agent 与 Actor 库独立。两项平台工具共用原 prepared claim handoff，
  原 ToolDispatch 保留权限、执行和 continuation；资料原库先提交而
  Agent receipt 写失败时，同一确切批准调用可读取原资料回执恢复。
  原 profile 回读持有共享 Actor 锁跨 metadata 读取，数据库失败不再
  伪装成默认资料。内部 numeric Actor ID 不跨工具接口。
- Mobile 从已准入同 attempt 的 call/result 得到 `profile` 或
  `notification` 刷新提示，仍通过原 Social/profile projection 回读，
  不把 ToolResult 写进资料、不改草稿。原账号/暂停围栏及 128 key 上界保留。
  `/tmp/mobile-agent-v15-profile-authority-final.log` 为原 profile CAS、
  资源回执、跨库恢复和原 Station 审批/撤权专项 race 检查；
  `/tmp/mobile-agent-v15-profile-mobile-tests.log` 的 47 项检查、
  typecheck/build 通过。原 Station registry/handler 组合编译通过。
- 原 Desktop 提醒分页新增两项测试现已真正运行并通过：
  `/tmp/mobile-agent-v15-desktop-pagination-final.log`。首次被 IDE 旧动态库
  阻断的完整日志保留于 `/tmp/mobile-agent-v15-desktop-pagination-tests.log`；
  使用系统 native libraries 后执行，未改应用逻辑或用编译冒充测试。
- 架构 registry 与完整 diff impact 已重新核对；规则补充只声明真实 Actor
  profile dependency，不改变一般 workflow 规则。此项继续为 SOURCE_CHECK；
  真实 model、原 Station、Android/iOS/Desktop 资料 Journey 未证明。
  消息、Social 发布、Applet 和手机设备工具继续按原 Owner 接线。

V15 首项平台操作：原个人通知设置。

- 小派沿唯一 builtin 目录取得 `notification_preferences_get/update`。读取
  原四类设置及 aggregate revision；修改完整选中类别，经原 ToolCall 预览、
  manual approval、确切 prepared claim、当前 Agent ownership 和 deadline
  后才执行。模型不能选择 actor、传入幂等 key、注册 push 凭证或申请 OS 权限。
- Notification 保留原设置库和 CAS；原 update 增加可选幂等 key，原服务在
  同一资源事务保存七天不可变回执。旧请求仍走原 CAS；有 key 的请求先读回执，
  APPLIED/UNCHANGED/CONFLICT 均不重写。Agent 与设置库独立，不宣称跨库原子性。
  Agent 回执中断后，原 external-idempotency dispatch 可读取同一资源回执。
- 手机只从已准入、同 attempt 的 call/result 提取更新提示，请原
  Social/Notification projection 读取当前设置；不把回执或模型正文写入设置，
  不改草稿。提示按原 scope 限量去重，账号变更与暂停阻断旧 scope。
- `SOURCE_CHECK`：原 Notification CAS/command 与 Agent tool 权限、原设置
  读回、跨库 effect-before-receipt 恢复测试通过；原 Station dispatch
  与 recovery 相关回归通过。48 项 Mobile 原 runtime/投影检查、Mobile
  typecheck/build、Linux Mobile native compile、runtime/presentation boundary
  通过。Linux Desktop 原生组合首次编译发现 V13 提醒请求遗漏分页字段；
  修正原 consumer 后当前源码组合编译通过。Desktop 提醒列表沿原服务
  逐页取完，最多 100 页/10,000 项，重复、缺 ID、异常游标或超限拒绝
  部分成功；最近执行历史保留原 limit。新增两项 native 分页回归已在上段
  记录真实执行；编译结果不冒充测试执行或产品 Journey。
- 完整当前 diff 的 impact 分类为 `DECIDED / REPROVE_REQUIRED`。此前 V14
  的 `final-impact` 只有四个显式路径，不能代表完整改动；本次补齐实际
  源码依赖规则后分类全量 diff。此分类不授予真实产品 proof。
- 本项尚无真实 model/Station、Android/iOS/跨端设置 Journey。V15 的
  消息/Social/文件/Applet 业务操作与手机 Agent 设备工具仍须按原 Owner
  逐项接线；UI picker 与 Agent 设备授权继续分开。V01～V15 整体真实
  Journey、PostgreSQL 竞争与完成审查继续执行，未进入整体交付。

运行预检已核对原 machine owner：该 worktree 默认 binding 仍是 `one`，
本次用户分配的验收 target 为 `one-slave:18280`。原入口的
`PT_DEV_TARGET_PROFILE=one-slave` 操作覆盖已通过 env-check/config，保留共享
default binding；目标 Profile/deploy 定义 tracked-clean、remote，持有当前
workspace 的 connect/deploy/reset capability。未取得运行租约，未部署、
启动客户端或改动原试用数据。远程 source sync 仍要求可寻址提交；本任务
尚未获准 commit，不擅自生成。其余源码工作继续，待可审查结果就绪后处理
这一实际运行前置条件。

V14 原工具查看的当前源码接线：

- 原 ordered reader 的 ToolCall 与同 attempt 结果只显示一个调用入口，
  保留原 Conversation/Turn/attempt/call/sequence。真实文件读取使用原
  content；写入与多文件 patch 使用原 diff、完整计数和逐文件应用状态，
  无全文不伪造 before/after。正文路径和任意工具 JSON 不成为文件凭证。
  失败、另一调用身份和 Browser 原拒绝保持准确，完成回答不结算未确认调用。
- Browser 显示原观察快照、session/tab/generation；截图沿 V08 原成果。
  Terminal 显示原 process 结果的有界 chunk、游标及真实退出码；工具调用
  成功不代表后台进程完成。呈现内容限制为 32,768 UTF-16 units，保留完整
  Unicode 边界；原 JSON 先在 1 MiB 解析边界内读取，原事件与 cache 不截改。
- 原 Browser/Terminal list 增加可选确切 session 读取，最多一条，并在同一
  查询重查 actor/原 Conversation/原 session；归档/压缩历史可读，
  删除/脱离/外部账号拒绝。Mobile native 只允许确切读取，没有开放原
  Desktop 全量 inventory。原 Desktop Browser 工具的单会话检查也使用
  这个确切读取；其它原调用仅补生成字段，不改变其行为。
- 原 sandbox PTY read 增加 Conversation 围栏，Mobile 每页 16 KiB、
  service 最多 64 KiB，拒绝超大 provisioner 输出、无说明的游标回退和
  空响应。下一片段替换当前片段；Desktop 实时 ring 保留原设备，
  Browser 元数据只是原端最后报告，不冒充实时 readiness。
- Native 固定操作、生成 gateway、session-owned `agentTools` 和原过程抽屉
  已接线。原记录 locator 与当前 reader 核对后才读取；关闭、返回、
  Topic/账号更换和 pause 围栏取消晚回包。没有增加 Mobile shell、
  Browser 接管或 PTY 写入/停止权限。完整双端工具授权、模型触发与
  Android/iOS 当前源码 Journey 仍为 UNPROVEN。
- `/tmp/mobile-agent-v14-ui/report.json` 为受控 light Web 的 UX_REVIEW：
  三种详情、返回、草稿保留、320/430px 边界、会话读取加载、失败重试与
  后续片段替换已实操，截图实际打开。当前总账按现行哲学进行 Agent
  准入，未代替用户或 Native 验收。
- `/tmp/mobile-agent-v14-reader-final-tests.log` 的 59 项原投影/runtime/gateway
  检查通过，包含原 patch 逐文件状态、Browser refusal、确切游标与读取围栏。
  `/tmp/mobile-agent-v14-layer-tests.log` 的 21 项原过程与回答回归通过。
  `/tmp/mobile-agent-v14-session-tests.log` 为原 service 专项检查通过及
  handler 编译，handler 选择未命中测试，不称作产品证据。
  `/tmp/mobile-agent-v14-build.log` 为 Mobile consumer build；
  `/tmp/mobile-agent-v14-native-final-tests.log` 为 Linux Native 真实编译及
  两项 allowlist/uint64-cursor 检查通过。首次 Native 检查暴露 browser
  proto 未进入原 build.rs 输入，补齐原生成 owner 后通过，失败完整日志仍在
  `/tmp/mobile-agent-v14-native-tests.log`。没有手写 generated struct。
  整体 source authority 和 primitive guard 分别在
  `/tmp/mobile-agent-v14-ui-authority.log`、
  `/tmp/mobile-agent-v14-primitive.log` 通过。Auth 的 Agent 生成依赖摘要
  复核沿原 boot/signin/registry 渲染与已打开截图，未改 Auth 呈现或
  把 Web 渲染提升为原生认证证明。Desktop Native 组合编译、Android/iOS、
  原模型及完整 V01～V15 的真实 Journey 继续，不据此结束落地。
- `/tmp/mobile-agent-v14-impact.json` 为当前列出的原路径分类，
  `DECIDED` / `REPROVE_REQUIRED`，影响 Desktop native、Mobile 和 Station。
  没有用此局部分类代替 V01～V15 的整体审查或跨端验收。

V13 原提醒管理的当前服务端源码检查：

- 原工具目录、真实 registry 和小派预置能力接入
  `scheduled_job_list/get/runs/create/update/pause/resume/cancel`。
  查询原 `ScheduledJob` 及原 `ScheduledJobRun`，与会话 Tasks、
  内部 silent-review/dogfood scheduler 分开。目录和历史默认 20、
  最多 100 项，整体输出限制为 256 KiB；要求原调用和目标 Agent 所有权。
- 五种写工具默认 manual。在原服务事务核对确切审批、账号、话题、
  Turn、参数、deadline 和原 execution claim/fence/payload；
  update/pause/resume/cancel 核对观察到的 job revision。原对象与
  `StationReceiptResult` 同事务提交；有效重试回第一次确切对象、下一次时间
  和专属会话，后续更新/取消不改旧回执。撤权/过期/损坏回执拒绝；
  最终 ToolCall 结算与 continuation 仍属原 ToolDispatch。
- 修正原服务的暂停创建和 GORM true default、稀疏更新恢复后缺少 due、
  自动更新时间导致的回执/实存不一致、间隔溢出，以及用户修改缺少锁/CAS
  的问题。原用户写入先锁 Agent 再锁 job，以当前 revision 提交，
  不使用可 upsert 复活删除对象的 Save。暂停改时保持暂停，过期一次性提醒
  恢复明确失败。原复杂 runtime override 保留。
- cancel 沿原删除合同移除 job 和 job-scoped run rows，保留专属会话与
  已准入 Turn，不暗中停止活动工作；history 返回实际 run/Turn 和状态。
  原 worker 的领取、重启恢复和结算已收敛到 `scheduled_job_worker.go`：
  due/revision/一次性退休与原 request bytes/hash、pending run 同事务；
  准入前核对当前 job revision，原 TurnAdmission 与 run/Turn 关联同事务。
  进程退出回滚准入并保留 pending；已准入的历史仅回原 admission，
  无快照的旧 pending 不以修改后的 prompt 补造输入。每次触发 queue-only，
  避免改写前一活动 Turn。一次性自动删除仅在确有 Turn 时同事务发生。
  结算查询先筛实际 terminal Turn 再限量，不为每个 run 创建轮询协程，
  旧执行结算不能覆盖较新执行的 last-result。
- `/tmp/mobile-agent-v13-worker-regression.log` 的 32 个顶层、97 个子项
  在 race 模式通过；覆盖领取写失败回滚 due、准入关联失败回滚 Turn、
  pending 重启、暂停/修改/取消围栏、退出/损坏快照、旧 admission 恢复、
  terminal 历史饥饿与旧结果覆盖。该日志的选择不含全部 Agent policy；
  PostgreSQL 并发领取/恢复及等待暂停检查另由原数据库 fixture 承载，
  未配置 fixture 时不能把 skip 解释为跨进程竞争已证明。
  最终 `/tmp/mobile-agent-v13-worker-final.log` 的 33 个顶层、97 个子项
  通过，两个 `TestPostgresScheduled*` 明确因
  `NCP_AGENT_POSTGRES_DSN` 未配置而 skip。
  `/tmp/mobile-agent-v13-worker-composition.log` 为真实 agent/handler 编译，
  未命中专项测试；`/tmp/mobile-agent-v13-worker-impact.json` 原路径分类
  `DECIDED`、`REPROVE_REQUIRED`，没有调整 generic policy。
- `/tmp/mobile-agent-v13-schedule-final-source.log` 的 30 个顶层检查、
  92 个子项在 race 模式通过，其中新增管理 9 个顶层检查及 1 个原 revision
  写入检查，另包含原 schedule/cron/interval/once 与小派 policy 回归。
  `/tmp/mobile-agent-v13-schedule-composition.log` 证明真实 registry/handler
  组合编译；选择没有命中专项 handler 测试，不能作为产品功能证明。
  首次新增检查的错误 Turn 字段与后续原时间戳不一致日志分别保留于
  `/tmp/mobile-agent-v13-schedule-tool-tests.log`、
  `/tmp/mobile-agent-v13-schedule-tool-tests-2.log`。
- 本段 ModuleImpact `/tmp/mobile-agent-v13-schedule-impact.json` 为
  `DECIDED`、`REPROVE_REQUIRED`，仅分类本段原 schedule/目录路径；
  未修订一般 workflow policy，也不替代整体变化中的未分类路径处理。
  `/tmp/mobile-agent-v13-schedule-structure/` 仅核对新增 management adapter，
  不表示原 due worker、全部 service 或 V01～V15 的结构审查完成。
- 原 HTTP 与工具列表/历史现共用 `scheduled_job_read.go` 的原查询，
  默认 20、最多 100 项，页尾返回 `next_page`；新增原 get handler。
  详情与历史重查 actor/Agent 所有权；历史同时限定原 job/Agent/Conversation，
  只读查询不获取写锁。生成原 proto 后，Native 的固定操作白名单、
  gateway、session-owned `agentReminders`、共享原提醒投影和目标上下文已接线。
  下一页替换当前页，关闭/账号切换/后发请求围栏拒绝晚回包。提醒详情重开、
  管理来源返回和前台恢复回读原对象；原执行入口先回读，再打开确切 Conversation/Turn。
  管理使用 typed reminder target 与原 revision，仍只准备可见小派草稿。
- `/tmp/mobile-agent-v13-reminder-reads.log` 的 19 个顶层 race 检查通过，
  包含原管理/原 schedule 和新增分页、暂停可读、撤权/取消/资源边界。
  `/tmp/mobile-agent-v13-reminder-mobile-tests.log` 的 74 项检查及
  `/tmp/mobile-agent-v13-reminder-tsc.log` typecheck 通过；
  `/tmp/mobile-agent-v13-reminder-build.log` 为已准入 Mobile build。
  本机缺失 Rust crate 后补齐依赖，`/tmp/mobile-agent-v13-reminder-rust-online.log`
  native transport 编译通过；原存量 deprecated/dead-code 警告仍保留。
- `/tmp/mobile-agent-v13-reminder-ui/report.json` 为实际 Web 原型
  加载、失败恢复、列表/历史分页、原执行定位、返回和管理草稿的 UX_REVIEW。
  实际打开 390/320px 提醒与草稿截图；当前 mobile-agent 总账以 Agent
  哲学评审准入，不冒充用户验收。Standalone host 固定 light，dark 和
  原生辅助技术仍未证明。整体 UI authority 检查在 `desktop-auth`
  确认摘要过期处失败，记录于 `/tmp/mobile-agent-v13-reminder-ui-authority.log`；
  后续复核其当前源闭包与 Agent 生成协议/read-adapter 依赖，实际操作
  boot/signin/registry 三个状态并打开截图，记录于
  `/tmp/mobile-agent-v13-auth-review/report.json`。只为当前依赖登记 Agent
  哲学评审，没有修改 Auth 呈现或扩展其原证据范围。
  `/tmp/mobile-agent-v13-ui-authority.log` 的整体 authority 检查通过；
  不表示真实 Auth 或 Agent 的原生 Journey 通过。
- 本段原路径 ModuleImpact `/tmp/mobile-agent-v13-reminder-impact.json`
  为 `DECIDED`、`REPROVE_REQUIRED`。复读 worker 发现 pending 恢复查询与 due
  查询均在实际可恢复/可领取条件之前限量；旧的不可用 Agent 或未准入 run
  可能占满窗口。后续在原 worker 修复该公平性缺口：due、pending、terminal
  三种扫描各自按 timestamp/ID 轮转，每次最多 32 条，失败后仍前进，
  到尾部后绕回；周期固定时间上界，持续新到工作不能推迟旧记录重试。
  边界删除不移位，扫描状态不参与授权或持久化请求。
  `/tmp/mobile-agent-v13-fairness-tests.log` 的 30 个顶层 race 检查通过，
  新增 4 个覆盖不可用 Owner、未完成请求、关联写失败、终态 Owner 不可用
  占满窗口，以及旧记录修复后重试和边界删除。原快照、审批、事务回滚
  与队列 Owner 未被替代；该选择没有运行 PostgreSQL fixture。
  旧 terminal-history 检查的合成时间跨 32 秒，显式测试时钟置于该历史之后；
  未以当前时间去结算未来合成记录。提醒扫描影响记录为
  `/tmp/mobile-agent-v13-fairness-impact.json`，`DECIDED` / `REPROVE_REQUIRED`。
- 以上为 SOURCE_CHECK / UX_REVIEW。继续 PostgreSQL
  实际竞争、due claim/重启后的真实模型执行和原生 Journey。
  V14、V15 及 Android/iOS/Desktop 整体 Journey 继续，不据此交付 V13。

V12 原 Memory 生命周期的当前源码检查：

- `memory_list/get/create/update/delete/review/freeze` 已进入原工具目录、
  Station 注册和小派预置能力集。写入默认人工确认；目录和读取限定当前
  actor 拥有的原 Agent，workspace 可见性不提供私人记忆访问权。
- 原 Memory 行没有持久化版本号。`memory_get` 返回实际原对象及其
  `observedStateHash`；更新、删除、审核和冻结按这个原状态进行核对，
  检索统计、反馈和 Review 归因变化也会使旧状态失效。未新增 Memory
  command 表、伪造 revision、独立权限或结果生命周期。
- 原 Add/Update/Delete/Review/Freeze 写入 Owner 接受受控调用上下文，
  在原事务重查 actor、目标 Agent、Topic、Turn、参数、deadline、
  claim/fence/payload 和记忆状态；原快照、资源变化与
  `ToolCall.StationReceiptResult` 同事务提交。最终结算和 continuation
  保持在原 ToolDispatch。有效重复投递仅回原 receipt，撤权、过期与
  损坏 receipt 拒绝，失败不通知 provider 或写出成功事件。
- HTTP 与工具回读共用 `MemoryItemModel`，原安全扫描、候选审核、
  confirmed-only 消费、冻结保护、字符预算及 provider/growth/event
  通知仍在原服务。生产写入先锁原 Agent 再锁 Memory，包括旧模糊
  Review 写入、反馈与手动回滚；手动回滚的部分恢复失败现在回滚整笔事务，
  保留当前记忆。Embedding 更新核对对应原 summary/content 后才发布。
- 原快照历史/回滚和复杂批量编辑保留 Desktop/admin 入口。新受控删除
  不继承 HTTP admin 的冻结覆盖，须先明确解冻。Provider、embedding、
  growth/event 仍为提交后的 best-effort 通知，不宣称进程崩溃后必达。
- 当前源码服务回归日志：
  `/tmp/mobile-agent-v12-memory-final-tests-2.log`（48 个顶层检查、140 个
  子检查，其中 Memory management 12 个顶层检查，另包含原模糊工具与
  回滚恢复检查）；真实 Agent 注册与
  Memory handler 组合编译：
  `/tmp/mobile-agent-v12-memory-composition-tests.log`（未命中 Memory/Review
  handler 测试，仅证明真实组合编译）。早期测试日志保留，
  包括原目录未显式标记 Memory 写入 manual 的失败与后续修正。
- 本段 ModuleImpact：
  `/tmp/mobile-agent-v12-memory-impact.json` 为 `DECIDED`、
  `REPROVE_REQUIRED`；仅分类本段列出的 Memory/目录路径，不代替此前
  整体范围中未分类路径的处理，也没有生成产品 Acceptance 结果。
  `/tmp/mobile-agent-v12-memory-structure/` 仅覆盖新 management adapter
  的结构检查，不是全部 Memory Owner 或 V01～V15 的结构审查。
- `no_growth_needed`：原 actor、工具执行 Owner 与资源域知识已覆盖
  此次边界；具体派生状态和事务合同只在 canonical Agent design §20
  维护，未另写重复知识规则。
- 以上为 SOURCE_CHECK；V12 的真实模型、原生/跨端 Journey 仍未完成。
  下一步 V13 提醒/计划任务、V14 查看和 V15 受控能力，然后继续整体证明。

V12 原 Skill 生命周期的当前源码检查：

- authored catalog 与真实 registry 接入 `skill_library_list/get`、
  `skill_create/update/delete`。个人库由原 `ResolveSkillLibrary` 从当前
  Actor 派生；Agent 私有库要求原 Agent 所有权。目录在原查询分页，
  默认 20/最多 100，内容与完整结果限制为 256 KiB。
- 新写工具默认 manual，原审批、执行 claim/fence、参数、话题、Turn、
  期限与执行端在写入前和原事务内核对；更新/删除要求调用方观察到的
  Skill 版本。扫描、不可变版本和资源克隆、manifest 发布/退休保持原
  Skill Owner；旧 `skill_manage`/Review 调用继续沿原 Skill 服务。
- 沿原 ToolDispatch 回执机制抽出事务内写入；Skill 变更和
  `StationReceiptResult` 同一事务提交。没有增加 SkillCommand、权限、
  队列或结果存储；最终 ToolCall 结算与 continuation 仍属原调度器。
  删除保存最后版本，重试在审批仍有效时返回原准确结果；失效或损坏
  回执拒绝。输出过大、回执失败或写后撤权回滚原 Skill/版本/manifest。
- 12 项 Skill 专项顶层检查、47 项子项，以及共 31 项原 Owner 回归
  顶层检查在 race 模式通过：
  `/tmp/mobile-agent-v12-skill-final-tests.log`。真实 Agent 组合和 Skill
  handler 编译通过：
  `/tmp/mobile-agent-v12-skill-composition-tests.log`；该 composition
  选择没有现存专项测试，不作为产品功能证明。catalog 与 diff-check
  通过。均为 `SOURCE_CHECK`。
- 初始编译检查纠正了资源模型并没有独立 version accessor 的假设，
  后续检查改为原 version row 与 content hash；原 scanner 的拒绝样本
  和 Peer policy 回归已按其真实合同核对。失败日志依次保留在
  `/tmp/mobile-agent-v12-skill-first-tests.log`、
  `/tmp/mobile-agent-v12-skill-second-tests.log`、
  `/tmp/mobile-agent-v12-skill-third-tests.log`。
- 下一步仍为 Memory、V13～V15、真实模型及 Android/iOS/Desktop
  Journeys，不能据此声称 V12 或安装版整体完成。

V12 原 MCP 生命周期的当前源码检查：

- authored catalog 与真实 registry 接入 MCP list/get/create/update/refresh/delete，
  全部沿既有 `McpServerService`、revision 与 `McpServerCommand`。四种写操作
  默认 manual；小派 Ensure 保留已有 disabled/tombstoned binding。
- exact prepared Station 审批在探测/回执读取前核对，在原写事务内再次核对。
  账号、话题、Turn、参数、期限、策略、状态、执行端和缺失记录分别拒绝；
  探测期间撤权不提交 head/revision/receipt。
- 原 Refresh 现在以原 refresh 请求 hash 保存不可变结果，后续改名、关闭
  或删除后的重试不再探测，也不重新发布旧 manifest。原 update/delete
  在最终写入比对 live head 与版本；server ID 不通过同名条件换成另一个
  资源。原更新时间戳沿同一值提交，实际 readback 与 receipt 一致。
- 原客户端 discovery 声明与执行端 secret 材料保持原 Owner；对话参数
  不能输入 secret 或自报客户端 tools。目录在原查询 Owner 分页，默认
  20/最多 100，工具输出为 256 KiB；写操作超出输出上限在原事务回滚。
- 14 项顶层 MCP 检查与 50 项子项在 race 模式通过，包含真实 loopback
  HTTP discovery、探测中撤权、探测中删除、原结果重试、回执失败回滚、
  secret/client discovery 保留、账号/页数边界及冲突名称。日志
  `/tmp/mobile-agent-v12-mcp-final-tests.log`。10 项 authored catalog/小派
  策略回归通过：`/tmp/mobile-agent-v12-mcp-catalog-tests.log`。真实 Agent
  registry 与 handler composition 编译通过：
  `/tmp/mobile-agent-v12-mcp-composition-tests.log`。catalog check 与
  diff-check 通过。以上均为 `SOURCE_CHECK`。
- 前两次检查揭示 HTTP discovery 为三次握手请求、旧测试以 `mcp_` 前缀
  混计配置管理工具，以及原时间戳读回不一致；失败日志保留在
  `/tmp/mobile-agent-v12-mcp-tests.log`、
  `/tmp/mobile-agent-v12-mcp-tests-rerun.log`、
  `/tmp/mobile-agent-v12-mcp-readback.log`。没有放宽原资源/权限断言。
- Skill/Memory 管理、V13～V15、真实模型发起及 Android/iOS/Desktop
  Journey 仍须继续；未把本段作为 V12 或整体产品完成。

V12 原知识管理与目录边界的当前源码检查：

- 同一 authored catalog 增加 knowledge list/read/create/update/delete，真实
  registry 绑定既有 `KnowledgeResourceService`。写入在原 descriptor 事务内
  核对 exact prepared Station 审批，再沿原 command receipt 与 revision CAS
  处理。未新增资源、权限、版本或 transport 存储。
- 对话写入沿原 48 KiB UTF-8 字节上限；读取使用原准确 revision、hash、
  tombstone 与账号边界。更新保留旧版本，删除拒读所有旧版本；原创建回执
  在后续更新/删除后仍保持准确。客户端资源仍须原客户端执行器读取。
- capability inventory/bindings 在原查询 Owner 分页，默认 20、最多 100，
  返回 nextPage；原非工具消费者不变。知识列表沿原 cursor。目录与知识
  文本输出限制为 256 KiB，超限明确失败，不截断资源身份。
- 21 项顶层知识/绑定服务检查（含 30 项新增知识审批拒绝子项），以及
  3 项目录分页、账号与输出上限检查在 race 模式通过。真实 Agent registry
  composition 编译与 3 项受影响 handler 检查通过；catalog generation
  check 和 diff-check 通过。均属 `SOURCE_CHECK`。日志：
  `/tmp/mobile-agent-v12-knowledge-tests.log`、
  `/tmp/mobile-agent-v12-inventory-tests.log`、
  `/tmp/mobile-agent-v12-knowledge-composition.log`。
- authored catalog 与小派原策略的 6 项源码回归检查通过：
  `/tmp/mobile-agent-v12-knowledge-catalog-tests-rerun.log`。原策略测试已将
  新增的三种知识写工具列为 manual；每种工具被禁用或移除后，Ensure
  都不会重新启用或重建其绑定。首次测试的旧断言未包含新工具，原失败
  日志保留在 `/tmp/mobile-agent-v12-knowledge-catalog-tests.log`。
- 仍须完成 MCP/Skill/Memory 管理、真实模型发起与 Mobile/Desktop 原生
  Journey；以上不构成 V12 整体完成或任何安装版已验证的结论。

V12 原能力绑定的当前源码检查：

- authored catalog 新增原 capability inventory/bindings 读取与 bind/unbind
  适配器。真实 registry 绑定既有 `CapabilityAuthorityService`，未新增能力、
  权限或资源存储。目录 availability 与实际 readiness 保持区别。
- 创建、版本升级、启停沿原 Agent version 和 binding revision；解绑沿原
  tombstone 与原 `CapabilityBindingCommand` 回执，ToolCall ID 为幂等键。
  exact prepared Station 审批在同一写事务核对；审批失效不进入回执恢复。
  原 CRUD 消费者继续使用同一公开服务入口。
- bind/unbind 默认 manual，Peer Ensure 继续保留每个管理工具已有的 disabled
  或 tombstoned policy；新定义不改旧工具版本与执行端。
- 原个人 Skill 发布 v2、通过工具升级同一 binding 后，旧 Turn 仍读确切 v1；
  解绑不删除个人库源；实际删除原源后旧 pin 拒读。回执失败回滚绑定、
  账号/话题/Turn/参数/期限/状态/执行端错误拒绝及原 CAS/读回分别受检查。
- 23 项顶层服务测试及 10 项审批拒绝子项在 race 模式通过；真实 registry
  composition 编译与受影响 handler 检查、catalog generation check 和
  diff-check 通过（SOURCE_CHECK）。日志
  `/tmp/mobile-agent-v12-binding-race.log`、
  `/tmp/mobile-agent-v12-composition-tests.log`、
  `/tmp/mobile-agent-v12-catalog-check.log`。
- 本段记录首个原绑定及目录服务适配器检查点；后续知识管理和读取规模
  边界见上段。Skill/MCP/Memory 管理及真实模型/Native/跨端 Journey 仍须继续。
  全变化集 impact classifier 对此前继承/已修改的多个路径返回
  `POLICY_REQUIRED`（`/tmp/mobile-agent-v12-impact.json`）；尚未选取或执行
  正式运行证据，也未把本段源码结果当作 V12 完成。

V11 原完整顺序与 Desktop 原查询读取的后续源码检查：

- 原型 TopicRail 的呈现、行、菜单、搜索、批量选择和样式迁入公共
  `AgentTopicRail`；原型与 Desktop 的 `AgentSidebar` 直接消费同一组件，
  旧 Desktop 列表呈现已删除。Desktop 工作板仍拥有原折叠锚点。
- 原 Mobile 数字/未设置/`append:` 位置比较从原 Owner 提取到
  `client-chat-core/agent-task-placement`，两个消费者复用。已排序分区不用
  日期桶重新分组；未排序分区按创建日期。回复活动不改位置，原归档槽位
  继续由完整分区命令 Owner 保留。搜索只过滤读取，不提交残缺顺序。
- 公共列表对原操作失败保留编辑、删除确认和选择，重试清除旧错误；
  late rename 不能清掉新编辑。原 Topic Store 的改名回滚只处理未被后来
  修改的标题；Session/原投影 reset 代际拒绝旧删除与旧回滚。
- Desktop 原 Agent cache 现在按 Station/PTID 读取和写入原存储键，不读取
  旧无范围键；未登录拒读、每次分页前后检查 identity、结果返回检查 Session
  epoch。关闭重开读取同一账号的原页，另一账号或 Station 看不到该页，
  旧账号晚分页不能发布到新账号。没有复制缓存或另建资源目录。
- 原 Desktop Search Open 的定向检查证明：原 owned archived Conversation
  可以定位到原 message/Turn；原 hash 改变、foreign work 和旧账号回包均
  在导航前拒绝。实际原生的测量焦点及真实服务重新授权仍 UNPROVEN。
- 默认 Desktop 检查的 3 项 Opener、6 项 cache、20 项 Topic、15 项原消息定位、
  8 项工作板结构检查分别通过；Mobile 原位置检查 3 项、共享 rail/thread
  检查 6 项通过。两个客户端及共享 core/component TypeScript、Mobile
  `check:web`、完整 UI authority、原语边界、Desktop locales 与 diff-check
  通过（SOURCE_CHECK）。修复后的 cache/Topic 检查日志：
  `/tmp/mobile-agent-v11-rail-recovery-tests.log`；其他日志
  `/tmp/mobile-agent-v11-rail-{desktop-tests,mobile-tests,shared-tests,desktop-types,types,mobile-web,core-types,authority,primitive,locales}.log`。
- 当前 Portal 实操 Pin/Unpin 的原位置、取消改名、无匹配搜索、批量选择和
  删除取消，亮/暗与窄窗截图已查看，记录
  `/tmp/mobile-agent-v11-rail-review/report.json`（UX_REVIEW）。
  canonical rail 准入摘要
  `e98d86ff846451f783faede9a02a367326e9baa0a5199841d88b8deda03026bb`，
  其余仅依赖变化的界面复用原目标并绑定当前检查，未升级证据类别。
- 本段仍是源码与原型检查点。V11 的真实 Station/跨端持久化、原生精确焦点，
  V12～V15 以及 Android/iOS/Desktop 当前源码 Journey 均须继续，未交付为
  完整产品验收。

V10 Agent 更新/删除的当前服务端与 Native 源码：

- `AgentMutationCommand` 封装原完整 UpdateAgentRequest、稀疏个人详情修改或原
  DeleteAgentRequest。普通操作与小派工具共用原 AgentService CAS/删除流程；
  稀疏字段在原事务内合并，不替换模型、身份、可见性、配置和能力 policy。
- 原 RevisionCommand 增加 `mutate_agent` 类别；完整请求 hash 与不可变回执
  随原修改或最终删除一起提交。相同 key 不重复修改，变更请求冲突，回执失败
  回滚可见写入；删除后查询不依赖原 Agent 存活。
- 原 Agent 目录/详情读取、编辑与删除预览/删除进入 authored tool catalog；
  修改默认 manual，原 prepared ToolCall 的账号/参数/期限同事务复核。
  删除外部清理前后均检查 scope 与审批，既有 reset fence 保留已完成清理，
  新审批恢复后不会重复清理。小派初始化保留各工具的 disabled/tombstoned policy。
- 真实 registry 绑定原 AgentService 及其 externalRuntime 依赖。创建/删除事件
  与旧 CRUD 共享服务层投影；回执查询和重放不再发布对象变更。
- 原 native Agent command ledger 已支持 mutation 的固定 dispatch、账号/对象/
  版本回执检查、同 key 变更拒绝及加密关闭重开恢复。22 项原账本检查通过，
  更新/删除的未知回包恢复 dispatch 均维持一次（SOURCE_CHECK）。
- 服务端 CAS、审批、清理恢复、隔离、回执回滚与原 CRUD 定向 race 检查通过；
  原 Mobile command/runtime/gateway 定向检查和 check:web 通过（SOURCE_CHECK）。
  日志 `/tmp/mobile-agent-v10-mutation-{owner-final,native,ts,web}.log`。
- 当前只完成服务端、Native 与 runtime 回执消费者；移动端可见管理 dispatch、
  删除预览接线和会话管理仍待继续。本段不表示 V10 或原生 Journey 完成，
  实际 Station/model、Android/iOS 安装版与跨端证据仍 UNPROVEN。

V10 普通 Agent 创建的当前源码闭环：

- 独立新增表单和原 `agent_create` 工具共用 `AgentService.createAgentTx`。
  新 `AgentCreationCommand` 封装原 CreateAgentRequest；原 RevisionCommand
  保存确定请求 hash 和完整创建回执，与对象同事务提交。相同 key 返回同一对象，
  变更请求冲突，回执写入失败回滚对象；没有新增 Station 命令表。
- 原 ToolCall 的确切审批、账号、prepared 状态、参数和期限在创建事务内重新
  检查；默认能力为 manual。小派通过原目录/binding helper 获得产品默认，
  已停用和已移除的个人 policy 不会被 Ensure 重新开启。
- 手机创建进入原加密 native ledger，未知回包或重开先查询原创建回执再读取
  当前 Agent。已删除对象不被恢复重新创建，确认后返回原 Agents 列表，
  不自动新增 Conversation；旧完成不清除用户之后修改的表单。
- 核对到真实 Station builtin_key 为 `peer`；已修正 Mobile 目录准入、systemOwned
  投影与此前错误的测试样例 `personal-assistant`。原 HTTP ensure 路径保持不变。
- 现有独立新增抽屉的空字段禁用、输入、取消、再次创建与返回目录已实际操作，
  两张截图已查看，记录 `/tmp/mobile-agent-v10-create-ui/report.json`，
  canonical 准入 `/tmp/mobile-agent-v10-create-admission.log`（UX_REVIEW）。
- 43 项 Mobile 定向检查、完整 check:web 和 production build、21 项原 native
  command ledger 检查及服务端创建/初始化/原目录的 race 检查通过（SOURCE_CHECK）。
  其中原加密账本关闭/重开后仍读到同一创建对象且未再次 dispatch。
  日志 `/tmp/mobile-agent-v10-create-{ts-final,web-final,build-final}.log`、
  `/tmp/mobile-agent-v10-create-native-tests-final.log`、
  `/tmp/mobile-agent-v10-create-owner-final.log`。
- V10 更新、删除和对话管理尚在实施；本段不表示 V10 或 V01～V15 完成。
  实际 Station/model 与 Android/iOS 安装版、跨端竞争仍 UNPROVEN。

V08 当前成果源码接线：

- 原 LogicalArtifact/ArtifactVersion 与 TurnArtifact 读接口进入固定 native
  transport；版本操作使用确切 version ID，未上传电脑原文件保持不可用。
  Native 预览和下载/分享分别重新授权读取、核对话题/原版本/长度/SHA-256，
  原 OSS 文件使用 `If-Match`，没有 renderer URL 或本地电脑路径。
- 原 runtime 保留一个活动预览，以 reader epoch 和账号 generation 拒绝晚回包。
  原加密 cache 保存最多十二个已读话题的原 metadata catalog，不保存正文；
  来源话题已删除时仍能按保留的确切版本引用读取，但来源回跳另行检查。
  跨所有话题的完整成果目录仍须 V11 接原全局查询，当前已读 catalog 不能
  当作完整库。高基数 catalog 保留明确边界，不冒充完整结果。
- 共享成果抽屉保留原文件名、v1/v2 切换和紧凑操作行，接入系统操作意图与
  回原回答。已逐项实操并查看
  `/tmp/mobile-agent-artifact-ui/{version-1,version-2,local-only}.png`；
  canonical 准入摘要
  `ad2d01e9bf99bdedb29f5dfa72971d9f2c923acf769ba7a729978860880e06aa`
  （UX_REVIEW）。Web specimen 不证明系统分享。
- 原 NativeFileActions 扩展文件分享，iOS completion 与 Android 选定目标/
  返回回执保留取消语义和 request ID fence；旧分享回调不能处理新操作。
  Android 只有原 save-copy 的晚结果可清理新建导出，不删除分享结果 URI。
  分享回执不代表第三方应用已投递。
- Chat 与成果共用原 native-filesystem 的唯一 handoff 分配、32 副本上限、
  私有模式和 24 小时过期清理。确定的外部分享保留原副本以供异步读取；
  取消/失败/另存后由原受限目录删除释放。原文件 I/O 放在 native worker。
- 41 项受影响 Mobile TS 检查、41 项原型回归、1 项 native 字节完整性与
  9 项原文件系统/hand-off/图片并发检查通过（SOURCE_CHECK）。
  完整 check:web、production build 与 diff-check 通过。日志：
  `/tmp/mobile-agent-v08-ts-final.log`、`/tmp/mobile-agent-v08-native-final.log`、
  `/tmp/mobile-agent-v08-handoff-final.log`、`/tmp/mobile-agent-v08-web-final.log`、
  `/tmp/mobile-agent-v08-build-final.log`。
- 当前 Linux 未有 Android SDK/Kotlin 或 Swift compiler，尚未构建或运行
  本轮 Kotlin/Swift 分享实现；两 OS 保存/分享、原资源撤权、文件原字节
  和真实 Station/model/cross-end Journey 仍为 UNPROVEN。

V07 当前材料源码接线：

- 原 native picker 新增 Agent surface 和文件名，复用原私有路径、hash、deadline、
  scope 与失败清理；PNG/JPEG/PDF/文本最多五项、每次合计 10 MB。
- 生成的原加密草稿保留选取 handle 与上传进度，普通草稿与队列编辑分开；
  dispatch 前保存 uploading。重开后的 uploading/unknown 只回读原 OSS 目录
  和字节，不重复上传。已选 staged 未 dispatch 的内容可恢复一次上传。
- 原 OSS personal/private 资源读回检查账号、MIME、size、SHA-256、
  `If-Match` 与实际 bytes，使用原 `AgentAttachmentRef`；未改 OSS store、
  调度器或命令账本。原目录回读上限为十页，每页 200；未确认仍保留材料。
- 当前共享材料行的待确认、就绪、选取和移除实操截图已查看
  （`/tmp/mobile-agent-material-ui/`，UX_REVIEW），canonical Agent 准入通过；
  当前源码摘要 `eeeafe20d1483d144bbf72c0a75f6c94e5645034978864ffae31a3ed02db7b3e`。
- 44 项 Mobile material/runtime/draft/projection/view 定向检查分别通过，
  其中新增原 SubmitTurn 检查确认未知材料阻断准入、恢复只查原上传、
  确切附件进入原 FIFO 请求。19 项原型回归通过。
- 原 native picker 的 3 项 bounds/hash/私有句柄、1 项原账号/字节读回及
  10 项原加密 DraftStore 检查通过，包含材料内容 close/reopen 和无明文落行；
  原 Agent AttachmentAdmission 回归通过，补齐 JPEG 无图片模型的原省略说明。
  完整 check:web、production build 与 diff-check 通过（SOURCE_CHECK）。
- 日志：`/tmp/mobile-agent-v07-submit-check.log`、
  `/tmp/mobile-agent-v07-ts-final.log`、`/tmp/mobile-agent-v07-native-final.log`、
  `/tmp/mobile-agent-v07-native-readback-final.log`、
  `/tmp/mobile-agent-v07-station.log`、`/tmp/mobile-agent-v07-web-final.log`、
  `/tmp/mobile-agent-v07-build-final.log`。
  这些结果尚未证明真实 OSS/Provider 或 Android/iOS Journey。

2026-12-07 的首个服务端内部检查点：

- 原 AgentService 增加认证账号的 `personal-assistant/ensure`，固定 namespace
  与 PTID 产生稳定身份，主键和事务锁仲裁并发创建；不接管普通 `assistant/Peer`。
- 原 Agent wire、domain、persistence、handler 暴露 `builtin_key/core_revision`。
  核心更新、共享和删除被原服务拒绝；个人 instructions/config 保持可修改。
  核心升级保留个人状态，原能力绑定 rebase 并发布 authority invalidation。
- `make model-gen MODEL_DOMAIN=agent` 生成 Go、Desktop TS 和 Mobile TS。
- 账号隔离、12 个并发 Ensure、旧 Agent 保留、核心保护、个人修改、升级和
  重试检查及原 Agent CAS/名称回归通过（SOURCE_CHECK）。
- handler/persistence 的受影响检查和 Mobile Agent protobuf round-trip 通过
  （SOURCE_CHECK）。没有部署或原生运行结果。

后续源码接线检查点：

- Desktop 原 native `agents_list` 先调用生成的 Ensure 合同，目录分页未包含
  小派时从原 Get 读取；Web store 删除空目录普通 `assistant` 补建分支，
  保留原选择意图与等值投影，旧账号回包由 session epoch 拒绝。
- Mobile 原 transport 增加固定 Agent operation。native 先解码生成合同，
  typed handler 使用 protobuf；原 raw handler 使用其既有 JSON 字段。
  Gateway 输出生成对象，处理原消息 role/status、无过期时间的附件与
  runtime Timestamp，拒绝已损失精度的数值回包。
- Social、Agent events、当前 Agent Turn 是三个独立且有上限的 native 槽位。
  握手预留代际，旧握手、旧取消和旧 session 不能替换新槽位；事件携带
  purpose/streamId。原 Social consumer 只处理自己用途的帧。
- 原 EventStreamService 在订阅前检查可见 Agent 与 Task 所属关系，
  live 和 replay 保持认证账号隔离；共享 Agent 不授权读取别人的工作。
  原 Task/Turn Owner 为未携带 actor 的内部事件解析身份。
- Mobile gateway/transport/Social 的 13 项检查、完整 TS typecheck 与 Web
  build 通过（SOURCE_CHECK）。Desktop store 的 19 项隔离源码检查通过；
  默认 Desktop Vite 测试入口因既有 `UI_SURFACE_PHILOSOPHY_STALE` 未运行。
  隔离测试没有执行、构建或放行该 Desktop UI。
- Station 事件 handler 与共享 Agent/Task 隔离检查在 race 模式通过
  （SOURCE_CHECK）。
- Mobile native Rust `cargo check` 与原 runtime 的槽位替换、晚取消隔离
  检查通过（SOURCE_CHECK）；依赖从可用 Cargo 镜像补齐，构建仍为本地
  Linux 源码检查，不代表 Android/iOS 安装版验证。

目录与文字链路的生产源码接入检查点：

- 原 Turn handler 提取共用执行准入，新增 typed `turn/submit-execute`。
  同一 preflight、TurnAdmission、Task lease 先返回原回执，再运行原执行器；
  原同步与 stream 消费者保持原合同。没有另建调度器。
- Mobile `agentRuntime` 进入原 registry，依赖 session、command 与 native
  event bridge。目录先 Ensure 小派，再读取原 Agent/Conversation、可用模型和
 账号默认；原 FIFO 使用 `QUEUE_ONLY`，当前 Turn 与目录分别占用原 native 槽位。
- 原 shared `AgentChatCache` 消费者已接入消息/分支/分页。当前 adapter 为
 进程内缓存；没有把个人工作写入 Web localStorage。加密持久化仍须下一步接原
 native reliability owner。
- 生产 `AgentPresentation` 直接返回共享 `MobileAgentSurface`，完整源链
 已登记 `mobile-agent`。通过 canonical `run-prototype` 在当前 worktree 实操
 目录、自然发送、连续队列与编辑，再按用户此前明确确认记录准入。
 这只允许接线，不代表用户验收当前原生产品。
- Shell 增加 Agent 第四入口；会话/资料/话题/文件使用原型的专注模式。
 原导航宿主上限改为四个已访问主入口，系统返回先处理 Agent 当前层级。
- 同账号凭据刷新保留选择与已读历史；另一账号/Station 和晚回调由 generation
 拒绝。恢复先回读当前话题/队列才开放发送；服务失败保留原历史。
- Mobile 49 项针对性检查、完整 TS typecheck、生产 Web build 与 native
 `cargo check` 通过（SOURCE_CHECK）。覆盖账号晚回包、同账号刷新、模型/Provider
 捕获、QUEUE_ONLY、回读失败关闭发送及同序号终态 snapshot。
 原 Turn handler 的受影响回归通过（SOURCE_CHECK）。
- 本轮原型截图位于 `/tmp/mobile-agent-prototype-directory.png`、
 `/tmp/mobile-agent-prototype-queue-full.png`。没有把 Web 原型操作记为原生证明。

队列控制的后续源码检查点：

- 原 TurnAdmission 的完整请求快照读回、edit 及原 RevisionCommand 扩展已接通。
  edit 允许更新文字、模型、材料和执行设置，拒绝改变原账号范围、话题、
  Agent、提交键、thread、device/process identity；原 Turn 模型与请求同事务更新。
- 暂停/恢复、完整稳定 ID 排序、停止本轮/本话题全部、插队均沿原队列 Owner。
  停止/插队先持久化 Conversation 屏障，再调用原 Turn cancellation，匹配原
  终态后结算；原 worker 在重启后继续确认，插队只消费所选 entry。
  失败确认的批次轮转不改变用户活动时间，独立话题不会被一个失败阻塞。
- 普通请求的模型/材料/授权失效保留原 pending Turn 和快照、记录原错误分类并
  暂停；process-source 请求仍沿原抑制/取消语义。失效请求可编辑或移除，
  恢复后由用户恢复原队列，不自动换模型/设备。
- Mobile typed gateway、native 固定操作和 shared consumer 已接入上述命令。
  编辑与普通草稿分开，保存/取消恢复原暂停策略；模型选择写原 Topic CAS，
  队列 promotion 后会跟随原下一 Turn。原 `ResolveAdmission` 已有 typed 入口，
  客户端未知结果恢复仍须接原 durable command ledger。
- 7 个新增队列/完整快照/原取消/恢复与公平性检查及既有受影响服务回归通过；
  Mobile 15 项 runtime/gateway/projection 检查、TS typecheck、生产 build 和
  完整 check:web 通过（SOURCE_CHECK）。
  日志 `/tmp/mobile-agent-queue-owner-final.log`、
  `/tmp/mobile-agent-queue-follow-tests.log`、
  `/tmp/mobile-agent-queue-production-build.log`。
  PostgreSQL 测试的 5 个子场景因未配置原 DSN 跳过，不构成并发数据库证明。
  当前队列 native Rust 编译检查已通过，日志
  `/tmp/mobile-agent-queue-native-check-final.log`；没有安装版、真实模型或跨端 Journey。

原加密草稿接线的源码检查点：

- `mobile/reliability.proto` 的原 v2 draft 增加 Agent surface。正文草稿、
  独立排队编辑、已发送待确认的完整请求分别保存；原 queue entry/revision、
  设备/thread/process identity 保留。仍由原 Rust DraftStore 按 Station/PTID/
  Conversation 加密保存，没有 Web 持久化或第二个命令账本。
- 原 `commandRuntime` 的 restore/discard handoff 支持 Agent，恢复摘要正确分类。
  Agent session runtime 消费原 restoration port；shared view 直接投影 generated
  draft，删除正文/排队编辑的平行本地状态写入。
- 发送前先保存待确认请求；已接受回执只清理完全相同的正文草稿。
  继续输入不被旧回执清空。结果未知时恢复先查原 `ResolveAdmission`，
  不复制发送；查询失败仍关闭发送并保留原请求。
- 加密 owner 失败保留当前内容，flush 未成功不发送；旧账号 load/save 和
  queued write 用 scope/epoch 拒绝。模型、材料 refs 与排队编辑随原 record 恢复。
- 49 项 TS draft/runtime/projection/recovery 检查、TS typecheck、生产 Web build、
  完整 `check:web`、native 编译和 7 项原 DraftStore 测试通过（SOURCE_CHECK）。
  新 native 测试实际关闭/重开原加密 store，验证三份内容、64-bit cursor、明文
  不落行和不可改原提交身份。日志为
  `/tmp/mobile-agent-draft-final-tests.log`、
  `/tmp/mobile-agent-draft-native-tests.log`、
  `/tmp/mobile-agent-draft-production-build.log`。
- 这仍不是完整 V09：原 command ledger 尚需 Agent payload/resolver 与按域
  checkpoint consumer；取消/编辑/控制丢回包必须先查原 RevisionCommand。
  cursor 字段已有合同，stream/read position 的保存与恢复仍需实际消费者接通。
  原生杀进程、两 OS 与跨端 Journey 仍未执行。

原持久化命令 Owner 接线的源码检查点：

- `AgentCommand` 只封装原 submit/edit/cancel/control；原请求幂等键不变。
  原 `command/lookup` 检查账号/Conversation 后比较原请求 hash，返回 wrapper
  hash、完整命令和原 typed receipt；没有新的 Station 账本或调度器。
- 取消队列加入原 RevisionCommand 事务；回执写入失败回滚 Turn/queue。
  accepted replay 先于 lifecycle/CAS，归档、后续版本变化不替换原回执。
  原取消尾流测试的 fixture 补入既有 RevisionCommand schema 后回归通过。
- 原 native ledger 增加 Agent oneof、固定原 route resolver 和独立 checkpoint
  消费。未知结果及重试前先查询；native 重开后只确认原请求，未再 dispatch。
  原 attempt/backoff/capacity 保留，24 小时只限制 transport retry，未决内容不删。
- 原 Mobile runtime 的发送、暂停/恢复、排序、完整 edit、remove、run-now 与
  stop 消费原 durable command；确定拒绝保留正文/材料。清稿和原对象读回成功
  才 acknowledge；失败保留 checkpoint，账号/generation fence 拒绝晚完成。
  原恢复面板按 Agent family 路由，Social 不消费 Agent checkpoint。
- 原 queue edit 记录 committed command 与尚待恢复的原暂停策略；恢复不重做
  已提交编辑。目录事件回读同时确认 pending control 的原 APPLIED 回执。
- 55 项 Mobile TS 定向检查、完整 `check:web`、生产 build、27 项原 ledger、
  5 项 FriendRequest、2 项 Relationship、7 项加密 draft 检查通过
  （SOURCE_CHECK）。4 项新增 native command 检查覆盖加密重开、相同 bytes
  重试、pending barrier 和 Social/scope 隔离；没有把测试 transport 当真实
  Station/model。Station 原 admission/queue 及 handler/persistence 受影响
  检查通过（SOURCE_CHECK）。
- 日志：`/tmp/mobile-agent-command-ts-verified.log`、
  `/tmp/mobile-agent-command-native-verified.log`、
  `/tmp/mobile-agent-command-ledger-regression.log`、
  `/tmp/mobile-agent-command-production-verified.log`、
  `/tmp/mobile-agent-command-station-verified.log`、
  `/tmp/mobile-agent-command-handler-final.log`。
  设计、data-model、MCA-D30 和 checkpoint operational knowledge 已同步。

阅读恢复与原加密 cache 接线的源码检查点：

- shared client-storage 的 Agent history/reader/selection 使用原 native
  DraftStore 的 encrypted replica；不再使用 process-only Map。原 scope、
  authenticated metadata、密钥、retain/discard/reset 和 lifecycle lock 继续
  唯一拥有这些值。缓存不计为草稿恢复记录，跨 actor/Station/generation 拒绝。
- Turn/attempt 文本与 cursor 同一 cache record 保存。原 TaskRun 从
  Conversation.task_id 接入独立 event cursor；Agent 目录通知没有可靠序号，
  只触发权威刷新。刷新期间的新事件追加一次 trailing pass，不被静默丢弃。
- 文本按 16 ms 合并发布，semantic/terminal/stop/suspend 先 flush；
  snapshot 更新保留工具事实。reading message 与展开 IDs 接回原 encrypted
  draft，shared Surface 保存/恢复，未触发 Station read-receipt mutation。
- 35 项 Mobile TS 定向检查、完整 `check:web` 与生产 build 通过
  （SOURCE_CHECK）。9 项原加密 DraftStore 和 5 项原 native scope 生命周期
  检查通过；包括缓存 close/reopen、记录 AAD、异账号拒绝和原退出清理。
  日志位于 `/tmp/mobile-agent-recovery-verified.log`、
  `/tmp/mobile-agent-recovery-web-verified.log`、
  `/tmp/mobile-agent-recovery-production-verified.log`、
  `/tmp/mobile-agent-recovery-native-tests.log` 与
  `/tmp/mobile-agent-recovery-native-lifetime.log`。
- 原 `make run-prototype` 当前 worktree 3200 页面经 Chromium 实际操作和截图
  核对，返回保留草稿/过程展开（UX_REVIEW）；
  `/tmp/mobile-agent-reader-ui/report.json` 和同目录截图已查看。
  shared source `f7f7c96ceea92dba2b949abffd43e74bdb39ebebae4a8449250fc6d5106631fe`
  由 Agent 基于当前哲学准入；未声称用户验收或 native 重开已证明。
- 当前读流还须复用原 `orderedTurnReading` 的完整 attempt/first/last/count
  校验；现有局部 merge 不能作为最终 shared reading Owner，也不能以 snapshot
  文本代替事件完整性。此缺口仍在 V09 源码收尾范围。

共享原阅读器与历史回放的源码检查点：

- Desktop 原 `orderedTurnReading` 已提取到 `client-chat-core`，所有 Desktop
  consumer 与测试改用共享导出，原实现删除。原 reading Owner、scope lifetime、
  replay 并发与 16 ms 发布仍由各端 runtime 唯一负责。
- Mobile generated TurnStreamEvent 保留原 event type/raw payload/attempt，
  snapshot 保留 source-attempt lineage；原 hidden revision/progress 不再丢弃。
  同序号矛盾、隐藏事件缺失、未授权批次和精度损失关闭原恢复流程。只有
  已校验的事件为空且未绑定 attempt 的旧记录允许有解释的 legacy 回答。
- 事件/cursor 按 Conversation/Turn 原身份保存；loaded message page 的历史
  在单个 native Turn 槽位依次 replay，然后按原 cursor 接回当前 live tail。
  一个历史 Turn 不覆盖另一个；正文/工具顺序来自原 reducer，snapshot 文本
  不再覆盖事件。runtime 保留 reducer 的增量投影，不在每个字符重建完整历史。
- shared 目录接入原 workspace Agent visibility；他人的 Tasks、对话内容和
  配置写入仍拒绝。Topic 可回到账号默认模型；继承请求保留空 override，
  由原执行准入捕获当前默认，而非永久写死打开页面时的默认。
- 23 项 Mobile、22 项原 Desktop headless reading、6 项 shared 过程/可见性、
  86 项原 Journey 选择检查通过；完整 `check:web` 与生产 build 通过
  （SOURCE_CHECK）。当前 Chromium 返回/草稿/展开的截图已查看（UX_REVIEW），
  原 canonical surface ledger 已按当前源码进行 Agent 哲学准入。
- 日志为 `/tmp/mobile-agent-strict-runtime-tests.log`、
  `/tmp/mobile-agent-shared-desktop-source-tests.log`、
  `/tmp/mobile-agent-strict-shared-ui-tests.log`、
  `/tmp/mobile-agent-shared-reader-selection-tests.log`、
  `/tmp/mobile-agent-strict-web.log`、`/tmp/mobile-agent-strict-production.log`。
  native `cargo check` 已通过，日志为
  `/tmp/mobile-agent-shared-reader-native-check.log`（SOURCE_CHECK）。
  未执行原生/model/cross-end Journey。
- 导航保存打开前的位置；返回切回原 Runtime selection，较晚的导航完成和
  旧账号错误不能替换当前页面。3 项原 view/runtime 边界检查及 TS 检查通过，
  日志 `/tmp/mobile-agent-navigation-owner-tests.log`。冷启动页面恢复仍待接通。

冷启动页面与继承模型的后续源码检查点：

- 本地 `AgentViewCheckpoint/AgentViewLocation` 由原 mobile reliability 协议生成，
  使用原 encrypted replica；保存当前页面、最多四个返回位置、主 tab 与筛选。
  恢复先核对当前权威账号/Agent/Conversation，删除无权和已删除的位置，再回读
  原话题。不会重开审批浮层、聚焦输入或产生业务命令。
- 页面返回与主 tab 切换写同一位置记录；同账号凭据刷新保留当前呈现，
  旧账号写入用原 scope/generation 拒绝。此前仅保存 Runtime selection、重开仍
  显示首页的缺口已补齐源码消费者。
- 队列编辑保存/立即执行允许继承账号默认模型，保留原请求的空 override；
  原 Runtime 在发送前拒绝不完整或不可用的 Provider/model 组合。
- 20 项定向源码检查、完整 `check:web`、生产 Web build 和 native `cargo check`
  通过（SOURCE_CHECK）。日志为 `/tmp/mobile-agent-view-recovery-tests.log`、
  `/tmp/mobile-agent-view-web.log`、`/tmp/mobile-agent-view-build.log`、
  `/tmp/mobile-agent-view-native-check.log`。没有以该结果替代原生冷启动 Journey。
- 历史发现新的剩余缺口：原 shared cache 当前 refresh 会收齐全部消息，
  Mobile 只回放最后 50 轮；原 `before_seq` 仍截取最早而非紧邻边界的消息。
  必须沿原服务/共享 cache owner 完成分页与按需阅读，不能留下可见空历史。

有界历史阅读的后续源码检查点：

- 原 `ConversationService.ListMessages` 修正 `before_seq` 为紧邻边界的前页，
  保持原 actor/branch/tombstone 过滤及升序响应；forward cursor 语义保留。
- 原共享 cache 增加有界窗口消费者，Mobile 每页读取 100 条原消息；页边界
  位于工具轮内部时只额外保留原 user request，最多 101 条。刷新保留旧页，
  旧页/最新切换替换原缓存记录，不收齐整段历史。Desktop 原 full-history
  consumer 和序列化仍使用同一个 Owner。
- Mobile 原 Runtime 按加载页重放，删除最后 50 轮截断。旧页回放用单个
  native Turn 槽位，完成后按当前 Turn 的原 attempt/sequence 接回 live。
  退页不将正在运行的尾流替换为历史 Turn；不再保留其他话题的消息/阅读数组。
- 冷读取位置按原 message ID 定位，扫描期间只保留当前页；返回最新及页替换
  保持原 Composer 和未发送草稿。共享原型的长内容 specimen 已实际操作
  旧页/返回最新并查看截图。当前 surface source
  `46ecb7ecdb831ac10d7c3afb4cea4baa32fa908eabec85ff7c56c204678da642`
  已由 Agent 依当前哲学准入，证据为 `/tmp/mobile-agent-paging-ui/report.json`
  和同目录截图（UX_REVIEW）；光主题原型未替代 native 证明。
- 28 项 Mobile 定向回归通过，包含 75 轮完整原事件回放、冷旧页位置恢复、
  活动尾流的单槽位/精确 cursor、240 条工具消息跨页、刷新/失败/重开边界。
  原 Station 分页/分支回归、共享 cache 的 Desktop forward/branch/concurrent
  回归、完整 `check:web` 与生产 build 通过（SOURCE_CHECK）。
  日志为 `/tmp/mobile-agent-paging-tests.log`、`/tmp/mobile-agent-paging-station.log`、
  `/tmp/mobile-agent-paging-shared.log`、`/tmp/mobile-agent-paging-web.log`、
  `/tmp/mobile-agent-paging-build.log`。本切片未修改 Rust；没有重跑 native 构建，
  也没有执行 model、安装版、跨端或真实冷启动 Journey。

当前未闭环：V09 的真实导航冷启动/跨话题返回及分页产品证明、队列编辑中新增材料、材料/成果、
管理/搜索偏好及 V04～V15 的真实 Journey 仍须继续；V02/V03 只有源码接入结果，
尚缺真实 model 和原生 Journey。
原 Agent impact policy 已覆盖新增 Mobile/shared 协议、消费者和所读平台依赖；
依赖原 `cross-client-runtime` 与 `ui-system` Module。全量当前变更分类无 unknown
path、无 ownership split，要求重新证明 Station/Desktop/Mobile 的受影响范围。
没有部署、安装版或跨端证据。
这些源码检查均不构成 Mobile 已可用的声明。

V10 管理入口与普通 Agent mutation 的 Mobile 消费者接线：

- 原助手资料的管理抽屉已实际操作并由 Agent 按当前哲学准入；保留四行输入、
  内容高度、空输入禁用、取消和 quiet 返回。共享 source digest 保持
  `ad2d01e9bf99bdedb29f5dfa72971d9f2c923acf769ba7a729978860880e06aa`。
  当前反馈轮记录在原 surface 总账，证据 `/tmp/mobile-agent-v10-management-ui/report.json`
  与同目录截图属于 `UX_REVIEW`。
- 继续只准备原小派新话题草稿，不自动发送。普通目标先读取原 ID/owner/version，
  在用户可见草稿中保留目标；发送和预览仍由原模型与 ToolCall 完成，原审批
  才能触发已接入的 Agent mutation。无目标时可使用当前干净的小派草稿，
  有文字、材料、队列编辑或未知提交时保留原稿并另开话题。
- 准备话题不提前切换运行层 selection；当前导航意图确认后才选择。晚回读、
  账号替换和返回均受原 generation/导航 fence 约束。来源位置及来源 Back
  栈加入原 typed 加密 view checkpoint，并按现行资源权限重新校验。
- 原更新/删除命令消费者校验确切对象、变更字段、版本和 receipt；删除仍读
  原预览 scope hash、阻塞项及保留项。Native 仅增加固定原预览查询。原目录
  读取提取到 `agentDirectory` 辅助模块，原实现已移除；session Runtime 仍是
  唯一投影 owner。删除后释放选中 reader，剔除不可访问内容及恢复 consumer，
  防止旧加密加载重新暴露已删话题。
- 57 项定向 mutation、管理草稿、导航和恢复检查、22 项 Native ledger 检查、
  Mobile `check:web` 与生产 Web build 已通过，日志
  `/tmp/mobile-agent-v10-management-ts-final.log`、
  `/tmp/mobile-agent-v10-management-web-final.log`、
  `/tmp/mobile-agent-v10-management-native-final.log`、
  `/tmp/mobile-agent-v10-management-build.log`。它们属于 `SOURCE_CHECK`；
  此轮未部署 Station、未安装手机，也未执行真实 model 或跨端 Journey。

V10 的原 Conversation 命令与 Native 底座源码检查点：

- `AgentCommand.conversation` 包装原创建、稀疏更新、归档、恢复和批量删除
  请求；原 `ConversationService` 抽出事务函数供普通 API 与可靠入口共用，
  没有另一套删除实现。永久归档也沿原批量删除与外部清理 owner。
- 原 `RevisionCommand` 保存 Actor/key/hash 与不可变回执。普通变更与回执同
  事务提交。删除准备固定原请求 hash，清理失败不生成已删除回执；异内容
  或异 scope 不能复用该键，原请求只接续原 reset fence。
- 原 ChatTaskService 的 Task ID 查询提取为事务内共享读取，回执保留确切
  Task/Conversation 身份。Revision handler 与 ExternalRuntime reset 原先
  两份 Conversation 转换器已移除，统一为 `ConversationToProto`。
- 原 lookup 仅按 Actor 读取并校验原命令 hash，旧回执不以现时对象替换。
  Native 原 ledger 增加此 request/receipt，验证 ID、Actor、版本、状态、
  全部 batch 成员及外部 reset 的版本增加；重开后恢复不再次派发。
- 定向原 Conversation/ChatTask/ExternalRuntime reset 回归、6 组新增
  Conversation command 检查及 24 项 Native ledger 回归（含 2 组新增）通过，日志
  `/tmp/mobile-agent-v10-conversation-regression.log`、
  `/tmp/mobile-agent-v10-conversation-command.log`、
  `/tmp/mobile-agent-v10-conversation-native-final.log`。包括并发创建仅一个原对象、
  回执存储失败回滚、旧版本/异账号/活动成员的整批拒绝、外部第二项清理失败
  后只重试未完成清理、Native 丢回包重开和异 Actor/重复/不完整回执拒绝。
  这些是 `SOURCE_CHECK`，未取得 runtime 产品证明。

V10 Conversation 管理的 Mobile 消费者源码接线：

- 实际操作共享原型的已完成话题改名、归档、恢复、删除取消和确认、返回
  Tasks，检查抽屉与归档截图。活动话题归档明确禁用，未绕过。原 surface
  保持同一 sourceDigest，当前 revision 34 为 Agent 哲学准入，记录
  `/tmp/mobile-agent-v10-conversation-ui/report.json` 与同目录截图。
- 新建、改名、模型、归档恢复、删除使用原 `agentConversations` 命令消费者；
  原 Mobile raw 创建/更新方法、操作枚举和 Native 转发分支全部移除。
  回执先验证原 Actor/字段/版本/所有 batch 成员，再读取当前对象和目录。
  丢回包后先恢复同一命令，不重新创建或以旧回执覆盖现时对象。
- 删除当前对象后清理原加密草稿与 cache，释放 reader 和无效 Back 位置；
  已授权成果引用保留。归档恢复保留原草稿、附件、模型与阅读状态。
  改名表单和归档/删除导航都有当前 intent fence，晚回调不关闭新表单。
- 模型选择及 authored composition revision 存入原 typed 加密草稿；丢回包、
  重开和 native admission 前的崩溃沿同一个 command/key 恢复。只有未被后来
  编辑的草稿更新原模型，cursor/阅读写入不被当成新输入；后来修改又改回
  相同文字仍保留新 revision。Native 验证原模型请求、作用域和 revision。
- 79 项定向消费者检查、31 项 Agent 合同检查、172 项原 command Runtime
  回归、11 项 Native 加密草稿检查通过；此前本轮的 32 项原 Native ledger
  回归也通过。完整 `check:web`、生产 Web build、surface admission、primitive
  layer 与 `git diff --check` 通过。Registry 检查暴露的缺少恢复注册接口
  mock 已补齐为原模块的 partial mock，并重跑通过。
- 当前验证日志：`/tmp/mobile-agent-v10-conversation-consumer-final.log`、
  `/tmp/mobile-agent-v10-conversation-web.log`、
  `/tmp/mobile-agent-v10-conversation-build.log`、
  `/tmp/mobile-agent-v10-conversation-contract.log`、
  `/tmp/mobile-agent-v10-conversation-command-runtime.log`、
  `/tmp/mobile-agent-v10-conversation-native-drafts.log`、
  `/tmp/mobile-agent-v10-model-recovery-tests.log`、
  `/tmp/mobile-agent-v10-conversation-native-consumer.log`。这些均为源码或
  原型证据，尚非产品运行证明。

V11 目录与 Tasks 偏好的源码检查点：

- 目录按每个可访问 Agent 读取所有页，包含归档，当前明确上限为每 Agent
  100 页 × 50 条；重复/空缺页与取消不发布部分目录。Station 对相同更新时间
  用原 ID 排序，避免不稳定同值排序。137 条后续页与账号隔离检查通过。
- Pin/Unpin 与完整分区 reorder 接入原 Conversation command / native ledger，
  原 `meta.pinned` 和 `meta.sort_order` 是唯一真相。筛选、重复、缺项、过期、
  另一分区或另一账号拒绝，整批事务不部分保存。归档保留原槽，恢复不换 ID。
  偏好写入不改变工作时间、模型、queue、草稿或历史。
- 默认位置按创建时间和 ID 稳定；移入分区追加到末尾，完整 reorder 正规化
  分区位置。客户端移除仅在内存的旧排序真相，恢复直接读原对象元数据。
- 多 map 字段的有效回执暴露了 Native 把重新编码顺序当认证条件的问题；
  已改为原命令、摘要和 typed 回执校验，原加密存储与 scope fence 保留。
  24 项原 ledger 回归通过，包括丢回包、重开和仅一次 dispatch。
- V11 原型实操和截图已检查，共享源保持不变，revision 35 的 Agent admission
  及 selected before-implement 通过。全局 surface 检查有其他既有 surface 的
  `UI_SURFACE_PHILOSOPHY_STALE`；不把它冒充本轮通过，也不改无关准入。
- 当前日志：`/tmp/mobile-agent-v11-directory.log`、
  `/tmp/mobile-agent-v11-placement-go-final.log`、
  `/tmp/mobile-agent-v11-placement-ts-final.log`、
  `/tmp/mobile-agent-v11-placement-native-final.log`、
  `/tmp/mobile-agent-v11-web-final.log`、`/tmp/mobile-agent-v11-build.log`、
  `/tmp/mobile-agent-v11-selected-surface.log`、
  `/tmp/mobile-agent-v11-ui/report.json`。这是源码/原型检查，真实产品与双 OS
  当前版本验证仍待完成。

下一步继续 V11 原全局搜索的精确可见消息定位、Desktop 消费与偏好跨端失效，以及
V12～V15。小派管理的真实模型预览、竞争审批和两个手机 target 仍须原
产品证明。不得据此宣称 Mobile 已可用。

V11 原服务全局查询与 Mobile 消费者源码检查点：

- 新 `agent_search.proto` 及原 Conversation 查询/Resolve typed route 已接入。
  143 条跨 Agent 的原 user/assistant 消息、归档 title、Agent 名称全部分页；
  JWT actor、私有 Agent、deleted、tombstone、未选 sibling 和 tool/system
  隔离。literal `%/_/!`、128 字符与 100 结果 bounds、跨查询/账号 cursor、
  changed message/Turn 和 deleted 打开拒绝通过原服务测试。
- Resolve 返回原 Agent/Conversation/消息 seq/revision，不新建 ID、索引或
  renderer 扫描。Native Agent allowlist 使用生成请求；完整 native
  `cargo check` 通过。Mobile query/runtime 的意图与账号 fence、重试与下一页
  通过；每页保持有界，不把失败当作无命中。
- 原 cache 精确 seq 加载、错误 locator 不写旧页、重开原 cursor 和 long
  Turn 原请求保留已验证。搜索锚保留在原加密 draft。
- 共享原型新增加载/分页/重试样本；实操回到原工作及返回，截图已查看。
  当前 Agent admission sourceDigest
  `ac20d1446bd4dde133b302528014f8990f39eaf732f9ae999903b39c6174bbfe`。
  `69` 项 Mobile 定向回归、原服务检索/命令/分页、Mobile `check:web`、Web
  build、共享/cache/prototype 类型、primitive 与 selected surface/diff 检查通过。
  原 late-diagnostic 测试显式等待原初始合并读完成，再阻断新刷新，保留真实
  账号切换的晚回调断言；不依赖 UI publication 早于 promise cleanup 的时序。
- 日志：`/tmp/mobile-agent-v11-search-go-final.log`、
  `/tmp/mobile-agent-v11-search-consumers-final.log`、
  `/tmp/mobile-agent-v11-search-native.log`、
  `/tmp/mobile-agent-v11-search-web-final.log`、
  `/tmp/mobile-agent-v11-search-build.log`、
  `/tmp/mobile-agent-v11-search-ui/report.json`。这些仍是 SOURCE_CHECK 和
  UX_REVIEW，未部署 Station、运行真实模型或安装两端版本。
- 下一步必须补 Desktop 原检索 contributor/消费者和偏好失效；Mobile
  当前搜索定位仍由原 Turn 容器滚动，需继续补原 user/assistant message
  可见节点与旧无 Turn/中间 assistant 的精确定位，不能据已有 seq
  窗口把这部分也写成已完成。随后继续 V12～V15 与当前源码产品证明。

同一 Turn 的审批/澄清命令底座源码检查点：

- 原 `AgentCommand/LookupAgentCommand` 从 `agent.proto` 提取到单一
  `agent_command.proto`，原消息名与队列字段号保持不变。所有原 Go、Desktop/
  Mobile TS、Mobile Rust 和 reliability consumer 已切换，原定义已删除；
  避免 Turn → Decision → TurnStream → Turn 的协议循环。
- 信封新增原 `SubmitToolApprovalDecisionRequest/Response`；携带确切
  Conversation/Turn/ToolCall/approval 和完整 revision/hash/idempotency/answer。
  原 `/agent/tool/decision` 执行实际决定；查询复用原
  `ToolDecisionCommand` acknowledgement，没有新增业务表或执行入口。
- 原 Agent lookup 先验证 actor/Conversation/Turn/ToolCall/approval，再查询
  原 hash/receipt。缺失查询不决定、已提交查询不触发 duplicate delivery
  计数；不同答复、Turn 或账号不继承旧回执。
- 原 native ledger 支持该 typed 信封及完整 receipt 校验。模拟回包丢失并重启
  后恢复同一原回答，dispatch count 为 1；checkpoint 再准入不新增命令，
  改变回答拒绝；原 answer 不出现在明文数据库。
- 1 项原生命令恢复测试、原 Station decision/Agent command 查询测试、
  24 项原 Mobile command/runtime 回归与 TS 检查通过（SOURCE_CHECK）。
  native `cargo check` 通过。日志 `/tmp/mobile-agent-decision-native-test.log`、
  `/tmp/mobile-agent-decision-station.log`、`/tmp/mobile-agent-decision-consumers.log`、
  `/tmp/mobile-agent-decision-types.log`、`/tmp/mobile-agent-decision-native.log`。
- 原 policy 定向回归及 18 forensic replay 通过，完整分类见
  `/tmp/mobile-agent-current-impact.json`；这只解除检查选择的分类缺口，
  不是 runtime readiness 或 product proof。

V06 的 Mobile 消费者源码检查点：

- Mobile 从原 actor-scoped Turn diagnostics 读取 ToolCall/approval/revision，
  与原活动 attempt 的 SSE 合并。已处理、过期及 Turn 终态阻断旧等待操作；
  补齐原审批决定事件及 `expiresAt` 解码。诊断读回串行并合并同轮请求，
  历史不新增永久订阅，原 `agent_turn` 仍只有一个 reader。
- `AgentDecisionDraft` 使用原加密 DraftStore，按 Turn/ToolCall/approval/revision
  保留回答。原 `AgentCommand` 完整请求作为不可变 pending draft；未知结果
  先恢复原 ledger/checkpoint，回执只清除匹配回答，不清除下一轮 Composer
  或另一问题的草稿。原决定 hash 包含确切回答和原 revision。
- 原共享审批浮层与内联追问消费实际问题、选项及参数。固定调研摘要/读者
  内容移到原型 adapter，生产不使用这些样例。关闭浮层不拒绝；过期只读取
  最新状态，不创建新审批或新 Turn。Browser 追问明确要求原控制权归还，
  手机文字回答不能替代；完整 Browser 接线留在 V14。
- 生产动作携带当前账号、页面与 ToolCall 身份，实际提交进入原
  `/agent/tool/decision`。拒绝回执保留回答；只有 accepted 回执关闭原审批
  浮层。错误复用原 Mobile locale owner，区分版本变化、过期、执行端/
  connector 不可用和决定接受但结果未确认。
- 账号切换测试发现原 partial reset 没有清空 optional 字段；已在原 Runtime
  reset 中显式清空工具读回、阅读页及 view checkpoint，同账号重连也释放
  旧诊断队列。晚回调不能恢复上一账号内容。
- 46 项 Mobile 源码检查、36 项原型回归、4 项 native 加密草稿/replica 检查、
  5 项原 native Agent ledger 恢复检查通过。Mobile `check:web`、生产 Web build、
  shared/prototype TS 检查及 `git diff --check` 通过。日志为
  `/tmp/mobile-agent-v06-tests.log`、`/tmp/mobile-agent-v06-web.log`、
  `/tmp/mobile-agent-v06-build.log`、`/tmp/mobile-agent-v06-native-drafts.log`、
  `/tmp/mobile-agent-v06-native-commands.log`、`/tmp/mobile-agent-v06-prototype-tests.log`。
  这些属于 `SOURCE_CHECK`，模拟丢回执的 dispatch count 为 1。
- 已在当前 Portal 实际操作审批参数、关闭、填写回答、同轮接续和过期刷新，
  并查看截图。共享光主题呈现的 `UX_REVIEW` 在
  `/tmp/mobile-agent-decision-ui/report.json`；canonical Agent admission 当前
  source digest 为 `cc6d0bd036cb6ff7e8afa1f9b3f47fd3caac8a7da4c0c309e67e0b031869327a`，
  selected `mobile-agent` before-implement 校验通过。全局 surface 校验另有
  其他 surface 的 philosophy stale，未修改它们，也未把它们当成本轮通过项。

V06 尚缺真实模型 continuation、手机/电脑同时决定和 Android/iOS 安装版的
当前源码 Journey；源码检查和原型操作不替代这些证明。继续 V07 材料上传、
V08 确切版本成果，随后 V10/V11 与 V12～V15，并沿原 runtime Owner 取得产品
与平台证据后再进入交付。当前没有部署、安装、提交或协作推送。

V11 原消息可见定位的源码检查点：

- 原 `PersistTurnTextEvent` 的同一事务保存消息 ID；Live、持久化 replay、
  typed TextPayload 与公共阅读 reducer 保留该 ID。调用者提供的不同 ID
  被原身份覆盖；事务失败不遗留独立文本事件。
- Mobile 搜索分别定位请求、回答及过程文本。过程命中先展开同一原记录；
  `read_message_id` 保存确切消息，不退回整轮 user 消息。无 Turn 旧消息
  按原 ID 展示且不开放 Turn 变更；assistant-only 页仍消费原 Turn replay。
  缺少定位信息的旧多消息事件明确显示缺口，不按正文猜消息身份。
- 当前共享原型完成加载、失败重试、下一页、返回保留查询，以及请求、
  过程和旧消息的 7 组实操。截图已查看，证据在
  `/tmp/mobile-agent-v11-search-ui/report.json`；这属于 `UX_REVIEW`。
- 60 项 Mobile 定向回归、10 项公共 reducer 回归、原文本事务/回放/搜索检查
  通过。Mobile `check:web`、生产 Web build、shared composite TS 和 Native
  `cargo check` 通过，日志为 `/tmp/mobile-agent-v11-locator-mobile-final.log`、
  `/tmp/mobile-agent-v11-locator-shared-reading.log`、
  `/tmp/mobile-agent-v11-locator-go-final.log`、
  `/tmp/mobile-agent-v11-locator-web-final.log`、
  `/tmp/mobile-agent-v11-locator-build.log`、
  `/tmp/mobile-agent-v11-locator-composite.log`、
  `/tmp/mobile-agent-v11-locator-native.log`。
  Desktop 共享 reducer 单测使用已有纯测试配置，未运行 Desktop 产品构建；
  产品入口的 inherited philosophy stale 仍须在桌面接线时独立处理。
- V11 仍欠 Desktop 原 contributor/原对象 opener、桌面 placement 消费与
  跨 Agent/跨端刷新，以及真实 Android/iOS 当前源码 Journey。V12～V15
  和整体产品证明继续执行；当前检查点不是交付或完成声明。

V11 Desktop 原搜索来源的源码检查点：

- `station.agent` / `agent.station.read` 接入原 Desktop Search composition。
  原 Conversation Owner 提供 query、最多 100 项的同事务 batch hydrate 和
  source-bound resolve；kind / Conversation 筛选绑定原 cursor。定义、归档标题
  和原消息复用已有访问、branch、revision 检查，未新建索引或权限库。
- 原 generic message resource 保留确切 ID，revision 同时绑定内容 hash 与原 seq；
  改写 namespace、anchor、seq、content 或切换 Actor 均被原 Owner 拒绝。
  no-store / 零 lease / 原授权观察摘要通过 generated Search metadata 消费。
- 原 coordinator 明确接收至多四来源，真实结构为两个 LocalSnapshot 和两个
  RemoteOwner。第五来源在读取前拒绝。原每源 100 项、五秒总预算、字节容量和
  在途读取上限不变；三来源旧 publication 检查保留，四来源按相同每源公式检查。
- 未被使用的 Desktop 50-topic transcript scanner 与 selector 已删除。
  原 text-only Desktop queue edit 明确不提供完整 request snapshot，继续由原
  队列 Owner 保留模型和材料。shared cache 的末项索引适配 Desktop 既有 ES lib。
- 原服务检索/批量复核/订阅回归、30 项 portable coordinator 回归、Desktop
  Native `cargo check`、Desktop/Mobile TS 和 shared cache build/semantics 检查通过。
  日志：`/tmp/mobile-agent-v11-contributor-owner-final.log`、
  `/tmp/mobile-agent-v11-contributor-coordinator-pass.log`、
  `/tmp/mobile-agent-v11-contributor-desktop-final.log`、
  `/tmp/mobile-agent-v11-contributor-desktop-types-final.log`、
  `/tmp/mobile-agent-v11-contributor-mobile-types.log`、
  `/tmp/mobile-agent-v11-contributor-shared-cache-final.log`。均为 `SOURCE_CHECK`。
- V11 仍欠 allowlisted Desktop 原对象 opener/实际可见定位、placement 消费和
  跨 Agent/跨端失效，以及当前源码的 Android/iOS 和 Desktop 产品 Journey。
  下一步继续这些接线，再执行 V12～V15 与整体真实产品证明。

V11 跨 Agent / 跨端目录刷新源码检查点：

- 原 EventStreamService 增加有界 Actor directory selector；原订阅仍承载 Task
  replay，目录不携带或改写其游标。原 ConversationService 在 CRUD 或可靠命令
  数据及 receipt 提交后发布原 Actor / Agent / Conversation 失效；失败及重放不
  产生第二次变更通知。原 Agent 创建、删除沿同一服务发布，重复 handler 发布已移除。
- Desktop 原 `agent-capability` 的四 Agent 连接替换为单一目录连接；原
  `agent-topic` 消费其他 Agent / Topic 通知而不改变当前选择，活动工作读取仍留在
  当前对话。原 capability read 的并发变更要求 trailing read。
- Mobile 保留原 Task / Turn 连接及游标，增加一个原生独立目录 purpose；同一
  Session 仅一连接，选择变化更新原刷新回调，旧账号回调被 fence。Task cursor
  持久化移入同一目录事件适配器；主 runtime 仍为 1197 行。
- 原服务竞态及命令检查通过：
  `/tmp/mobile-agent-v11-directory-go-last.log`；手机 35 项 reader/runtime
  回归通过：`/tmp/mobile-agent-v11-directory-mobile-cursor-final.log`；
  Desktop / Mobile 类型检查与两端原生 Linux 编译通过，对应
  `/tmp/mobile-agent-v11-directory-{desktop-types-last,mobile-types-final,desktop-native-last,mobile-native}.log`。
  原生目的隔离回归通过：
  `/tmp/mobile-agent-v11-directory-mobile-native-test.log`，旧 Turn 的取消不关闭
  目录连接。完整源码 whitespace 检查通过。
- 以上都是 `SOURCE_CHECK`。Desktop Vitest 首次未执行测试：默认构建入口在
  `/tmp/mobile-agent-v11-directory-desktop-tests.log` 返回
  `UI_SURFACE_PHILOSOPHY_STALE`。既有总账有 21 个相关旧摘要，其中 9 个
  presentation 摘要也变化；仍须读当前依赖并核对实际原型后沿原总账准入，
  不关闭检查或伪造用户确认。实际设备的跨端刷新仍未证明。
- 该阻断已在本轮解除：重新查看当前 Portal 的过程折叠/展开、模型及资源菜单、
  会话搜索、Browser、Thread、全局搜索，以及 Auth 启动/登录/配置加载场景。
  当前依赖证据在 `/tmp/mobile-agent-v11-desktop-review/`；未变化的十二个
  呈现摘要复用各自原证据，九个变化的依赖重新复核。通过原 `ui-review` /
  `ui-admit` 登记 Agent 判断与现行规则摘要，没有记录为用户或原生验收。
  原总账检查通过：
  `/tmp/mobile-agent-v11-desktop-authority.log`；默认 Desktop Vitest 的目录、
  Topic runtime 和原 Topic store 共 67 项回归通过：
  `/tmp/mobile-agent-v11-desktop-directory-tests.log`（`SOURCE_CHECK`）。
- V11 仍欠 Desktop 原对象 opener、确切可见消息定位、placement 消费及完整
  实际产品 Journey；随后继续 V12～V15。该检查点不表示 V11 或整体交付完成。

V11 Desktop 原对象定位与 Pin 命令源码检查点：

- `agent.station.open` 已绑定到原 Agent/Conversation/消息 opener。归档对话沿原
  Conversation read；消息以原 namespace、ID、hash 和 seq 读取窗口，不扫描前面
  整段历史。窗口提交前再次由原 Search resolver 复核同一 issued resource，失权、
  编辑或 Session 替换保留原缓存与原选择。
- 原 shared cache 新增 Desktop 的 `navigationOnly` 模式：默认仍保留完整历史；
  定位窗口、串行更新、后台同步和恢复完整历史共用同一 Owner。新尾部消息不挤走
  历史定位窗口；1000 条完整历史、100 条定位页、重开保持、ID 不符及提交前拒绝
  的回归通过。Mobile 原有默认分页的四项回归仍通过。
- Desktop ordered process/final/legacy 暴露原消息 ID；MessageList 等待确切节点
  和真实测量落点再交接焦点，新指针/键盘输入取消待处理焦点。
  公共 `TurnTranscript.revealProcessKey` 只为新导航展开一次，后续手动开合保留；
  应用没有写 `details.open` 或另造 disclosure 状态。
- Desktop Pin/Unpin 改走原 typed `ConversationCommand`，固定 native route
  只接受 Pin/Reorder。原 service 负责版本与不可变回执；前端拒绝错误对象/Actor、
  较旧版本和晚 Session 回包。失败保留其他新投影并进入已有 toast 路径。
  Session 投影原样保留 `meta.sort_order`（含 `append:`），尚未声称 Desktop
  的日期分组 rail 已按完整分区顺序呈现。
- 默认 Desktop 五组共 71 项、公共 disclosure 五项、Mobile cache 四项回归通过。
  Desktop / shared cache 类型检查、Native `cargo check` 与 primitive guard 通过。
  日志：`/tmp/mobile-agent-v11-final-tests.log`、
  `/tmp/mobile-agent-v11-disclosure-tests.log`、
  `/tmp/mobile-agent-v11-shared-cache-mobile.log`、
  `/tmp/mobile-agent-v11-final-types.log`、
  `/tmp/mobile-agent-v11-window-types.log`、
  `/tmp/mobile-agent-v11-placement-native.log`、
  `/tmp/mobile-agent-v11-primitive-guard.log`。这些是 `SOURCE_CHECK`。
- 当前 Portal 的默认折叠、手动展开及相邻菜单/工作板已操作并查看截图；
  `/tmp/mobile-agent-v11-desktop-review/report.json` 为 `UX_REVIEW`。原总账通过
  `/tmp/mobile-agent-v11-final-authority.log`，依赖变化使用 Agent 准入而非伪造用户
  确认。共享实际 disclosure 测试使用 canonical `/data00/.../packages/ui/web` root；
  `No test files found` 的先前尝试不计入通过结果。
- 下一步补齐原完整顺序的 Desktop 消费，检查真实 Search Open 焦点与跨端原对象；
  V12～V15 和 Android/iOS/Desktop 当前源码产品 Journey 仍在执行范围。
  当前没有部署、安装、提交、协作推送或整体完成声明。

## V08 成果原生字节 Journey、边界测试、结构审查与软件探针检查点（2026-12-08）

- 新增 `tooling/acceptance/gates/agent/mobile_artifacts_native.py`（347 行）
  `MobileAgentArtifactJourney`，作为 `mobile_turns_native.py` 第 10 个操作
  `artifact-versions` 的双平台委托 Journey；Turn Suite 场景因此从 18 增至
  20（10 操作 × Android/iOS，场景元组在源码 L22–29 锁定）。它不新增 Gate
  入口、不导入其他 Gate 入口，只消费原 `ChatDashboardSession`、
  `SimulatorSocialGate`、`relay_json_request`、EvidenceStore 与既有
  Suite cleanup 顺序。
- Fixture 链路真实走原 Station：白名单 Actor（alice/bob@p.t，密码 fixture
  既有）经 `apps/station/app/tests/access_client` 取凭据并校验 ptid，
  `/agent/conversation/create` 取 conversation，两次 claim-version +
  body-get 准备 v1（精确 UTF-8 正文）与 v2（`parentVersionId`、seq=2、
  size 字符串）。`version_identity(..., proto_names=True)` 按
  serializer 的 `UseProtoNames` snake_case 规范化两路响应；任何身份缺失、
  seq=0、SHA-256 非法/大写、非 dict 都抛 `GateError`。fixture 落盘 JSON
  不含 token，`prepare_suite` 的 LOGIN runtime action 有测试锁定，
  finally 调 `/actor/logout`。
- 原生接收链路对齐当前产品源码：共享 UI `packages/ui/composite/src/mobile-agent`
  的版本 Segmented（`v${seq}`、`segment.${value}`）、
  `agent.artifact.download/share/layer.close/artifact.origin` action；
  Mobile 投影 `agentArtifactProjection.ts` 与 runtime
  `runtimes/agentArtifacts.ts` 的 exact versionId 读取；Rust
  `commands/agent_artifact.rs` 的 size/sha256 校验与
  `peers-touch-file-handoff` 暂存；Android `NativeFileActions.kt` 的
  `ACTION_CREATE_DOCUMENT`/FileProvider share 与 iOS
  `NativeFileActions.swift` 的 `UIDocumentPickerViewController(forExporting:)`
  /`UIActivityViewController`。Journey 的读回边界与这些 owner 的路径契约
  一致：Android 仅 `/sdcard/Download/agent-<16hex>.txt`；iOS 仅
  `SIMULATOR_SHARED_RESOURCES_DIRECTORY` 下两个 provider root，
  保留 simctl 路径拼写、不解析 `/var`、排除 handoff 副本/symlink、
  单文件 ≤1 MiB。
- 新增 `tooling/acceptance/gates/agent/mobile_artifacts_native_test.py`
  （405 行，16 用例）：VersionIdentity 4、OutputScopeGuard 9、
  PrepareSuiteFixtureFence 3。命令与结果：
  `/tmp/mobile-agent-artifacts-native-test-current.log`（Ran 16 tests OK）；
  `py_compile` 两个模块与测试通过。组合回归首轮 200 项见
  `/tmp/mobile-agent-artifacts-related-tests-current.log`，唯一失败为
  继承的 Desktop `test_turn_attribution_in_assistant_message`。独立定性
  确认是 Turn 有序阅读重构后的合同字面量漂移（非漏挂载：
  `AssistantMessage.tsx` 的非 tail 短路与 tail 条件挂载保留 Turn 尾语义，
  `TurnOrderedReading.tsx` L130 消费同一 projection，
  `TurnAttribution.tsx` 四个 selector 完好）；已最小同步
  `agent_contract_test.py`（仅测试断言目标、方法名不变、不改产品代码），
  定向 OK（`/tmp/mobile-agent-turn-attribution-contract-sync.log`），
  组合 200 项全部 OK
  （`/tmp/mobile-agent-artifacts-related-tests-after-contract-sync.log`）。
  两个 Desktop 归因 TS 定向测试被 UI Surface 权威门
  `UI_SURFACE_CONFIRMATION_STALE`（desktop-auth `712bea46…`）拦截，
  未自行追认台账，React 运行时测试待独立 Desktop Surface 收口。
- 合同与结构：`acceptance-validate.py --domain mobile` 退出 0，
  `/tmp/mobile-agent-native-artifacts-validate-current.log` 中
  `mobile-agent-turns`、`mobile-agent-directory` 均 STRUCTURALLY_VALID；
  `git diff --check` 对 `capabilities/mobile.yaml`、`gates.yaml` 通过。
  三个 Python 目标的 canonical 结构决策全部 PASS（记录器
  `/tmp/mobile-agent-native-artifacts-structure-review.py`，
  汇总日志 `/tmp/mobile-agent-native-artifacts-structure-current2.log`
  sha256 `e9a8a949857b36a2742d91a6b6db29eeef2f5dccce92ee4df90a0728e8a486fe`，
  逐目标 JSON 同目录 `/tmp/mobile-agent-native-artifacts-*-structure-current.json`），
  4 个 INDENT/FILE-LINES 咨询信号均 accepted-advisory；决策绑定
  HEAD `5b8ec5e5`、workspaceDigest `sha256:a940e502e9f6…`、
  worktree `87ccfd45e75377ea`。
- 环境探针（已收尾，报告 `/tmp/android-software-probe/PROBE-RESULT.md`，
  等级 SOFTWARE_EMULATOR_PROBE）：本机无 KVM、`/proc/cpuinfo` 无 vmx/svm，
  硬件加速模拟器不可用。arm64-v8a API34 r14 镜像（1,610,393,229 字节，
  checksum `2fe8b46d…`，安装任务 `xbbppzxagt` exit 0）+ 独立 AVD
  `probe_sw_api34_arm64` 在 `ANDROID_I_WANT_MY_TCG=yes -accel off` 下仍被
  emulator 37.3.10 QEMU2 以 `CPU Architecture 'arm64' is not supported by
  the QEMU2 emulator on x86_64 host` FATAL 拒绝。随后安装 x86_64 API34 r14
  （1,563,721,130 字节，checksum `e0f6c9a0…`，任务 `jmoivsgglr`
  14:22:50 exit 0），编排 `/tmp/android-software-probe/run-x86-canary.sh`
  （任务 `bdndyvmdet`）创建 `probe_sw_api34_x86_64`（:5562）并 TCG 启动：
  1203 秒到达 `sys.boot_completed=1`（x86_64/SDK34/Android14/WebView
  113.0.5672.136），但截图纯黑、uiautomator dump 失败、kill 后段错误；
  原始证据 `canary-run-result.json`、`probe-x86-boot.png`、
  `probe-x86-log-key-lines.txt`、`emulator-probe-x86_64.log`、
  `canary-orchestrator.log`。探针 AVD 与合同 AVD
  `peers_touch_applet_l3_e2e` 及既有 `Pixel_7_API_34` 完全隔离，不注册
  Machine Dev、不占 Profile lease；结论是本机软件探针不足以做 selector
  校准且无法安装 aarch64 合同 APK，不改变 Gate `UNPROVEN` 与双平台合同，
  正式路径回到 OPPO PEEM00 无线 ADB 或 Mac/ARM 主机。
- 本检查点全部新增证据为 SOURCE_CHECK / STRUCTURAL_CHECK / 环境探针；
  没有构建或安装 Peers-Touch APK/IPA、没有真实模型运行、没有正式 Gate
  report。下一步先收尾探针可行性，再按真机/Mac 路径做 exact-source
  安装版 Journey；Desktop TurnAttribution 合同红灯已定性并同步合同至
  200 项全绿，TS 运行时测试待 desktop-auth Surface 追认后补跑。
  仍未执行 commit/push，未创建 Plan/Goal/subagent/worktree。
