# Mobile Prototype

> **Status**: drafting（2026-12-06 Agent 原型交互已重新调校并实测；尚无原生 Agent 生产准入）
> **Version**: v1.3
> **Created**: 2026-07-08 | **Updated**: 2026-12-06
> **Owner**: Mobile Product Team
> **Module**: `packages/prototypes/mobile/chat/`

## 2026-12-07 来源返回入口反馈

用户圈出独立白色“返回原工作”按钮。管理话题的来源导航改为公共 quiet
compact Button，14px 返回箭头与短标签，保留 44px 触控高度；来源说明
和返回入口处于同一行。原对象、来源历史与草稿校验仍由原导航 owner 负责，
候选保持 Web drafting，未产生原生生产准入。

## 2026-12-07 队列构图反馈

用户否决短请求被独立白色大卡片包围、整行与单个按钮反馈叠加的展示。
共享 MobileAgentQueue 改为融入不透明阅读底色的连续请求行，复用公共排序
组件 content 外观；取消额外行间空隙及按钮底板，文字起边对齐输入文字。
下沿说明待发送数量，状态按需出现，折叠和暂停动作靠右。输入位置、8px
实际间距、44px 热区、原编辑快照、稳定 ID 排序与停止确认屏障保留。
短文、长文、悬停、深浅主题、320px 短屏经过 Chromium / WebKit 实测；
原队列交互与停止接续分别验证。仍为 Web drafting，未产生原生生产准入。

## 2026-12-07 “交给小派”请求抽屉反馈

用户指出固定高度造成留白过多、左右边距不对称、普通输入框偏离团队风格。
共享 MobileAgentLayers 改为内容高度的原 BottomSheet、公共 ScrollArea 对称留位，
并复用 composer FieldFrame 与 embedded TextArea。后续比例反馈将对象合入
动作标题，正文以固定四行输入为主体，辅助提示紧邻输入；长文在框内滚动。
短视口的正文改由自然块流承载，避免 WebKit flex gutter 只在一侧留位。
Mobile 圆角、松绿焦点和内边距直接消费共享令牌。
目标、草稿和取消/继续仍由原管理流程持有。此处是可复用的 Web drafting
组合修正，原生软键盘及 Agent 生产接线尚未验证，不产生正式准入。

## 2026-12-07 附件浮层与 owner 的关系

用户否定浮层远离 ＋。此前为避开输入框，改用整个 FieldFrame 顶部定位，
输入区增高后导致浮层与实际入口分离。本轮取消该实例的外框定位覆盖，
以 ＋ 控件本身作为锚点，浮层底边贴在它上方 8px。三项纵向列表、
半透明材质、44px 热区与原 picker 保留；公共 Popover 继续拥有定位和
关闭焦点。空输入、多行、附件和缩屏统一按按钮测量，不再按输入框顶边测量。
本条替代此前附件“避开整个输入框”的定位策略，候选仍为 Web drafting。

## 2026-12-06 轻量接续与两端边界复盘

本轮补齐同一 Tasks 列表中的待处理筛选、电脑发起标记、原任务执行位置、
原批次文字补充与下一轮材料的显式区分、电脑离线等待、绑定身份/版本的读回、
只读任务的命令保护、成果回原任务及电脑本地文件不可达状态。资料页不再把
执行位置当成 Agent 固定属性。新增受控 scenario：
`agent-desktop-approval` / `agent-desktop-offline` / `agent-desktop-reconnect` /
`agent-desktop-readonly` / `agent-desktop-result` / `agent-desktop-local-file`。
都在原 Mobile 产品面内注入状态，不创建第二套 UI。

产品主线是“电脑原任务 → 手机查看/处理 → 原执行端继续 → 手机看成果”。
Desktop 保留完整配置和工具工作台，Agent / Station 持有原业务与调度真源。
本轮状态仍为 drafting：样例跨端 readback 与计时器只用于验证交互，未
接原生 Agent 网关、事件流或真实电脑 worker，不产生生产准入。

## 2026-12-06 回答操作对齐 Desktop

用户指出“回答操作”只有一个居中复制按钮，要求核对 Desktop 后补齐。当前候选
复用 Desktop 的动作含义，改为低权重、左对齐、14px 图标列表，按内容操作、
继续使用、过程成果与删除分组；每行触控区域至少 44px，短屏在同一浮层内滚动。
复制只取回答，导出下载本轮完整 Markdown。重新生成与继续生成使用原队列/
提交 owner，保留原输出与输入；独立分支保留截至所选回答的历史并回焦点到新
输入；转发先选其他 Agent，再送入它的新会话。删除先确认并保留请求与成果。
原话题的草稿、材料、后续历史及现有目标 Agent 的会话均不能被覆盖。

线程与翻译显示缺失接线和可用替代方式。“删除并重新生成”不复制 Desktop
目前的重试别名。菜单选择绑定账号、授权代次、话题和轮次；运行中不出现动作，
离线、结果未知、归档、材料撤权、原模型缺失与对象改动不允许自动重放。
范围继续是 Web drafting；不产生 Mobile 原生或真实模型执行准入。

## 2026-12-06 搜索图形与文案组合反馈

搜索图标和范围由输入框表达，初始正文只显示低权重提示「输入名称或关键词
开始搜索。」，不重复大搜索图标和模块标题。无结果使用公共 Empty，以同一
组展示结果说明、改词建议和清空动作；清空后焦点回到输入。列表 section
标题的内距收回实际分组标题，空态不再继承它。搜索范围、取消恢复和结果定位
沿原语义保留，候选仍为 Web 原型。

## 2026-12-06 会话顶栏高度与边距反馈

会话顶栏采用公共 compact 密度，58px 收到 44px；纵向留白为 0，两侧内距为
4px，44px 触控范围保留。顶栏固定在完整阅读区域上方，脱离正文滚动条的占位，
两侧按同一手机边缘对齐。正文延伸到顶栏下方，保留透光；初始内容与搜索定位
避让同一高度角色，恢复提示固定于顶栏下缘。此布局替代此前 ScrollArea 内
整体 sticky 顶栏，标题居左、模型/发送紧凑组、草稿与阅读恢复沿原合同保留。

## 2026-12-06 模型选择与发送间距反馈

模型选择器不再填满中间空间并居中：按内容收宽，与发送/停止靠右成组，
剩余空白留在附件与该组之间。公共模型选择器消费末端内距变量，Mobile 相邻
动作上下文收为 0；箭头与发送可见面只保留热区内缩，热区相邻且仍为 44px。
长模型名收缩省略，短模型名不会把发送隔开；模型搜索、选择和草稿语义沿用原组件。

## 2026-12-06 对话标题与滚动透光反馈

对话顶栏明确居左：返回键后显示 Task/话题主标题，Agent 名称为副行；长标题
省略并保留完整名称。顶栏放入原阅读容器的 sticky 槽，正文真实从下面滚过，
公共 MobileNavBar 使用现有 glass surface 与 blur 材质。其 ScrollArea 内
sticky 放置方案已由后续「会话顶栏高度与边距反馈」替代。标题、按钮保持实色，
不复制参考图的圆形按钮。恢复提示固定在同一顶栏，搜索定位避开其实际高度。
减少透明度偏好和不支持 backdrop-filter 时回退不透明。阅读、草稿、模型、
附件和 Pin 顺序仍由原宿主保存；候选继续为 Web drafting，未产生原生准入。

## 2026-12-06 Tasks 置顶、排序与输入动作反馈

Tasks 行尾菜单支持置顶/取消置顶，显式分为两区。长按整行后仅可在本区排序，
越区松手恢复原位；点击仍打开原会话，短滑仍滚动。置顶/取消置顶进入目标区
第一位，新 Task 进入未置顶第一位；回复推进不覆盖手动顺序。归档保留位置，
删除清除 ID。偏好由原型宿主保存，与定时任务、对话正文和执行 Owner 分离。

输入栏使用公共 compact composer 动作，44px 热区内 28px 松绿发送/停止面；
附件 ＋ 为 16px 图标，无常驻方块，操作热区间不再重复留空。16px 写入外框、
8px 外侧间距和 safe area 保持同一合同。本轮仍是 Web 原型，偏好只在当前
原型会话内保留；原生能力、刷新持久化及生产准入尚未证明。

## 2026-12-06 专注聊天与附件布局反馈

用户提供 TRAE Mobile 的新对话、已有会话与附件选择参考，并进一步要求
收紧输入外框间距、进入 Agent chat 后隐藏底部 tab。本轮替代此前对话
常驻导航策略：目录保留四个主入口，对话及话题、文件、资料隐藏主导航，
返回目录时恢复。原阅读位置、草稿、模型和材料仍由原工作线保留。

输入外框使用已有 8px 外侧间距，底部叠加 safe area；16px 外框圆角和
44px 操作目标保留。新对话改为左对齐短引导，顶部直接提供新话题；
附件使用照片与拍照两个并列选择，以及独立文件行。相机不可用时禁用；
文件和照片仍通过公共系统 picker 选取。此处没有新增能力目录。

参考只用于聊天焦点、信息结构与密度；形状、色彩、组件和工作连续性遵循
Peers-Touch UI Identity。候选仍为 drafting Web 原型，原生 Agent、
相机、软键盘与 Station 业务接线尚未证明。以下较早记录中的对话常驻
导航与“选已有材料”描述属于已被后续反馈替代的历史。

当前源码已通过 10 组浏览器操作与 18 个输入区尺寸测量，覆盖新/已有会话、
新话题保留旧草稿与材料、历史/资料/文件的阅读位置恢复、搜索返回、照片和
文件实选/空选择/移除、模型选择、运行和停止确认，以及提醒/成果/独立创建
Agent。视口为 320/390/430px 和 390×500，包含 light/dark；共享看板另验
同一产品面。32 个既有状态检查、typecheck、portal build 与两个边界检查
通过。操作记录与已检查截图见 `deliverables/mobile-agent-focused-chat-20261206/`。
这些证据不产生原生或完整 Agent 生产准入。

## 2026-12-06 顶栏搜索厚度反馈

用户指出点击搜索后比 tab 变厚。旧搜索可见外框为 44px；tab 的外层岛为
36px、选中面为 28px。本轮消息、动态与 Agent 的搜索外框对齐选中面 28px，
输入命中范围保留 44px。展开与取消继续使用原位 52px 顶栏轨道。

## 2026-12-06 Agent 输入区边角反馈

用户标出多行输入外框的四角，否定其视觉。此前外框采用默认 8px 圆角，
小于内部发送按钮的实际圆角；本轮按既有 Mobile 写入区 16px 外框合同，
通过公共 FieldFrame 的外框令牌修正四角和焦点线。按钮半径与外框分离，
文字、工具和发送仍由一个写入外框承载，不增加描边层。

## 2026-12-06 附件入口冗余反馈

用户标出“选已有材料”整段并要求删除。附件浮层现在只提供文件、照片
和拍照入口，按实际内容定高；已删除原型中对应的选取动作。
长期绑定资料与已提交材料继续由原资料与话题 Owner 表达。

## 2026-12-06 新增菜单宽度反馈

用户再次指出 Agent「＋」两项菜单右侧有无意义空白。公共 Menu 曾保留
180px 固定最小宽度，违反既有内容贴合规则；本轮在公共 Menu Owner
移除此下限，按最长动作行和触发控件自然定宽。浮层仍沿原 anchor 进行
边界约束；页面不另猜一个较小像素宽度。此轮撤回旧菜单视觉判断，
不沿用旧实测结果证明菜单工艺。

## 2026-12-06 顶部 tab 高度反馈

用户截图否定动态/圈友选中 tab 偏厚。上一轮只核对了顶栏 52px 和各页一致，
没有核对选中面本身的可见高度，撤回该部分视觉判断。当前候选将消息、
动态与 Agent 统一回紧凑 tab：28px 可见选中面、36px 岛，保留 44px
真实触控盒和原 52px 顶部轨道。共享 Segmented 拥有可见面与触控盒，
页面只选择公开 navigation 外观，不增加页面 CSS 覆盖。

## 2026-12-06 Agent 顶部布局反馈

用户明确指定左侧 Tasks / Agents，右侧全局搜索与「＋」。本轮候选按
[Agent 设计 §4.1](../agent-capability-design.md#41-首页与导航ma-j01) 调整：
两个列表分开，全局搜索覆盖助手、会话与请求/回答内容；
新增 Task 先选可用 Agent，再创建空会话；新增 Agent 使用独立表单，
创建后返回 Agents 列表。取消、返回和主导航切换保留原工作草稿。
本轮仍为 drafting Web 原型，旧导航 L1 结果不覆盖此次新增交互。

当前候选实测通过 16 组浏览器操作（包含 320/390/430px、390×500 短屏
与 light/dark），并额外核对第二轮内容搜索定位与资料返回、消息输入栏
顺序和已发送记录。5 个新增状态回归与 28 个既有检查共 33 项通过，
typecheck、build、primitive/mobile boundary 与 diff check 通过。
操作记录与截图交付于 `deliverables/mobile-agent-primary-tabs-20261206/`。
未证明原生 Agent 接线、真实搜索服务或 Station 对象创建；
全仓库 UI authority 的 Desktop 旧确认摘要仍未匹配。

## 2026-12-06 消息输入栏反馈

用户截图否定旧输入栏与实际客户端不符。此前 Agent 交互报告未覆盖此处，
不能作为消息输入栏一致性的证明。当前候选按
`apps/mobile/src/pages/chat/MobileChatComposer.tsx` 对齐：语音、输入框、表情、
末尾加号或发送；删除旧的常驻文件/麦克风组合及独立展开按钮，自动增长
使用同一 1–4 行 geometry。表情与相册/相机/语音能力面板位于输入栏上方，
互斥切换，选择或输入后关闭，回复保留草稿，编辑退出恢复原草稿。
编辑中的文字输入不展示原待发图片，取消或保存编辑后恢复文字和图片。

原型继续使用 peers-ui 控件；能力入口复用库内 IconButton 形状，
未复制 Native 当前 raw button 的 58px 图标格及阴影。因此本轮证明范围是
当前源码的控件顺序、状态与 Web 交互，不是逐像素原生一致性。
浏览器图片选择、媒体权限失败与样例发送可在 Web 验证；Native 文档选择、
加密上传、相机、软件键盘及真实消息投递仍未证明。状态保持 drafting，
此次反馈不产生生产确认。

本轮当前源码浏览器复验通过 18 组检查：输入栏顺序与 44px 主控件；
空白/文字/发送切换；表情插入、最近使用与面板互斥；图片选择取消、移除与
样例发送；HTTP 录音不可用及安全浏览器权限拒绝；回复、编辑取消/保存、
原文字与图片恢复；多行增长后内部滚动；320/390/430px 与 390×500
短视口的 light/dark；回到 Agent 后四个主导航保留。截图在动画结束后采集，
关键状态已实际打开检查。`check`、`build`、28 个既有 Agent 检查通过；
这些分别是 Web 行为和源代码证据，不是原生运行或真实投递证明。

## 2026-12-06 Agent 交互反馈

用户否定进入 Agent 后底部导航消失、折叠图标打开混合工作区浮层、资源用途
与页面衔接混乱。此次反馈属于原型缺陷，内置小派、普通 Agent、当前用户 scope
及无编排的产品范围保留；总账回到 drafting，不沿用此前交互放行。

修正目标见 [Agent 设计 §4](../agent-capability-design.md#4-页面与操作)：
目录、对话与资料保持四个主导航；省略号只打开动作菜单；话题、文件、资料
使用次级页面与明确返回来源；本次材料、长期绑定资料与话题成果分别表达用途；
跨助手管理保留原工作并提供返回入口。共享呈现仍在
`packages/ui/composite/src/mobile-agent/`，原型宿主只接样例状态与动作。

当前 `module-governance context` 对 Mobile Agent 返回 `uiSurfaces=[]`，
`dev-work intake --kind ui-feedback` 返回 `UI_SURFACE_SELECTION_REQUIRED`：
尚无原生 Agent adapter 可供完整生产映射。本轮只调整已登记的 Web 原型；
不伪造生产入口或放行，不把原型实测记为 Native 或 Station 业务证明。

本轮实现保持同一共享呈现：四个主导航始终保留；省略号使用具名菜单；
话题历史、文件与助手资料在次级页面打开，返回来源页。跨助手调整先收集要求，
用独立小派话题完成预览、决定与结果核对，再返回原工作。
管理目标随单条请求保存；提醒须按明确 ID 或唯一名称匹配；最近打开的话题
单独记录。队列原位编辑不借用主输入草稿；停止、重试和上传回调作用于原话题。
样例推进在应用宿主持续运行，离开隐藏 Agent 页面也能完成停止与文件读取。

“选已有材料”按当前账号授权过滤，仅进入该次请求；长期绑定资料独立显示。
文件页读取提交快照，长期绑定读取当前资料，撤权后禁止预览旧字节。
设备文本读取实际内容；二进制预览、相机与系统分享的缺口在对应入口明确说明。
删除话题或助手后，成果仍由当前账号的“我的成果”访问。

复验覆盖目录/搜索/普通助手、创建/调整/绑定/删除/偏好、话题管理、材料、
成果版本/下载/复制、提醒完整生命周期、澄清/审批、队列/停止/重试、模型与
网络恢复、权限拒绝/版本冲突，以及跨页面与跨主导航的连续性。
浏览器实际产品宽度为 320/390/430px；390×500 短视口另查焦点、内部滚动、
长草稿与导航位置，包含 light/dark 与 reduced-motion。短视口证据不代表 OS
软键盘；屏幕阅读器、原生后台恢复、真实模型执行与业务管理工具仍未证明。
原型脚本与截图保存在本轮工作区外部交互报告，不用旧截图或测试数代替这些路径。

`pnpm --filter @peers-touch/prototype-mobile-chat test` 提供 28 个请求/对象/账号/
材料回归检查；typecheck、build、Mobile 单产品面与 primitive boundary 检查
分别作为源代码证据。全仓库 `ui-surface-authority verify` 仍报告
`desktop-agent-composer-model` 的旧摘要不匹配；本轮没有伪造其确认或原生
Mobile adapter。这项生产准入结果不替代 Web 原型的实际交互观察。

## 2026-11-29 表情弹层位置核对

原生 Social 运行 `20261129T024922734228Z-350ee4e21ce199e556d5868d4b5ee6ac`
在第二台 iOS 的长评论场景捕获了顶到状态栏的表情弹层，原 DOM 为 `top: 4px`。
本次反馈为 `mobile-social-reaction-placement-20261129`，确认状态只由
[原型总账](../../../../engineering/prototypes/README.md)维护。

本次候选目标是：表情弹层始终留在来源控件的内容区域内，不压状态栏、
工具栏或底部导航。空间不足时在该区域内调整位置；16 个表情、44×44px
触摸控件、8px 圆角、单层 Popover 及选择/取消行为沿用已确认目标。
位置由 `packages/ui/web/src/overlays.tsx` 的共享 `OverlayLayer` 负责，
原型和生产共同消费；Mobile 的业务适配器不另写定位逻辑。

共享浮层已经计算裁切区域，但最后的顶部下限与最大高度仍取整个窗口。
候选只让最终顶部、底部和高度约束消费同一裁切区域。当前共享源码 SHA-256
为 `95a4b7f320d23862c5fba4b941fbce9dd2110397725583855796b3b87789da95`，
候选全文摘要为 `74ebfdfc852a145dfca1248a721665bc397f6e8cc51275d3e761f23ed036aee6`。
候选展示后，Owner 要求「提交到PR，然后检查直到通过然后merge」，
确认本次位置目标并授权落地与交付。共享生产源码采用上述三个表达式，
全文摘要与已核对的候选一致。

现有 Mobile 原型的顶部、底部和滚动后样本未复现此次越界，不能作为根因证明。
因此继续复用现成共享 `MomentReactionBar` 验证页，通过原 Prototype Portal
加载该组件，在受限内容区域复验：旧定位在 390×844 的亮暗主题中越过底部，
在 320×480 中越过顶部；同一候选三个样本均留在内容区内。真实点击全部
16 个表情及 Escape 关闭通过；生产源码已落地，原生与正式复验待执行。

已实际查看三个候选截图及原生问题截图。
[对照图](../../../../../../.local/dual-mobile-single-station/reaction-placement-comparison.png)
左侧为当前原生问题，右侧为共享组件 Web 候选，二者不是同一个运行环境。
[候选测量](../../../../../../.local/dual-mobile-single-station/shared-reaction-boundary-candidate.json)
记录源码绑定、主题、视口、尺寸和边界；
[旧定位测量](../../../../../../.local/dual-mobile-single-station/shared-reaction-boundary-current.json)
保留同一组件上的越界证据。随后重跑双 Mobile 六项正式 Gate 与实际 UI
复核，通过后才进入混合端四项；运行证据不提升整体未确认原型的状态。

## 2026-11-29 恢复提示与表情回复目标确认

Owner 对本次两处目标回复「同意」。确认沿用 `fbdf1ba72` 的既有原型：
常规重同步不显示全局暂停卡片，保留草稿及原写入许可；需要用户处理的
故障由所属页面显示具体原因与真实重试动作。此前常规同步提示条线框已撤回。
正常聊天 Web 原型已实际输入草稿并查看截图，它不证明 Native 恢复通过。
生产展示 owner 为 `apps/mobile/src/components/recovery/RecoveryOverlayHost.tsx`；
`socialEventIngress` 与 `mutationAdmission` 继续拥有写入限制和恢复后的开启。

表情回复确认 Desktop 同款圆角方形 Button、单层 Popover 和同一组 16 个表情。
Desktop 8 列、Mobile 4 列保留平台排布及触摸区域。生产控件复用
`packages/ui/composite/src/moments/moment-card.tsx` 的共享实现，业务写入仍由 Mobile
`MomentFeedItem` 的原 Social intent 适配器执行。

控件已收敛到共享 `MomentReactionBar`，两端同时消费
`packages/client-social-feed/src/reactions.ts`。Mobile 独立选择器及其全圆角样式
已删除。共享组件浏览器核对通过 16 个表情、4 列、44×44px、8px 圆角、单层
Popover 边框、连续选择/取消、Escape 与等待状态拦截；原生证明仍待本轮运行。

本次确认只覆盖这两处目标，整体原型仍为 `pending-review`。实现与 Native
证明分开记录；修改已确认目标时须重新确认，不能用此处证明尚未执行的验收。

## 2026-11-28 Social 长评论滚动边界确认

Owner 在查看当前 Native 与 Web 原型对照后回复「可以」，确认右侧原型的
Social 长评论布局：顶部安全区、52px 工具栏和底部导航保持原位；
动态及展开评论只在工具栏下方的列表视口滚动，并在视口边缘裁切。
本次仅确认这一边界，整体原型仍为 `pending-review`，恢复提示不在确认范围内。

确认绑定 `de563fc1e00ce6271648902a7de6c29b1292ace2` 的原型源码。
`src/app/screens.tsx` SHA-256 为
`be148b83dc22a13ad85206cce1b2fc92c27093003a0f60ff41ea1b4518d5673c`；
`src/mobile-app.css` 为
`8dcc1411ea8d9b027ff13b05a66a7df52255c4b390c231215c34227fe40cfce9`。
两者位于 `packages/prototypes/mobile/chat/`，分别声明 `MomentsScreen`
的工具栏/列表结构与 `.ma-moments-scroll` 的裁切边界；修改该布局后须重新确认。
对照图 SHA-256 为
`ec1a298f6e10c7f539b740eecfb6f25829bfd4cfde57ea7c837993d92b54ec6d`，
其原型侧包含 41 条评论和 900px 滚动。

Native 布局由 `apps/mobile/src/pages/MomentsPage.tsx` 与
`apps/mobile/src/styles.css` 实现；`.page-container` 继续作为导航恢复的
列表滚动 owner，页壳负责安全区与固定工具栏。业务状态、评论顺序和
导航生命周期沿用原 owner。原 `mobile-social-ios-native` Journey 须在同
Profile 的双端检查长评论触摸滚动、边缘裁切、工具栏及底栏位置，并保存原生截图。
此处的确认允许该布局落地，不构成 Native 验收通过或已落地声明。

## 一级页连续性与「我的」封面

- 消息、动态、我的使用同一画布；状态栏、内容视口和底栏各只有一个，不随一级页切换改变位置。消息和动态共用 52px 工具栏，搜索与新增使用相同的 44×44px 控件；搜索仍然原地展开。「我的」直接显示身份区，不占一条空工具栏。
- 一级页继续沿用现有最多三个保留页面的容器。返回保留已有内容、滚动位置和局部状态，不按切换动作清空列表、重挂页面、淡入或弹出键盘。没有变化的后台读回不改展示（包括已确认的空态）；内容确认后才更新列表内容。
- 「我的」首页复用生产端的 `MobileProfileIdentity`：封面全宽延伸到状态栏后方，68px 头像在左侧跨过封面下沿（上下各 34px），姓名在头像右侧。空封面与自定义图片占用同一裁切区域。长按封面或头像（键盘也可用 Enter 或空格）显示 44×44px 的编辑操作；生产端打开系统选图，原型使用本地文件选择。`/?site=mobile&scenario=me-cover` 使用同一组件展示示例封面。
- 「关于 Peers Touch」入口与只读详情显示同一版本。生产端读取应用元数据，原型使用示例值；两边均不显示未接通的链接。
- 原型回归检查触顶下拉时身份区与下方内容一起移动，状态栏与底栏固定；横滑和普通滚动保留原行为。这项原型检查不代表生产端实现了相同下拉手势。

原型 Portal：`make run-prototype` → `/?site=mobile`。证据入口
`/?site=mobile&scenario=primary-continuity` 使用同一个产品界面：初始为已确认的空列表，
模拟一次无变化读回，再收到一条会话和一条动态。进度不会变成页面状态。
`scripts/check-primary-continuity.mjs` 验证逐帧清空/进度/位移、触摸切页、
动态滚动位置及文件选择前后几何，并输出 `continuity.json` 和真实渲染截图。
`me-cover-rest.png` 和 `me-cover-pulled.png` 使用 390px 手机内宽的亮色渲染。
相同手机内宽下，空态和有图都使用 390×195px 裁切；下拉 140px 手势时封面
伸到约 256px，松手回到 195px。头像在两种状态都以 34/34px 跨在下沿。
横滑和点按时外壳位移为 0px，动态返回保留 280px 滚动位置，消息和动态均从
「已确认空」直接变为一项。`check-layout.mjs` 在 554px 外部视口通过。
此处覆盖浏览器亮色原型；Native 网络恢复、缓存状态、物理设备手势与深色主题
仍需对应实现的验证。示例上传图仅用于验证裁切，不是默认封面。

重跑（在 Portal 已启动时）：

```bash
PROTOTYPE_BROWSER_CHANNEL=chrome \
PROTOTYPE_EVIDENCE_DIR=.trae/documents/mobile-primary-review \
node packages/prototypes/mobile/chat/scripts/check-primary-continuity.mjs
```

## 公开动态编辑

本人公开动态的「更多」中提供编辑。编辑层按需挂载，预填已发布正文；
保存只改正文，受众和附件不变，并提示公开旧版本可能仍留有副本。原型验证入口
与草稿交互；实际签名、失败重试和接收侧读回由
[Mobile Social](../social-parity/native-write-and-recovery-proposal.md) 的原生验收负责。

## 2026-11-08 Station Access Gate Contract Alignment

Owner 指出首启后的登录环节缺少真机访问门禁（Access Gate）：原型曾用一个自造的
「本机身份 + 通行密钥」表单，点「登录并继续」即无条件翻牌，与真机业务完全不符。
本次把原型门禁替换为与真机同构的 AccessDecision 状态机。

真机来源（逐行核对）：

- 合同：`model/domain/access_gate/access_gate.proto`（gate type 1–100、decision
  state 1–5、Station-owned `input_schema_json`）。
- 判定与提交：`apps/mobile/src/features/auth/authSession.ts`
  （`currentAccessGate` / `isLoginGate` / `isInviteCodeGate` /
  `isSchemaDrivenGate` / `advertisedCredentialChoices` / `parseGateFields` /
  `hasSchemaValue` / invite、login、schema 三类 submit）。
- 渲染分支顺序：`apps/mobile/src/features/auth/AccessGateHost.tsx`
  （recovery-only → invite → schema → login（广告驱动 quick/email tab）→
  unavailable）。
- 编排：`apps/mobile/src/runtimes/accessRuntime.ts`、`authRuntime.ts`
  （handshake、attempt、OAuth phase、recovery）。
- 真机 entry fixture 场景目录：`apps/mobile/src/App.tsx`。

原型实现（无 RPC，decision 用确定性 fixture 模拟，合同不模拟）：

- 新增 `src/app/accessGate.ts`：proto 同构常量与类型、全部判定纯函数、
  Station 绑定的 gate profile fixture、提交状态迁移、OAuth phase 序列、
  Station 隔离的 remembered email（localStorage，上限 12）。
- 新增 `src/app/AccessGateView.tsx`：分支顺序与真机一致，控件全部使用
  peers-ui（Button/Field/TextField/PasswordField/Checkbox/Select/NumberField/
  Segmented/BrandMark/Alert/Icon）。
- `Station.gateProfile` 按 Station 绑定门禁策略；松绿书屋=邮箱+OAuth，
  江边中继=邀请码→登录链，新增 Station 默认 full 凭据。
- 准入围栏：只有 GRANTED decision 能进入 shell；扫码关联走独立
  device-link 授权（`device-link/grant`），不经门禁链。无条件翻牌动作
  `auth/signIn` 已删除。
- 邀请码错误保留 decision 并内联报错（不切 recovery 面）；演示码
  `PEERS-2026` 推进到链上登录 gate，本身不授权。
- OAuth 本地相位机（starting → awaiting_provider → callback_received →
  exchanging → credential_delivery → active_session）与 cancel/restart/
  check-status 恢复；用户未启动时证据场景相位冻结。

14 个门禁场景可经 `?scenario=` 深链（与真机 entry fixture 词汇对齐）：
gate-login / gate-login-email / gate-login-oauth / gate-invite / gate-terms /
gate-custom / gate-unavailable / gate-blocked / gate-failed / gate-pending /
gate-session-expired / gate-login-failed / gate-oauth-progress /
gate-oauth-failed。新增 handshake（模拟 800ms decision 往返）。

证据：

- `check-layout.mjs` 新增门禁记录（handshake 后挂载、tabbar 不穿透、
  canLogin 空禁用/填齐启用、GRANTED 才进 shell、凭据广告差异、邀请码错误
  停留与推进、schema required 围栏、unavailable 零输入、recovery 三态零
  提交控件、session-expired 通知、login-failed 内联错误、OAuth 相位与取消、
  冻结相位跨定时器窗口不漂移）。
- 9 项变异验证（gate 根标记、canLogin 围栏、GRANTED 围栏、凭据广告、
  邀请码拒绝、schema required、unavailable 输入、recovery 提交控件、
  OAuth 冻结）均证明探针能拦，恢复后三视图口零缺陷。
- L2 截图 17 张（15 个门禁面 @390 + login @554/@1440），零横向溢出：
  `apps/mobile/src-tauri/target/prototype-layout/gates/`。
- boards `mobile-signout-signin` finalizer 改为完整门禁链（continue →
  handshake → 邮箱 tab → 填邮箱密码 → 授权），场景 OBSERVED。
- i18n：新增 60+ `mobile.auth.*` / `mobile.launch.continue` 词条，
  zh/en 对等，沿用真机词典原文；删除自造的 launch.identity/passkey 等 7 个
  孤儿键。

已知差异 / UNPROVEN：无真实浏览器跳转（OAuth 相位本地定时模拟）；无
secure storage（remembered email 用 localStorage）；无真实 Station RPC 与
schema 下发（字段由 fixture 提供）；不做 federation mesh 背景（移动 launch
面无此元素）；device-trust(6)/maintenance(7) 按真机事实走 unavailable，无
交互入口；PIN 不属移动门禁 gate，未造。原型只表达合同与交互，不构成 Native
准入验收。

## 当前消息布局与文件卡片

会话列表与生产端共用 Desktop 的 36px／6px 目录头像规格。未读数固定在
头像角上；第二行左侧消息预览超长时显示省略号，右侧时间始终单行。

文件详情已同步分页预览设计样本，PDF/文本/Office 显示页内导航，工作表显示
工作表与行列页；模拟字节和系统操作不构成产品证明。沿用当前详情关闭/卸载策略，
验证范围与未证明项见
[文件查看原型入口](../../../../domains/chat/lifecycle/prototype/README.md)。

当前待审范围为 Chat 消息阅读布局。左右使用等宽的 34px 头像列和 8px 列间距，
12px 视口内边距保持镜像；首条正文与头像顶边对齐，群聊名称占独立行。
连续消息行间隔 8px，消息组间隔 16px。正文、时间、回复和失败动作各自保留
所属区域，隐藏头像不会改变正文宽度。自己的头像与 Me 复用同一身份数据。
文件卡片移除浏览器默认边框，长文件名换行；键盘焦点显示 2px 品牌环。
详情关闭通过组件关闭生命周期恢复卡片焦点，关闭动画完成后卸载。

合同与证据：

- [消息布局合同](../../../../domains/chat/lifecycle/prototype/README.md)
- [截图对比](./evidence/20261025-message-layout/comparison.png)
- [几何与交互记录](./evidence/20261025-message-layout/message-layout.json)
- `evidence/20261025-message-layout/` 包含全部 42 张截图及六张视口/主题联系图。

现有 `check-layout.mjs` 增加消息布局检查模式。修正前的 18 个样本均出现几何
缺陷；当前 1440x1100、554x954、390x844 × 亮/暗主题共 42 个渲染样本通过，
覆盖单行、多行、连续消息、回复、文件、失败、unknown、恢复和长内容。
长文件名是明确标注的 CSS stress 注入，不能视为真实附件或完整本地化证明。
六组 touch/keyboard 路径通过文件打开、下载取消/重试、保存取消反馈、
Escape、关闭卸载、焦点恢复、键盘品牌环、消息 Retry 和 Check status。
故意移动正文 4px、破坏视口镜像内边距都会使同一几何检查失败。

页面异常与产品 console error 为零；Portal 的独立 `favicon.ico` 404 单列记录。
Mobile Vite 构建通过，TypeScript 整包检查仍被共享 ReactionChip/ReactionPicker
既有 `react/jsx-runtime` 与 `lucide-react` 解析错误阻塞，不能声明整包类型检查通过。

Frontend Tree Review：MessageContent 为 `virtualized content`，上限 200 行，
稳定 key 与 Shell-owned list memory 保留；详情为 `on-visit + none`。
没有新增页面、隐藏树、runtime 或缓存 owner，registry 无需改变生命周期。
L1/L2/L3 为当前原型证据；物理设备 touch、VoiceOver/TalkBack、200% 动态字号、
全 Shell 本地化、真实键盘、Native 文件操作和性能基准保持 `UNPROVEN`。
当前原型运行在本 worktree 的 `make run-prototype` / localhost:3200，供本次查看。
本修正尚未 Owner 确认，也不建立 Native 产品或文件验收结论。

重跑：

```bash
PROTOTYPE_MESSAGE_LAYOUT_ONLY=1 PROTOTYPE_BROWSER_CHANNEL=chrome \
PROTOTYPE_EVIDENCE_DIR=/tmp/pt-message-layout \
node packages/prototypes/mobile/chat/scripts/check-layout.mjs
```

## 2026-10-12 Interaction Review Reset

Current rendered review found blocking inconsistencies in avatar identity,
Chat loading, message anatomy, error ownership, touch geometry, Design Tokens,
and cross-module visual continuity. The prototype has therefore returned to
`drafting`; prior `pending-review` evidence remains historical and does not
authorize further production implementation.

The active gap register and proposed confirmation decisions are:

- [interaction-gap-register.md](./interaction-gap-register.md)

The Owner confirmed the revised executable prototype on 2026-10-12
(`USER-DECISION-20261012-MOBILE-PROTOTYPE-CONFIRMED`). Production
implementation must still run through the mounted production Plan and its
declared worktree; this confirmation does not authorize cross-worktree writes.

## 2026-10-12 Confirmed Interaction Revision

The accepted interaction baseline is now implemented in the executable
prototype:

- one shared semantic token source drives Mobile CSS variables and the antd
  adapter; `#667eea` is the authoritative light-theme action accent;
- light and dark review modes are available beside the evidence selector;
- people use circular image/fallback avatars and groups use rounded-square
  deterministic initials; loading and failed-source states keep stable
  geometry;
- the clean default journey contains no synthetic delivery failure;
- conversation first-load, cached-refresh, cached-error, empty, long-content,
  avatar-loading, avatar-fallback, thread first-load, older-history, route
  unavailable, failed delivery, and unknown-outcome states are directly
  addressable;
- one failed message owns one local Retry action; unknown delivery owns
  `Check status` and never offers blind Retry;
- incoming messages use sender clusters, one final `MetaRow`, and one avatar
  per cluster;
- pinned content uses one compact thread banner and a dedicated pinned-message
  page;
- Chat, Moments, Contacts, and Me now share the same header, row, avatar,
  surface, separator, and touch-target language.

Rendered evidence is under:

`docs/architecture/platform/client/mobile/prototype/evidence/20261012-interaction-revision/`

The evidence set contains 23 device captures and `visual-check.json`.
The agent opened and inspected the list/theme/loading/error contact sheet, the
thread/loading/history/unknown/pinned contact sheet, Moments, Contacts, Me,
conversation details, and both completed recovery captures.

Observed evidence:

- device geometry is 390 x 844 in every capture;
- visible prototype actions in the covered Chat paths meet the 44 px Mobile
  target; the machine output only reports antd's hidden 12 px input-clear
  implementation detail;
- default and recovery states contain zero legacy page-level delivery banners;
- failed delivery has exactly one message-local Retry owner;
- unknown delivery has exactly one message-local `Check status` owner;
- Retry and Check status both converge to delivered state and append the peer
  acknowledgement;
- light uses `#667eea`; dark uses the shared dark token projection;
- first-load skeletons preserve seven conversation rows; cached refresh/error
  retain all projected rows;
- the evidence run produced no page or console errors.

Frontend tree review:

- Surface: Mobile primary tabs, descriptor detail, message list, sheets.
- Alive policy: unchanged from the registry: primary tabs and details are
  `on-visit + none`; large content remains bounded/virtualized.
- Store/runtime ownership: unchanged; prototype evidence state is scaffolding
  outside the product tree.
- Registry update: not required because no lifetime, cache, or runtime owner
  changed.

The Owner accepted the interaction baseline with the remaining evidence cells
explicitly deferred:

- full-shell Chinese localization and one additional expansion locale;
- 200% dynamic type and VoiceOver/TalkBack order;
- real software keyboard, emoji/attachment/voice panel clearance and focus
  restoration;
- attachment/media failure recovery;
- native iOS/Android and production runtime evidence;
- the separate Call gaps recorded in MUX-12.

This confirmation establishes the production interaction reference. It does
not replace production implementation, exact-source runtime proof, or the
mounted Plan's execution controls.

## Scope

`mobile-chat` is the Mobile Shell baseline prototype. It is intentionally aligned with the current `apps/mobile` implementation instead of the removed single-page mobile chat mock.

The prototype covers:

- `MobileShell` primary tabs: Chat, Moments, Contacts, Settings.
- Access gate / station session context before the shell, including GitHub and
  Google OAuth progress.
- Chat list projection for Friend and Group conversations.
- Chat thread mode where the bottom tabbar is hidden and the composer owns the bottom safe area.
- Direct-conversation audio/video actions and a shell-owned call surface for
  outgoing, incoming, active audio/video, reconnecting, handled-elsewhere, and
  ended states.
- Contacts toolbar actions: create group and find people, matching `ContactsPage`.
- Group creation with initial members and friend request search/send affordances.
- Moments feed/composer/reaction/comment surfaces.
- Me/profile and selected-only settings details.
- Evidence scenarios for Station identity mismatch, OAuth expiry, session
  revocation, unknown write outcome, ledger capacity, and restored drafts.
- The Mobile Social Desktop Parity amendment: Home/Explore, Search/Profile,
  Circles, full Audience selection, Feed-local comments, temporary media overlays,
  composer and private trust/recovery states.
- Cross-platform `CHAT-CRAFT-J01` delivery failure and recovery, backed by the
  shared fixture at `packages/prototypes/shared/chat-journey.ts`.

## 2026-10-08 Station Entry Amendment

The Owner rejected the oversized logo, framed Station card, detached add
button, and dominant offline recovery card on the physical Android entry
surface. The confirmed Station entry contract is now:

```yaml
surface: mobile.station.entry
scenario: compact-station-selection
given:
  - the app is in station-selection
  - Station history may be empty
  - device connectivity may be offline
when:
  - the user enters or selects one Station
then:
  - one composite address field owns protocol, host and add
  - one primary action opens the selected Station
  - offline recovery remains actionable without becoming a second page
visual_invariants:
  - brand mark is 52px and does not create a hero region
  - no outer Station card frames the task
  - address field and primary action share one content rail
  - offline recovery is at most 112px tall and does not overlap the task
forbidden:
  - oversized centered logo
  - nested card treatment
  - independently bordered protocol control
  - detached square add button
  - recovery surface occupying the lower third of the viewport
evidence:
  - prototype layout captures
  - physical Android screenshot
```

`?scenario=station-offline` exposes the compact recovery state. Production and
prototype keep the pre-shell tree `on-visit + none`; no page lifetime or
runtime owner changes.

## 2026-10-06 Mobile Social Parity Amendment

The previously confirmed Mobile Shell baseline remains historical evidence. The
material Social amendment was confirmed by the Owner on 2026-10-06 and may now
serve as the UI/interaction reference for implementation planning.

Design source:

- `../social-parity/README.md`
- `../social-parity/prototype/README.md`

The amendment adds direct scenarios:

- `social-parity`
- `social-content-types`
- `social-private-pending`
- `social-recovery-required`
- `social-source-unavailable`
- `social-revoked`

Portal build and Mobile prototype build pass. L2/L3 captured 35 inspected Social
states and 6 density/continuity assertions at 390x844 and 1440x1100 with zero geometry,
overflow, unexpected clipping, continuity or console defects. Evidence lives under
`../social-parity/prototype/evidence-l2/`. Prototype evidence does not establish
Native, Station, crypto, lifecycle or cross-platform readiness.

Owner confirmation covers the current Social UI and interaction behavior only.

## Source Alignment

| Prototype surface | Product source |
|---|---|
| Shell tabs and tabbar badge behavior | `apps/mobile/src/components/MobileShell.tsx` |
| Chat list, thread, action surface boundaries | `apps/mobile/src/pages/ChatPage.tsx` |
| Friend conversation projection | `apps/mobile/src/features/social/socialProjection.ts` |
| Group conversation projection | `apps/mobile/src/features/group/groupProjection.ts` |
| Find people and create group | `apps/mobile/src/pages/ContactsPage.tsx` |
| Access gate launch state | `apps/mobile/src/App.tsx`, `apps/mobile/src/features/auth/AccessGateHost.tsx` |
| OAuth progress and recovery | MS-C03 / MS-J01 / MS-PA03 / MS-PA25 |
| Moments feed and composer | MS-C08 / MS-J05 / MS-PA11 / MS-PA20 / MS-PA23 |
| Me and settings details | MS-C09 / MS-J06 / MS-PA12 / MS-PA21 |
| Runtime recovery sheets | MS-C10 / MS-J07 / MS-PA08 / MS-PA23 / MS-PA26 |
| One-to-one call surface | MS-C12 / MS-J03 / MS-PA30 / MS-PA31 |
| Deferred/local-only affordances | MS-C11, MS-C13, MS-C14 / MS-PA22 / MS-PA27 |

## Run

Use the unified Prototype Portal:

```bash
make run-prototype
```

Then switch the Portal site selector to `mobile` and open `Mobile Shell`.

For parallel prototype development in another worktree:

```bash
make -w run-prototype
```

## Evidence Controls

The out-of-device `Evidence scenario` selector exposes:

- default journey;
- Chat delivery recovery;
- Station removal confirmation;
- Station identity mismatch;
- OAuth expired;
- session revoked;
- unknown write outcome;
- command ledger full;
- restored draft.
- one-to-one call states: outgoing audio, incoming video, active audio/video,
  reconnecting, handled elsewhere, and ended.

These controls are Prototype Portal scaffolding. Each selected state renders a
realistic product recovery surface inside the device frame.
Each state is also directly reproducible from the standalone prototype with
`?scenario=<scenario-id>`.
The default journey also includes Station removal confirmation, enabled Direct
audio/video call actions, disabled WeChat, and device-only message flag copy.

### 2026-10-12 One-To-One Call Contract Sync

Mobile Call is no longer represented as a disabled future affordance. Direct
conversation headers expose separate labeled audio and video actions. The call
surface is mounted by `MobileShell`, outside the Chat page tree, so navigation
cannot silently destroy its state. The underlying conversation remains the
context owner while the modal call surface owns focus and controls.

State evidence is directly addressable:

- `?scenario=call-outgoing-audio`
- `?scenario=call-incoming-video`
- `?scenario=call-active-audio`
- `?scenario=call-active-video`
- `?scenario=call-reconnecting`
- `?scenario=call-handled-elsewhere`
- `?scenario=call-ended`

Verification:

- TypeScript `--noEmit` passes for the Mobile prototype package.
- `scripts/check-call-states.py` passes all seven states at 430px, the active
  video state at 1440px, and four L3 paths: cancel, accept/control/end,
  handled-elsewhere dismissal, and Default journey -> Direct -> audio call.
- Ten screenshots and the machine-readable result are under
  `apps/mobile/src-tauri/target/prototype-call-states/`; the agent opened and
  inspected outgoing, incoming, active video, reconnecting,
  handled-elsewhere, ended, and Direct-entry captures.
- Prototype Portal at `http://localhost:3200/` discovered the current
  `pending-review` manifest, rendered `call-active-video` inside Mobile Shell,
  kept the call surface inside the device bounds, and accepted the Mute
  interaction without horizontal overflow.
- The existing Portal layout regression produced 54 captures across 1440px,
  554px, and 390px with zero geometry defects.
- Call controls meet the prototype's 44px target check, the overlay remains
  inside the device shell, no horizontal overflow or new page/console error is
  present. The existing antd `List` deprecation warning is recorded separately.

This amendment is `pending-review`. It proves browser interaction intent only.
Native iOS media, production styling/i18n, permission and device selection,
direct/TURN routing, reconnect/cleanup, cross-Station behavior, and exact-source
Desktop/Mobile arbitration remain `UNPROVEN` under MS-PA30/MS-PA31.

### 2026-10-11 Chat Delivery Recovery

`?scenario=chat-delivery-recovery` opens the shared `CHAT-CRAFT-J01` Release
Room directly inside the standard `ChatThread`. The failed outgoing message
remains in context, the recovery surface explains that the encrypted payload is
stored locally, and Retry moves the message through sending to delivered before
appending the peer acknowledgement. The recovery path reuses the existing
thread; it does not replace the action sheet, composer, pinned tab, details
panel, or any other Chat feature.

Craft evidence:

- Positive calibration: touch-first recovery, preserved conversation context,
  local feedback, and no false delivery success.
- Negative calibration: no phone-width right drawer, global error page,
  decorative motion, or color-only state.
- L2: 1440px Portal frame and 430px Chinese direct render were opened; content,
  composer, recovery action, and device frame do not overlap or overflow.
- L3: touch/click Retry completes failed → sending → delivered and peer
  acknowledgement; reduced-motion mode remains understandable.
- L4: new controls have accessible names, the primary recovery target is
  44px high, no console/page errors were observed, and local lab metrics were
  `CLS=0.0128`, `LCP=188ms`.
- Evidence root:
  `~/.peers-touch/dev/workspaces/48035cb460a725a5/evidence/chat-craft/20261011/`.
- `UNPROVEN`: native iOS/Android, VoiceOver/TalkBack device proof, real
  Station/Relay delivery, and production field performance.

This amendment is `pending-review`. Earlier confirmed prototype history does
not confer confirmation on the changed Chat Journey.

### 2026-11-01 Reaction Emoji Action Sheet Fit (increment 36)

The message action-sheet reaction surfaces had a clipping defect: the quick
reaction row used fixed 40px cells inside a hidden horizontal scroll, so the
last quick emoji was pushed under the more (···) button and the eighth sat
off-sheet; the full grid's internal `max-height: 200px` scroll cap also hid
rows. Contract after the fix:

- Quick row: eight reactions + the fixed ··· button all visible at every
  device width. Cells `flex: 1 1 0; min-width: 0` (no fixed width, no internal
  scroll); the ··· tile keeps its fixed 40px. Cells never overlap ··· and stay
  at or above the 24px touch floor.
- Full grid (`···`): all 40 emojis lay out in 8 columns × 5 rows with no
  internal scroll — the action sheet (`max-height: 85vh`) remains the only
  scroll container.
- Gate: `PROTOTYPE_EMOJI_ACTION_SHEET_ONLY=1 node packages/prototypes/mobile/chat/scripts/check-layout.mjs`
  (`emoji-action-sheet.mjs`), three viewports (1440/554/390), zero defects;
  evidence `emoji-action-sheet.json`.

### 2026-09-19 Message Action Semantics

The confirmed Mobile Chat action sheet now keeps the four MS-D20 actions
distinct: Forward, Recall, Delete for me, and role-gated Remove for group.
Forward retains the bounded destination picker; Delete for me removes only the
current actor's mock projection; moderation leaves an explicit shared
tombstone. This is prototype behavior only and does not establish native or
Station proof.

The prototype package build passes. Fresh L2/L3 visual evidence for these
action-sheet states remains `UNPROVEN` until the Portal render checks are run.

### 2026-10-08 Settings Owner Parity

The confirmed Me/Settings prototype mirrors the selected-only Mobile Settings
tree and its existing owners: Station Profile/privacy and Notification
preferences, Social blocked users, device appearance/language/storage, Station
selection, and session logout. Summary and detail identity now remain
human-readable; raw PTIDs and Station URLs are not used as primary identity.
Ownerless Safety Number, Chat Background, and Encryption surfaces are explicitly
unavailable instead of presenting invented configuration or an "Active" claim.

The Mobile Shell preview opens Account Info, Notifications, Privacy & Security,
Blocked Users, and Chat Settings as selected-only details. Editable details
keep their draft until saved or discarded; saving Account Info updates the same
identity shown on Me. The preview uses local samples for settings and images.
Notification Center and native Recovery Backup are not covered by this preview.
Native foreground proof remains owned by `MWPU-07-SETTINGS`.

The current cover geometry and image editing controls are defined in
[「我的」封面](#一级页连续性与我的封面) above. The earlier compact cover layout
no longer describes the Mobile Product prototype.

Evidence captured on 2026-08-27 at the Portal mobile preview:

| Layer | Scenario | Evidence |
|---|---|---|
| L2 | Station identity mismatch | `tmp/evidence/mobile-shell/prototype/20260827/station-identity-mismatch.jpg` |
| L2 | OAuth expired | `tmp/evidence/mobile-shell/prototype/20260827/oauth-expired.jpg` |
| L2 | Session revoked | `tmp/evidence/mobile-shell/prototype/20260827/session-revoked.jpg` |
| L2 | Unknown write outcome | `tmp/evidence/mobile-shell/prototype/20260827/unknown-write.jpg` |
| L2 | Command ledger full | `tmp/evidence/mobile-shell/prototype/20260827/ledger-full.jpg` |
| L2 | Draft restored | `tmp/evidence/mobile-shell/prototype/20260827/draft-restored.jpg` |
| L2 | Station removal confirmation | `tmp/evidence/mobile-shell/prototype/20260827/station-removal.jpg` |
| L3 | Recovery actions | Scenario selector reached every state; Station/OAuth recovery returned to the correct pre-shell surface; unknown/ledger actions returned to readable Shell; Continue editing opened the conversation thread |
| L3 | Deferred/local-only actions | Chat thread contains Chat/Pinned only; Direct call is enabled, WeChat/Docs remain disabled or absent, and message action reads “Flag on this device” |

### 2026-09-12 Social And Recovery Samples

The previously confirmed baseline is unchanged. The following additions express
the accepted MS-J03/MS-J04/MS-J07 failure and relationship semantics; they are
not newly confirmed or landed by this source update.

| Scenario ID | Sample |
|---|---|
| `social-unavailable` | Unavailable Chat/Contacts, lifecycle Retry with explicit pending and failure outcomes, and independently accessible Me |
| `social-detail-unavailable` | Conversation route keeps Back and one centered lifecycle Retry without stacked global notices |
| `find-people-no-membership` | Separate handle and Federation fields; no active membership disables Send Request |
| `find-people-member` | Request admission, pending/unknown outcome, and accepted contact without implicit conversation creation |
| `contact-direct` | Contact-to-Message preparation, failure/Retry, and explicit Direct readiness opening an empty thread |
| `request-unknown` | One retained intent; Check Status does not admit another Send |

The out-of-device `Controlled Social demo transitions` panel resolves pending
prototype actions. It never simulates a network callback automatically or
provides Station evidence. State is in memory and resets with the scenario.

Integrator verification:

- `make run-prototype` served the bound `peers-social` worktree; the Portal's
  selected Live Preview was `Mobile Shell`.
- `pnpm --dir packages/prototypes/mobile/chat build --configLoader runner`
  built successfully; the existing large-chunk warning remains.
- L3 browser interaction at a 554 x 954 viewport verified unavailable/Retry
  failure and Me navigation, no-membership Send suppression, a single request
  progressing through unknown/Check Status/pending/accepted, Friends rather than
  Sent after acceptance, and Message/preparing/failure/Retry/ready/empty thread.
- Unavailable Chat/Contacts now own one centered route recovery surface. The
  lifecycle Retry moved into that surface; unrelated tabs and background
  reconciliation no longer receive a second stacked global notice.
- The IDE screenshot tool remained unavailable. Local Playwright subsequently
  captured the actual Portal and removed that tooling blocker.
- Inspected screenshots exposed compressed preview width, clipped Contact Info
  after Direct failure, and the fixed scenario label covering the preview.
  Portal responsive layout, Mobile detail flex sizing, narrow workbench padding,
  and normal-flow scenario labels correct those issues without changing any
  page lifetime or production behavior.
- The repeatable render check passes 48 states at 1440x1100, 554x954, and
  390x844. Phone previews measure 390px, 390px, and 324px respectively.
  It checks geometry, page overflow, unclipped Info rows, scenario non-overlap,
  tab geometry, sheet focus containment/Escape, retained request intent, and
  explicit Direct success/failure. Screenshots under
  `apps/mobile/src-tauri/target/prototype-layout-final/` were opened and
  inspected, including `390-member.png` and `390-direct-info-scrolled.png`.
- The current prototype is light-only; there is no dark-theme implementation
  to claim tested. Portal type-check/build and Mobile prototype build pass;
  existing large-chunk warnings remain.

Run the prototype-only regression against an already running Portal:

```bash
PROTOTYPE_URL=http://localhost:3200 \
node packages/prototypes/mobile/chat/scripts/check-layout.mjs
```

The script uses the repository's existing Playwright dependency installed with
the Desktop development toolchain. It creates and closes its own headless
browser; it never connects to Station or native apps. `PROTOTYPE_EVIDENCE_DIR`
optionally selects output; the default is ignored Mobile target output.
It is a render regression, not an Acceptance product Gate.

Known Social-transition sample limits: one Federation and one mutable request;
multi-scope selection, inbound Accept/Reject, and durable restart recovery are
not covered. The separate long-list samples below add read-only request
collections, not more command owners. The older
`unknown-write` message sample is unchanged. Shared UI Identity and its Social
module contract govern these samples; native Mobile behavior remains separately
unproven. Render verification does not confirm the additions or establish full
pixel parity with native Mobile.

### 2026-10-08 Auth Entry Density

Desktop/shared Auth is the visual source for Mobile Auth. The prototype and
production now share the exact Desktop 512x512 icon, one dominant 400px-wide
card with 8px radius, a compact 44x44 horizontal brand header, segmented login
mode, and the same GitHub/Google action hierarchy. Login modes render their
actual content height instead of reserving the tallest form height. The
Mobile-only wordmark and `PEERS TOUCH MOBILE` kicker remain removed. Station
context uses a friendly label instead of a raw host/URL, and known login gates
use localized client copy instead of unlocalized Station descriptions.

`?scenario=session-revoked` renders the expired-session notice inside the Auth
card. It does not mount a second recovery panel or cover the sign-in controls.
`check-layout.mjs` now asserts one Auth card, brand containment, exact logo
geometry, zero brand-to-card gap, no duplicate recovery, no Mobile kicker, no
raw Station address, no vertical overflow, and a card height no greater than
76% of the available Auth viewport.

Current-source verification:

- all 57 captures pass at 1440x1100, 554x954, and 390x844 with zero defects;
- 390x844 expired-session geometry proves one card at 514px high inside a
  720px Auth viewport, a 44x44 logo, zero gap/overlap, no kicker, no raw
  Station address, and no viewport overflow;
- the physical Android build must preserve the same compact hierarchy at its
  320 CSS px viewport before Auth entry work is considered complete.

The native expired-session state was not recreated by mutating retained client
state. Its production composition is covered by focused tests and the direct
prototype scenario. Android and iOS lifecycle proof remains separate from
prototype evidence under MS-D26.

### 2026-09-12 Long-List Sample

`?scenario=long-lists` adds 240 conversations, 240 contacts, and 480
variable-height messages. The selected page alone mounts; Shell-owned bounded
presentation metadata restores queries and identity/offset anchors.
Previous/Next traverse overlapping windows, Latest returns to the tail, and
submitted sample search pages through history before materializing a selected
older message. This expresses the accepted W6A traversal contract; it does
not supply Station data or native indexed-search evidence.

Integrator checks:

- `node packages/prototypes/mobile/chat/scripts/check-long-lists.mjs` passes
  at 1440x1100, 554x954, and 390x844 against the existing Make Portal.
  Each run reaches all 240 conversations, 240 contacts, and 480 messages and
  search results with bounded mounted rows. Return anchors, older-reader
  stability, live-tail following, selected-only pages, empty search, and the
  inherited Social/recovery scenarios pass without browser errors or overflow.
- The Mobile prototype build passes with its existing large-chunk warning.
- Light-theme images in ignored
  `apps/mobile/src-tauri/target/prototype-long-lists/` were opened:
  `1440-conversations.png`, `1440-older-target.png`, `390-search.png`, and
  `390-empty.png`. Search text remains within the narrow rail; the older target
  is visible above the composer; empty/list content does not overlap the
  tabbar. These images do not establish full pixel parity.

The added sample is not Owner-confirmed or landed. The next subsection extends
its request/member and controlled-search coverage. Native search,
full production pixel parity, and physical-device performance remain
outside this prototype evidence.

### 2026-09-12 Request, Member, And Search Samples

`long-lists` now also contains 240 pending requests with explicit incoming or
outgoing direction and 240 group members. Both reuse `PrototypeListWindow`,
mount at most 100 rows, and restore query/window/identity anchors after tab or
detail return. Sample-only group mutations remain unavailable.

`search-controlled` exposes explicit loading, error, same-query Retry, results,
and empty outcomes through controls outside the device. One current ticket and
one discarded ticket carry owner/revision identity; completion from an edited,
cleared, closed, or previous search instance cannot publish into the active
view. Query and result anchors use the existing bounded Shell presentation
memory. There is no timer-driven response, Station call, or native traffic.

Integrator verification against the retained Make Portal:

- `check-residual-parity.mjs`: 40 assertions pass at 390x844 and 1440x1100;
  every request/member row is reachable, with at most 100 mounted rows.
  `apps/mobile/src-tauri/target/prototype-residual-parity/results.json`,
  produced at `2026-09-12T14:27:37Z`, records 26 light-theme captures, no browser
  errors, and no prohibited traffic.
- `check-layout.mjs`: all 48 captures at 390x844, 554x954, and 1440x1100 have
  zero geometry defects in
  `apps/mobile/src-tauri/target/prototype-layout-post-sync/captures.json`
  (`2026-09-12T14:27:33Z`). The runner now avoids clicking an already-selected
  Portal site, which previously stole sheet focus. Both Tab containment
  assertions and Escape behavior remain checked.
- `check-long-lists.mjs`: a post-integration rerun passes at all three
  viewports, traversing 240 conversations, 240 contacts, 480 messages, and 480
  search results with the existing return-anchor and live-tail assertions.
- Mobile prototype build passes; its existing large-chunk warning remains.
  Each browser runner closes its own browser and retains the Make Portal.
- Opened L2 images include residual-parity `1440-members-first.png`,
  `1440-search-loading.png`, and `390-search-error.png`, plus post-sync
  `390-member.png`. The member list remains scrollable, search retains its
  query during loading/failure, Retry is visible, and the narrow sheet keeps
  its fields and primary action inside the preview.

Frontend tree review: the existing Mobile bounded-content registry row still
governs these surfaces. Only the active tab/detail/search tree mounts
(`on-visit + none` plus bounded content); Shell memory retains presentation
metadata, not business freshness. No production lifetime or registry status
changed. Native timing, retained-history memory bounds, full pixel parity, and
Owner confirmation remain gaps.

Run the added regression against an already running Portal:

```bash
PROTOTYPE_URL=http://localhost:3262 \
node packages/prototypes/mobile/chat/scripts/check-residual-parity.mjs
```

## Acceptance Notes

- **Unified device Search, 2026-10-23:** four primary header actions and Chat
  History Search enter one full-height Shell detail. Message/attachment-name/
  function filters, explicit conversation scope, original message/thread focus
  and returning input are represented in `src/pages/SearchPage.tsx`. Portal
  touch checks cover these routes plus dark/narrow, loading and error/retry.
  Shell owns the sample message snapshot used by Chat, thread replies and
  Search. Sending, editing and hiding survive selected-page unmounts; search
  entry/exit fences controlled tickets. A thread entered manually from a
  Search-opened message returns to that message before returning to Search.
  The migrated long-list script traverses all 480 scoped results at three
  viewports, retains original-reader/live-tail anchors, and checks sent-message
  remount, scope isolation, cross-conversation original opening, hide
  revalidation and thread-reply remount. The residual script passes 40 checks
  at two viewports, including discarded query/close/remount completions.
  Approved generated portraits are blocked offline in the residual check and
  reported separately from prohibited business/external traffic.
  Fresh touch screenshots and seven-group result:
  `/tmp/mobile-search-prototype-continuity-20261023/`; long-list and residual
  screenshots remain in their external runtime target directories.
  Native Android/iOS behavior, account fencing and complete localization remain
  unproven; sample rendering does not establish production readiness.
- **W6A long-list sample: source/render synchronized for the covered subset.**
  Previous/Next, search paging, older-history anchors, large request/member
  collections, and controlled search loading/failure/retry now have repeatable
  prototype evidence above. These sample gaps are no longer `UNSYNCED`;
  native search and full production parity remain unproven. The existing
  baseline remains confirmed; these additions are not self-confirmed or landed.
  Prototype evidence is not native communication or AS-14 proof.
- The previously confirmed happy-path interaction remains the baseline.
- The recovery-state amendment has fresh L2/L3 evidence and was confirmed by
  the Owner on 2026-08-27.
- Prototype confirmation covers the intended flow and UI behavior only.
- Real `apps/mobile` iOS/Android runtime acceptance remains `UNPROVEN` and is
  required by `../acceptance-matrix.md` before production readiness.
- The prototype must not introduce a phone-width right drawer for conversation actions. Mobile action surfaces use bottom sheets or dedicated pages.

## 2026-12-05 · 单 Agent 可执行 Web 原型

本轮在同一个 Mobile Product 内加入第四个 Agent 主入口，范围来自
[`agent-capability-design.md` §10.1](../agent-capability-design.md#101-本轮可执行原型合同2026-12-05)。
只表达单 Agent 的桌面已有能力；没有编排入口。用户已确认内置个人助手
Peer / 小派、当前用户 scope 和两端呈现分工，本次增量已完成开发与独立复验，
进入 `pending-review`；当前可执行原型尚未记为用户已确认或原生已落地。
手机默认与小派工作，并通过同一对话请求创建、调整个人 Agent、绑定能力和安排
任务；复杂编辑器仍由 Desktop 提供。既有确认范围保留，不代表原生 Agent 已落地。

完整界面 Owner 是 `packages/ui/composite/src/mobile-agent/MobileAgentSurface.tsx`，
浮层与样式在同目录。`src/app/AgentScreen.tsx` 是样例状态 adapter，
`MobileAppView.tsx` 把它挂在已有 Activity 主导航中。完整 UI 由公共按钮、
字段、文件选择、模型选择、Markdown、TurnTranscript、ScrollArea 和
BottomSheet 组成。没有为手机再造皮肤。尚无生产 adapter，因此完整呈现
映射不得登记成生产已接线或 `landed`。

原型源码随选定的 linked worktree 开发，位于 `packages/prototypes/mobile/chat/`；
正式查看入口是仓库的 Prototype Portal：`make -w run-prototype` →
Frontend Eles → 手机原型 → Agent。深链为
`?site=frontend-eles&eles=mobile`。`MobileFrame` 直接加载同一个 `MobileApp`，
不加载导出 HTML，也不另建手机界面。
Archive 的 `?site=mobile&scenario=agent` 只作为受控场景入口；场景选择器提供首次空态、
审批、过期、澄清、离线、缺模型、附件失败、资料冲突、长名称与提交结果待确认。
正式 Portal 也支持在上述深链追加 `&scenario=agent-directory`、
`agent-scope-denied` 或 `agent-profile-conflict`；状态注入仍作用于同一个 MobileApp。
添加文件使用公共系统 picker；上传、模型执行及状态读回是明确的样例动作。
原生拍照与系统分享保留禁用态和具体原因。

前一版 Web 检查覆盖创建草稿隔离、创建后留在同一资料页、资料保存和删除；
发送、过程、停止确认；输入框上方默认折叠、宽度不超过 85% 的叠加队列，
同框编辑、向上箭头插队与长按排序；真实文件选择与失败重试；
澄清、一次允许、拒绝和过期后新操作身份；成果版本预览与实际下载字节；
话题改名、归档恢复、删除和资料冲突；离线、待确认与跨主入口草稿保持。
布局检查覆盖 320 / 390 / 430px、桌面外框、深浅主题、缩小键盘视口、
reduced motion 与浮层关闭后的焦点返回。已有通过项复用，只重验被改动影响的项。

原型版本由本 worktree 的 Git 源码承载。导出的独立 HTML 只是静态副本，
不能代替正式原型入口、源码和开发流程。当前正式入口已实测 Agent 首页、
打开话题及返回保留草稿；记录位于本 worktree 的
`.local/prototype-evidence/mobile-agent/portal-entry-check.json`。
同目录的 `web-sample-evidence/` 保留已完成的样例检查和下载版本，
`construction-review/` 保留高保真前的独立准入及 40 项状态检查。
这些记录只证明各自实际执行的检查，不倒填上一轮缺失的研发流程步骤。
本次默认内置身份、对话变更预览、原对象结果入口、账号 scope 拒绝和版本冲突
已在正式 Portal 增量检查。首轮记录在同目录的 `peer/`：`portal-checks.json`、
`states-checks.json`、`visual-checks.json` 绑定当轮源码文件摘要。6 组浏览器检查
覆盖默认入口、连续创建/调整/共享资料绑定、提醒完整生命周期、越界/版本冲突/
重复确认、拒绝/非法时间/尚未接入请求，以及 320/390/430px、深浅主题、
reduced motion、短视口和浮层焦点返回。现有 17 项永久回归测试在
`src/app/agent-management.test.ts`，运行 `pnpm --dir packages/prototypes/mobile/chat test`。
每张截图从真实 Portal 全屏查看采集；旧手动 Profile 表单、保存和删除入口已移除。
独立复审发现“资料调整跳离原话题”和“改时隐式恢复已暂停提醒”两项缺陷，
分别在原 reducer 与任务应用 Owner 修正。新增两项永久测试和
`closure-checks.json` 的两条真实 Portal 复验，证明新话题中的结果调整、草稿、
附件保持，以及暂停提醒改时后仍暂停、明确恢复后才启用。首轮失败评审保留在
`final-independent-review.md`，修复后的独立结论另存，不把旧证据改成当前通过。
`final-closure-review.md` / `.json` 独立确认两项缺陷已关闭，并独立重跑 17 项
测试通过；L1 原型准入保持 `admitted=true`。原设计 §10.1 记录首轮 15 项检查，
本次另补两项缺陷回归。当前源码完成核对由 `completion-review.md` 记录。
全量 UI authority 校验的 Desktop 历史确认过期仍是 `FAIL`；
`global-surface-baseline.json` 证明其 HEAD 与当前输入相同、本次未改这些输入，
这项非本轮缺口未被报告为通过。
原型主导航保留原 Activity 生命周期，样例计时由 adapter 持有；这不证明原生
后台任务、跨账号服务端权限或真实跨端写回。真实屏幕阅读器、常见长会话性能
及网络提交幂等仍需后续产品证据，未用浏览器样例提升其结论。
原生权限、VoiceOver / TalkBack、真实跨端工作、后台恢复与系统分享继续
`UNPROVEN`，Web 样例证据不替代 Mobile 产品验收。

## 跨主机查看 Agent 入口

### 顶栏搜索字体

消息、联系人、动态、圈友和 Agent 顶栏均使用公共 navigation TextField：
占位、输入与取消显示同一 UI 字体、14px / 21px / 400。Agent 搜索结果标题
14px / 600，分组、摘要、初始提示与空态说明 12px / 18px，取共享 typography 角色。
原 input 保留 ref、ARIA、选区与组合输入；原生 16px 字号由控件的文字视口呈现
为 14px，补偿宽高以保留至少 44px 真实输入目标。外框仍为 28px，顶部轨道 52px。
这些 Web 呈现检查不能证明 iOS 原生键盘缩放或系统选区表现。

远端 Shell 与查看者浏览器的 `localhost` 可能属于两台机器。此前 Linux
`localhost:3201` 的通过记录不能证明 Mac 同号端口显示相同原型；实际查看者
浏览器打开的是 `work/peers-android-next`，只有消息、动态、我的三个入口。

使用现有授权启动项 `VITE_PROTOTYPE_HOST=0.0.0.0 make run-prototype`，
取当前服务的 Network 地址或已建立的转发地址，追加
`?site=frontend-eles&eles=mobile&scenario=agent-directory`。
在查看者浏览器先核对 `Serving worktree` 为本次 `feat/peers-agent` 与正确根目录，
再核对四个底部入口及 Agent 列表。不要把同号端口当成同一服务，
也不要在交付说明中把仅本机有效的 loopback 地址当成跨主机入口。

本次实际查看者浏览器已读回正确工作树、四个主入口和小派、workspace-runner、
archivist、review-bot 目录行。浏览器控制工具的普通入口点击与截图发生超时；
这些交互没有标为通过。原型 UI 源码保持不变，修复位于启动监听与交付地址。
执行规则见
[服务工作树绑定知识](../../../../../knowledge/pitfalls/prototype-evidence-must-bind-serving-worktree.md)。

## 2026-12-07 Agent 工作过程层次修正

本轮按用户提供的 TRAE Mobile 展开与抽屉参考调整共享呈现：
`MobileAgentProcess` 保留公开说明和原序短操作入口，点击后由既有
`MobileAgentLayers` / `BottomSheet` 显示确切调用详情。旧的逐行
Collapsible、展开 Set 和泛化 `ol` 缩进样式已删除；不合成批次或推理。
关闭恢复原入口焦点、阅读、外层折叠和草稿，子调用仍在同一抽屉内查看。

在 `feat/peers-agent` 的 Portal `3202` 上完成 Chromium 与 WebKit 各
27 组实操，覆盖 390px 深浅主题与 320px 窄短屏；类型、Portal 构建及
51 项源码回归通过。交付证据保存在工作区
`deliverables/mobile-agent-process-drawer-20261207/`，未写入原型源码。
当前仍为共享 Web 草稿。canonical pre-edit context 的 Mobile
`uiSurfaces=[]`，反馈 Intake 返回 `UI_SURFACE_SELECTION_REQUIRED`；
尚无完整界面生产准入、原生 Agent adapter 或安装版验证。

## 2026-12-07 请求输入与抽屉比例修正

本轮把调整对象合入动作标题，正文以四行输入为主体，辅助提示紧贴输入。
空文、填入、长文与清空保持同一抽屉高度，长文在输入内滚动。
长对象名单行省略并保留完整名称，关闭按钮不受标题长度影响。
短屏正文改由自然块流承载，公共对称滚动留位继续生效，footer 保持可操作。

当前 Portal 3202 的 WebKit 完成 19 组实操，覆盖 390px 深浅主题、
320px 窄短屏、缩短可用视口、长名称、空白禁用、关闭返回、来源草稿、
目标预览和提醒创建。类型检查与原型构建通过；构建仍有大 chunk 提示，
本轮不据此宣称性能通过。已查看的截图与实操结果保存在工作区
`deliverables/mobile-request-proportion-20261207/`。
本轮仍为共享 Web 原型修正；原生 Agent adapter、OS 键盘及正式验收未执行。
完整界面 `uiSurfaces=[]`，canonical UI feedback Intake 的映射缺口未提升为通过。
