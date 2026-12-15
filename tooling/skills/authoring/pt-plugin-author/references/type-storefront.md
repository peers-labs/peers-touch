# type: storefront —— 自带渲染的商店/管理 UI

一种**特权 applet**：自渲染插件商店或管理界面，通过 `store.*` 特权能力驱动
Host 的源/安装网关。当前官方唯一实例是 `peers.storefront`。

## 何时选

要做“插件市场/商店/目录管理”这类需要调用安装、加源、卸载等特权操作的界面。
普通内容/工具 UI 用 `applet`，不要申请 `store.*`。

## 真实 plugin.json（peers-plugins/storefront/plugin.json）

```json
{
  "schema": "peers.plugin/v1",
  "id": "peers.storefront",
  "type": "storefront",
  "name": "Peers Plugin Store",
  "description": "Self-rendering plugin store UI shared by Desktop and Mobile.",
  "version": "0.1.0",
  "license": "MIT",
  "authors": [{ "name": "Peers Touch" }],
  "platforms": ["desktop", "web", "android", "ios"],
  "tags": ["official", "store"],
  "runtime": { "kind": "lynx", "sourceDir": "src" },
  "release": { "manifest": "manifest.json", "compatManifest": "applet.json", "entry": "main.lynx.bundle" },
  "capabilities": [
    "store.listSources",
    "store.listEntries",
    "store.addSource",
    "store.install",
    "store.uninstall"
  ]
}
```

## 规则

- schema 对 storefront 有条件约束：`id` 必须是 `peers.storefront`，且
  `capabilities` 必须包含至少一个 `store.` 前缀能力（见 plugin.schema.json 的 allOf）。
  因此第三方通常不应自建 storefront；该类型保留给官方/受信发行方。
- UI 同样跑在 Lynx 沙箱，特权动作经 Host 商店网关与风险确认
  （`MARKETPLACE_RISK_CONFIRMATION_REQUIRED`），安装/吊销仍由 Host 权威执行。
- 载荷与 applet 相同：Lynx bundle + manifest/load/bridge/permissions。

## 验证

用官方 storefront 或受信构建加载，验证列源/条目、加源、安装（需风险确认）、
卸载与吊销条目被阻断（`INSTALL_BLOCKED`）。
