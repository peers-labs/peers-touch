# 通用组设置：账号 / 通知 / 隐私与安全 / 外观（增量 7/22/23/43）

> **Status**: draft · **Owner**: Client Platform · UI System
> **Last updated**: 2026-12-04
> **Frame source**: `desktop/shell/src/Settings.tsx`（AccountTab / NotificationsSettingsSection / PrivacySection / AppearanceSection）

## 账号 Account

- 顺序：身份 → 公开资料 → 关系（黑名单）。
- 头图是独立 tile，头像不压在渐变上（无边缘染色）；复制身份用 26px 安静图标钮，身份文字承担主视觉。
- 关系：已屏蔽用户折叠行，展开后可逐个解除。
- 已授权设备与 QR 关联移至 **网络 › 你的站点**（desktop IA：设备属于 station，不属于 account）。
- 公开资料由 `@peers-touch/ui-composite/account` 的 `PublicProfileSurface` 统一呈现，原型和 Desktop 只提供资料、翻译和更新动作。宽内容区的 Name、Region、Timezone 共用一行，窄内容区按字段排列；标签放在输入框上方，不为短字段预留大块横向空白。
- Bio 使用全宽三行公共 TextArea，保留 280 字限制和字数提示。编辑区域不随输入长度改变高度，长内容在框内滚动；Desktop 保留现有自动保存、修订号和本地草稿。
- Links 只呈现一次标题与就地添加按钮，不重复说明或增加空态段落。宽区的名称与 URL 并排，窄区在同一链接行内上下排列，删除操作始终留在右侧。新增空行只修改草稿，填写或删除后沿现有保存流程提交。

## 消息通知 Notifications

两卡五事件 + 投递两开关，共 7 个开关；开关带 `data-notify`，偏好跨面持久化。

## 隐私与安全 Privacy & Security

- 应用访问：PIN 锁（展开改/移除 PIN）+ 自动锁定时长；谁可以看到：在线状态、已读回执。
- **账户恢复**（原型保留能力，desktop 新 IA 未含）：24 词恢复密钥生成（pending 态）→ 词格 + 复制 → 创建备份门禁（无密钥禁用）→ 助记词恢复 Dialog（不足 24 词禁用确认，完成给安静内联提示）。actionId：`security.*`。
  - **状态区是 label/value 行，不是告警框**：「备份状态」右侧一个小圆点 + 一行字——未备份是中性灰点 +「尚未创建备份」（默认空态，不用三角、不用 inset 竖线、不套 Alert，避免把新用户默认态误报成故障）；已备份是松绿点 +「最近备份：…」；说明句下沉为灰色 desc。恢复完成同样是一条安静内联行。
  - **正反向路径视觉分开**：「创建备份」是墨黑 primary、紧跟恢复密钥区（正向）；「从助记词恢复」是 quiet 文字钮，落在区块标题行右侧 `extra` 槽（与「新建机器人/添加通道」同一 header-action 语法），不再与创建按钮并排冒充同流程。

## 外观与语言 Appearance & Language

- 主题（跟随系统/浅色/深色）、消息密度（宽松/紧凑）、消息对齐（各在一边/统一靠左）、界面语言（简体中文/English）。
- 消息对齐与语言即时作用于聊天面；所有选择走 `prefs.ts`。
- **增量 43**：消息对齐下新增子开关「双边展示时隐藏自己头像」（`hideOwnAvatarInSides`，默认关），
  缩进为子行（`sk-settings-subrow`），仅在「各在一边」出现；切「统一靠左」即卸载，该模式下自己头像
  强制保留。分段选中态经 `PT_BRIDGE` 桥接 `--pt-primarySubtle`
  （`color-mix(in srgb, var(--sk-primary) 10%, var(--sk-raised))`）为皮肤派生墨洗，
  不再落库默认冷灰 `#e9ecf2`。
