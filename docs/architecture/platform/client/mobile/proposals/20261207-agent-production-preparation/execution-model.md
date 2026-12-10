# 实施模型与验收

> **Status**: implementing
> **Updated**: 2026-12-07
> **Owner**: Mobile / Agent
> **Kind**: 用户已确认的实施范围；未生成 frozen Plan Version，实施进行中

这里沿 [Mobile Agent 合同](../../agent-capability-design.md)组织实施，
不重新定义产品。`Vxx` 是候选闭环标识，不是已登记 Task Slice。
涉及新协议的闭环必须先解除 [对应差距](./inventory.md#必须补的合同)，
再按实际体量拆成可一次完成、具有明确输入和接收结果的正式切片。

## 顺序与首个交付边界

```text
原合同补齐 + surface 接入准入（G01～G04）
  → V01 小派身份 + V02 目录/空话题
  → V03 真模型回答与历史
  → V04 队列 + V05 停止/立即执行 + V06 澄清/审批
  → V07 材料 + V08 成果
  → V09 后台/重启/跨端恢复
  → V10 对话管理 + V11 搜索/Pin/顺序
  → 首次可用交付核验
  → V12～V15 其余已设计能力按覆盖完整交付
```

箭头只表示建议实施依赖。每一步都包含必要协议、服务、native gateway、
runtime、shared UI consumer、文档和检查，不按“先全部后端再全部前端”分期。
同一平台尽早走真实路径，避免最后才发现键盘、SSE 或权限接线不成立。
最终 Mobile 交付仍须分别证明 Android 和 iOS。

V03 的文字闭环是内部试用检查点。首次可用交付为 V01～V11 及其平台证据，
其中 V10 包含 C01 要求的对话创建/调整普通 Agent；不是只交聊天壳。
V12～V15 是整体落地去向，未证明的入口不得以样例结果开放宣传。

## 候选闭环

| ID / 结果 | 真实依赖 | 参与 Owner、变化与接收检查 | 产品 / 证据 |
|---|---|---|---|
| V01 首次登录直接取得小派 | G02；原 access/session | 原 Agent 初始化 → typed Mobile 查询 → Agents 列表；用户核心定义和个人上下文分离。两端同时进入不重复；另一账号不同上下文，旧 assistant 不被冒充 | C01 / A10、A01 |
| V02 四入口、选 Agent、新空话题与返回 | V01、G01、G03 | 原 navigation descriptors/store/Shell → Mobile adapter → shared directory/Surface → Agent/Conversation read/create。＋新增 Task 先选 Agent；取消不创建；最近话题沿原 identity；停用/只读/离线不越权 | J01、J02、C01/C02 / A01、A09 |
| V03 真实文字/模型/流式回答/历史 | V02 | Provider 默认与 Topic 双字段 override → SubmitTurn → 原 Turn events/snapshot → typed reducer、共享 cache → 正文。重开读到同一 message/Turn；无模型、失败或重复提交不丢草稿/不伪造成功 | C03/C04 / A02、A01 |
| V04 工作中自然发送与完整队列 | V03、G04 | 原 TurnAdmission → 捕获文字、附件、模型 → 排队投影。补暂停/恢复、完整 edit、remove、稳定 ID 排序及 revision 读回；超容量返回原 typed 原因；主草稿与编辑快照分开 | C04 / A02、A07 |
| V05 停止本轮、停止全部、立即执行 | V04、原 cancel/terminal receipt | 当前轮 cancel → 原 Owner 确认 → 接续或保留暂停队列。run-now 冻结所选 entry 并经过取消屏障再提升；不存在前端先标 stopped 的推进。丢回包、双端操作、工具晚结果仍只有认可终态 | C04 / A02、A08 |
| V06 同一 Turn 的澄清与审批 | V03；原 decision 合同 | ask_user/ToolCall 参数 → 手机草稿 → 原决定命令/receipt → continuation。decision revision、payload hash、幂等一致；手机/电脑同时决定仅一个有效结果；关闭浮层不等于拒绝 | C05 / A04 |
| V07 拍照/照片/文件进入真实请求 | V03、G07；完整队列依赖 V04 | native picker → 上传 Owner → opaque ref → SubmitTurn → Provider/工具实际读取。取消、拒权、上传失败及未知结果保留文本；重开后恢复 staged ref，撤权不读旧字节 | C03/C12 / A03、A07 |
| V08 成果确切版本、下载/分享与回源 | V03、V07、G07 | 原 Artifact/Version → 授权读取 → shared preview → native output。v1/v2 与操作绑定；回原回答；话题已删仍能读获准成果但无无效回跳；电脑本地未上传文件不冒充 URL | C06/C11 / A05、A08 |
| V09 后台、网络恢复、杀进程与跨端继续 | V03～V08、G03 | 原 lifecycle/session/command ledger/typed draft → 两种独立 event cursor → snapshot/reconcile → reopen admission。原 TaskRun/Turn/attempt、read position 保留；电脑离线仍等原设备，不切换落点 | C07、J07 / A07、A08、A10 |
| V10 小派对话创建/调整及普通对象管理 | V01、V06、G06 | 收集要求 → 原 ToolCall 预览 → 用户决定 → Agent/资源 service CAS → 两端原对象读回。独立新增表单与对话创建共用 mutation；话题改名/归档恢复/删除和 Agent 删除预览沿原 Owner；来源返回不提交未确认预览 | C01/C02/C08 / A01、A06、A11 |
| V11 全局搜索、Pin/Unpin 与拖动偏好 | V02、V03、G05 | 原查询/偏好 Owner → shared row/ReorderableList。含归档、跨 Agent、请求/回答 message locator；两分区不可越区；筛选不提交不完整顺序；重启、归档恢复、后台回复不破坏顺序 | J01/C02 / A01、A07、A09 |
| V12 Skill/MCP/知识/Memory 管理 | V10；G06 对应目录项 | 小派对话 → 原 capability/binding/resource Owner → 预览/授权 → 确切版本回读。Agent 私有与个人库分离、旧 Turn pin 保留、撤权阻断；复杂编辑保留 Desktop | C09 / A06、A11 |
| V13 我的提醒与计划任务生命周期 | V10；原 schedule/task Owner | 查询、新建、调整、暂停/恢复、取消及执行历史；回读准确下一次执行时间和结果。明确对象 ID/唯一名称，活动工作与会话 Tasks 不被当成相同实体 | C10 / A06、A11 |
| V14 文件/Browser/Terminal 的手机查看 | V08、V09；原工具 capability readiness | 原 ToolCall 记录/会话/执行端 → shared process/tool layer。内容受 bounds 约束；终端查看与交互分别按原授权和 readiness；手机无通用 shell 或 stdio 执行 | C11 / A05、A08、A09 |
| V15 其他平台业务与手机受控能力 | V06、V07、V10；G06/G07 对应能力 | 原消息/Social/文件/Applet/设置工具及 native port 逐项闭环；每项单独 scope、预览、拒权、资源版本与结果读回。照片/剪贴板等工具申请与 UI picker 不是同一授权 | C12/C14 / A03、A06、A10、A11 |

V10、V12～V15 在正式规划时按“一个具体操作从意图到原对象回读”的边界拆分，
例如先完成普通 Agent 创建，再完成更新，再完成删除；不把整个能力目录塞进
一次执行任务。任何尚未暴露的能力保持具体不可用原因，不以本提案当作实现。

## 状态与生命周期必须贯穿接线

| 触发 | 原 Owner / 准入变化 | 接收结果与保留内容 |
|---|---|---|
| 冷启动/首次登录 | access grant、session identity、runtime graph 依次建立 | 小派和目录从原 Owner 读取；未就绪不给发送许可 |
| 进入/离开 Agent 页 | 原 session runtime 继续拥有业务投影；页面按导航策略释放/恢复 | 保留话题草稿、模型、材料、阅读/展开；不靠页面保活维持任务 |
| 工作中发送 | 原准入捕获完整请求，进入原 FIFO | 展示真实 entry/Turn 身份；文本不变成“补充本轮 direction” |
| 编辑队列请求 | 原队列暂停/编辑与 promotion 串行，快照有版本 | 普通草稿保留；保存/取消只作用于所选 entry；晚回读不覆盖更新 |
| 停止本轮 | 提交取消；读回原确认终态 | 部分结果保留，下一条按原队列继续 |
| 停止全部 | 原停止和队列暂停屏障 | 不删除已接受请求，明确暂停；显式恢复后继续 |
| 审批/澄清 | 原 revision/hash/idempotency 检查 | continuation 回同一 Turn/attempt；已处理的请求不再次决定 |
| 断网/超时/结果未知 | 关闭相关 write admission；原命令 ledger 记录未决 | 先查原结果，禁止自动复制 mutation；缓存可读、草稿可写 |
| 返回前台/重新连接 | 原 Station/session 验证 → 两 cursor reconcile → reopen | 静默合入，失败保留原内容；网络恢复不代表电脑上线 |
| 杀进程/重开 | 原 typed draft、cache、command checkpoint 恢复 | 同 Conversation/Turn；先查询已接受请求，无重复回复/工具副作用 |
| 切换账号/Station/撤权 | 关闭写入、generation fence、反向 teardown、scope 清理 | 旧回调拒绝；不露上一账号的草稿、成果、偏好或授权 |
| 只读/归档/删除 | 原资源权限与终态检查 | 只读可看但不发/批/停/改/删；成果访问与源话题回跳分别判断 |

队列暂停、完整编辑和 run-now 的 G04 语义已落实到原
[TurnAdmission 架构](../../../../../domains/agent/modern-chat-agent/design.md)的
Conversation 屏障、RevisionCommand 和原队列 worker。
上表仍为接收约束；源码检查记录见 [实施记录](./implementation.md)，
跨端数据库竞争和原生 Journey 尚待证明。

## UI 接入与删除边界

共享呈现继续使用 `packages/ui/composite/src/mobile-agent/`。native adapter 提供
投影、availability 和命令；不能复制 `useMobileAgent`、`agent-state` 的业务
样例，不能向生产 bundle 引入 `packages/prototypes/`。

必须保留当前约定：Tasks/Agents 与右侧搜索/＋、目录四导航、对话专注模式、
44px 热区、28px 松绿发送面、同一 composer、＋实际锚点、连续队列行、四行
管理输入与内容高度抽屉、quiet 来源返回、同一行结构及不叠加按钮底板。
它们由 shared UI Owner 持有；实际键盘、safe area 和字体设置仍须 native 实测。

Desktop 应复用可移植的消息/模型/成果/命令语义，不能 import Desktop
application 启动层到 Mobile。已有 `client-chat-core` / `client-storage` 先复用；
缺少的共用语义在第二个 consumer 接入前从原 Owner 提取，避免双实现。

若初始化或 transport 的原消费者被替换，同一切片列清全部 consumer 并同步
切换、删除旧分支；保留社交/消息的实际服务行为。原型宿主仍是原型，保留用来
注入展示状态；它不成为生产 fallback。回滚通过受审查的完整变更版本恢复，
不保留第二套 scheduler、鉴权或备用执行落点。

## 验收模型

MA-A01～A11 来自上游产品合同。实施时由原 Acceptance 注册 Domain/Feature、
Journey adapter、Gate、Fixture 与 Environment，本提案不把这些 ID 冒充当前
已经可执行的 Gate。每项证据必须绑定实际源码与 release target。

| 必要证据 | 为什么需要 | 通过判据 |
|---|---|---|
| 真实 Station + model Provider | V03 真实回答和连续输入 | Station 与 UI 能独立读回同一 Turn/message，输出不是样例计时器 |
| 手机 + Desktop 同账号 | V05/V06/V09 的竞争与接续 | 原身份一致；只接受一个有效决定/提升；原电脑离线时无替换执行 |
| 第二账号 / 撤权 /切 Station | V01/V09/V10 的隔离 | 无旧 scope 内容或 callback 写入；资源拒绝由服务端成立 |
| 丢回包/事件缺口/乱序/重开 | 新接线引入的 replay 风险 | 原命令只提交一次；两个 cursor 正确；部分内容和草稿保留 |
| Queue 编辑与 promotion 同时发生 | V04/V05 的真实数据竞争 | CAS 失败明确、没有丢请求/错模型/错附件或越过停止屏障 |
| iOS 安装版 + Android 安装版 | Mobile 声明的两个 target | 各自通过实际导航、模型、材料、审批、成果及恢复，不相互替代 |
| 物理设备后台/分享/相机/辅助技术 | Simulator 不执行全部 OS 行为 | 锁屏恢复、权限取消、输出结果、VoiceOver/TalkBack 及资源释放有实际证据 |
| 320/390/430、短屏、键盘、横屏、字体放大、深浅主题 | 已多次发生的 UI 构图和遮挡问题 | 逐项操作，实际查看截图；无裁切遮挡/跳动，返回焦点正确，共享风格一致 |

数据规模、桥接 bytes、活动 stream 数、queue capacity、历史分页和交互时延使用
原 Owner 已声明的 bounds/质量预算；缺失的阈值在合同补充时明确并记录测量方法，
不能只写“不卡顿”。只订阅当前工作和必要摘要，不为每个列表项永久开连接。

## 后续检查与环境准备

以下是实施后的检查入口，本次均 `NOT RUN`：

- `pnpm --filter @peers-touch/app-mobile test:agent-contract`
- `pnpm --filter @peers-touch/app-mobile check:web`
- `pnpm --filter @peers-touch/app-mobile check:lifecycle-runtime`
- `pnpm --filter @peers-touch/app-mobile check:command-runtime`
- 对应共享组件的 typecheck/build/boundary 检查，以及被改 Station Owner 的针对性测试。
- 原 Acceptance 的具体 Mobile Agent Journey 与所需 Native cells。

完整 `mobile:check` 含 iOS `xcodebuild`，应在对应 host 执行；不能在当前 Linux
完成源码检查后宣称双 OS 构建或运行通过。正式计划冻结后才执行 `plan-validate`。

准备运行时只复用原 local-dev 与 Acceptance pipeline，先核对 source identity、
实际 Profile/Station、端口、账号、model readiness、设备/host 与资源 lease。
本次未选择或占用这些资源，继承的后台命令也不作为可用性证明。

完成每个闭环先核验原接收结果，再运行对应风险/状态 Gate；未改且仍有效的
Agent 基础证据可复用，不重跑全量。受原型变化影响的旧 UI 数量、截图与摘要
不能替代当前 native UI 验证。
