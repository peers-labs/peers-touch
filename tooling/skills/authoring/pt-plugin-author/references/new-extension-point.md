# 目标没有对应插件类型：先建扩展点，再谈打包

`type` 只有六种，是**运行/绑定形态**，不是功能清单。表情包、自定义主题素材、
音效、字体、消息卡片模板这类**内容/物料**，通常不属于任何现有 `type`，
也不该硬塞进 `skill`（skill 是给 Agent 的指令）。

## 判定规则

先问：宿主是否已经有一个稳定接缝（Extension Point）能消费这种贡献？

- **有 EP + 契约**：把目标做成该 EP 的一个贡献。纯内容用 B0 声明式包
  （清单 + 资产，不执行代码），按该 EP 规定的包格式打包。
- **没有 EP**：这不是“写个插件”能解决的。插件不能私自开槽（UEA：EP 先于插件
  存在）。第一步是走 EP 注册：owner、契约（proto/schema）、信任级、
  cardinality（单值/多值）、失败语义、验收 Gate；契约落地后才有包类型与示例。

## 例：表情包 / 贴纸包

现状证据（不要重新发明）：

- 领域合同已存在：`model/domain/chat/sticker.proto` 的 `StickerPack` /
  `Sticker`（含 `emoji` 别名、`url`/`thumbnail_url`、宽高、`file_type`
  png/gif/webp/lottie、`file_size`），以及官方包列表/详情/收藏/搜索/用量 API。
- 现状是 Station 内容目录模型（资产走 URL），桌面尚未接入贴纸选择器，也没有
  “贴纸包插件”的 `type`。

接入路线（EP-first）：

1. 注册 EP `chat.sticker-pack`（多值、可收藏/启用、B0 内容、L0/L1 信任），
   契约直接复用/扩展 `StickerPack`，补“包清单 + 资产哈希”的离线包描述。
2. 决定包形态：在 `plugin.schema.json` 增加内容包类型（如 `content-pack` 或
   `material`），或在 EP 契约里定义独立 manifest；**这是 schema 版本变更，
   需架构决策，不能由单个插件自行声明**。
3. 包内容：`sticker-pack.json`（id/name/author/封面/贴纸条目：emoji 别名、
   文件、宽高、类型、sha256）+ `stickers/*` 资产；签名、大小/数量/格式上限。
4. 权威与分发：目录/签名归 Station/源，安装/启用态归 Host（UEA D9）；
   官方包走 P-managed 签名下发，用户/第三方包走 P-user 安装。
5. **跨端/跨人渲染是真正难点**：消息里只放贴纸 id + 内容哈希/引用，接收方即使
   没装该包也要能显示——通过归属 Station/联邦按哈希取资产，或消息内联缩略图；
   否则会出现“我发的贴纸对方看不到”。自定义 emoji 短码还要定命名空间与解析。

## Agent 执行要点

- 遇到“X 功能能不能插件化”，先定位它在宿主里的消费点（选择器/渲染器/API），
  再判断 EP 是否存在；不要直接造一个新 `type`。
- 若需要新 EP/新 schema `type`：输出 EP 契约草案与影响面，交给架构流程
  （`pt-architecture-design-methodology`），不要在插件里预置未支持字段。
- EP 落地后，回到 [plugin-manifest.md](plugin-manifest.md) 与对应类型指南补示例；
  内容类贡献优先 B0（无代码），安全面最小。

## 其他同类

主题令牌（`theme.tokens`）、i18n 文案（`i18n.namespace`）、命令模板、
知识包、音效/字体/卡片模板都是同一模式：**内容贡献到既有 EP，而不是新运行时类型**。
