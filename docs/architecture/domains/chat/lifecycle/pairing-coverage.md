# Chat 原生客户端组合覆盖矩阵

> 状态：补齐中；记录 `fix/mobile-northstar-chat-visual`（基线 `015769ba1f94`）当前工作区的实现盘点，不是验收报告。

## 覆盖口径

- **D→D、D→M、M→D、M→M** 是四个独立的发起方向；每个方向都从发起端的生产界面操作，到接收端读回。首批执行单元为 macOS Native 与 iOS Simulator；Android、Linux、Windows 和要求真实硬件的场景分别登记，不能继承首批结果。
- 同站和跨站分开；单聊和群聊分开。群通话用至少三个不同身份，分别验证全 Desktop、全 Mobile 和混合群。混合群要覆盖两种发起端及两种接收端组合。同一 Actor 的多设备收敛与两个 Actor 互聊是不同场景。
- 搜索、缓存、会话背景等本机动作在各支持平台执行，另一端用来验证不会污染远端；不要求在每个组合机械重复同一个本机动作。Desktop 的截图选区、桌面窗口几何和 Mobile 的权限/键盘/前后台分别按平台验收。未公开的屏幕共享、录制和转写遵守[产品定义](./product-definition.md#8-deferred-or-optional-capabilities)。
- **A**：已有相应原生操作和关键可见断言可运行，仍需核对本格的完整性并刷新证据；**P**：已有子路径、单向、内部投影或不同规模拓扑，不能覆盖整格；**—**：未找到该方向的可执行原生场景。下表没有 `PROVEN`；`A` 不代表通过。接收者实际可见、稳定 ID、持久读回、可行动失败和资源释放按行为适用性检查。

## 功能 × 发起方向

| 功能与验收点 | D→D | D→M | M→D | M→M | 现有入口 / 最小缺口 |
|---|:---:|:---:|:---:|:---:|---|
| 人/站搜索、精确身份、不可达反馈；请求/拒绝/重试/接受/阻止 | A | P | P | P | `chat-lifecycle-onboarding-e2e`、`mobile-simulator-chat-contacts-e2e`；补两个发起端的生产社交操作和对端可见收敛，含跨站和负例。 |
| 从搜索/联系人进入同一 Direct；失败可重试，重启不重复建会话 | A | P | P | P | `chat-lifecycle-direct-e2e`、`chat-contact-message-resilience-e2e`；混合 Gate 主要由 Desktop 创建，补 Mobile 发起与失败恢复。 |
| 同站 Direct 精确文本、顺序、无重复、草稿不丢 | A | P | P | A | `chat-native-single-station-two-client-e2e`、`chat-lifecycle-mixed-client-same-station-e2e`、`mobile-simulator-chat-e2e`；混合双方已接原生 composer 与同 ID 的可见行，草稿与顺序仍缺专项断言。 |
| 跨站 Direct 精确文本、顺序、重连、去重 | A | P | P | P | `chat-native-two-client-e2e`、`chat-lifecycle-mixed-client-cross-station-e2e`；混合和双 iOS 均接上双向可见发送，混合双方增加重启读回；仍缺 Desktop 接收端离线期间入队、双 Mobile 恢复和顺序断言。 |
| 入队、失败、重试、未知状态收敛；承诺已接受不丢失 | A | P | P | P | `chat-native-submitted-command-recovery-e2e`、`mobile-simulator-recovery-e2e`；逐端口验证权威 ID、无盲重发、无重复行。 |
| 已送达/已读和未读归属；预览、时间、分页、前后台不闪 | A | P | P | P | 混合同站/跨站和跨站双 iOS 都接上双向 Direct 已读与对端身份读回；补未打开会话时的送达/未读、原生列表、分页及前后台。 |
| 单聊与群聊引用、回复、线程，缺目标提示和回读 | A | P | P | P | `chat-native-interactions-e2e`、`chat-lifecycle-interactions-group-e2e`；验收到双方 UI 与相同目标/根 ID。 |
| 单聊与群聊编辑、撤回、表情增删、置顶和取消置顶 | A | — | P | P | 混合跨站只包含 Mobile 发起的一类表情；补其余意图、失败权限和幂等回读。 |
| 单聊与群聊输入中、停止、切页/TTL 自动清除；在线/离线/未知 | A | P | P | P | `chat-native-typing-e2e`、`chat-presence-layout-e2e`；混合同站/跨站与跨站双 iOS 已接单聊/群聊双向输入、清空后消失；补切页、超时与状态断言。 |
| 群创建/加入、邀请、角色转移、改名、移除/退出/解散、MLS 和授权历史 | A | P | P | P | `chat-native-group-mls-e2e`、`chat-lifecycle-mixed-client-group-mls-e2e`；补 Mobile 管理发起、异站和失权后的接收检查。 |
| 同站群文本及互动双向，实时归属与 @ 群成员 | A | P | P | P | `chat-native-mentions-e2e`、`chat-lifecycle-mixed-client-same-station-e2e`、`mobile-simulator-chat-e2e`；混合群双向文本已接原生界面，互动与 @ 仍缺。 |
| 跨站群文本、互动、重启和成员撤销 | P | P | P | P | `chat-lifecycle-mixed-client-cross-station-e2e` 的混合和双 iOS 群都用界面双向发文本；补互动、成员撤销和重启收敛。 |
| 同站单聊/群聊选图、取消保留草稿、发送和接收解码 | A | — | P | A | `chat-lifecycle-rich-voice-e2e`、`mobile-simulator-chat-e2e`；本次补全原生 iOS 正反方向；混合当前仅有 M→D 文本文件链路，不能算图片通过。 |
| 普通文件、截图、元数据/字节一致、传输中断/取消/重试、重启重开 | A | — | P | P | `chat-lifecycle-rich-voice-e2e`、`mobile-simulator-chat-e2e`；补真实选文件、两种混合方向、同站/跨站读回及失败恢复。 |
| 附件详情、图片/音频/视频/PDF/文本/Office、翻页、系统打开、另存、缓存失效 | A | P | P | P | [附件查看合同](./attachment-viewing.md)；补 Mobile 系统级动作与所有组合的发送/接收文件样本，禁止用字节检查代替 UI。 |
| 实际录音语音：原生授权、取消、预览、发送、接收、播放进度/暂停/拖动、失败恢复 | A | — | — | P | `chat-lifecycle-rich-voice-e2e`、`mobile-simulator-chat-e2e`；本次补全 iOS 两向录音和播放；混合双向、跨站、录音重试/拖动等仍待补。 |
| 跨站图/文件/录音、原始字节以及重启缓存读回 | P | — | — | — | `chat-lifecycle-mixed-client-cross-station-e2e` 没有附件动作；补独立跨站样本与接收端读回。 |
| 一对一音视频：振铃、接/拒/未接、权限、音视频 RTP、静音/摄像头/设备选择、直连/TURN/重连、挂断 | A | P | P | — | `chat-lifecycle-live-voice-e2e`、`chat-lifecycle-call-resolution-e2e`；混合有音/视频双方向，补可见控制负例、TURN 和全 Mobile。 |
| 群音视频：开始、加入/拒绝/离开、迟到重连、名单、撤权、参与者间 RTP、结束和释放 | — | P | P | — | `chat-lifecycle-group-live-e2e` 当前为 2D+1M；扩展发起角色、全 D、全 M 和未做负例，保留真实 SFU。 |
| 同一 Actor 多设备：本人发出消息回流、已读单调、撤销后禁止后续投递、双响首端处理 | A | P | P | P | `chat-native-multi-device-e2e`、`chat-lifecycle-mixed-client-multi-device-e2e`、`chat-lifecycle-call-resolution-e2e`；补全 M 和反向创建各作用域。 |
| 离线/恢复、进程重启、重新安装/口令恢复、会话隔离和后续继续发消息 | A | P | P | P | `chat-native-recovery-e2e`、`mobile-simulator-recovery-e2e`；补发送者与接收者互换、恢复后相同 ID、撤销与隔离。 |
| 本机消息搜索及从结果打开、编辑后索引更新、会话设置、Saved Messages | A | P | P | P | `chat-device-search-native-e2e`、`chat-mobile-device-search-native-e2e`、`chat-native-product-closure-e2e`；在 Desktop/Mobile 分别验证，并检查对端同步与本机作用域的区别。 |
| 存储计量、缓存清理、保留时间、单/批会话清理、为我删除与撤回、Recovery redaction | A | P | P | P | [存储治理矩阵](../storage-governance/acceptance-matrix.md)；本机清理需对端不受影响，跨本人设备删除及对参与者撤回另有证明。 |

## 补齐顺序和证据边界

1. 复用 `chat-mixed-native` 与 `mobile-direct-simulator` 的现有构建、登录、设备隔离与证据产出者。每个 Suite 只配置一次；场景只换发起/接收端、业务数据和必要故障。需要三端的群通话与同人跨设备按场景声明多端资源。
2. 优先把现有双端日用流程补齐：身份/会话、文本与收据、交互、附件与录音。所有方向都应从产品入口到对端可见结果；混合 Gate 的内部操作和投影读回只作辅助，不能替代原生可见断言。
3. 在同一基础上补跨站、媒体权限/恢复、双响和三端群通话，最后校验逐项状态与证据。不同平台、方向、拓扑或负例不共用结论。

本次给同站、跨站混合 Gate 加了双向原生文本，并在跨站 Gate 复用同一轮
两站部署和已登录的两台 iOS，增加纯 Mobile 对聊。两种会话都要求两端可见
相同消息 ID，以及双方实际显示输入中、清空后消失；Direct 还要求发送端显示
已读。跨站混合核对 Mobile 恢复与 Desktop 重启后的可见消息 ID 和去重。
混合附件仍只有同站 M→D 的缓存字节校验，不算原生选取与预览。

`mobile-simulator-chat-e2e` 增加同站双 iOS 单聊/群聊的反向原生照片和录音，
并接入 Chat rich-media Feature/Capability。其报告要求每个会话类型都有
正、反两个方向；旧单向结果不能通过。CLI 从 `simulator_social_entry.py`
进入，搜索和相关场景继续复用 `simulator_social_e2e.py` 中的业务 Suite。

当前没有可绑定此工作区的上述原生 PASS。`four` 和 `fiveArm` 的健康检查均返回
200，运行的 Station 提交都是 `015769ba1f94`。工作区还有未提交的 Station 和
Model 构建输入；[Native 校验](../../../../../tooling/acceptance/gates/chat/native_support.py#L503-L515)
会拒绝与这些输入不一致的远端部署。结构检查、合同测试及 dry-run 均不计入原生结果。
