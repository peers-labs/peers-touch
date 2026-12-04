# 飞书助手 — 原型

> **Status**: agent-admitted（真实生产接入证据仍未完成）
> **Version**: v1.8
> **Created**: 2026-10-18 · **Updated**: 2026-12-03
> **Owner**: Agent / Channel

## 本轮绑定界面

新增和更换应用认证的唯一呈现在 `packages/ui/composite/src/channels/LarkBindingSurface.tsx`。
当前原型宿主为
`packages/prototypes/shared/ui-system/settings/sections/LarkBindingPrototype.tsx`，
由北极星设置中的 `ChannelsSections.tsx` 挂载；宿主只提供模拟状态与动作。
生产宿主为 `apps/desktop/src/components/settings/channels/ChannelProvisioningPanel.tsx`，
名单新增和详情更换入口均调用它，认证、校验与任务动作由 `useLarkBinding.ts` 接线。
完整界面登记在总账的 `desktop-lark-binding`，源码确认以该记录为准。

入口为 Frontend Eles → 桌面原型 → 设置 → 通道 → 飞书。
旧 Desktop Shell 的 `LarkChannels.tsx` 不作为本次新增 Dialog 的视觉或接线依据。
连接名单、默认响应 Agent、会话偏好、自动化和个人授权仍由
[交互合同](../experience-contract.md)约束；本轮只调整应用绑定。

新建／已有应用使用等宽分段，表单为同一 Field 列，间隔 16px；
Dialog 宽度 480px；账号应用选择高度 360px，直接凭据表单高度 448px，
登录和结果按内容取高，均受公共视口上限约束；内容上下余量紧凑、对称。
Tab 位于公共 Dialog 的固定说明区；标题、Tab 与 footer 均不随字段、校验、
错误或内容滚动移动，长内容只在 body 中滚动。
认证方式独立选择 App Secret 或 Client Assertion，后者不收取 Secret 或短期 token。
账号行的登录按钮打开二维码浮层，浮层在母 Dialog 右侧与其底边对齐，原表单保留。
公共 Popover 的定位锚点指向母 Dialog，按钮仍负责触发、外部关闭和焦点恢复。
窄窗口内移到可见范围；定位跟随母 Dialog 的入场、尺寸和滚动。收起浮层不取消登录，
再次打开沿用同一码；手机确认和账号读取继续在浮层反馈，登录完成后自动收起。
扫码完成后隐藏二维码；准备应用、等待管理员、等待身份、重新授权、
就绪、失败、过期和取消分别给出可执行动作。等待身份时保留 App ID，
不能显示绑定成功。关闭后销毁本轮字段，再次打开从空值开始。
详情更换入口预填当前平台、App ID 与认证方式，Secret 留空；检查后只更新当前连接。
等待管理员审批时提供“重新检查”，继续当前应用，不再次创建。

## 运行与场景

从本 worktree 执行 `make -w run-prototype`，使用命令实际输出的地址。
本轮入口为 `http://localhost:3201/?site=frontend-eles&eles=desktop`，
已核对服务进程工作目录和实际提供的 `peers-android` 源文件。
页面显示的分支名来自服务启动时的环境变量，不能替代源码目录核查。

默认无服务身份，Client Assertion 检查显示管理员配置要求。
`larkService=ready` 提供明确标为 preview 的模拟服务身份，便于审阅就绪态。
`larkScenario=wait_admin|wait_identity|reauth_required|failed|expired|cancelled`
选择扫码后的模拟恢复场景。这些参数只属于原型，不进入生产 API。

## 证据边界

本轮母弹窗共底边修复在 peers-android 完成。真实浏览器验证了 1360×900 明暗中文、
390×640 暗色英文和 320×440 减少动态效果；底边差不超过 1px，
二维码完整显示且无横向溢出。缩放和内容滚动后仍保持共底边，
Escape 收起与键盘重开沿用同一码、焦点回到按钮，手机确认后隐藏旧码，账号就绪后收起浮层。
截图已打开检查；这些仍是原型交互，不证明外部账号已登录。

共享呈现 TypeScript 检查与 16 项凭据／状态测试通过，包括浮层收起、重开
不触发新任务，手机确认隐藏旧码，以及账号就绪后移除浮层。宿主和既有控件
沿用先前已通过的检查，本轮没有修改其业务接线。
真实原型页面操作了扫码浮层、Escape 收起、键盘重开、账号读取、应用来源切换、
认证切换、连接确认和过期恢复。1360×900 明暗色中文、760×740 浅色中文、
390×640 暗色英文均无横向溢出；登录、应用 Tab 和认证切换全过程的外框、
标题与 footer 最大变化为 0px。入口内容上下余量差小于 0.02px。
宽窗口的二维码右边缘定位、窄窗口完整显示和相关状态截图已打开审阅。
过期后保留 App ID，刷新继续同一应用。证据保存在本轮 machine-local 目录。

这些检查已接入原有 `settings-lark` 场景的 `geometryStableAcross`：
启用 `sampleFrames` 后从点击前采样到点击后过渡结束，检查全部帧，
无需另建验收入口。本轮该场景为 OBSERVED。
更换入口已在明暗色真实浏览器中操作并读回相同连接的 App ID；
更换认证使旧检查失效，Secret 字段清空。审批场景的显式重试保留 App ID；
三个新增状态截图均已打开检查。

模拟检查不能证明真实认证、应用创建、消息投递或服务身份可用。
生产双认证接线已实现，真实 PSM/TSP 绑定、飞书接收端和国际版仍需独立验证；
这份原型不能填入对应生产 Gate。
